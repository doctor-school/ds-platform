import type { EventParticipationFormat } from "./participation.schema.js";

/**
 * The one event-time formatter of the platform — 004 EARS-12 as amended
 * 2026-12-29 (mechanism: 004-design §6.1, §6.2; registry row «Event time
 * formatter»).
 *
 * The read model stores one canonical UTC instant. An `online` or `hybrid`
 * event is presented in the viewer's IANA zone; an `offline` event in
 * `Europe/Moscow` for every viewer. The zone label is always explicit and counts
 * from Moscow time at the start of the event: «МСК», «МСК+7», «МСК−1»,
 * «МСК+2:30». Grouping keys (`groupDay`, `groupMonth`) are the day and month of the
 * time SHOWN, so a mixed list groups each event under the day its card reads.
 *
 * Pure and React-free on purpose: `apps/api` (emails) and `apps/admin` cannot
 * depend on the React storefront package, so they import it from here with
 * `viewerZone: MOSCOW_TIME_ZONE`; `@ds/events-storefront` re-exports it for the
 * storefronts and adds only the React side (`useViewerZone`).
 */

export const MOSCOW_TIME_ZONE = "Europe/Moscow";

export interface EventTimeInput {
  /** The canonical instant — an ISO string from the read model or a `Date`. */
  startsAt: string | Date;
  /**
   * The event's participation format. `offline` pins the presentation to
   * `Europe/Moscow` whatever `viewerZone` says. Omitted by the callers that
   * present every event in the zone they pass by rule (the admin, emails and
   * SMS — all `Europe/Moscow`), where the format cannot change the zone.
   */
  participationFormat?: EventParticipationFormat;
  /** The viewer's IANA zone (`useViewerZone()` on a storefront). */
  viewerZone: string;
}

export interface EventTime {
  /** «16 июля» */
  date: string;
  /** «16 июля 2026 г.» — the admin's and the mail's absolute date. */
  dateWithYear: string;
  /** «19:00» (24-hour). */
  time: string;
  /** «четверг» */
  weekday: string;
  /** «чт» — the short weekday, never with a trailing period. */
  weekdayShort: string;
  /** «Июль 2026» — a month-group header. */
  monthLabel: string;
  /** «МСК», «МСК+7», «МСК−1» (U+2212), «МСК+2:30». */
  zoneLabel: string;
  /** `YYYY-MM-DD` of the shown time — the day-grouping key. */
  groupDay: string;
  /** `YYYY-MM` of the shown time — the month-grouping key. */
  groupMonth: string;
}

interface ZoneFormats {
  date: Intl.DateTimeFormat;
  dateWithYear: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
  weekdayShort: Intl.DateTimeFormat;
  monthLabel: Intl.DateTimeFormat;
  dayKey: Intl.DateTimeFormat;
  offset: Intl.DateTimeFormat;
}

/** One set of formatters per zone — a listing formats many instants in one zone. */
const FORMATS = new Map<string, ZoneFormats>();

function formatsFor(timeZone: string): ZoneFormats {
  const cached = FORMATS.get(timeZone);
  if (cached) return cached;
  const formats: ZoneFormats = {
    date: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      day: "numeric",
      month: "long",
    }),
    dateWithYear: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    time: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
    weekday: new Intl.DateTimeFormat("ru-RU", { timeZone, weekday: "long" }),
    weekdayShort: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      weekday: "short",
    }),
    monthLabel: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      month: "long",
      year: "numeric",
    }),
    // `en-CA` yields the ISO-ordered `YYYY-MM-DD` directly.
    dayKey: new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }),
    offset: new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset",
    }),
  };
  FORMATS.set(timeZone, formats);
  return formats;
}

/** The offset from UTC at `instant`, in minutes («GMT+05:30» → 330, «GMT» → 0). */
function offsetMinutesOf(timeZone: string, instant: Date): number {
  const name = formatsFor(timeZone)
    .offset.formatToParts(instant)
    .find((part) => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})/u.exec(name ?? "");
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -minutes : minutes;
}

/**
 * The shown zone's difference from Moscow time at `instant`: «МСК», «МСК+7»,
 * «МСК−1» (U+2212), «МСК+2:30». Moscow's own offset is read at that instant too,
 * because it was not always +3 (004-design §6.2).
 */
function zoneLabelOf(timeZone: string, instant: Date): string {
  const difference =
    offsetMinutesOf(timeZone, instant) -
    offsetMinutesOf(MOSCOW_TIME_ZONE, instant);
  if (difference === 0) return "МСК";
  const sign = difference > 0 ? "+" : "\u2212";
  const hours = Math.floor(Math.abs(difference) / 60);
  const minutes = Math.abs(difference) % 60;
  const rest = minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`;
  return `МСК${sign}${hours}${rest}`;
}

export function formatEventTime(input: EventTimeInput): EventTime {
  const timeZone =
    input.participationFormat === "offline"
      ? MOSCOW_TIME_ZONE
      : input.viewerZone;
  const instant =
    input.startsAt instanceof Date ? input.startsAt : new Date(input.startsAt);
  const f = formatsFor(timeZone);
  const monthLabel = f.monthLabel.format(instant).replace(/\s*г\.$/u, "");
  const groupDay = f.dayKey.format(instant);
  return {
    date: f.date.format(instant),
    dateWithYear: f.dateWithYear.format(instant),
    time: f.time.format(instant),
    weekday: f.weekday.format(instant),
    // Some ICU builds emit the ru-RU short weekday with a trailing period.
    weekdayShort: f.weekdayShort.format(instant).replace(/\.$/u, ""),
    monthLabel: monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1),
    zoneLabel: zoneLabelOf(timeZone, instant),
    groupDay,
    groupMonth: groupDay.slice(0, 7),
  };
}
