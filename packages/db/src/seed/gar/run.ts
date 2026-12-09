#!/usr/bin/env tsx
// ADR-0016 design §2.15 (#4603) — `pnpm gar:load <extracted-gar-dir>`.
//
// Loads the region and settlement reference book from a GAR archive the
// operator downloaded from https://fias.nalog.ru («Выгрузка ГАР», full XML) and
// extracted — only the address-object files are needed:
//
//   unzip gar_xml.zip '[0-9][0-9]/AS_ADDR_OBJ_2*' -d <dir>
//   DATABASE_URL=postgres://…/<db> pnpm gar:load <dir>
//
// No network fetch happens here. Re-run it on a newer archive as the periodic
// refresh; the report is one JSON line: region folders loaded, region folders
// skipped (only retired objects), and rows inserted / updated / retired.

import { createDrizzle } from "../../client.js";
import { loadGarArchive } from "./load.js";

async function main(): Promise<void> {
  const root = process.argv[2];
  if (!root) {
    throw new Error("usage: gar:load <extracted GAR archive directory>");
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required — read it from ~/.ds-platform/.env.local, never hardcode an endpoint",
    );
  }
  // A whole-country load upserts ~150k settlements in one transaction; the 5s
  // request-handling default of `createDrizzle` is not meant for it.
  const handle = createDrizzle(connectionString, {
    max: 1,
    statement_timeout: 600_000,
  });
  try {
    const report = await loadGarArchive(handle.db, root);
    console.log(JSON.stringify(report));
  } finally {
    await handle.pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
