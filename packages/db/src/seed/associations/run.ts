#!/usr/bin/env tsx
// ADR-0016 design §2.3 (#4608) — `pnpm associations:load`.
//
// Adds the starting list of professional associations to `organisations`
// (README.md beside this file). It can be repeated; the report is one JSON line.

import { createDrizzle } from "../../client.js";
import { loadAssociations } from "./load.js";

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required — read it from ~/.ds-platform/.env.local, never hardcode an endpoint",
    );
  }
  const handle = createDrizzle(connectionString, { max: 1 });
  try {
    console.log(JSON.stringify(await loadAssociations(handle.db)));
  } finally {
    await handle.pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
