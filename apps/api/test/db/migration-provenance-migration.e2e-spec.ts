import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";

// #4604 (ADR-0016 design §2.20, §2.1) — migration 0089: the three provenance
// tables and the expand step of `old_platform_people`.
//
// Same harness as `organisations-migration.e2e-spec.ts`: every case runs inside
// ONE transaction that is always rolled back. It rewinds the schema to its
// pre-0089 shape (the exact inverse of 0092, 0091 and 0089's DDL), empties
// `old_platform_people`, seeds rows with the shipped old ids, then executes the
// COMMITTED 0089 file statement by statement. Nothing survives the ROLLBACK.
const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0089_4604_migration_provenance.sql"),
  "utf8",
);
const STATEMENTS = MIGRATION.split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter((s) => s !== "");

const BOTH = "0e460400-0000-4000-8000-000000000001";
const WEBUSER_ONLY = "0e460400-0000-4000-8000-000000000002";
const BUBBLE_ONLY = "0e460400-0000-4000-8000-000000000003";
const FIRST = new Date("2026-11-01T10:00:00.000Z");
const LAST = new Date("2026-11-20T10:00:00.000Z");
const MODIFIED = new Date("2025-06-01T08:30:00.000Z");

describe.skipIf(!process.env.DATABASE_URL)(
  "#4604 migration provenance 0089 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    /** Rewinds to the pre-0089 schema with an empty `old_platform_people`. */
    async function rewindToPre0089(c: pg.PoolClient): Promise<void> {
      await dropAgentRoViews(c);
      // 0092 (the contract step) dropped the five columns 0089 copied from:
      // they come back first, with their unique constraints, as 0081 made them.
      await c.query(
        `ALTER TABLE "old_platform_people"
           ADD COLUMN "webuser_id" text,
           ADD COLUMN "bubble_user_id" text,
           ADD COLUMN "source_modified_at" timestamp with time zone,
           ADD COLUMN "first_imported_at" timestamp with time zone,
           ADD COLUMN "last_imported_at" timestamp with time zone,
           ADD CONSTRAINT "old_platform_people_webuser_id_unique" UNIQUE ("webuser_id"),
           ADD CONSTRAINT "old_platform_people_bubble_user_id_unique" UNIQUE ("bubble_user_id")`,
      );
      // 0091 (the merge-candidate register) references merge_log: it goes first.
      await c.query(`DROP TABLE "merge_candidates"`);
      await c.query(`DROP TYPE "merge_candidate_status"`);
      await c.query(`DROP TABLE "value_crosswalk"`);
      await c.query(`DROP TABLE "merge_log"`);
      await c.query(`DROP TABLE "migration_crosswalk"`);
      // #4610 — the people of a programme carry the same source key.
      await c.query(
        `DROP TABLE "programme_section_moderators", "programme_talk_speakers"`,
      );
      for (const type of [
        "migration_source_system",
        "merge_log_entity",
        "value_crosswalk_domain",
        "value_crosswalk_method",
        "value_crosswalk_review_status",
      ])
        await c.query(`DROP TYPE "${type}"`);
      await c.query(`DELETE FROM "old_platform_people"`);
      await c.query(
        `ALTER TYPE "old_platform_consent_source" RENAME VALUE 'form-checkbox' TO 'form-registrant'`,
      );
      await c.query(
        `ALTER TYPE "old_platform_consent_source" RENAME VALUE 'no-evidence' TO 'bulk-2023'`,
      );
      await c.query(
        `ALTER TABLE "old_platform_people" ALTER COLUMN "first_imported_at" SET NOT NULL`,
      );
      await c.query(
        `ALTER TABLE "old_platform_people" ALTER COLUMN "last_imported_at" SET NOT NULL`,
      );
      await c.query(
        `ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_old_id_present"
           CHECK ("webuser_id" IS NOT NULL OR "bubble_user_id" IS NOT NULL)`,
      );
    }

    /** Three shipped provenance rows: both ids, a WebUser id, a Bubble id. */
    async function seedShipped(c: pg.PoolClient): Promise<void> {
      for (const id of [BOTH, WEBUSER_ONLY, BUBBLE_ONLY])
        await c.query(
          `INSERT INTO users (id, zitadel_sub, email, role)
           VALUES ($1, $2, $3, 'doctor_guest')`,
          [id, `sub-${id}`, `p4604-${id}@example.test`],
        );
      await c.query(
        `INSERT INTO old_platform_people
           (user_id, webuser_id, bubble_user_id, consent_source,
            source_modified_at, first_imported_at, last_imported_at)
         VALUES ($1, 'wu-1', 'bu-1', 'bulk-2023', $4, $5, $6),
                ($2, 'wu-2', NULL, 'form-registrant', NULL, $5, $6),
                ($3, NULL, 'bu-3', 'form-registrant', $4, $5, $5)`,
        [BOTH, WEBUSER_ONLY, BUBBLE_ONLY, MODIFIED, FIRST, LAST],
      );
    }

    async function apply(
      c: pg.PoolClient,
      statements: readonly string[] = STATEMENTS,
    ): Promise<void> {
      for (const statement of statements) await c.query(statement);
    }

    async function inRewoundTransaction(
      body: (c: pg.PoolClient) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await rewindToPre0089(c);
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    const crosswalk = async (c: pg.PoolClient) =>
      (
        await c.query<{
          source_system: string;
          source_entity: string;
          source_id: string;
          target_table: string;
          target_id: string;
          source_modified_at: Date | null;
          first_run_at: Date;
          last_run_at: Date;
        }>(
          `SELECT source_system, source_entity, source_id, target_table,
                  target_id, source_modified_at, first_run_at, last_run_at
             FROM migration_crosswalk
            WHERE target_id = ANY($1)
            ORDER BY source_system, source_id`,
          [[BOTH, WEBUSER_ONLY, BUBBLE_ONLY]],
        )
      ).rows;

    it("#4604 §2.20: every shipped old id becomes one crosswalk row of its account — WebUser ids as directual/webuser, Bubble ids as bubble/users — with the source date and the run times", async () => {
      await inRewoundTransaction(async (c) => {
        await seedShipped(c);
        await apply(c);

        expect(await crosswalk(c)).toEqual([
          {
            source_system: "bubble",
            source_entity: "users",
            source_id: "bu-1",
            target_table: "users",
            target_id: BOTH,
            source_modified_at: MODIFIED,
            first_run_at: FIRST,
            last_run_at: LAST,
          },
          {
            source_system: "bubble",
            source_entity: "users",
            source_id: "bu-3",
            target_table: "users",
            target_id: BUBBLE_ONLY,
            source_modified_at: MODIFIED,
            first_run_at: FIRST,
            last_run_at: FIRST,
          },
          {
            source_system: "directual",
            source_entity: "webuser",
            source_id: "wu-1",
            target_table: "users",
            target_id: BOTH,
            source_modified_at: MODIFIED,
            first_run_at: FIRST,
            last_run_at: LAST,
          },
          {
            source_system: "directual",
            source_entity: "webuser",
            source_id: "wu-2",
            target_table: "users",
            target_id: WEBUSER_ONLY,
            source_modified_at: null,
            first_run_at: FIRST,
            last_run_at: LAST,
          },
        ]);
      });
    });

    it("#4604 §2.1: the consent sources are renamed in place to the evidence kinds — bulk-2023 → no-evidence, form-registrant → form-checkbox", async () => {
      await inRewoundTransaction(async (c) => {
        await seedShipped(c);
        await apply(c);

        const rows = await c.query<{ user_id: string; consent_source: string }>(
          `SELECT user_id, consent_source FROM old_platform_people
            WHERE user_id = ANY($1) ORDER BY user_id`,
          [[BOTH, WEBUSER_ONLY, BUBBLE_ONLY]],
        );
        expect(rows.rows).toEqual([
          { user_id: BOTH, consent_source: "no-evidence" },
          { user_id: WEBUSER_ONLY, consent_source: "form-checkbox" },
          { user_id: BUBBLE_ONLY, consent_source: "form-checkbox" },
        ]);
        const labels = await c.query<{ enumlabel: string }>(
          `SELECT e.enumlabel FROM pg_enum e
             JOIN pg_type t ON t.oid = e.enumtypid
            WHERE t.typname = 'old_platform_consent_source'
            ORDER BY e.enumsortorder`,
        );
        expect(labels.rows.map((r) => r.enumlabel)).toEqual([
          "form-checkbox",
          "no-evidence",
        ]);
      });
    });

    it("#4604 expand step: the old columns stay with their values; a row with no old id and no run times is accepted", async () => {
      await inRewoundTransaction(async (c) => {
        await seedShipped(c);
        await apply(c);

        const kept = await c.query(
          `SELECT webuser_id, bubble_user_id, first_imported_at
             FROM old_platform_people WHERE user_id = $1`,
          [BOTH],
        );
        expect(kept.rows).toEqual([
          {
            webuser_id: "wu-1",
            bubble_user_id: "bu-1",
            first_imported_at: FIRST,
          },
        ]);

        const bare = "0e460400-0000-4000-8000-000000000004";
        await c.query(
          `INSERT INTO users (id, zitadel_sub, email, role)
           VALUES ($1, $2, $3, 'doctor_guest')`,
          [bare, `sub-${bare}`, `p4604-${bare}@example.test`],
        );
        await c.query(
          `INSERT INTO old_platform_people (user_id, consent_source)
           VALUES ($1, 'form-checkbox')`,
          [bare],
        );
      });
    });

    it("#4604 §2.20: re-running the data copy adds nothing — a source record is unique by (source_system, source_entity, source_id)", async () => {
      await inRewoundTransaction(async (c) => {
        await seedShipped(c);
        await apply(c);
        const once = await crosswalk(c);

        const copies = STATEMENTS.filter((s) =>
          s.includes(`INSERT INTO "migration_crosswalk"`),
        );
        expect(copies).toHaveLength(2);
        await apply(c, copies);
        expect(await crosswalk(c)).toEqual(once);

        await expect(
          c.query(
            `INSERT INTO migration_crosswalk
               (source_system, source_entity, source_id, target_table,
                target_id, first_run_at, last_run_at)
             VALUES ('bubble', 'users', 'bu-1', 'users', $1, now(), now())`,
            [WEBUSER_ONLY],
          ),
        ).rejects.toThrow(/migration_crosswalk_source_key/);
      });
    });
  },
);
