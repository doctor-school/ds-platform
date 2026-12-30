import { MOSCOW_TIME_ZONE, formatEventTime } from "@ds/schemas";

/**
 * Canonical Moscow-time handling for the admin surface (007 EARS-10, design §3).
 * Registrations, submissions, journal entries and the like are read in
 * `Europe/Moscow`; the start of an event goes through `lib/event-time.ts`, which
 * knows the zone of an in-person event. The read side is the one event-time formatter
 * (`formatEventTime`, `@ds/schemas`) pinned to Moscow; the output is identical
 * regardless of the browser's locale/TZ (a Playwright `timezoneId` override
 * asserts no drift). The visible «МСК» label is copy — it lives in the message
 * catalog, not here.
 */
/** Full absolute label — `17 июля 2026 г., 19:00` — of an instant that belongs to no city. */
export function formatMskDateTime(isoInstant: string): string {
  const { dateWithYear, time } = formatEventTime({
    startsAt: isoInstant,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return `${dateWithYear}, ${time}`;
}
