import { timeZoneOffsetMinutes } from "./event-time.js";

/**
 * The wall clock of a zone and the instant it names (007-design «Amendment —
 * 2026-12-29» → Commands). An operator types the time on the wall of the hall;
 * the server turns it into the one stored instant with this module and nothing
 * else, so no browser rule decides an instant. The admin form uses it for the
 * line «По Москве: …» and for filling the field.
 */

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The instant a wall-clock value `YYYY-MM-DDTHH:mm` names in `timeZone`.
 *
 * - A time that occurs twice (the clocks go back) is the FIRST of the two.
 * - A time the zone skips (the clocks go forward), and a date that is not on the
 *   calendar, name no instant: `null`.
 */
export function wallClockToInstant(
  local: string,
  timeZone: string,
): Date | null {
  const match = WALL_CLOCK.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // The offset of the day before and of the day after: around a change of the
  // clocks they differ, and one of them (or both, in a repeated hour) fits.
  const candidates = [asUtc - DAY_MS, asUtc + DAY_MS]
    .map(
      (probe) =>
        asUtc - timeZoneOffsetMinutes(timeZone, new Date(probe)) * 60_000,
    )
    .filter(
      (instant) => instantToWallClock(new Date(instant), timeZone) === local,
    );
  return candidates.length === 0 ? null : new Date(Math.min(...candidates));
}

/** The wall-clock value `YYYY-MM-DDTHH:mm` of an instant in `timeZone`. */
export function instantToWallClock(instant: Date, timeZone: string): string {
  const shifted =
    instant.getTime() + timeZoneOffsetMinutes(timeZone, instant) * 60_000;
  return new Date(shifted).toISOString().slice(0, 16);
}

/** The wall-clock value of the end: `minutes` after `start`, by the clock of `timeZone`. */
export function wallClockOfEnd(
  start: Date,
  minutes: number,
  timeZone: string,
): string {
  return instantToWallClock(
    new Date(start.getTime() + minutes * 60_000),
    timeZone,
  );
}

/**
 * The length in minutes a typed end gives an event (007 EARS-27): the end itself
 * is never stored. `null` when the end names no moment; zero or less when it is
 * not later than the start.
 *
 * `storedMinutes`, the length the event already has, wins while the end it gives
 * reads the same on the wall: the clock names only the first of two repeated
 * hours, and an end nobody changed must not change the length.
 */
export function minutesToTypedEnd(
  start: Date,
  endLocal: string,
  timeZone: string,
  storedMinutes: number | null,
): number | null {
  if (
    storedMinutes !== null &&
    wallClockOfEnd(start, storedMinutes, timeZone) === endLocal
  ) {
    return storedMinutes;
  }
  const end = wallClockToInstant(endLocal, timeZone);
  // The start may carry seconds the wall clock does not show.
  return (
    end &&
    Math.floor(end.getTime() / 60_000) - Math.floor(start.getTime() / 60_000)
  );
}

/**
 * Whether `value` is an IANA zone name (007-design «Commands»): the runtime
 * resolves it, and it is not an offset. `Intl.supportedValuesOf("timeZone")` is
 * not the check, because it lists one spelling of each zone. An offset such as
 * «+05:00» is refused because Postgres reads its sign the other way round.
 */
export function isTimeZoneName(value: string): boolean {
  if (!/^[A-Za-z]/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
