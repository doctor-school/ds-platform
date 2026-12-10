import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type pg from "pg";

// The derived `agent_ro` read views (release-pipeline spec A1 «Column manifest»,
// #4561): the two files every migrate path runs around the pending migrations
// (`packages/db/scripts/migrate.mjs`). A test that rewinds the schema to an
// earlier shape drops the views first, exactly as a migrate does.
const AGENT_RO = resolve(__dirname, "../../../../packages/db/src/agent-ro");

export const AGENT_RO_DROP_SQL = readFileSync(
  resolve(AGENT_RO, "drop.sql"),
  "utf8",
);
export const AGENT_RO_VIEWS_SQL = readFileSync(
  resolve(AGENT_RO, "views.sql"),
  "utf8",
);

/** Drops every `agent_ro` view and the view owner's grants (before a migrate). */
export async function dropAgentRoViews(c: pg.PoolClient): Promise<void> {
  await c.query(AGENT_RO_DROP_SQL);
}

/** Re-derives the `agent_ro` views from the canonical source (after a migrate). */
export async function applyAgentRoViews(c: pg.PoolClient): Promise<void> {
  await c.query(AGENT_RO_DROP_SQL);
  await c.query(AGENT_RO_VIEWS_SQL);
}
