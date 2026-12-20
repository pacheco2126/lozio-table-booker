-- Fix: al modificar una reserva, el cliente la perdía (quedaba cancelada).
--
-- "Mis reservas" la cancelaba temporalmente para liberar sus mesas y después la
-- devolvía a 'confirmed'. Desde 20260614142427 la política de UPDATE no deja a los
-- clientes poner 'confirmed', así que ese segundo paso fallaba y quedaba cancelada.
--
-- La política se mantiene. El cambio se hace aquí, en una sola transacción: cualquier
-- error deshace todo y la reserva queda como estaba. El estado nunca lo decide el cliente.
--
-- Idempotente: se puede ejecutar más de una vez.

BEGIN;

CREATE OR REPLACE FUNCTION public.modify_own_reservation(
  _ids uuid[],      -- la primera es la principal; el resto, filas extra de reservas antiguas
  _date date,
  _time time,
  _guests integer,
  _notes text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _now timestamp := now() AT TIME ZONE 'Europe/Madrid';
  _location text;
  _closed jsonb;
  _table_ids uuid[];
  _table_names text;
  _clean_notes text := nullif(btrim(coalesce(_notes, '')), '');
BEGIN
  IF auth.uid() IS NULL OR coalesce(cardinality(_ids), 0) = 0 THEN
    RAISE EXCEPTION 'not_modifiable';
  END IF;

  IF _date IS NULL OR _time IS NULL OR _guests IS NULL
     OR _guests NOT BETWEEN 1 AND 15 OR _date + _time <= _now THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  PERFORM 1 FROM reservations WHERE id = ANY(_ids) ORDER BY id FOR UPDATE;

  SELECT location INTO _location FROM reservations WHERE id = _ids[1];

  -- Todas las filas deben ser del cliente, del mismo local, activas y futuras.
  IF _location IS NULL OR EXISTS (
    SELECT 1 FROM unnest(_ids) AS wanted(id)
    LEFT JOIN reservations r ON r.id = wanted.id
    WHERE r.id IS NULL
       OR r.user_id IS DISTINCT FROM auth.uid()
       OR r.location <> _location
       OR r.status NOT IN ('pending', 'confirmed')
       OR r.reservation_date + r.reservation_time <= _now
  ) THEN
    RAISE EXCEPTION 'not_modifiable';
  END IF;

  SELECT value INTO _closed FROM site_settings WHERE key = 'reservations_closed_dates';
  IF jsonb_typeof(_closed) = 'array' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(_closed) c
    WHERE c->>'date' = to_char(_date, 'YYYY-MM-DD') AND c->>'location' IN ('all', _location)
  ) THEN
    RAISE EXCEPTION 'closed_date';
  END IF;

  -- Misma clave que atomic_assign_and_reserve.
  PERFORM pg_advisory_xact_lock(hashtextextended(_location || '|' || _date::text, 0));

  -- Soltar las mesas propias para que no cuenten como ocupadas.
  UPDATE reservations SET table_id = NULL, table_ids = NULL WHERE id = ANY(_ids);

  _table_ids := find_available_tables_multi(_location, _date, _time, _guests);
  IF coalesce(cardinality(_table_ids), 0) = 0 THEN
    RAISE EXCEPTION 'no_tables';
  END IF;

  IF cardinality(_table_ids) > 1 THEN
    SELECT string_agg(name, ' + ' ORDER BY name) INTO _table_names
      FROM tables WHERE id = ANY(_table_ids);
    _clean_notes := concat_ws(' ', '[Grupo ' || _guests || 'p: ' || _table_names || ']', _clean_notes);
  END IF;

  UPDATE reservations SET
    reservation_date = _date,
    reservation_time = _time,
    guests = _guests::text,
    notes = _clean_notes,
    table_id = _table_ids[1],
    table_ids = _table_ids
  WHERE id = _ids[1];

  -- La principal ya lleva todas las mesas: las filas extra antiguas sobran.
  UPDATE reservations SET status = 'cancelled' WHERE id = ANY(_ids) AND id <> _ids[1];
END;
$$;

REVOKE ALL ON FUNCTION public.modify_own_reservation(uuid[], date, time, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.modify_own_reservation(uuid[], date, time, integer, text) TO authenticated;

-- Horas libres al modificar: cuenta las reservas de todos (el cliente solo puede leer
-- las suyas) menos la propia. Devuelve solo horas, nunca datos de otras reservas.
-- Suelta las mesas propias, consulta y lo deshace siempre, para usar exactamente
-- la misma búsqueda de mesas que al guardar.
CREATE OR REPLACE FUNCTION public.available_slots_for_own_reservation(
  _ids uuid[],
  _date date,
  _guests integer,
  _times text[]     -- 'HH:MM'
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _now timestamp := now() AT TIME ZONE 'Europe/Madrid';
  _location text;
  _free text[];
BEGIN
  SELECT location INTO _location FROM reservations
    WHERE id = _ids[1] AND user_id = auth.uid();
  IF _location IS NULL THEN
    RAISE EXCEPTION 'not_modifiable';
  END IF;
  IF _date IS NULL OR _guests IS NULL OR _guests NOT BETWEEN 1 AND 15
     OR coalesce(cardinality(_times), 0) > 30 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  BEGIN
    UPDATE reservations SET table_id = NULL, table_ids = NULL
      WHERE id = ANY(_ids) AND user_id = auth.uid();

    SELECT array_agg(s) INTO _free FROM unnest(_times) AS s
      WHERE _date + s::time > _now
        AND cardinality(find_available_tables_multi(_location, _date, s::time, _guests)) > 0;

    RAISE EXCEPTION USING ERRCODE = 'P0R01', MESSAGE = 'undo';
  EXCEPTION WHEN SQLSTATE 'P0R01' THEN
    NULL; -- deshace el UPDATE; _free conserva su valor
  END;

  RETURN coalesce(_free, ARRAY[]::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.available_slots_for_own_reservation(uuid[], date, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.available_slots_for_own_reservation(uuid[], date, integer, text[]) TO authenticated;

COMMIT;

-- Que la API vea las funciones nuevas al momento.
NOTIFY pgrst, 'reload schema';
