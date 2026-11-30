/**
 * 043 — the system dates of the two exports, read from the export formats
 * (never from a person's row): Directual writes `@dateCreated` /
 * `@dateChanged` as `EEE MMM dd HH:mm:ss UTC yyyy` (every row of the
 * 2026-11-27 export carries `UTC`); Bubble writes `Creation Date` /
 * `Modified Date` as `MMM d, yyyy h:mm am|pm`, read here as UTC. A value
 * outside its format is no date (`null`): it orders after every dated row.
 */
const MONTHS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

const DIRECTUAL =
  /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) UTC (\d{4})$/;
const BUBBLE =
  /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (am|pm)$/i;

function utc(
  year: number,
  month: number | undefined,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date | null {
  if (month === undefined) return null;
  const d = new Date(Date.UTC(year, month, day, hour, minute, second));
  return d.getUTCDate() === day && d.getUTCMonth() === month ? d : null;
}

/** A Directual `@dateCreated` / `@dateChanged` value. */
export function parseDirectualDate(value: string): Date | null {
  const m = DIRECTUAL.exec(value.trim());
  if (!m) return null;
  return utc(
    Number(m[6]),
    MONTHS[m[1]!],
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  );
}

/** A Bubble `Creation Date` / `Modified Date` value. */
export function parseBubbleDate(value: string): Date | null {
  const m = BUBBLE.exec(value.trim());
  if (!m) return null;
  const h12 = Number(m[4]);
  if (h12 < 1 || h12 > 12) return null;
  const hour = (h12 % 12) + (m[6]!.toLowerCase() === "pm" ? 12 : 0);
  return utc(Number(m[3]), MONTHS[m[1]!], Number(m[2]), hour, Number(m[5]), 0);
}

/** Latest first; an undated row after every dated one; ties keep order. */
export function byLatestFirst(a: Date | null, b: Date | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return b.getTime() - a.getTime();
}
