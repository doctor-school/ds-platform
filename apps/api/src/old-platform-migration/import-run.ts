import type { DrizzleHandle } from "@ds/db";
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";

import { auditContextStore } from "../audit/audit-context.js";
import {
  withRequestAuditContext,
  type AuditedTransaction,
} from "../audit/audit-context.tx.js";
import { BULK_STATEMENT_TIMEOUT } from "./people/people-state.js";

/** A reason the run cannot start: table and column names and counts, never a value of a row. */
export class ImportRefusal extends Error {
  override readonly name = "ImportRefusal";
}

export interface ImportOptions {
  /** Raw schema prefix: `raw_` reads `raw_bubble` / `raw_directual`. */
  readonly rawPrefix: string;
  /** Report the changes; write nothing. */
  readonly dryRun: boolean;
}

/**
 * One import run: `work` reads, plans and writes in one REPEATABLE READ
 * transaction, so a run is whole or leaves nothing. The ledger rows of its
 * writes have the source «migration». One writing run at a time: a transaction
 * advisory lock on `lock`. A dry run is a read-only transaction.
 */
export async function runImport<T>(
  pool: pg.Pool,
  lock: string,
  dryRun: boolean,
  work: (client: pg.ClientBase, tx: AuditedTransaction) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  // Without a listener a dropped connection ends the process.
  const onError = () => (broken = true);
  client.on("error", onError);
  try {
    // Drizzle and the plain SQL of the migration share one transaction.
    const db = drizzle(client) as unknown as DrizzleHandle["db"];
    return await auditContextStore.run(
      { actorSub: null, source: "migration" },
      () =>
        withRequestAuditContext(
          db,
          async (tx) => {
            if (!dryRun) {
              const { rows } = await client.query<{ taken: boolean }>(
                `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS taken`,
                [lock],
              );
              if (!rows[0]!.taken)
                throw new ImportRefusal("another run of this import is active");
            }
            await client.query(
              `SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`,
            );
            return work(client, tx);
          },
          {
            isolationLevel: "repeatable read",
            accessMode: dryRun ? "read only" : "read write",
          },
        ),
    );
  } finally {
    client.off("error", onError);
    client.release(broken);
  }
}
