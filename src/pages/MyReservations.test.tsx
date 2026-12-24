import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  update: vi.fn(),
  cancelResult: { error: null as null | { message: string } },
  closedDates: [] as { date: string; location: string; reason: string }[],
  toast: { success: vi.fn(), error: vi.fn() },
  user: { id: "u1" },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "es" } }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: m.rpc,
    from: () => ({
      update: (values: unknown) => {
        m.update(values);
        return { in: () => ({ eq: async () => m.cancelResult }) };
      },
    }),
  },
}));
vi.mock("@/lib/pagination", () => ({
  fetchAllRows: async () => [{
    id: "r1", reservation_date: "2099-01-10", reservation_time: "20:00:00", guests: "6", location: "tarragona",
    status: "confirmed", notes: null, guest_name: "Ana", table_id: "t1", table_ids: ["t1"], created_at: "2026-01-01T00:00:00Z",
  }],
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: m.user, loading: false }) }));
vi.mock("@/hooks/useClosedDates", () => ({ useClosedDates: () => ({ closedDates: m.closedDates }) }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));

import MyReservations from "./MyReservations";

const save = () => screen.getByText("myReservations.saveChanges");
const slot = (name: string) => screen.getByRole("button", { name });

const openEdit = async () => {
  render(<MemoryRouter><MyReservations /></MemoryRouter>);
  fireEvent.click(await screen.findByText("myReservations.edit"));
  await waitFor(() => expect(save()).toBeEnabled());
};

/** Answers for the two database functions; `modify` is what saving returns. */
const backend = (modify: { error: null | { message: string } } = { error: null }, slotsError = false) =>
  m.rpc.mockImplementation(async (fn: string, args: { _guests: number }) => {
    if (fn === "available_slots_for_own_reservation") {
      if (slotsError) return { data: null, error: { message: "network" } };
      // 7 people only fit at 19:00
      return { data: args._guests > 6 ? ["19:00"] : ["19:00", "20:00"], error: null };
    }
    return { data: null, ...modify };
  });

describe("MyReservations: modify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.closedDates = [];
    m.cancelResult = { error: null };
    backend();
  });

  it("saves in one call and never cancels the reservation first", async () => {
    await openEdit();
    fireEvent.click(save());
    await waitFor(() => expect(m.rpc).toHaveBeenCalledWith("modify_own_reservation", {
      _ids: ["r1"], _date: "2099-01-10", _time: "20:00:00", _guests: 6, _notes: "",
    }));
    expect(m.update).not.toHaveBeenCalled();
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith("myReservations.editSuccess"));
    expect(screen.queryByText("myReservations.saveChanges")).toBeNull();
  });

  it("blocks full slots and rechecks them when the number of guests changes", async () => {
    await openEdit();
    expect(slot("21:00")).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "7" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("myReservations.editError");
    expect(slot("20:00")).toBeDisabled();
    expect(save()).toBeDisabled();
    fireEvent.click(slot("19:00"));
    expect(save()).toBeEnabled();
  });

  it.each([
    ["no_tables", "myReservations.editError"],
    ["closed_date", "reservation.closedDate"],
    ["not_modifiable", "myReservations.editFailed"],
    ["Failed to fetch", "myReservations.editFailed"],
  ])("when saving fails with %s it says so and keeps the dialog open", async (message, shown) => {
    backend({ error: { message } });
    await openEdit();
    fireEvent.click(save());
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(shown));
    expect(m.toast.success).not.toHaveBeenCalled();
    expect(save()).toBeEnabled();
  });

  it("if free slots cannot be loaded, lets the customer try (saving checks again)", async () => {
    backend({ error: null }, true);
    await openEdit();
    for (const s of ["19:00", "20:00", "21:00", "22:00"]) expect(slot(s)).toBeEnabled();
  });

  it("does not try to save on a day the admin closed", async () => {
    m.closedDates = [{ date: "2099-01-10", location: "all", reason: "" }];
    await openEdit();
    fireEvent.click(save());
    expect(m.toast.error).toHaveBeenCalledWith("reservation.closedDate");
    expect(m.rpc).not.toHaveBeenCalledWith("modify_own_reservation", expect.anything());
  });
});

describe("MyReservations: cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.closedDates = [];
    backend();
  });

  const cancel = async () => {
    render(<MemoryRouter><MyReservations /></MemoryRouter>);
    fireEvent.click(await screen.findByText("myReservations.cancel"));
    fireEvent.click(await screen.findByText("myReservations.cancelConfirmYes"));
  };

  it("cancels after confirming", async () => {
    m.cancelResult = { error: null };
    await cancel();
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith("myReservations.cancelSuccess"));
    expect(m.update).toHaveBeenCalledWith({ status: "cancelled" });
  });

  it("says so when cancelling fails instead of claiming success", async () => {
    m.cancelResult = { error: { message: "denied" } };
    await cancel();
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith("myReservations.cancelError"));
    expect(m.toast.success).not.toHaveBeenCalled();
  });
});
