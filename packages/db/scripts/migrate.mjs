#!/usr/bin/env node
// The one migrate entry point of every path that applies the Drizzle migrations
// to a database: `apps/api` `drizzle:migrate` (dev stand, after its snapshot) and
// `drizzle:migrate:ci` (CI, the api e2e global setup, the `api-migrate` image's
// `migrate` target that prod, the stage slots and the golden seed run). Run with
// CWD = `apps/api`, where the committed config's relative paths hold.
//
// The `agent_ro` read views are a derived layer (release-pipeline spec A1
// «Column manifest», #4561), never something a schema migration has to work
// around: this drops them (`src/agent-ro/drop.sql`), runs `drizzle-kit migrate`
// unchanged, then re-creates them from `src/agent-ro/views.sql` in one
// transaction — also after a failed migrate, which rolled back, so the database
// is never left without them. A view over a table or column a migration dropped
// is not re-created (a WARNING); the api e2e then fails the stale manifest entry.
//
// drizzle-kit runs as `node <@ds/db's drizzle-kit>/bin.cjs` (its `bin`), spawned
// with the argv form and no shell (the repo security guard rejects exec/execSync),
// so the Windows `.cmd` shim is never involved.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_RO = resolve(PACKAGE, "src/agent-ro");
const DRIZZLE_KIT = resolve(PACKAGE, "node_modules/drizzle-kit/bin.cjs");
const DROP = readFileSync(resolve(AGENT_RO, "drop.sql"), "utf8");
const VIEWS = readFileSync(resolve(AGENT_RO, "views.sql"), "utf8");

if (!process.env.DATABASE_URL) {
  console.error("migrate: DATABASE_URL is not set");
  process.exit(1);
}

async function execute(sql) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  client.on("notice", (n) =>
    console.warn(`agent_ro: ${n.severity ?? "NOTICE"}: ${n.message}`),
  );
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

await execute(DROP);
const migrate = spawnSync(
  process.execPath,
  [DRIZZLE_KIT, "migrate", "--config", "../../packages/db/drizzle.config.ts"],
  { stdio: "inherit" },
);
await execute(`BEGIN;\n${DROP}\n${VIEWS}\nCOMMIT;\n`);
console.log(
  "agent_ro: views re-created from packages/db/src/agent-ro/views.sql",
);
if (migrate.status !== 0) {
  console.error(
    `migrate: drizzle-kit migrate failed (exit ${migrate.status ?? migrate.signal})`,
  );
  process.exit(migrate.status || 1);
}
