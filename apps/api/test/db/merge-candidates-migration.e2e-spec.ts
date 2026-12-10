import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";

// #4604 (ADR-0016 design §2.20) — migration 0091: the merge-candidate register
// `merge_candidates`, an expand step (a new enum and a new table only).
//
// Same harness as `migration-provenance-migration.e2e-spec.ts`: every case runs
// inside ONE transaction that is always rolled back. It rewinds the schema to
// its pre-0091 shape (the exact inverse of 0091's DDL), then executes the
// COMMITTED 0091 file statement by statement. Nothing survives the ROLLBACK.

const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0091_4604_merge_candidates.sql"),
  "utf8",
);
const STATEMENTS = MIGRATION.split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter((s) => s !== "");

const LEFT = "0e460400-0000-4000-8000-0000000000a1";
const RIGHT = "0e460400-0000-4000-8000-0000000000a2";
const DECIDER = "0e460400-0000-4000-8000-0000000000a3";

describe.skipIf(!process.env.DATABASE_URL)(
  "#4604 merge-candidate register 0091 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    async function inMigratedTransaction(
      body: (c: pg.PoolClient) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await dropAgentRoViews(c);
        await c.query(`DROP TABLE "merge_candidates"`);
        await c.query(`DROP TYPE "merge_candidate_status"`);
        for (const statement of STATEMENTS) await c.query(statement);
        await c.query(
          `INSERT INTO users (id, zitadel_sub, email) VALUES ($1, $2, $3)`,
          [DECIDER, `sub-${DECIDER}`, `p4604-${DECIDER}@example.test`],
        );
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    /** The SQLSTATE + constraint of one insert, run in a savepoint. */
    async function violation(
      c: pg.PoolClient,
      values: Record<string, unknown>,
    ): Promise<string | null> {
      const row = {
        entity: "person",
        left_id: LEFT,
        right_id: RIGHT,
        rule: "same-email",
        confidence: "1.000",
        hold_reason: "two-idp-subjects",
        first_seen_run: "run-1",
        ...values,
      };
      const cols = Object.keys(row);
      await c.query("SAVEPOINT v");
      try {
        await c.query(
          `INSERT INTO merge_candidates (${cols.join(", ")})
           VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(row),
        );
        await c.query("ROLLBACK TO SAVEPOINT v");
        return null;
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT v");
        const e = err as { code?: string; constraint?: string };
        return `${e.code}:${e.constraint}`;
      }
    }

    it("#4604 0091: creates the register with its status enum, a queued default and the audit trigger", async () => {
      await inMigratedTransaction(async (c) => {
        const { rows: status } = await c.query<{ v: string }>(
          `SELECT unnest(enum_range(NULL::merge_candidate_status))::text AS v`,
        );
        expect(status.map((r) => r.v)).toEqual([
          "queued",
          "confirmed",
          "rejected",
        ]);
        const { rows } = await c.query<{ status: string }>(
          `INSERT INTO merge_candidates
             (entity, left_id, right_id, rule, confidence, hold_reason, first_seen_run)
           VALUES ('person', $1, $2, 'same-email', 1, 'two-idp-subjects', 'run-1')
           RETURNING status`,
          [LEFT, RIGHT],
        );
        expect(rows[0]!.status).toBe("queued");
        const { rows: trigger } = await c.query(
          `SELECT 1 FROM pg_trigger
            WHERE tgrelid = 'merge_candidates'::regclass
              AND tgname = 'merge_candidates_audit'`,
        );
        expect(trigger).toHaveLength(1);
      });
    });

    it("#4604 0091: the pair is ordered and unique per entity; the confidence stays in [0, 1]", async () => {
      await inMigratedTransaction(async (c) => {
        expect(await violation(c, { left_id: RIGHT, right_id: LEFT })).toBe(
          "23514:merge_candidates_ordered",
        );
        expect(await violation(c, { confidence: "1.500" })).toBe(
          "23514:merge_candidates_confidence_range",
        );
        expect(await violation(c, {})).toBeNull();
        await c.query(
          `INSERT INTO merge_candidates
             (entity, left_id, right_id, rule, confidence, hold_reason, first_seen_run)
           VALUES ('person', $1, $2, 'same-email', 1, 'two-idp-subjects', 'run-1')`,
          [LEFT, RIGHT],
        );
        expect(await violation(c, {})).toBe("23505:merge_candidates_pair_key");
        expect(await violation(c, { entity: "expert" })).toBeNull();
      });
    });

    it("#4604 0091: a decision carries its time and exactly one actor; a queued row none; only a confirmed row names a merge", async () => {
      await inMigratedTransaction(async (c) => {
        const now = new Date("2026-12-10T10:00:00.000Z");
        const check = "23514:merge_candidates_decided_by_one";
        expect(await violation(c, { decided_at: now })).toBe(check);
        expect(await violation(c, { decided_by_run: "run-2" })).toBe(check);
        expect(await violation(c, { status: "rejected" })).toBe(check);
        expect(
          await violation(c, { status: "rejected", decided_at: now }),
        ).toBe(check);
        expect(
          await violation(c, {
            status: "rejected",
            decided_at: now,
            decided_by_run: "run-2",
            decided_by_user_id: DECIDER,
          }),
        ).toBe(check);
        expect(
          await violation(c, {
            status: "rejected",
            decided_at: now,
            decided_by_user_id: DECIDER,
          }),
        ).toBeNull();
        expect(
          await violation(c, {
            status: "confirmed",
            decided_at: now,
            decided_by_run: "run-2",
          }),
        ).toBeNull();

        const { rows: log } = await c.query<{ id: string }>(
          `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run)
           VALUES ('person', $1, $2, 'same-email', 1, 'run-2') RETURNING id`,
          [LEFT, RIGHT],
        );
        expect(
          await violation(c, {
            status: "rejected",
            decided_at: now,
            decided_by_run: "run-2",
            merge_log_id: log[0]!.id,
          }),
        ).toBe("23514:merge_candidates_merge_log_confirmed");
        expect(
          await violation(c, {
            status: "confirmed",
            decided_at: now,
            decided_by_run: "run-2",
            merge_log_id: log[0]!.id,
          }),
        ).toBeNull();
        expect(
          await violation(c, {
            status: "confirmed",
            decided_at: now,
            decided_by_run: "run-2",
            merge_log_id: RIGHT,
          }),
        ).toBe("23503:merge_candidates_merge_log_id_merge_log_id_fk");
      });
    });
  },
);
