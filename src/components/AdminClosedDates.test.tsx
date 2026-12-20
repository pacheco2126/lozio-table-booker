import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { es } from "date-fns/locale";

const db = vi.hoisted(() => ({ value: null as unknown, upsert: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return {
    supabase: {
      channel: () => channel,
      removeChannel: () => undefined,
      rpc: async () => ({ data: ["table"], error: null }),
      from: () => ({
        select: () => ({
          eq: (_: string, key: string) => {
            const result = async () => ({
              data: key === "reservations_closed_dates" ? (db.value ? { value: db.value } : null) : { value: true },
              error: null,
            });
            return { maybeSingle: result, single: result };
          },
        }),
        upsert: db.upsert,
      }),
    },
  };
});
vi.mock("@/hooks/useIsAdmin", () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "es" } }) }));

import AdminClosedDates from "./AdminClosedDates";
import ReservationSection from "./ReservationSection";

const today = new Date();
const todayKey = format(today, "yyyy-MM-dd");

beforeEach(() => {
  db.value = null;
  db.upsert.mockReset().mockResolvedValue({ error: null });
});

describe("AdminClosedDates", () => {
  it("closes the chosen day and warns about existing reservations", async () => {
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<AdminClosedDates closedDates={[]} onChanged={onChanged}
      reservations={[{ reservation_date: todayKey, location: "arrabassada", status: "confirmed" }]} />);
    fireEvent.click(screen.getByText("Cerrar un día"));
    const day = screen.getAllByRole("gridcell", { name: String(today.getDate()) })
      .find((el) => !(el as HTMLButtonElement).disabled && !el.className.includes("day-outside"))!;
    fireEvent.click(day);
    expect(screen.getByText(/Ya hay 1 reserva en ese día/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "Fin de año" } });
    fireEvent.click(screen.getByText(`Cerrar el ${format(today, "d 'de' MMMM", { locale: es })}`));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(db.upsert.mock.calls[0][0]).toMatchObject({
      key: "reservations_closed_dates",
      value: [{ date: todayKey, location: "all", reason: "Fin de año" }],
    });
  });

  it("reopens only the chosen day", async () => {
    const a = { date: todayKey, location: "all", reason: "" };
    const b = { date: format(addDays(today, 1), "yyyy-MM-dd"), location: "all", reason: "" };
    db.value = [a, b];
    render(<AdminClosedDates closedDates={[a, b]} reservations={[]} onChanged={async () => undefined} />);
    fireEvent.click(screen.getAllByText("Volver a abrir")[0]);
    await waitFor(() => expect(db.upsert).toHaveBeenCalled());
    expect(db.upsert.mock.calls[0][0].value).toEqual([b]);
  });
});

describe("ReservationSection", () => {
  it("skips a closed day and tells the customer why", async () => {
    db.value = [{ date: todayKey, location: "all", reason: "Fin de año" }];
    render(<ReservationSection />);
    await screen.findByText(/\(Fin de año\)/);
    expect(screen.queryByText(format(today, "EEE d MMM", { locale: es }))).toBeNull();
  });
});
