import {
  type EventParticipationFormat,
  type EventZoneFacts,
  formatEventTime,
  instantToWallClock,
  MOSCOW_TIME_ZONE,
  shownTimeZoneOf,
  wallClockToInstant,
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
  participationFormat: EventParticipationFormat | "";
  venueTimeZone: string;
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

/** The stored start as the `datetime-local` value of its own zone. */
export function startFieldValue(event: AdminEventTime): string {
  return instantToWallClock(
    new Date(event.startsAt),
    shownTimeZoneOf(event, MOSCOW_TIME_ZONE),
  );
}

/** The instant the typed start names; `null` while it names none. */
export function typedInstant(fields: TypedStart): Date | null {
  return wallClockToInstant(fields.startsAt.slice(0, 16), typingZone(fields));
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
