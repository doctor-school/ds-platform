import { and, eq, gte, or, type SQL } from "drizzle-orm";
import { events } from "@ds/db";
import { shownBefore, shownFrom } from "./event-shown-time.js";
import { airWindowStart } from "./still-to-come.js";

/**
 * The start-instant clause of a listing range — the ONE translation of a
 * horizon range ({@link import("./event-horizon.js").EventHorizonReach}) into
 * SQL, shared by the Academy listing and the doctor feed so the two reads of
 * the one horizon codec cannot disagree about which эфиры a range holds.
 *
 * Half-open `[fromInstant, toInstant)` on the time an event SHOWS
 * ({@link shownBefore}, 004 EARS-12): an in-person event belongs to a day by the
 * date of its city. A `null` bound is open.
 * A `running` range (it holds today) also holds the эфиры of before
 * `fromInstant` that are current at `now`: every `live` one (004 EARS-9, #3639)
 * and a `published` one inside its air window (004 EARS-7, #4557), which the
 * upcoming count holds too. Only the EARLIER ones are added: a row starting
 * inside or past the range is placed by its start like any other, so a range
 * and the reach beyond its moving edge never both hold one эфир. `now` is
 * `null` on a read that is not «Будущие», whose range is never `running`.
 */
export function eventStartsInRange(
  range: {
    fromInstant: Date | null;
    toInstant: Date | null;
    running: boolean;
  },
  now: Date | null,
): SQL[] {
  const bounds: SQL[] = [];
  if (range.fromInstant !== null) {
    bounds.push(shownFrom(range.fromInstant));
  }
  if (range.toInstant !== null) {
    bounds.push(shownBefore(range.toInstant));
  }
  if (!range.running || range.fromInstant === null || now === null) {
    return bounds;
  }
  const current = or(
    eq(events.state, "live"),
    // An event cancelled in a city west of Moscow can show yesterday's date
    // before its start; the state set of the read admits it until that start.
    eq(events.state, "cancelled"),
    and(
      eq(events.state, "published"),
      gte(events.startsAt, airWindowStart(now)),
    ),
  );
  return [
    or(and(...bounds), and(current, shownBefore(range.fromInstant)))!,
  ];
}
