import {
  addDoctorEventsFeedDays,
  type EventZoneFacts,
  formatEventTime,
  MOSCOW_TIME_ZONE,
} from "@ds/schemas";

const MINUTE_MS = 60 * 1000;

/**
 * 044 EARS-34 — of the given days, those the event no longer has (it was moved
 * after they were marked), ascending.
 */
export function formerDays(
  days: Iterable<string>,
  eventDays: readonly string[],
): string[] {
  return [...days].filter((day) => !eventDays.includes(day)).sort();
}

/**
 * 044 EARS-34 — the calendar days an event is held on, ascending ISO
 * `YYYY-MM-DD` dates: from the day it starts through the day of its last
 * instant. The end itself is outside the event, so an event that ends exactly
 * at 00:00 does not get the day that begins then.
 *
 * The days are those of the zone the event is held in (amendment 2026-12-29):
 * the city of an in-person event, Moscow for one without a city and for every
 * other format. They are walked as dates and not as steps of 24 hours, because
 * a zone abroad has days of 23 and 25 hours.
 */
export function eventCalendarDays(
  event: { startsAt: Date; durationMin: number } & EventZoneFacts,
): string[] {
  const dayOf = (instant: Date) =>
    formatEventTime({
      startsAt: instant,
      participationFormat: event.participationFormat,
      venueTimeZone: event.venueTimeZone,
      viewerZone: MOSCOW_TIME_ZONE,
    }).groupDay;
  const lastDay = dayOf(
    new Date(event.startsAt.getTime() + event.durationMin * MINUTE_MS - 1),
  );
  const days = [dayOf(event.startsAt)];
  while (days.at(-1)! < lastDay) {
    days.push(addDoctorEventsFeedDays(days.at(-1)!, 1));
  }
  return days;
}
