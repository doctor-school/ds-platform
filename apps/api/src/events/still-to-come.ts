import { events } from "@ds/db";
import { UPCOMING_BROADCAST_STATES } from "@ds/schemas";
import { gte, type SQL } from "drizzle-orm";
import { listedStateWhere } from "./listed-cancelled.js";

/**
 * The upcoming-listing air window (004 EARS-7). An event that can air is
 * "currently airing or still to come" when `starts_at ≥ now − AIR_WINDOW_MS` —
 * the grace behind the event's start that keeps a `live` broadcast (whose start
 * instant is already in the past) on the listing until it is transitioned to
 * `ended` by feature 007. A fixed constant, not the per-event duration: the
 * design filters on `starts_at ≥ now() − airWindow` (design §4), and the
 * lifecycle state (not the clock) is what removes an event when it ends. Six
 * hours generously bounds the longest realistic broadcast so a genuinely
 * current live event never falls off before 007 ends it, while a long-past
 * not-yet-ended event still ages out.
 *
 * The grace is for an event that can be live only: an event cancelled from
 * `published` never airs, so «Будущие» keeps it only while its start is in the
 * future (004 EARS-21, #4636) — {@link stillToComeWhere}.
 */
export const AIR_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * The ONE «still to come» predicate of the Academy «Будущие» read at `now`
 * (004 EARS-7 + EARS-21): a `published`/`live` event at or after the air-window
 * cutoff (`now − {@link AIR_WINDOW_MS}`), and an event cancelled from
 * `published` at or after `now` itself — it leaves «Будущие», and every count
 * that shares this predicate, at its start.
 */
export function stillToComeWhere(now: Date): SQL[] {
  return [
    listedStateWhere(UPCOMING_BROADCAST_STATES, now),
    gte(events.startsAt, new Date(now.getTime() - AIR_WINDOW_MS)),
  ];
}
