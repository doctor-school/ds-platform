import { instantToMskDay, mskDayStartInstant } from "@ds/schemas";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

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
 * 044 EARS-34 — the Moscow calendar days an event is held on, ascending ISO
 * `YYYY-MM-DD` dates: from the day it starts through the day of its last
 * instant. The end itself is outside the event, so an event that ends exactly
 * at 00:00 Moscow does not get the day that begins then.
 */
export function eventMoscowDays(startsAt: Date, durationMin: number): string[] {
  const lastInstant = startsAt.getTime() + durationMin * MINUTE_MS - 1;
  const days: string[] = [];
  let dayStart = mskDayStartInstant(instantToMskDay(startsAt)).getTime();
  // Moscow keeps no seasonal time: every day is exactly 24 hours.
  do {
    days.push(instantToMskDay(new Date(dayStart)));
    dayStart += DAY_MS;
  } while (dayStart <= lastInstant);
  return days;
}
