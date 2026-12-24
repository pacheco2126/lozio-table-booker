// @vitest-environment node
// Casos de modify_own_reservation y available_slots_for_own_reservation (ver la migración
// 20261220150000) sobre un Postgres desechable, con las políticas, triggers y la función de
// búsqueda de mesas del repositorio. Producción puede no coincidir del todo con el repositorio.
import { describe, it, expect, beforeAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
import path from "path";

const M = path.resolve(__dirname, "../migrations") + "/";
const results: Record<string, { name: string; ok: boolean; detail: unknown }[]> = {};

async function runSuite() {
  const file = (p: string) => fs.readFileSync(M + fs.readdirSync(M).find((x) => x.startsWith(p)), "utf8");
  const db = new PGlite();
  const A ="00000000-0000-0000-0000-00000000000a"; // cliente
  const B = "00000000-0000-0000-0000-00000000000b"; // otro cliente
  const ADM = "00000000-0000-0000-0000-0000000000ad"; // admin
  const D = "2099-01-10", D2 = "2099-01-11";

  await db.exec(`
  create role anon; create role authenticated; create schema auth; grant usage on schema auth to anon, authenticated;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create type app_role as enum ('admin', 'user');
  create table user_roles (user_id uuid, role app_role);
  insert into user_roles values ('${ADM}', 'admin');
  create function has_role(uuid, app_role) returns boolean language sql stable security definer
    as $$ select exists (select 1 from user_roles where user_id = $1 and role = $2) $$;
  grant execute on function has_role(uuid, app_role) to anon, authenticated;
  create table tables (id uuid primary key default gen_random_uuid(), location text, name text, capacity int, is_active boolean default true);
  create table site_settings (key text primary key, value jsonb);
  create table reservations (
    id uuid primary key default gen_random_uuid(), user_id uuid, location text not null, guest_name text not null default 'Cliente',
    email text not null default 'x', phone text not null default '600000000', reservation_date date not null,
    reservation_time time not null, guests text not null default '2', notes text, status text not null default 'pending',
    table_id uuid, table_ids uuid[], created_at timestamptz not null default now(),
    constraint reservations_status_valid check (status in ('pending', 'confirmed', 'cancelled', 'no_show')));
  alter table reservations enable row level security;
  create policy "own select" on reservations for select to authenticated using (auth.uid() = user_id);
  create policy "admin select" on reservations for select to authenticated using (has_role(auth.uid(), 'admin'));
  create policy "admin update" on reservations for update to authenticated using (has_role(auth.uid(), 'admin'));
  grant select, update on reservations to authenticated; grant select on tables to authenticated;
  insert into tables (location, name, capacity) values
    ('tarragona', 'Mesa 1', 2), ('tarragona', 'Mesa 2', 2), ('tarragona', 'Mesa 3', 4), ('tarragona', 'Mesa 4', 4),
    ('tarragona', 'Mesa 5', 4), ('tarragona', 'Mesa 6', 4), ('tarragona', 'Mesa 7', 6), ('tarragona', 'Mesa 8', 6),
    ('tarragona', 'Mesa 20', 10), ('arrabassada', 'Mesa 1', 4);
  `);
  await db.exec(file("20260614142427").split("-- 2)")[0]); // política de UPDATE de clientes (la de producción)
  await db.exec(file("20260516103155")); // trigger: solo admins en mesas manuales
  await db.exec(file("20260414000001")); // find_available_tables_multi
  const html = file("20260519210701");
  const a = html.indexOf("CREATE OR REPLACE FUNCTION public.reject_html_input");
  await db.exec(html.slice(a, html.indexOf("$$;", a) + 3));
  await db.exec(`create trigger trg_reject_html_reservations before insert or update on reservations for each row execute function reject_html_input();`);
  const mig = file("20261220150000");
  await db.exec(mig);
  await db.exec(mig); // idempotente

  // ── utilidades ──────────────────────────────────────────────────────────────
  const names = {};
  for (const r of (await db.query("select id, name, location from tables")).rows) {
    names[r.id] = r.name;
    names[r.location + "/" + r.name] = r.id;
  }
  const tid = (n, loc = "tarragona") => names[loc + "/" + n];

  async function reset(closed = null) {
    await db.exec("delete from reservations; update tables set is_active = true; delete from site_settings;");
    if (closed !== undefined && closed !== null)
      await db.query("insert into site_settings values ('reservations_closed_dates', $1)", [JSON.stringify(closed)]);
  }
  async function res({ user = A, loc = "tarragona", d = D, t = "20:00", g = 2, s = "confirmed", tables = ["Mesa 1"], notes = null } = {}) {
    await db.exec("set session_replication_role = replica"); // los datos de partida los pone el restaurante
    const ids = tables.map((n) => tid(n, loc));
    const r = await db.query(
      `insert into reservations (user_id, location, reservation_date, reservation_time, guests, status, table_id, table_ids, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [user, loc, d, t, String(g), s, ids[0] ?? null, ids.length ? ids : null, notes]);
    await db.exec("set session_replication_role = origin");
    return r.rows[0].id;
  }
  const fillSlot = async (t, d = D, s = "confirmed", except = []) => {
    for (let i = 1; i <= 8; i++) if (!except.includes(`Mesa ${i}`)) await res({ user: B, t, d, s, tables: [`Mesa ${i}`] });
  };
  async function as(user, sql, params) {
    await db.query("select set_config('app.uid', $1, false)", [user === "anon" ? "" : user || ""]);
    await db.exec(user === "anon" ? "set role anon" : "set role authenticated");
    try { return { ok: true, rows: (await db.query(sql, params)).rows }; }
    catch (e) { return { ok: false, err: e.message }; }
    finally { await db.exec("reset role"); await db.query("select set_config('app.uid', '', false)"); }
  }
  const modify = (user, ids, d, t, g, notes = "") =>
    as(user, "select modify_own_reservation($1::uuid[], $2::date, $3::time, $4, $5)", [ids, d, t, g, notes]);
  const SLOTS = ["19:00", "19:30", "20:00", "20:30", "21:00", "21:30", "22:00"];
  const slots = async (user, ids, d, g, times = SLOTS) => {
    const r = await as(user, "select available_slots_for_own_reservation($1::uuid[], $2::date, $3, $4::text[]) x", [ids, d, g, times]);
    return r.ok ? r.rows[0].x : r.err;
  };
  async function row(id) {
    const r = (await db.query(`select status, reservation_date::text d, to_char(reservation_time, 'HH24:MI') t, guests g, notes, table_id, table_ids
                               from reservations where id = $1`, [id])).rows[0];
    return { ...r, mesas: (r.table_ids || []).map((x) => names[x]).join("+") || null, table_id: r.table_id && names[r.table_id] };
  }
  const snapshot = async () => JSON.stringify((await db.query("select * from reservations order by id")).rows);

  let group = "";
  const section = (n) => { group = n; results[n] = []; };
  function check(name, cond, detail) {
    results[group].push({ name, ok: !!cond, detail });
  }
  const err = (r) => (r.ok ? "ok" : r.err);
  // Una modificación que falla no debe tocar nada
  async function rejected(name, expected, fn) {
    const before = await snapshot();
    const r = await fn();
    check(name, !r.ok && r.err.includes(expected) && before === (await snapshot()), { got: err(r), cambió: before !== (await snapshot()) });
  }

  // ── 1. Modificaciones normales ─────────────────────────────────────────────
  section("Modificar: cambios normales");
  await reset();
  let id = await res();
  let r = await modify(A, [id], D, "21:00", 2);
  let x = await row(id);
  check("cambiar la hora → sigue confirmada a la hora nueva", r.ok && x.status === "confirmed" && x.t === "21:00", { r: err(r), x });
  r = await modify(A, [id], D2, "21:00", 2);
  x = await row(id);
  check("cambiar el día", r.ok && x.d === D2 && x.status === "confirmed", x);
  r = await modify(A, [id], D2, "21:00", 4);
  x = await row(id);
  check("subir de 2 a 4 personas → pasa a mesa de 4 (Mesa 3)", r.ok && x.g === "4" && x.mesas === "Mesa 3", x);
  r = await modify(A, [id], D2, "21:00", 4, "  ");
  check("notas en blanco se guardan vacías", r.ok && (await row(id)).notes === null, await row(id));
  r = await modify(A, [id], D2, "21:00", 4, "Trona para bebé");
  check("notas normales se guardan", r.ok && (await row(id)).notes === "Trona para bebé", await row(id));
  await rejected("notas con HTML → rechazado y la reserva queda igual", "invalid characters", () => modify(A, [id], D2, "21:00", 4, "<script>x</script>"));

  await reset();
  id = await res({ s: "pending" });
  r = await modify(A, [id], D, "21:00", 2);
  check("una reserva pendiente sigue pendiente (el cliente no la confirma)", r.ok && (await row(id)).status === "pending", await row(id));

  await reset();
  id = await res();
  await fillSlot("20:00", D, "confirmed", ["Mesa 1"]);
  r = await modify(A, [id], D, "20:00", 2, "Llegaremos 10 min tarde");
  x = await row(id);
  check("solo cambiar notas con el resto del local lleno → ok y conserva su mesa", r.ok && x.mesas === "Mesa 1" && x.notes === "Llegaremos 10 min tarde", { r: err(r), x });
  await rejected("con el local lleno, subir de 2 a 3 personas → no hay sitio, queda igual", "no_tables", () => modify(A, [id], D, "20:00", 3));

  await reset();
  id = await res({ user: ADM });
  r = await modify(ADM, [id], D, "21:00", 2);
  check("un admin modificando su propia reserva desde «Mis reservas»", r.ok && (await row(id)).t === "21:00", err(r));

  // ── 2. Grupos ──────────────────────────────────────────────────────────────
  section("Grupos (varias mesas)");
  await reset();
  id = await res();
  r = await modify(A, [id], D, "20:00", 9, "Cumpleaños");
  x = await row(id);
  check("de 2 a 9 personas → 2 mesas y etiqueta de grupo", r.ok && x.mesas === "Mesa 7+Mesa 8" && x.notes === "[Grupo 9p: Mesa 7 + Mesa 8] Cumpleaños", x);
  r = await modify(A, [id], D, "20:00", 9, "Cumpleaños");
  check("guardar otra vez no duplica la etiqueta", (await row(id)).notes === "[Grupo 9p: Mesa 7 + Mesa 8] Cumpleaños", await row(id));
  r = await modify(A, [id], D, "20:00", 2, "Cumpleaños");
  x = await row(id);
  check("de 9 a 2 → una mesa y sin etiqueta", r.ok && x.mesas === "Mesa 1" && x.notes === "Cumpleaños", x);
  r = await modify(A, [id], D, "20:00", 15);
  x = await row(id);
  check("15 personas (máximo) → 3 mesas", r.ok && x.mesas === "Mesa 7+Mesa 8+Mesa 3", x);
  await reset();
  id = await res();
  await res({ user: B, tables: ["Mesa 7"] });
  r = await modify(A, [id], D, "20:00", 7);
  check("7 personas con una mesa de 6 ocupada → combina las que quedan", r.ok && (await row(id)).mesas === "Mesa 8+Mesa 3", await row(id));
  await reset();
  id = await res();
  for (const m of ["Mesa 2", "Mesa 3", "Mesa 4", "Mesa 5", "Mesa 6", "Mesa 7"]) await res({ user: B, tables: [m] });
  r = await modify(A, [id], D, "20:00", 7);
  check("7 personas con solo Mesa 8 (6) y su Mesa 1 (2) libres → 2 mesas", r.ok && (await row(id)).mesas === "Mesa 8+Mesa 1", { r: err(r), x: await row(id) });

  // ── 3. Disponibilidad ──────────────────────────────────────────────────────
  section("Disponibilidad");
  await reset();
  id = await res();
  await fillSlot("21:00");
  await rejected("hora completa → «sin disponibilidad» y la reserva queda igual", "no_tables", () => modify(A, [id], D, "21:00", 2));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:30");
  await rejected("20:30 se solapa con las 21:30 llenas (90 min) → no", "no_tables", () => modify(A, [id], D, "20:30", 2));
  r = await modify(A, [id], D, "20:00", 2);
  check("20:00 termina justo a las 21:30 → sí cabe", r.ok, err(r));
  await reset();
  id = await res({ t: "21:00" });
  await fillSlot("18:30");
  r = await modify(A, [id], D, "20:00", 2);
  check("las reservas de 18:30 ya han acabado a las 20:00 → sí cabe", r.ok, err(r));
  await rejected("19:30 se solapa con las de 18:30 → no", "no_tables", () => modify(A, [id], D, "19:30", 2));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D, "pending");
  await rejected("reservas pendientes de otros también ocupan", "no_tables", () => modify(A, [id], D, "21:00", 2));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D, "cancelled");
  r = await modify(A, [id], D, "21:00", 2);
  check("reservas canceladas de otros no ocupan", r.ok, err(r));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D, "no_show");
  r = await modify(A, [id], D, "21:00", 2);
  check("reservas «no presentado» de otros no ocupan", r.ok, err(r));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D2);
  for (let i = 1; i <= 1; i++) await res({ user: B, loc: "arrabassada", t: "21:00", tables: ["Mesa 1"] });
  r = await modify(A, [id], D, "21:00", 2);
  check("lo ocupado en otro día u otro local no cuenta", r.ok, err(r));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D, "confirmed", ["Mesa 8"]);
  await db.exec("update tables set is_active = false where name = 'Mesa 8'");
  await rejected("una mesa desactivada no se asigna", "no_tables", () => modify(A, [id], D, "21:00", 2));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00");
  await rejected("con las online llenas no asigna mesas manuales (Mesa 20)", "no_tables", () => modify(A, [id], D, "21:00", 2));
  await reset();
  id = await res({ t: "19:00" });
  await fillSlot("21:00", D, "confirmed", ["Mesa 1", "Mesa 2"]);
  await rejected("3 personas con solo mesas de 2 libres → no las junta (igual que al reservar)", "no_tables", () => modify(A, [id], D, "21:00", 3));

  // ── 4. Permisos ────────────────────────────────────────────────────────────
  section("Permisos y seguridad");
  await reset();
  id = await res();
  const other = await res({ user: B, tables: ["Mesa 2"] });
  await rejected("sin iniciar sesión (anónimo) → prohibido", "permission denied", () => modify("anon", [id], D, "21:00", 2));
  await rejected("sesión sin usuario → no permitido", "not_modifiable", () => modify(null, [id], D, "21:00", 2));
  await rejected("modificar la reserva de otro cliente → no permitido", "not_modifiable", () => modify(A, [other], D, "21:00", 2));
  await rejected("mezclar una propia y una ajena → no permitido", "not_modifiable", () => modify(A, [id, other], D, "21:00", 2));
  await rejected("reserva que no existe → no permitido", "not_modifiable", () => modify(A, ["00000000-0000-0000-0000-000000000999"], D, "21:00", 2));
  await rejected("lista vacía → no permitido", "not_modifiable", () => modify(A, [], D, "21:00", 2));
  const setStatus = async (rid, st) => { await db.exec("set session_replication_role = replica"); await db.query("update reservations set status = $2 where id = $1", [rid, st]); await db.exec("set session_replication_role = origin"); };
  await setStatus(id, "cancelled");
  await rejected("reactivar una cancelada directamente por la API → bloqueado", "row-level security", () => as(A, "update reservations set status = 'confirmed' where id = $1", [id]));
  await setStatus(id, "confirmed");
  r = await as(A, "update reservations set status = 'cancelled' where id = any($1) and user_id = $2 returning id", [[id], A]);
  check("cancelar su propia reserva", r.ok && r.rows.length === 1 && (await row(id)).status === "cancelled", err(r));
  await reset();
  const manual = await res({ tables: ["Mesa 20"] });
  r = await as(A, "update reservations set status = 'cancelled' where id = $1", [manual]);
  // Fallo conocido y anterior: el trigger de mesas manuales salta aunque no cambien las mesas.
  // Desde la web no ocurre (ninguna pantalla pasa reservas de clientes a mesas manuales).
  check("[conocido] cancelar en mesa manual (Mesa 20) hoy da error", !r.ok && err(r).includes("Solo los administradores"), err(r));
  r = await modify(A, [manual], D, "21:00", 2);
  check("modificar una reserva en mesa manual → pasa a una mesa online", r.ok && (await row(manual)).mesas === "Mesa 1", err(r));

  // ── 5. Estados, fechas y datos ─────────────────────────────────────────────
  section("Estados, fechas y datos no válidos");
  await reset();
  const cancelled = await res({ s: "cancelled" });
  const noShow = await res({ s: "no_show", tables: ["Mesa 2"] });
  const past = await res({ d: "2020-01-10", tables: ["Mesa 3"] });
  id = await res({ tables: ["Mesa 4"] });
  await rejected("una cancelada no se puede reactivar modificándola", "not_modifiable", () => modify(A, [cancelled], D, "21:00", 2));
  await rejected("una «no presentado» no se puede modificar", "not_modifiable", () => modify(A, [noShow], D, "21:00", 2));
  await rejected("una reserva que ya pasó no se puede modificar", "not_modifiable", () => modify(A, [past], D, "21:00", 2));
  await rejected("mover a una fecha pasada → no", "invalid_input", () => modify(A, [id], "2020-01-10", "21:00", 2));
  const t = (await db.query(`select to_char(n + interval '2 hours', 'YYYY-MM-DD') d2, to_char(n + interval '2 hours', 'HH24:MI') t2,
    to_char(n - interval '1 hour', 'YYYY-MM-DD') d1, to_char(n - interval '1 hour', 'HH24:MI') t1 from (select now() at time zone 'Europe/Madrid' n) s`)).rows[0];
  r = await modify(A, [id], t.d2, t.t2, 2);
  check(`hoy/más tarde (${t.d2} ${t.t2}, hora de Madrid) → ok`, r.ok, err(r));
  await rejected(`hace una hora (${t.d1} ${t.t1}) → no`, "invalid_input", () => modify(A, [id], t.d1, t.t1, 2));
  for (const g of [0, 16, -1]) await rejected(`${g} personas → no`, "invalid_input", () => modify(A, [id], D, "21:00", g));
  await rejected("personas vacío → no", "invalid_input", () => modify(A, [id], D, "21:00", null));
  await rejected("fecha vacía → no", "invalid_input", () => modify(A, [id], null, "21:00", 2));
  await rejected("hora vacía → no", "invalid_input", () => modify(A, [id], D, null, 2));

  // ── 6. Días cerrados ───────────────────────────────────────────────────────
  section("Días cerrados por el admin");
  await reset([{ date: D2, location: "all", reason: "Festivo" }]);
  id = await res();
  await rejected("mover a un día cerrado en todos los locales → no", "closed_date", () => modify(A, [id], D2, "21:00", 2));
  await reset([{ date: D2, location: "tarragona", reason: "" }]);
  id = await res();
  await rejected("mover a un día cerrado en su local → no", "closed_date", () => modify(A, [id], D2, "21:00", 2));
  await reset([{ date: D2, location: "arrabassada", reason: "" }]);
  id = await res();
  r = await modify(A, [id], D2, "21:00", 2);
  check("un día cerrado solo en el otro local no afecta", r.ok, err(r));
  for (const [label, v] of [["sin configurar", null], ["dato raro (objeto)", { date: D2 }], ["dato raro (texto)", "x"], ["lista vacía", []]]) {
    await reset(v);
    id = await res();
    r = await modify(A, [id], D2, "21:00", 2);
    check(`días cerrados ${label} → se ignora y funciona`, r.ok, err(r));
  }
  await reset([{ date: D, location: "all", reason: "" }]);
  id = await res();
  await rejected("[A DECIDIR] si el admin cierra el día de una reserva, el cliente tampoco puede cambiar solo las notas", "closed_date", () => modify(A, [id], D, "20:00", 2, "nota"));

  // ── 7. Reservas antiguas de 2 filas ────────────────────────────────────────
  section("Reservas antiguas (2 filas)");
  await reset();
  const p1 = await res({ g: 8 }), p2 = await res({ g: 8, tables: ["Mesa 2"] });
  r = await modify(A, [p1, p2], D, "20:30", 8);
  const [x1, x2] = [await row(p1), await row(p2)];
  check("la principal queda con todas las mesas", r.ok && x1.status === "confirmed" && x1.mesas === "Mesa 7+Mesa 8", { r: err(r), x1 });
  check("la fila extra queda cancelada y sin mesas", x2.status === "cancelled" && x2.mesas === null, x2);
  await reset();
  const q1 = await res(), q2 = await res({ loc: "arrabassada", tables: ["Mesa 1"] });
  await rejected("filas de locales distintos → no permitido", "not_modifiable", () => modify(A, [q1, q2], D, "21:00", 2));

  // ── 8. Horas libres ────────────────────────────────────────────────────────
  section("Horas libres al modificar");
  await reset();
  id = await res();
  await fillSlot("20:00", D, "confirmed", ["Mesa 1"]);
  let s = await slots(A, [id], D, 2);
  check("cuenta las reservas de otros y no la propia: 20:00 libre para 2 (su mesa)", Array.isArray(s) && s.includes("20:00"), s);
  check("…y 19:00–21:00 (solapan con 20:00) libres solo gracias a su propia mesa", JSON.stringify(s) === JSON.stringify(SLOTS), s);
  s = await slots(A, [id], D, 3);
  check("para 3 personas solo quedan las horas que no solapan con las 20:00", JSON.stringify(s) === JSON.stringify(["21:30", "22:00"]), s);
  const before = await snapshot();
  await slots(A, [id], D, 9);
  check("consultar no cambia ninguna reserva", before === (await snapshot()));
  check("otro cliente no puede consultar con mi reserva", (await slots(B, [id], D, 2)) === "not_modifiable");
  check("sin sesión → prohibido", String(await slots("anon", [id], D, 2)).includes("permission denied"));
  check("fecha pasada → ninguna hora", JSON.stringify(await slots(A, [id], "2020-01-10", 2)) === "[]");
  s = await slots(A, [id], t.d2, 2, [t.t1, t.t2].filter((v, i, a) => a.indexOf(v) === i));
  check("hoy: solo las horas que aún no han pasado", JSON.stringify(s) === JSON.stringify([t.t2]) || t.d1 !== t.d2, { s, t });
  check("más de 30 horas en la petición → rechazado", (await slots(A, [id], D, 2, Array(31).fill("20:00"))) === "invalid_input");
  const b2 = await snapshot();
  check("hora mal escrita → error y nada cambia", typeof (await slots(A, [id], D, 2, ["xx"])) === "string" && b2 === (await snapshot()));

  // ── 9. Lo que se ve libre es lo que se puede guardar (200 escenarios al azar) ─
  section("Coherencia: hora mostrada libre ⇔ se puede guardar");
  let rnd = 12345; const rand = (n) => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) % n);
  let mismatches = 0, total = 0;
  for (let k = 0; k < 200; k++) {
    await reset();
    const g0 = 1 + rand(10);
    const own = await res({ t: SLOTS[rand(7)], g: g0, tables: g0 > 6 ? ["Mesa 7", "Mesa 8"] : ["Mesa " + (1 + rand(8))] });
    for (let j = rand(14); j > 0; j--) await res({ user: B, t: SLOTS[rand(7)], tables: ["Mesa " + (1 + rand(8))], s: ["confirmed", "pending", "cancelled"][rand(3)] });
    const g = 1 + rand(15);
    const free = await slots(A, [own], D, g);
    for (const sl of SLOTS) {
      await db.exec("begin");
      const m = await modify(A, [own], D, sl, g);
      await db.exec("rollback");
      total++;
      if (free.includes(sl) !== m.ok) mismatches++;
    }
  }
  check(`${total} comprobaciones: coinciden siempre`, mismatches === 0, { mismatches });
}

beforeAll(runSuite, 180_000);

describe("reservas: modificar desde «Mis reservas»", () => {
  it.each(["Modificar: cambios normales", "Grupos (varias mesas)", "Disponibilidad", "Permisos y seguridad", "Estados, fechas y datos no válidos", "Días cerrados por el admin", "Reservas antiguas (2 filas)", "Horas libres al modificar", "Coherencia: hora mostrada libre ⇔ se puede guardar"])("%s", (name) => {
    expect(results[name]?.length).toBeGreaterThan(0);
    expect(results[name].filter((r) => !r.ok)).toEqual([]);
  });
});
