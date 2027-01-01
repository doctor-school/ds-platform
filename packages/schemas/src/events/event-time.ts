import type { EventParticipationFormat } from "./participation.schema.js";

/**
 * The one event-time formatter of the platform — 004 EARS-12 as amended
 * 2026-12-29 (mechanism: 004-design §6.1, §6.2; registry row «Event time
 * formatter»).
 *
 * The read model stores one canonical UTC instant. An `online` or `hybrid`
 * event is presented in the viewer's IANA zone; an `offline` event in the zone of
 * its city (`events.venue_time_zone`), the same for every viewer, or in
 * `Europe/Moscow` when it stores none. The zone label is always explicit and counts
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

/**
 * What picks the zone an event reads in. Named together so that no reader can
 * pass the format and forget the city: `venueTimeZone: null` says «the event
 * stores no city».
 */
export interface EventZoneFacts {
  participationFormat: EventParticipationFormat;
  /** The IANA zone the event itself stores (007 EARS-26); only `offline` reads it. */
  venueTimeZone: string | null;
}

/**
 * Omitted together by a caller that presents a bare instant and not an event's
 * start (a queue date of the admin, a team-channel message).
 */
interface NoEventZoneFacts {
  participationFormat?: undefined;
  venueTimeZone?: undefined;
}

export type EventTimeInput = {
  /** The canonical instant — an ISO string from the read model or a `Date`. */
  startsAt: string | Date;
  /**
   * The zone of the viewer (`useViewerZone()` on a storefront), or Moscow in the
   * admin, letters and SMS. An `offline` event ignores it.
   */
  viewerZone: string;
} & (EventZoneFacts | NoEventZoneFacts);

/** The zone an event's time is shown in — the table of 004 EARS-12. */
export function shownTimeZoneOf(
  event: EventZoneFacts | NoEventZoneFacts,
  viewerZone: string,
): string {
  return event.participationFormat === "offline"
    ? (event.venueTimeZone ?? MOSCOW_TIME_ZONE)
    : viewerZone;
}

export interface EventTime {
  /** «16 июля» — only where the year stands beside it; a full date is {@link fullDate}. */
  date: string;
  /** «16 июля 2026» — the date of an event on every surface (004 EARS-12). */
  fullDate: string;
  /** «16 июля 2026, четверг» — the heading of a day. */
  dayLabel: string;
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
export function timeZoneOffsetMinutes(timeZone: string, instant: Date): number {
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
export function zoneLabelOf(timeZone: string, instant: Date): string {
  const difference =
    timeZoneOffsetMinutes(timeZone, instant) -
    timeZoneOffsetMinutes(MOSCOW_TIME_ZONE, instant);
  if (difference === 0) return "МСК";
  const sign = difference > 0 ? "+" : "\u2212";
  const hours = Math.floor(Math.abs(difference) / 60);
  const minutes = Math.abs(difference) % 60;
  const rest = minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`;
  return `МСК${sign}${hours}${rest}`;
}

/** ICU ends a ru-RU date with a year in «г.»; no surface of the storefronts prints it. */
function withoutYearMark(text: string): string {
  return text.replace(/\s*г\.$/u, "");
}

export function formatEventTime(input: EventTimeInput): EventTime {
  const timeZone = shownTimeZoneOf(input, input.viewerZone);
  const instant =
    input.startsAt instanceof Date ? input.startsAt : new Date(input.startsAt);
  const f = formatsFor(timeZone);
  const monthLabel = withoutYearMark(f.monthLabel.format(instant));
  const dateWithYear = f.dateWithYear.format(instant);
  const fullDate = withoutYearMark(dateWithYear);
  const weekday = f.weekday.format(instant);
  const groupDay = f.dayKey.format(instant);
  return {
    date: f.date.format(instant),
    fullDate,
    dayLabel: `${fullDate}, ${weekday}`,
    dateWithYear,
    time: f.time.format(instant),
    weekday,
    // Some ICU builds emit the ru-RU short weekday with a trailing period.
    weekdayShort: f.weekdayShort.format(instant).replace(/\.$/u, ""),
    monthLabel: monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1),
    zoneLabel: zoneLabelOf(timeZone, instant),
    groupDay,
    groupMonth: groupDay.slice(0, 7),
  };
}

const MINUTE_MS = 60_000;
/** An evening meeting that ends after midnight stays a one-day event. */
const ONE_DAY_MAX_MINUTES = 12 * 60;

/**
 * 004 EARS-22 — the number of days an event is over, by the clock of its city: 1
 * unless it is in person, longer than 12 hours, and its last minute falls on a
 * later date than its start. An end at exactly 00:00 adds no day.
 */
export function eventDayCount(
  event: { startsAt: string | Date; durationMin: number } & EventZoneFacts,
): number {
  if (
    event.participationFormat !== "offline" ||
    event.durationMin <= ONE_DAY_MAX_MINUTES
  ) {
    return 1;
  }
  const { dayKey } = formatsFor(shownTimeZoneOf(event, MOSCOW_TIME_ZONE));
  const start = new Date(event.startsAt);
  const lastMinute = new Date(
    start.getTime() + (event.durationMin - 1) * MINUTE_MS,
  );
  const days =
    Date.parse(dayKey.format(lastMinute)) - Date.parse(dayKey.format(start));
  return Math.round(days / (24 * 60 * MINUTE_MS)) + 1;
}

/** The fields that decide the order of two events inside one shown day. */
export type EventDayOrderFacts = EventZoneFacts & {
  id: string;
  startsAt: string;
  /** The event's lifecycle state; `live` comes first. */
  state: string;
};

type EventComparator = (a: EventDayOrderFacts, b: EventDayOrderFacts) => number;

/**
 * 004 EARS-12 «Order inside a day» — for the events of ONE day: live events
 * first, then the others by the time they SHOW, equal times by the instant and
 * then by the id. The SQL twin is `apps/api/src/events/event-shown-time.ts`.
 */
export function compareEventsInDay(viewerZone: string): EventComparator {
  return (a, b) =>
    Number(b.state === "live") - Number(a.state === "live") ||
    compareText(shownOf(a, viewerZone).time, shownOf(b, viewerZone).time) ||
    Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
    compareText(a.id, b.id);
}

/** The order of a list over many days: the shown days in calendar order, each by {@link compareEventsInDay}. */
export function compareEventsAsShown(viewerZone: string): EventComparator {
  const inDay = compareEventsInDay(viewerZone);
  return (a, b) =>
    compareText(
      shownOf(a, viewerZone).groupDay,
      shownOf(b, viewerZone).groupDay,
    ) || inDay(a, b);
}

function shownOf(event: EventDayOrderFacts, viewerZone: string): EventTime {
  return formatEventTime({
    startsAt: event.startsAt,
    participationFormat: event.participationFormat,
    venueTimeZone: event.venueTimeZone,
    viewerZone,
  });
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
