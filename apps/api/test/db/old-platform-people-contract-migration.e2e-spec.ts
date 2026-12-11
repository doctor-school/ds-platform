import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// #4604 (ADR-0016 design §2.1, §2.20) — migration 0092, the contract step of
// `old_platform_people`: the five columns whose values migration 0089 carried
// into `migration_crosswalk` are gone from the migrated database, with their
// two unique constraints. Reads the catalogue of the database the suite's
// globalSetup migrated to the head of the journal.
describe.skipIf(!process.env.DATABASE_URL)(
  "#4604 old_platform_people contract 0092 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    it("#4604 §2.1: old_platform_people holds only user_id, consent_source and old_registered_at — no old-id, source-date or run-time column and no unique constraint on them", async () => {
      const columns = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'old_platform_people'
          ORDER BY ordinal_position`,
      );
      expect(columns.rows.map((r) => r.column_name)).toEqual([
        "user_id",
        "consent_source",
        "old_registered_at",
      ]);

      const constraints = await pool.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'public.old_platform_people'::regclass
          ORDER BY conname`,
      );
      expect(constraints.rows.map((r) => r.conname)).toEqual([
        "old_platform_people_pkey",
        "old_platform_people_user_id_users_id_fk",
      ]);
    });
  },
);
