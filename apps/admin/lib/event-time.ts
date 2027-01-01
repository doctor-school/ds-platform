import {
  EVENT_LENGTH_MAX_MINUTES,
  type EventAdminDetail,
  type EventParticipationFormat,
  type EventZoneFacts,
  formatEventTime,
  instantToWallClock,
  minutesToTypedEnd,
  MOSCOW_TIME_ZONE,
  shownTimeZoneOf,
  wallClockOfEnd,
  wallClockToInstant,
  zoneLabelOf,
} from "@ds/schemas";
import { formatMskDateTime } from "@/lib/msk";

/** The start of an event as the admin reads print it (007 EARS-10, EARS-26). */
export type AdminEventTime = { startsAt: string } & EventZoneFacts;

/**
 * «23 апреля 2027 г., 10:00 МСК+7»: an in-person event in the time of its city,
 * any other one in МСК, whatever the clock of the operator's browser.
 */
export function formatAdminEventTime(event: AdminEventTime): string {
  const { dateWithYear, time, zoneLabel } = formatEventTime({
    startsAt: event.startsAt,
    participationFormat: event.participationFormat,
    venueTimeZone: event.venueTimeZone,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return `${dateWithYear}, ${time} ${zoneLabel}`;
}

/** What the form holds of the time and of what decides how it is read. */
export interface TypedStart {
  startsAt: string;
  /**
   * The format the time is typed by: `""` before one is chosen and for an
   * архивный эфир, whose time is МСК in every format (014 EARS-24).
   */
  participationFormat: EventParticipationFormat | "";
  venueTimeZone: string;
}

/** The start with the end typed beside it in person (007 EARS-27). */
export interface TypedTime extends TypedStart {
  endsAt: string;
}

/** What the form compares the typed time with. */
export type StoredEventTime = Pick<
  EventAdminDetail,
  | "startsAt"
  | "durationMin"
  | "participationFormat"
  | "venueTimeZone"
  | "origin"
>;

/** The format and the zone the form reads a stored event by. */
export function typedAs(
  event: Omit<StoredEventTime, "startsAt" | "durationMin">,
): Pick<TypedStart, "participationFormat" | "venueTimeZone"> {
  return {
    participationFormat:
      event.origin === "legacy" ? "" : event.participationFormat,
    venueTimeZone: event.venueTimeZone ?? "",
  };
}

/** The zone the start is typed in: the city's in person, МСК otherwise. */
export function typingZone(
  fields: Pick<TypedStart, "participationFormat" | "venueTimeZone">,
): string {
  return shownTimeZoneOf(
    {
      participationFormat: fields.participationFormat || "online",
      venueTimeZone: fields.venueTimeZone || null,
    },
    MOSCOW_TIME_ZONE,
  );
}

/** The stored start as the wall-clock value (`YYYY-MM-DDTHH:mm`) of the zone it is typed in. */
export function startFieldValue(
  event: Omit<StoredEventTime, "durationMin">,
): string {
  return instantToWallClock(
    new Date(event.startsAt),
    typingZone(typedAs(event)),
  );
}

/** The end of a stored event in the same clock. */
export function endFieldValue(event: StoredEventTime): string {
  return wallClockOfEnd(
    new Date(event.startsAt),
    event.durationMin,
    typingZone(typedAs(event)),
  );
}

/** The instant the typed start names; `null` while it names none. */
export function typedInstant(fields: TypedStart): Date | null {
  return wallClockToInstant(fields.startsAt.slice(0, 16), typingZone(fields));
}

/**
 * The moment the form's start stands for. The stored one while neither the hours
 * nor the zone changed: the wall clock has no seconds and names only the first of
 * two repeated hours. The server reads a save the same way.
 */
export function startMoment(
  fields: TypedStart,
  stored: Omit<StoredEventTime, "durationMin"> | undefined,
): Date | null {
  return stored &&
    fields.startsAt.slice(0, 16) === startFieldValue(stored) &&
    typingZone(fields) === typingZone(typedAs(stored))
    ? new Date(stored.startsAt)
    : typedInstant(fields);
}

/** Why a typed end is refused at its field (007 EARS-27). */
export type EndRefusal = "order" | "tooLong" | "skipped";

/**
 * The length the typed end gives, or why it gives none; `null` while the start
 * names no moment or the end is empty.
 */
export function typedLength(
  fields: TypedTime,
  stored: StoredEventTime | undefined,
): number | EndRefusal | null {
  const start = startMoment(fields, stored);
  if (!start || !fields.endsAt) return null;
  const minutes = minutesToTypedEnd(
    start,
    fields.endsAt.slice(0, 16),
    typingZone(fields),
    stored?.durationMin ?? null,
  );
  if (minutes === null) return "skipped";
  if (minutes <= 0) return "order";
  return minutes > EVENT_LENGTH_MAX_MINUTES.offline &&
    minutes !== stored?.durationMin
    ? "tooLong"
    : minutes;
}

/**
 * The start of a hybrid event by the clock of its city, for the line «В городе
 * проведения: …» under the start in МСК; `null` where the two clocks agree.
 */
export function cityTimeOf(fields: TypedStart): string | null {
  const { participationFormat, venueTimeZone } = fields;
  if (participationFormat !== "hybrid" || !venueTimeZone) return null;
  const instant = typedInstant(fields);
  if (
    !instant ||
    zoneLabelOf(venueTimeZone, instant) ===
      zoneLabelOf(MOSCOW_TIME_ZONE, instant)
  ) {
    return null;
  }
  return formatAdminEventTime({
    startsAt: instant.toISOString(),
    participationFormat: "offline",
    venueTimeZone,
  });
}

/**
 * The same moment by Moscow time, for the line «По Москве: …» under the start;
 * `null` where the clock of the city and Moscow's agree.
 */
export function moscowTimeOf(fields: TypedStart): string | null {
  const instant = typedInstant(fields);
  if (!instant) return null;
  const moscow = instantToWallClock(instant, MOSCOW_TIME_ZONE);
  if (moscow === fields.startsAt.slice(0, 16)) return null;
  return formatMskDateTime(instant.toISOString());
}
