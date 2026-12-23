import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { queuePairs } from "./merge-candidates.js";
import {
  matchCounts,
  matchPeople,
  type MigrationSourceSystem,
  type PeopleMatchCounts,
  type PeopleRule,
  type PersonCandidate,
  type PersonPair,
  type RowPair,
  type UndoneMerge,
} from "./people-level.js";

/**
 * #4604 ADR-0016 design §2.20 «Merge log» + «The cleansing step», people
 * level — the writes: merge two person rows (`merge`), undo a merge (`undo`),
 * find the live row a source record became (`resolvePerson`), and run the
 * matcher's auto groups (`applyAutoMerges`), which records every held pair in
 * the merge-candidate register (`merge_candidates`); a reviewer or support
 * decides a registered pair (`confirmCandidate` / `rejectCandidate`). Each
 * merge, undo and decision is one transaction. The crosswalk is never
 * re-pointed: it keeps the row the source record became, and the resolver
 * follows the active merges.
 */

/** Who merges or undoes: a migration run, or the reviewer who confirmed it. */
export type MergeActor = { readonly run: string } | { readonly userId: string };

export const MERGE_REFUSAL_REASONS = [
  "same-row",
  "missing",
  "merged-retired",
  "survivor-retired",
  "has-dependents",
] as const;
export type MergeRefusalReason = (typeof MERGE_REFUSAL_REASONS)[number];
export type UndoRefusalReason = "missing" | "already-undone" | "merged-active";

export type MergeCandidateRefusalReason = "missing" | "decided" | "not-a-side";

/** A register decision that was refused; nothing was written. */
export class MergeCandidateRefusal extends Error {
  override readonly name = "MergeCandidateRefusal";
  constructor(readonly reason: MergeCandidateRefusalReason) {
    super(reason);
  }
}

/** A merge or an undo that was refused; nothing was written. */
export class PersonMergeRefusal extends Error {
  override readonly name = "PersonMergeRefusal";
  constructor(
    readonly reason: MergeRefusalReason | UndoRefusalReason,
    detail?: string,
  ) {
    super(detail === undefined ? reason : `${reason}: ${detail}`);
  }
}

/** A `migration_crosswalk` source key. */
export interface PersonSourceKey {
  readonly sourceSystem: MigrationSourceSystem;
  readonly sourceEntity: string;
  readonly sourceId: string;
}

export interface PersonMergeInput {
  readonly survivorId: string;
  readonly mergedId: string;
  readonly rule: PeopleRule;
  /** In [0, 1]. */
  readonly confidence: number;
  readonly actor: MergeActor;
}

/** The people section of the cleansing report — counts only, no personal value. */
export interface PeopleLevelReport extends PeopleMatchCounts {
  readonly merges: {
    /** `merge_log` rows this run wrote. */
    readonly written: number;
    /** Auto merges already active (the same survivor and merged row): not written again. */
    readonly unchanged: number;
    /** Merges this run refused, per reason. */
    readonly refused: Readonly<Record<MergeRefusalReason, number>>;
    /** Person merges undone so far (`merge_log.undone_at` set). */
    readonly undone: number;
  };
  readonly register: {
    /** `merge_candidates` rows this run wrote (pairs queued for the first time). */
    readonly written: number;
    /** Rejected register pairs among the candidates: neither queued nor merged. */
    readonly rejected: number;
  };
}

type Client = pg.PoolClient;

/** A column holding person ids: `from` is a SQL relation name (regclass text or quoted). */
interface PersonReference {
  readonly from: string;
  readonly column: string;
  readonly where: string | null;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const actorColumns = (a: MergeActor): [string | null, string | null] =>
  "userId" in a ? [a.userId, null] : [null, a.run];

/** A column that holds a person's `users.id` with no foreign key. */
export interface PersonReferenceWithoutFk {
  readonly table: string;
  readonly column: string;
  /** The rows of the column that are person references, when not all are. */
  readonly where?: string;
}

/**
 * The person references the foreign-key introspection cannot see, checked by
 * a merge like every foreign key to `users.id`. `people-merge.spec.ts` scans
 * the Drizzle schema and fails on a uuid `*person_id` / `*user_id` /
 * `subject_id` column with no foreign key that is in neither this list nor
 * `NOT_PERSON_REFERENCES`.
 */
export const PERSON_REFERENCES_WITHOUT_FK: readonly PersonReferenceWithoutFk[] =
  [
    // Polymorphic subject (person = `users.id`), so no FK (points-ledger.ts).
    {
      table: "points_accounts",
      column: "subject_id",
      where: "subject_kind = 'person'",
    },
    { table: "points_facts", column: "person_id" },
  ];

/** uuid columns the scan matches by name that hold no person reference, with the reason. */
export const NOT_PERSON_REFERENCES: readonly {
  readonly table: string;
  readonly column: string;
  readonly reason: string;
}[] = [];

/**
 * Tables whose rows stay on the retired account and never block a merge: a
 * history nobody re-points, read for a person through the merge log. Almost
 * every account has `message_log` rows (any code sent to it writes one).
 *
 * `applications` is not here (#4613): a request holds personal data and the
 * erasure of a person finds it by the account, so on a retired account it would
 * outlive that erasure. An account with a request is not merged.
 */
export const REFERENCES_THAT_STAY = ["message_log"] as const;

/**
 * Every column that references `users.id` through a foreign key, as
 * `table.column`; a partition counts as its table. $1 — the tables left out.
 */
const USER_REFERENCES = `
  SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(src, ref)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.src
    JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.ref
   WHERE c.contype = 'f'
     AND c.confrelid = 'users'::regclass
     AND r.attname = 'id'
     AND coalesce(pg_partition_root(c.conrelid), c.conrelid) <> ALL ($1::regclass[])
   ORDER BY 1, 2`;

@Injectable()
export class PeopleMerge {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  /**
   * Merge `mergedId` into `survivorId`: the merged row → `record_status =
   * 'retired'`, `deleted_at = now()` (nothing else on it changes, so an undo
   * restores it exactly); one `merge_log` row. Refuses with no write: the
   * same row, a missing side, a retired side, or a merged row that rows of
   * other tables reference, `REFERENCES_THAT_STAY` aside (dependents are
   * attached after the people transform merges, and the resolver routes them to
   * the survivor; the rows that stay remain on the merged row).
   * Returns the `merge_log` id.
   */
  async merge(input: PersonMergeInput): Promise<string> {
    return this.tx((client) => this.mergeIn(client, input, null));
  }

  /** `merge` inside the caller's transaction, the person references optionally already read (one read per run). */
  private async mergeIn(
    client: Client,
    input: PersonMergeInput,
    references: readonly PersonReference[] | null,
  ): Promise<string> {
    if (input.survivorId === input.mergedId)
      throw new PersonMergeRefusal("same-row");
    {
      const { rows } = await client.query<{
        id: string;
        record_status: string;
      }>(
        `SELECT id, record_status FROM users
          WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [[input.survivorId, input.mergedId]],
      );
      const status = new Map(rows.map((r) => [r.id, r.record_status]));
      if (!status.has(input.survivorId) || !status.has(input.mergedId))
        throw new PersonMergeRefusal("missing");
      if (status.get(input.mergedId) !== "active")
        throw new PersonMergeRefusal("merged-retired");
      if (status.get(input.survivorId) !== "active")
        throw new PersonMergeRefusal("survivor-retired");
      const dependents = await this.dependents(
        client,
        input.mergedId,
        references ?? (await this.references(client)),
      );
      if (dependents.length > 0)
        throw new PersonMergeRefusal("has-dependents", dependents.join(", "));

      await client.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [input.mergedId],
      );
      const [byUser, byRun] = actorColumns(input.actor);
      const { rows: log } = await client.query<{ id: string }>(
        `INSERT INTO merge_log
           (entity, survivor_id, merged_id, rule, confidence, merged_by_user_id, merged_by_run)
         VALUES ('person', $1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          input.survivorId,
          input.mergedId,
          input.rule,
          input.confidence.toFixed(3),
          byUser,
          byRun,
        ],
      );
      return log[0]!.id;
    }
  }

  /**
   * Undo a person merge by its `merge_log` id: the merged row → `active`,
   * `deleted_at` null; `undone_at` + the actor set. Refuses with no write: no
   * such person merge, an already undone one, or a merged row that is not
   * retired.
   */
  async undo(mergeLogId: string, actor: MergeActor): Promise<void> {
    await this.tx(async (client) => {
      const { rows } = await client.query<{
        merged_id: string;
        undone_at: Date | null;
      }>(
        `SELECT merged_id, undone_at FROM merge_log
          WHERE id = $1::uuid AND entity = 'person' FOR UPDATE`,
        [mergeLogId],
      );
      const log = rows[0];
      if (log === undefined) throw new PersonMergeRefusal("missing");
      if (log.undone_at !== null)
        throw new PersonMergeRefusal("already-undone");
      const restored = await client.query(
        `UPDATE users SET record_status = 'active', deleted_at = NULL
          WHERE id = $1 AND record_status = 'retired'`,
        [log.merged_id],
      );
      if (restored.rowCount !== 1)
        throw new PersonMergeRefusal("merged-active");
      const [byUser, byRun] = actorColumns(actor);
      await client.query(
        `UPDATE merge_log
            SET undone_at = now(), undone_by_user_id = $2, undone_by_run = $3
          WHERE id = $1`,
        [mergeLogId, byUser, byRun],
      );
    });
  }

  /**
   * The live person row a source record became: its crosswalk target,
   * followed through every active (not undone) person merge to the survivor.
   * Null when the crosswalk has no `users` row for the key.
   */
  async resolvePerson(key: PersonSourceKey): Promise<string | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      `WITH RECURSIVE chain (id, depth) AS (
         SELECT target_id, 0 FROM migration_crosswalk
          WHERE source_system = $1::migration_source_system
            AND source_entity = $2 AND source_id = $3
            AND target_table = 'users'
         UNION
         SELECT m.survivor_id, c.depth + 1
           FROM chain c
           JOIN merge_log m
             ON m.entity = 'person' AND m.merged_id = c.id AND m.undone_at IS NULL
          WHERE c.depth < 1000
       )
       SELECT id FROM chain ORDER BY depth DESC LIMIT 1`,
      [key.sourceSystem, key.sourceEntity, key.sourceId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Match the candidates and merge every auto group into its survivor (one
   * transaction per merge; a refused merge is counted and skipped). A pair
   * with an undone person merge (either direction) is never merged again — it
   * is queued `undone-merge`; a merge that is already active is counted
   * `unchanged`, not written again. A pair rejected in the register is neither
   * queued nor merged. Every queued pair is recorded in the register
   * (`merge_candidates`, status `queued`, this run as `first_seen_run`) unless
   * it is there already: a re-run over the same input writes nothing. Returns
   * the people report and the queued pairs.
   */
  async applyAutoMerges(
    candidates: readonly PersonCandidate[],
    options: { readonly run: string },
  ): Promise<{
    readonly report: PeopleLevelReport;
    readonly queued: readonly PersonPair[];
  }> {
    const { rows: logged } = await this.pool.query<{
      survivor_id: string;
      merged_id: string;
      rule: PeopleRule;
      confidence: number;
      undone: boolean;
    }>(
      `SELECT survivor_id, merged_id, rule, confidence::float8 AS confidence,
              undone_at IS NOT NULL AS undone
         FROM merge_log
        WHERE entity = 'person'
          AND survivor_id = ANY($1::uuid[]) AND merged_id = ANY($1::uuid[])`,
      [candidates.map((c) => c.id)],
    );
    const undoneMerges: UndoneMerge[] = logged
      .filter((r) => r.undone)
      .map((r) => ({
        survivorId: r.survivor_id,
        mergedId: r.merged_id,
        rule: r.rule,
        confidence: r.confidence,
      }));
    const active = new Set(
      logged
        .filter((r) => !r.undone)
        .map((r) => `${r.survivor_id}\u0000${r.merged_id}`),
    );
    const { rows: rejectedRows } = await this.pool.query<{
      left_id: string;
      right_id: string;
    }>(
      `SELECT left_id, right_id FROM merge_candidates
        WHERE entity = 'person' AND status = 'rejected'
          AND left_id = ANY($1::uuid[]) AND right_id = ANY($1::uuid[])`,
      [candidates.map((c) => c.id)],
    );
    const rejectedPairs: RowPair[] = rejectedRows.map((r) => ({
      a: r.left_id,
      b: r.right_id,
    }));
    const match = matchPeople(candidates, { undoneMerges, rejectedPairs });
    const refused = Object.fromEntries(
      MERGE_REFUSAL_REASONS.map((r) => [r, 0]),
    ) as Record<MergeRefusalReason, number>;
    let written = 0;
    let unchanged = 0;
    const references = await this.references(this.pool);
    for (const group of match.groups)
      for (const m of group.merges) {
        if (active.has(`${group.survivorId}\u0000${m.mergedId}`)) {
          unchanged++;
          continue;
        }
        try {
          await this.tx((client) =>
            this.mergeIn(
              client,
              {
                survivorId: group.survivorId,
                mergedId: m.mergedId,
                rule: m.rule,
                confidence: m.confidence,
                actor: { run: options.run },
              },
              references,
            ),
          );
          written++;
        } catch (err) {
          if (!(err instanceof PersonMergeRefusal)) throw err;
          refused[err.reason as MergeRefusalReason]++;
        }
      }
    const queued = match.pairs.filter((p) => p.decision === "queued");
    const registered = await queuePairs(
      this.pool,
      "person",
      queued.map((p) => ({ ...p, held: p.held! })),
      options.run,
    );
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM merge_log
        WHERE entity = 'person' AND undone_at IS NOT NULL`,
    );
    return {
      report: {
        ...matchCounts(candidates.length, match),
        merges: { written, unchanged, refused, undone: rows[0]!.n },
        register: {
          written: registered,
          rejected: rejectedPairs.length,
        },
      },
      queued,
    };
  }

  /**
   * Confirm a registered person pair: the two rows are one person. Merges
   * `survivorId`'s other side into it through `merge` (the pair's rule and
   * confidence, the decider as actor) and marks the row `confirmed` with its
   * `merge_log_id` — one transaction. Refuses with no write: no such pair
   * (`missing`), an already decided one (`decided`), a survivor that is not a
   * side of it (`not-a-side`), or a merge the merge log refuses
   * (`PersonMergeRefusal`). Returns the `merge_log` id.
   */
  async confirmCandidate(
    candidateId: string,
    actor: MergeActor,
    survivorId: string,
  ): Promise<string> {
    return this.tx(async (client) => {
      const row = await this.queuedCandidate(client, candidateId);
      if (survivorId !== row.left_id && survivorId !== row.right_id)
        throw new MergeCandidateRefusal("not-a-side");
      const logId = await this.mergeIn(
        client,
        {
          survivorId,
          mergedId: survivorId === row.left_id ? row.right_id : row.left_id,
          rule: row.rule as PeopleRule,
          confidence: Number(row.confidence),
          actor,
        },
        null,
      );
      await this.decide(client, candidateId, "confirmed", actor, logId);
      return logId;
    });
  }

  /**
   * Reject a registered person pair: two people. The row → `rejected` with the
   * decider; no later run queues or merges the pair again. Refuses with no
   * write: `missing`, `decided`.
   */
  async rejectCandidate(candidateId: string, actor: MergeActor): Promise<void> {
    await this.tx(async (client) => {
      await this.queuedCandidate(client, candidateId);
      await this.decide(client, candidateId, "rejected", actor, null);
    });
  }

  /** The queued person row of the register, locked; refuses a missing or decided one. */
  private async queuedCandidate(client: Client, candidateId: string) {
    const { rows } = await client.query<{
      left_id: string;
      right_id: string;
      rule: string;
      confidence: string;
      status: string;
    }>(
      `SELECT left_id, right_id, rule, confidence::text AS confidence, status
         FROM merge_candidates
        WHERE id = $1::uuid AND entity = 'person' FOR UPDATE`,
      [candidateId],
    );
    const row = rows[0];
    if (row === undefined) throw new MergeCandidateRefusal("missing");
    if (row.status !== "queued") throw new MergeCandidateRefusal("decided");
    return row;
  }

  private async decide(
    client: Client,
    candidateId: string,
    status: "confirmed" | "rejected",
    actor: MergeActor,
    mergeLogId: string | null,
  ): Promise<void> {
    const [byUser, byRun] = actorColumns(actor);
    await client.query(
      `UPDATE merge_candidates
          SET status = $2, decided_at = now(), decided_by_user_id = $3,
              decided_by_run = $4, merge_log_id = $5
        WHERE id = $1`,
      [candidateId, status, byUser, byRun, mergeLogId],
    );
  }

  /** Every person reference that blocks a merge: the foreign keys to `users.id`, `REFERENCES_THAT_STAY` aside, then the hand list. */
  private async references(db: Client | pg.Pool): Promise<PersonReference[]> {
    const { rows } = await db.query<{ tbl: string; col: string }>(
      USER_REFERENCES,
      [REFERENCES_THAT_STAY],
    );
    return [
      ...rows.map((r) => ({ from: r.tbl, column: r.col, where: null })),
      ...PERSON_REFERENCES_WITHOUT_FK.map((r) => ({
        from: ident(r.table),
        column: r.column,
        where: r.where ?? null,
      })),
    ];
  }

  /** `table.column` of every one of `refs` with a row that references the user. */
  private async dependents(
    client: Client,
    userId: string,
    refs: readonly PersonReference[],
  ): Promise<string[]> {
    if (refs.length === 0) return [];
    const { rows } = await client.query<{ ref: string }>(
      refs
        .map(
          (r, i) =>
            `SELECT $${i + 2}::text AS ref WHERE EXISTS (SELECT 1 FROM ${r.from} WHERE ${ident(r.column)} = $1${r.where === null ? "" : ` AND (${r.where})`})`,
        )
        .join(" UNION ALL "),
      [userId, ...refs.map((r) => `${r.from.replace(/"/g, "")}.${r.column}`)],
    );
    return rows.map((r) => r.ref);
  }

  private async tx<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const out = await work(client);
      await client.query("COMMIT");
      return out;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
