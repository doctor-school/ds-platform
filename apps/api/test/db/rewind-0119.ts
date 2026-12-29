import type pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";

/**
 * The inverse of `0119_2612_event_specialties.sql` (ADR-0016 design §2.17,
 * #2612), for the migration harness that runs the committed file inside a
 * transaction that is always rolled back.
 */
export async function rewindToPre0119(c: pg.PoolClient): Promise<void> {
  await dropAgentRoViews(c);
  await c.query(`DROP TABLE "event_specialties"`);
}
