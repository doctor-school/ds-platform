/**
 * The system dates of the two exports, read from the export formats
 * (never from a person's row): Directual writes `@dateCreated` /
 * `@dateChanged` as `EEE MMM dd HH:mm:ss UTC yyyy` (every row of the
 * 2026-11-27 export carries `UTC`); Bubble writes every date as
 * `MMM d, yyyy h:mm am|pm` in the zone of whoever made the export
 * (`BubbleExport`); the intake payload holds ISO instants. A value outside
 * its format is no date (`null`).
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

/** The local clock of a Bubble date text, as if it were UTC. */
function bubbleClock(value: string): Date | null {
  const m = BUBBLE.exec(value.trim());
  if (!m) return null;
  const h12 = Number(m[4]);
  if (h12 < 1 || h12 > 12) return null;
  const hour = (h12 % 12) + (m[6]!.toLowerCase() === "pm" ? 12 : 0);
  return utc(Number(m[3]), MONTHS[m[1]!], Number(m[2]), hour, Number(m[5]), 0);
}

const DAY = 24 * 60;
/**
 * The time of day of a Bubble date text, in minutes from midnight UTC. It is
 * read from the text: old fields that hold a time alone stand on a placeholder
 * day of the year 1, where `Date` means 1901 and zones have other offsets.
 */
export function bubbleTimeOfDay(
  value: string,
  { offsetMinutes }: BubbleExport,
): number | null {
  const m = BUBBLE.exec(value.trim());
  if (!m || offsetMinutes === null) return null;
  const [h12, minute] = [Number(m[4]), Number(m[5])];
  if (h12 < 1 || h12 > 12 || minute > 59) return null;
  const hour = (h12 % 12) + (m[6]!.toLowerCase() === "pm" ? 12 : 0);
  return (((hour * 60 + minute - offsetMinutes) % DAY) + DAY) % DAY;
}

const ISO =
  /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
/** A date an old Directual form wrote: ISO text, UTC when it names no zone. */
export function parseIsoDate(value: string): Date | null {
  const m = ISO.exec(value.trim());
  if (m === null) return null;
  const at = Date.parse(m[3] === undefined ? `${value.trim()}Z` : value.trim());
  return Number.isNaN(at) ? null : new Date(at);
}

/** The time of day of such a text, in minutes from midnight UTC (`bubbleTimeOfDay`). */
export function isoTimeOfDay(value: string): number | null {
  const m = ISO.exec(value.trim());
  if (m === null) return null;
  const [hour, minute] = [Number(m[1]), Number(m[2])];
  if (hour > 23 || minute > 59) return null;
  const zone = /^([+-])(\d{2}):?(\d{2})$/.exec(m[3] ?? "");
  const offset =
    zone === null
      ? 0
      : (zone[1] === "-" ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3]));
  return (((hour * 60 + minute - offset) % DAY) + DAY) % DAY;
}

/** The zone one Bubble export file is written in; the file itself does not name it. */
export interface BubbleExport {
  /** `null`: no row of the export has a `Creation Date`; its dates cannot be read. */
  readonly offsetMinutes: number | null;
}

/** A Bubble date value of that export. */
export function parseBubbleDate(
  value: string,
  { offsetMinutes }: BubbleExport,
): Date | null {
  const clock = bubbleClock(value);
  return clock === null || offsetMinutes === null
    ? null
    : new Date(clock.getTime() - offsetMinutes * MINUTE);
}

const MINUTE = 60_000;
/** Zones lie on quarter hours; an id may stand a minute away from its `Creation Date`. */
const ZONE_STEP = 15;
const BUBBLE_ID = /^(\d{13})x/;
/** `idsFromDevice`: the share of the dated rows that names the zone, and the fewest rows it is read from. */
const DEVICE_ZONE_PERCENT = 95;
const DEVICE_ZONE_ROWS = 20;

/** The zone as `bubbleExport` found it in the rows. */
export interface FoundBubbleExport extends BubbleExport {
  /** Dated rows whose id gives another offset: 0 unless `idsFromDevice`. */
  readonly otherOffsetRows: number;
}

/**
 * The zone of a Bubble export, from its own rows: the first 13 digits of a
 * `unique id` are the creation instant in ms, so the `Creation Date` text of
 * the same row gives the offset. All dated rows must give one offset, or the
 * run is refused: `Refusal` gets counts and offsets only.
 *
 * `idsFromDevice` is for a table whose ids are made on the sender's device: a
 * wrong clock there shifts the instant in the id, while `Creation Date` is the
 * server's. The zone is then the offset of at least 95% of 20 or more dated
 * rows, and the rest is counted. A dated row that cannot be read still refuses.
 */
export function bubbleExport(
  table: string,
  rows: readonly Readonly<Record<string, string>>[],
  Refusal: new (message: string) => Error,
  { idsFromDevice = false }: { readonly idsFromDevice?: boolean } = {},
): FoundBubbleExport {
  const offsets = new Map<number, number>();
  let unread = 0;
  for (const r of rows) {
    const text = r["Creation Date"] ?? "";
    if (text.trim() === "") continue;
    const clock = bubbleClock(text);
    const id = BUBBLE_ID.exec(r["unique id"] ?? "");
    if (clock === null || id === null) {
      unread++;
      continue;
    }
    const minutes = (clock.getTime() - Number(id[1])) / MINUTE;
    const offset = Math.round(minutes / ZONE_STEP) * ZONE_STEP;
    offsets.set(offset, (offsets.get(offset) ?? 0) + 1);
  }
  if (unread === 0) {
    const [main] = [...offsets].sort(([, a], [, b]) => b - a);
    if (main === undefined) return { offsetMinutes: null, otherOffsetRows: 0 };
    const [offsetMinutes, agreeing] = main;
    const dated = [...offsets.values()].reduce((sum, n) => sum + n, 0);
    if (
      agreeing === dated ||
      (idsFromDevice &&
        dated >= DEVICE_ZONE_ROWS &&
        agreeing * 100 >= dated * DEVICE_ZONE_PERCENT)
    )
      return { offsetMinutes, otherOffsetRows: dated - agreeing };
  }
  const seen = [...offsets]
    .map(([offset, n]) => `${offset} min on ${n} row(s)`)
    .join(", ");
  throw new Refusal(
    `the time zone of the ${table} export is not certain: Creation Date against the instant in unique id gives ${seen || "no offset"}; ${unread} dated row(s) cannot be compared`,
  );
}

const ISO_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** A date of the intake payload; the epoch is an empty value written as a date. */
export function parsePayloadDate(value: string): Date | null {
  const v = value.trim();
  if (!ISO_OFFSET.test(v)) return null;
  const at = Date.parse(v);
  return Number.isNaN(at) || at === 0 ? null : new Date(at);
}
