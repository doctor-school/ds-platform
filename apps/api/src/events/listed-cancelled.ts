import { events } from "@ds/db";
import { and, eq, gte, inArray, or, type SQL } from "drizzle-orm";

/**
 * 004 EARS-21 (#4435) — the ONE selection of a cancelled event that keeps its
 * listing slot: cancelled from `published` (it was announced; its link and its
 * slot circulate). One cancelled from `draft` was never announced and stays on
 * no public read (EARS-20). 004-design «Amendment — 2026-12-01» → «Reads».
 * The same selection keeps a page sub-read (speakers, 004 EARS-20) answering
 * for a cancelled page; its in-memory twin is `isPublicCancelled` of
 * `@ds/schemas`.
 *
 * The state constants of `@ds/schemas` are deliberately NOT widened: a bare
 * `cancelled` would admit the draft-cancelled event too.
 */
export const LISTED_CANCELLED: SQL = and(
  eq(events.state, "cancelled"),
  eq(events.cancelledFrom, "published"),
)!;

/**
 * The state clause of a date-ordered public list: `state IN (states)`, plus
 * {@link LISTED_CANCELLED} exactly when the set is a schedule set — one that
 * holds `published` (the «Будущие» set, the month set). A set without
 * `published` is a tense the cancelled event never belongs to: «Идёт сейчас»
 * (`live` — it never airs) and «Прошедшие» (`ended`/`in_archive` — it did not
 * take place).
 *
 * `startsFrom` is set by a «Будущие» read: there the cancelled event keeps its
 * slot only while its start is in the future (004 EARS-21, #4636), so it is
 * admitted at or after that instant only — the air-window grace of a live
 * эфир is not its own. A month read passes none: the month keeps the cancelled
 * event on its day, past or future.
 */
export function listedStateWhere(
  states: readonly string[],
  startsFrom: Date | null = null,
): SQL {
  const inStates = inArray(events.state, [
    ...states,
  ] as (typeof events.state.enumValues)[number][]);
  if (!states.includes("published")) return inStates;
  const cancelled =
    startsFrom === null
      ? LISTED_CANCELLED
      : and(LISTED_CANCELLED, gte(events.startsAt, startsFrom))!;
  return or(inStates, cancelled)!;
}
