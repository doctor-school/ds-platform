import type pg from "pg";

import type { HoldReason, PeopleRule } from "./people-level.js";

/** Two `users` rows that may be one person; `a < b`. */
export interface PairToQueue {
  readonly a: string;
  readonly b: string;
  readonly rule: PeopleRule;
  readonly confidence: number;
  readonly held: HoldReason;
}

/**
 * Put person pairs in the register (`merge_candidates`, status `queued`,
 * `run` as `first_seen_run`). A pair that is there already, whatever was
 * decided on it, stays as it is. Returns the number of new rows.
 */
export async function queuePersonPairs(
  db: Pick<pg.ClientBase, "query">,
  pairs: readonly PairToQueue[],
  run: string,
): Promise<number> {
  if (pairs.length === 0) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO merge_candidates
       (entity, left_id, right_id, rule, confidence, hold_reason, first_seen_run)
     SELECT 'person', q.a, q.b, q.rule, q.confidence, q.held, $6
       FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::numeric[], $5::text[])
         AS q(a, b, rule, confidence, held)
     ON CONFLICT (entity, left_id, right_id) DO NOTHING`,
    [
      pairs.map((p) => p.a),
      pairs.map((p) => p.b),
      pairs.map((p) => p.rule),
      pairs.map((p) => p.confidence.toFixed(3)),
      pairs.map((p) => p.held),
      run,
    ],
  );
  return rowCount ?? 0;
}
