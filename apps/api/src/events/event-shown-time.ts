import { events } from "@ds/db";
import { MOSCOW_TIME_ZONE } from "@ds/schemas";
import { and, asc, desc, gte, lt, type SQL, sql } from "drizzle-orm";

/**
 * 004 EARS-12 (#2547) — the ONE SQL answer to «which day and time does this
 * event show» (004-design §6.2). An in-person event shows the wall clock of its
 * city, or Moscow's when it stores none; for the other formats the server knows
 * no viewer, so it reads them in Moscow time and the client groups them again
 * after hydration. The formatter's twin rule is `shownTimeZoneOf` (`@ds/schemas`).
 *
 * {@link shownStartsAt} carries that wall clock as an instant: the moment at
 * which a MOSCOW clock reads what the event shows. Every read already counts its
 * days, months and horizon bounds by Moscow midnights, so comparing them with
 * this value places an event on the day it shows, with no second set of bounds.
 * It is for comparing and grouping only and is never sent to a client.
 */
export const shownStartsAt: SQL<Date> = sql`CASE
  WHEN ${events.participationFormat} = 'offline' AND ${events.venueTimeZone} IS NOT NULL
  THEN (${events.startsAt} AT TIME ZONE ${events.venueTimeZone}) AT TIME ZONE ${sql.raw(`'${MOSCOW_TIME_ZONE}'`)}
  ELSE ${events.startsAt}
END`.mapWith(events.startsAt);

/** The shown day: an instant's Moscow calendar date, read off the shown time. */
const shownDay = sql`(${shownStartsAt} AT TIME ZONE ${sql.raw(`'${MOSCOW_TIME_ZONE}'`)})::date`;

/**
 * The order of a list grouped by day (004 EARS-12 «Order inside a day»): the
 * shown day, live events first, then the shown time, then the instant and the
 * id, so a page of the feed ends at the same place on every read. `desc` is its
 * exact reverse.
 */
export function shownOrder(direction: "asc" | "desc"): SQL[] {
  const by = direction === "asc" ? asc : desc;
  return [
    by(shownDay),
    by(sql`${events.state} <> 'live'`),
    by(shownStartsAt),
    by(events.startsAt),
    by(events.id),
  ];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** `shown time >= bound`; the plain bound beside it lets the index on `starts_at` serve the read. */
export function shownFrom(bound: Date): SQL {
  return and(
    gte(shownStartsAt, bound),
    // The two values differ by the zone alone, always by less than a day.
    gte(events.startsAt, new Date(bound.getTime() - DAY_MS)),
  )!;
}

/** `shown time < bound`, with the same index-friendly widening. */
export function shownBefore(bound: Date): SQL {
  return and(
    lt(shownStartsAt, bound),
    lt(events.startsAt, new Date(bound.getTime() + DAY_MS)),
  )!;
}
