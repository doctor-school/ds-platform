import type { DrizzleHandle } from "@ds/db";
import { and, eq, isNull, lt, or, type InferSelectModel } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

// 024-design §10.2, §10.3 — what every record handed to Kinescope shares: the row
// is committed before the call, one pass works it at a time, and a duplicate is
// found by the id in its title. The lesson video handoffs (024) and the broadcasts
// of events (007 EARS-29…33) are its two users.

type Db = DrizzleHandle["db"];

/** A pass holds its record this long; a crashed pass's lease lapses. */
export const LEASE_MS = 2 * 60 * 1000;
/** How long after success a late duplicate is still looked for (024 EARS-49, 007 EARS-30). */
export const DUPLICATE_SEARCH_WINDOW_MS = 24 * 60 * 60 * 1000;

type LeasedTable = PgTable & { id: AnyPgColumn; leaseUntil: AnyPgColumn };

/**
 * Run `work` on one record under its row lease. `false` when another pass holds
 * the record, or it is gone: nothing ran. The lease counts from the moment of the
 * claim, never from the start of the sweep: a long pass must not hand its last
 * records leases that are already over.
 */
export async function underRowLease<T extends LeasedTable>(
  db: Db,
  table: T,
  id: string,
  work: (row: InferSelectModel<T>) => Promise<void>,
): Promise<boolean> {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  // Drizzle cannot resolve the columns of a generic table.
  const leased: LeasedTable = table;
  const [row] = (await db
    .update(leased)
    .set({ leaseUntil } as never)
    .where(
      and(
        eq(leased.id, id),
        or(isNull(leased.leaseUntil), lt(leased.leaseUntil, now)),
      ),
    )
    .returning()) as InferSelectModel<T>[];
  if (!row) return false;
  try {
    await work(row);
  } finally {
    // Only this pass's own lease: a pass that outlived it must not clear a
    // newer pass's claim.
    await db
      .update(leased)
      .set({ leaseUntil: null } as never)
      .where(and(eq(leased.id, id), eq(leased.leaseUntil, leaseUntil)));
  }
  return true;
}

/** Passes run off the response path; a failed one is left for the sweep. */
export class BackgroundPasses {
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly process: (id: string) => Promise<void>,
    private readonly failed: (id: string, err: unknown) => void,
  ) {}

  /** Settles when the pass is over; a failed one is reported, never thrown. */
  kick(id: string): Promise<void> {
    const run = this.process(id).catch((err: unknown) => this.failed(id, err));
    this.inFlight.add(run);
    void run.finally(() => this.inFlight.delete(run));
    return run;
  }

  /** Wait for every kicked pass (tests and a graceful shutdown). */
  async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight]);
  }
}

/**
 * Which of the objects found by one creation id stays: the recorded one always,
 * with none recorded the earliest-created. Every other is a duplicate.
 */
export function keepOne<T extends { id: string }>(
  found: readonly T[],
  recorded: string | null,
  createdAt: (item: T) => string,
): { kept: T | null; duplicates: T[] } {
  const sorted = [...found].sort(
    (a, b) =>
      Date.parse(createdAt(a)) - Date.parse(createdAt(b)) ||
      a.id.localeCompare(b.id),
  );
  const keep = recorded ?? sorted[0]?.id ?? null;
  return {
    kept: sorted.find((item) => item.id === keep) ?? null,
    duplicates: sorted.filter((item) => item.id !== keep),
  };
}

export function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
