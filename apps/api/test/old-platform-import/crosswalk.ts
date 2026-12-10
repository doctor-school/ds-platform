import type pg from "pg";

/** One `migration_crosswalk` row of a migrated account (ADR-0016 §2.20). */
export interface AccountCrosswalkRow {
  /** `<source_system>/<source_entity>`: `bubble/users` or `directual/webuser`. */
  readonly source: string;
  readonly sourceId: string;
  readonly sourceModifiedAt: Date | null;
  readonly firstRunAt: Date;
  readonly lastRunAt: Date;
}

/**
 * #4604 — the provenance crosswalk rows that trace an account to its
 * old-platform records, ordered by source then id.
 */
export async function crosswalkOf(
  pool: pg.Pool,
  userId: string,
): Promise<AccountCrosswalkRow[]> {
  const { rows } = await pool.query<{
    source: string;
    source_id: string;
    source_modified_at: Date | null;
    first_run_at: Date;
    last_run_at: Date;
  }>(
    `SELECT source_system || '/' || source_entity AS source, source_id,
            source_modified_at, first_run_at, last_run_at
       FROM migration_crosswalk
      WHERE target_table = 'users' AND target_id = $1
      ORDER BY source_system, source_entity, source_id`,
    [userId],
  );
  return rows.map((r) => ({
    source: r.source,
    sourceId: r.source_id,
    sourceModifiedAt: r.source_modified_at,
    firstRunAt: r.first_run_at,
    lastRunAt: r.last_run_at,
  }));
}
