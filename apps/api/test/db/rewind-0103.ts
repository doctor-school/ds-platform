import type pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";

/**
 * The inverse of `0103_4609_event_organisations.sql` (ADR-0016 design §2.17,
 * #4609), for the migration harnesses that rewind the schema past it inside a
 * transaction that is always rolled back. It also adds back, empty, the
 * `events.partner_ref` column, which 0103 reads and a later migration dropped.
 * Organisations the carry created stay (they are ordinary rows of an older
 * table); the rolled-back transaction discards them with everything else. The
 * derived `agent_ro` views are dropped first, as every migrate does (#4561).
 */
export async function rewindToPre0103(c: pg.PoolClient): Promise<void> {
  await dropAgentRoViews(c);
  await c.query(`ALTER TABLE "events" ADD COLUMN "partner_ref" text`);
  await c.query(`DROP TABLE "event_organisations"`);
  await c.query(
    `ALTER TABLE "project_organisations" DROP COLUMN "partnership_level_id"`,
  );
  await c.query(`DROP TABLE "partnership_levels"`);
  await c.query(`DROP TYPE "partnership_level_status"`);
}
