import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { rpc, update, user } = vi.hoisted(() => ({ rpc: vi.fn(), update: vi.fn(), user: { id: "u1" } }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "es" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: () => ({ update }) } }));
vi.mock("@/lib/pagination", () => ({
  fetchAllRows: async () => [{
    id: "r1", reservation_date: "2099-01-10", reservation_time: "20:00:00", guests: "6", location: "tarragona",
    status: "confirmed", notes: null, guest_name: "Ana", table_id: "t1", table_ids: ["t1"], created_at: "2026-01-01T00:00:00Z",
  }],
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock("@/hooks/useClosedDates", () => ({ useClosedDates: () => ({ closedDates: [] }) }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));

import MyReservations from "./MyReservations";

const openEdit = async () => {
  render(<MemoryRouter><MyReservations /></MemoryRouter>);
  fireEvent.click(await screen.findByText("myReservations.edit"));
  await waitFor(() => expect(screen.getByText("myReservations.saveChanges")).toBeEnabled());
};

describe("MyReservations: modify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 7 people only fit at 19:00
    rpc.mockImplementation(async (fn: string, args: { _guests: number }) =>
      fn === "available_slots_for_own_reservation"
        ? { data: args._guests > 6 ? ["19:00"] : ["19:00", "20:00"], error: null }
        : { data: null, error: null });
  });

  it("saves in one call and never cancels the reservation first", async () => {
    await openEdit();
    fireEvent.click(screen.getByText("myReservations.saveChanges"));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("modify_own_reservation", {
      _ids: ["r1"], _date: "2099-01-10", _time: "20:00:00", _guests: 6, _notes: "",
    }));
    expect(update).not.toHaveBeenCalled();
  });

  it("blocks full slots and rechecks them when the number of guests changes", async () => {
    await openEdit();
    expect(screen.getByRole("button", { name: "21:00" })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "7" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("myReservations.editError");
    expect(screen.getByRole("button", { name: "20:00" })).toBeDisabled();
    expect(screen.getByText("myReservations.saveChanges")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "19:00" }));
    expect(screen.getByText("myReservations.saveChanges")).toBeEnabled();
  });
});
