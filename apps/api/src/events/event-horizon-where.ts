import { and, eq, gte, lt, or, type SQL } from "drizzle-orm";
import { events } from "@ds/db";
import { airWindowStart } from "./still-to-come.js";

/**
 * The start-instant clause of a listing range — the ONE translation of a
 * horizon range ({@link import("./event-horizon.js").EventHorizonReach}) into
 * SQL, shared by the Academy listing and the doctor feed so the two reads of
 * the one horizon codec cannot disagree about which эфиры a range holds.
 *
 * Half-open `[fromInstant, toInstant)` on `starts_at`; a `null` bound is open.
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
    bounds.push(gte(events.startsAt, range.fromInstant));
  }
  if (range.toInstant !== null) {
    bounds.push(lt(events.startsAt, range.toInstant));
  }
  if (!range.running || range.fromInstant === null || now === null) {
    return bounds;
  }
  const current = or(
    eq(events.state, "live"),
    and(
      eq(events.state, "published"),
      gte(events.startsAt, airWindowStart(now)),
    ),
  );
  return [
    or(and(...bounds), and(current, lt(events.startsAt, range.fromInstant)))!,
  ];
}
