// Special closed days (e.g. 31 December), shared by the browser and the booking function.
// Stored in site_settings under CLOSED_DATES_KEY as a JSON array of ClosedDate.

export const CLOSED_DATES_KEY = "reservations_closed_dates";

export interface ClosedDate {
  /** yyyy-MM-dd */
  date: string;
  /** Location slug, or "all" for every location */
  location: string;
  /** Shown to customers; may be empty */
  reason: string;
}

/** Read the stored JSON, ignoring anything malformed. */
export function parseClosedDates(value: unknown): ClosedDate[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => v && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && typeof v.location === "string")
    .map((v) => ({ date: v.date, location: v.location, reason: typeof v.reason === "string" ? v.reason : "" }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.location.localeCompare(b.location));
}

/** The closure that applies to a location on a day (yyyy-MM-dd), if any. */
export function findClosedDate(closed: ClosedDate[], location: string, date: string): ClosedDate | undefined {
  return closed.find((c) => c.date === date && (c.location === "all" || c.location === location));
}

/** Add days; "all" replaces single-location entries, and an existing "all" entry is kept as such. */
export function addClosedDates(
  closed: ClosedDate[], dates: string[], location: string, reason: string,
): ClosedDate[] {
  const added = dates.map((date) => ({
    date,
    location: closed.some((c) => c.date === date && c.location === "all") ? "all" : location,
    reason,
  }));
  const kept = closed.filter((c) => !added.some((a) => a.date === c.date && (a.location === "all" || a.location === c.location)));
  return parseClosedDates([...kept, ...added]);
}
