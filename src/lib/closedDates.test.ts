import { describe, expect, it } from "vitest";
import { addClosedDates, findClosedDate, parseClosedDates } from "./closedDates";

const nye = { date: "2026-12-31", location: "all", reason: "Fin de año" };

describe("closedDates", () => {
  it("ignores malformed stored values", () => {
    expect(parseClosedDates(null)).toEqual([]);
    expect(parseClosedDates(true)).toEqual([]);
    expect(parseClosedDates([null, { date: "31/12/2026", location: "all" }, nye])).toEqual([nye]);
  });

  it("applies 'all' to every location and a single location only to itself", () => {
    const closed = [nye, { date: "2027-01-06", location: "arrabassada", reason: "" }];
    expect(findClosedDate(closed, "arrabassada", "2026-12-31")).toEqual(nye);
    expect(findClosedDate(closed, "tarragona", "2026-12-31")).toEqual(nye);
    expect(findClosedDate(closed, "tarragona", "2027-01-06")).toBeUndefined();
    expect(findClosedDate(closed, "arrabassada", "2026-12-30")).toBeUndefined();
  });

  it("does not duplicate days", () => {
    const one = addClosedDates([], ["2026-12-31"], "arrabassada", "");
    expect(addClosedDates(one, ["2026-12-31"], "all", "Fin de año")).toEqual([nye]);
    expect(addClosedDates([nye], ["2026-12-31"], "arrabassada", "Fin de año")).toEqual([nye]);
    expect(addClosedDates(one, ["2026-12-31"], "tarragona", "")).toHaveLength(2);
  });
});
