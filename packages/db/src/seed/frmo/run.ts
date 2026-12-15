#!/usr/bin/env tsx
// ADR-0016 design §2.16 (#4605) — `pnpm frmo:load <frmo.csv>`.
//
// Loads the medical organisation reference book from the CSV of FRMO the
// operator downloaded and extracted (how: README.md beside this file). No
// network fetch happens here. Re-run it on a newer version as the periodic
// refresh; the report is one JSON line.

import { createDrizzle } from "../../client.js";
import { loadFrmoFile } from "./load.js";

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) throw new Error("usage: frmo:load <extracted FRMO CSV file>");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required — read it from ~/.ds-platform/.env.local, never hardcode an endpoint",
    );
  }
  // ~130k records in one transaction; the 5s request-handling default of
  // `createDrizzle` is not meant for it.
  const handle = createDrizzle(connectionString, {
    max: 1,
    statement_timeout: 600_000,
  });
  try {
    console.log(JSON.stringify(await loadFrmoFile(handle.db, path)));
  } finally {
    await handle.pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
