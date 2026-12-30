import { events } from "@ds/db";
import { asc, inArray, sql, type AnyColumn } from "drizzle-orm";

import type { AuditedTransaction } from "../audit/audit-context.tx.js";

/** Rows per statement: a statement takes 65,535 parameters at most. */
const ROWS = 500;
export async function inChunks<T>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS)
    await write(rows.slice(i, i + ROWS));
}

/** What every change of a versioned row sets beside its own fields. */
export const nextVersion = (version: AnyColumn) => ({
  version: sql`${version} + 1`,
  updatedAt: new Date(),
});

/** The dates of a new row: the ones of its source, now where it has none. */
export const sourceDates = (t: {
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}) => ({
  createdAt: t.createdAt ?? new Date(),
  updatedAt: t.updatedAt ?? t.createdAt ?? new Date(),
});

/**
 * Locks stored events before any of their child rows: a writer that takes a
 * child first gets the event through a trigger, and the two could deadlock.
 */
export async function lockEventRows(
  tx: AuditedTransaction,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .select({ id: events.id })
    .from(events)
    .where(inArray(events.id, [...new Set(ids)]))
    .orderBy(asc(events.id))
    .for("no key update");
}
