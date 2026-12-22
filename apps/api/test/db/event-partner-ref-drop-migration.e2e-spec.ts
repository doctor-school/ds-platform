import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// ADR-0016 design §2.17 (#4609) — the contract step of the event partners:
// migration 0103 carried the hand-typed names into `event_organisations`, and
// the column they were typed into is gone from the migrated database. Reads the
// catalogue of the database the suite's globalSetup migrated to the head of the
// journal.
describe.skipIf(!process.env.DATABASE_URL)(
  "#4609 events.partner_ref dropped (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    it("#4609: events has no partner_ref column", async () => {
      const { rows } = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'events'`,
      );
      const columns = rows.map((r) => r.column_name);
      expect(columns).toContain("slug");
      expect(columns).not.toContain("partner_ref");
    });
  },
);
