import type pg from "pg";

/** The entity of a pair: which table its two ids point into (`users` or `experts`). */
export type PairEntity = "person" | "expert";

/** Two rows of one entity that may be one; `a < b`. */
export interface PairToQueue {
  readonly a: string;
  readonly b: string;
  readonly rule: string;
  readonly confidence: number;
  readonly held: string;
}

/**
 * Put the pairs of one entity in the register (`merge_candidates`, status `queued`,
 * `run` as `first_seen_run`). A pair that is there already, whatever was
 * decided on it, stays as it is. Returns the number of new rows.
 */
export async function queuePairs(
  db: Pick<pg.ClientBase, "query">,
  entity: PairEntity,
  pairs: readonly PairToQueue[],
  run: string,
): Promise<number> {
  if (pairs.length === 0) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO merge_candidates
       (entity, left_id, right_id, rule, confidence, hold_reason, first_seen_run)
     SELECT $7::merge_log_entity, q.a, q.b, q.rule, q.confidence, q.held, $6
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
      entity,
    ],
  );
  return rowCount ?? 0;
}
