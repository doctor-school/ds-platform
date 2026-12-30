import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applyAgentRoViews,
  dropAgentRoViews,
} from "../setup/agent-ro-views.js";
import { TEST_EVENT_KIND_ID } from "../setup/event-classification.js";

// ADR-0016 design §2.19 (#4491) — migration 0122: `participation_outcomes`. One
// transaction that is always rolled back, rewound to the shape before 0122, then
// the committed file, as in `event-programme-migration.e2e-spec.ts`.
const STATEMENTS = readFileSync(
  resolve(__dirname, "../../drizzle/0122_4491_participation_outcomes.sql"),
  "utf8",
).split("--> statement-breakpoint");

describe.skipIf(!process.env.DATABASE_URL)(
  "4491 participation outcomes migration 0122 (e2e)",
  () => {
    let pool: pg.Pool;
    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });
    afterAll(async () => {
      await pool.end();
    });

    it("#4491: it adds an empty table beside registrations that stay as they are; an outcome is one per registration, holds it and is in the ledger", async () => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await dropAgentRoViews(c);
        await c.query(`DROP TABLE "participation_outcomes"`);
        await c.query(`DROP TYPE "participation_outcome_basis"`);
        const { rows } = await c.query<{ id: string }>(
          `WITH u AS (INSERT INTO users (zitadel_sub, email) VALUES ($1, $1 || '@x.example') RETURNING id),
                e AS (INSERT INTO events (slug, title, school, starts_at, duration_min, kind_id, audience)
                      VALUES ($1, 'Событие', 'Школа', now(), 60, $2, 'doctors') RETURNING id)
           INSERT INTO registrations (user_id, event_id) SELECT u.id, e.id FROM u, e RETURNING id`,
          [`m-0122-${randomUUID()}`, TEST_EVENT_KIND_ID],
        );
        const registrationId = rows[0]!.id;
        const stored = () =>
          c
            .query(`SELECT to_jsonb(r) AS r FROM registrations r ORDER BY id`)
            .then((r) => r.rows);
        const before = await stored();
        for (const statement of STATEMENTS) await c.query(statement);
        await applyAgentRoViews(c);
        expect(await stored()).toEqual(before);
        expect(
          (await c.query(`SELECT 1 FROM participation_outcomes`)).rows,
        ).toEqual([]);

        const insert = `INSERT INTO participation_outcomes (registration_id, attended, completed, basis)
                        VALUES ($1, true, false, 'migrated') RETURNING id`;
        const outcome = await c.query<{ id: string }>(insert, [registrationId]);
        const refused = async (sql: string, code: string) => {
          await c.query("SAVEPOINT s");
          await expect(c.query(sql, [registrationId])).rejects.toMatchObject({
            code,
          });
          await c.query("ROLLBACK TO s");
        };
        await refused(insert, "23505");
        await refused(`DELETE FROM registrations WHERE id = $1`, "23503");
        const ledger = await c.query(
          `SELECT event_type FROM audit_ledger WHERE metadata->'pk'->>'id' = $1`,
          [outcome.rows[0]!.id],
        );
        expect(ledger.rows).toEqual([
          { event_type: "data.participation_outcomes.insert" },
        ]);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    });
  },
);
