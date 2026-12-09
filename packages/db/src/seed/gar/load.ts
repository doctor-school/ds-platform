import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  readGarRegions,
  type GarRegionBatch,
  type GarRegionFolder,
} from "./gar-addr-obj.js";

// ADR-0016 design §2.15 (#4603) — the GAR loader of the region and settlement
// reference book. The ONLY writer of `regions` / `settlements`: no product
// path writes them and nobody edits them by hand.
//
// Idempotent by `fias_id` and re-runnable as the periodic refresh:
// - a region / settlement new to the book is inserted;
// - one whose title, kind or region changed — or a retired settlement that
//   GAR shows active again — is updated; an unchanged row is not touched at
//   all (no `updated_at` bump), so a second run on the same input reports
//   0 inserted / 0 updated / 0 retired;
// - a settlement of a LOADED region that the input no longer holds as active
//   is retired (`retired_at` stamped), never deleted — a person or an event
//   may link to it. Regions absent from the input are left alone, so a refresh
//   from a partial archive (some region folders) never retires the rest.
//
// The whole run is one transaction: a defective archive leaves the book as it
// was.

// The loader runs against any Drizzle Postgres handle; the schema generic is
// irrelevant because every statement is raw SQL.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = NodePgDatabase<any>;

export interface GarLoadCounts {
  inserted: number;
  updated: number;
  retired: number;
}

export interface GarLoadReport {
  /** Region folders loaded, in order. */
  regionCodes: string[];
  /** Region folders skipped: only retired objects, nothing active to load. */
  skippedRegionCodes: string[];
  regions: Omit<GarLoadCounts, "retired">;
  settlements: GarLoadCounts;
}

const CHUNK = 1000;

function uuidArray(ids: readonly string[]): string {
  return `{${ids.join(",")}}`;
}

async function upsertRegion(
  tx: Db,
  batch: GarRegionBatch,
): Promise<{ id: string; change: "inserted" | "updated" | null }> {
  const { fiasId, title } = batch.region;
  const changed = await tx.execute<{ id: string; inserted: boolean }>(sql`
    INSERT INTO regions (fias_id, title)
    VALUES (${fiasId}::uuid, ${title})
    ON CONFLICT (fias_id) DO UPDATE
      SET title = EXCLUDED.title, updated_at = now()
      WHERE regions.title IS DISTINCT FROM EXCLUDED.title
    RETURNING id, (xmax = 0) AS inserted
  `);
  const row = changed.rows[0];
  if (row) return { id: row.id, change: row.inserted ? "inserted" : "updated" };
  const existing = await tx.execute<{ id: string }>(
    sql`SELECT id FROM regions WHERE fias_id = ${fiasId}::uuid`,
  );
  return { id: existing.rows[0]!.id, change: null };
}

async function upsertSettlements(
  tx: Db,
  regionId: string,
  batch: GarRegionBatch,
  counts: GarLoadCounts,
): Promise<void> {
  for (let i = 0; i < batch.settlements.length; i += CHUNK) {
    const chunk = batch.settlements.slice(i, i + CHUNK);
    const values = sql.join(
      chunk.map(
        (s) =>
          sql`(${s.fiasId}::uuid, ${s.title}, ${s.kind}, ${regionId}::uuid)`,
      ),
      sql`, `,
    );
    const changed = await tx.execute<{ inserted: boolean }>(sql`
      INSERT INTO settlements (fias_id, title, kind, region_id)
      VALUES ${values}
      ON CONFLICT (fias_id) DO UPDATE
        SET title = EXCLUDED.title,
            kind = EXCLUDED.kind,
            region_id = EXCLUDED.region_id,
            retired_at = NULL,
            updated_at = now()
        WHERE (settlements.title, settlements.kind, settlements.region_id, settlements.retired_at)
          IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.kind, EXCLUDED.region_id, NULL::timestamptz)
      RETURNING (xmax = 0) AS inserted
    `);
    for (const row of changed.rows) {
      if (row.inserted) counts.inserted += 1;
      else counts.updated += 1;
    }
  }
}

/** Loads a stream of GAR region folders into the reference book. */
export async function loadGarBatches(
  db: Db,
  folders: AsyncIterable<GarRegionFolder>,
): Promise<GarLoadReport> {
  return db.transaction(async (tx) => {
    const report: GarLoadReport = {
      regionCodes: [],
      skippedRegionCodes: [],
      regions: { inserted: 0, updated: 0 },
      settlements: { inserted: 0, updated: 0, retired: 0 },
    };
    const loadedRegionIds: string[] = [];
    const seen: string[] = [];

    for await (const batch of folders) {
      if ("skipped" in batch) {
        report.skippedRegionCodes.push(batch.regionCode);
        continue;
      }
      report.regionCodes.push(batch.regionCode);
      const region = await upsertRegion(tx, batch);
      if (region.change) report.regions[region.change] += 1;
      loadedRegionIds.push(region.id);
      await upsertSettlements(tx, region.id, batch, report.settlements);
      for (const s of batch.settlements) seen.push(s.fiasId);
    }

    // Retire after every region is loaded: a settlement GAR moved between two
    // loaded regions is then already under its new region and stays active.
    const retired = await tx.execute(sql`
      UPDATE settlements
         SET retired_at = now(), updated_at = now()
       WHERE retired_at IS NULL
         AND region_id = ANY(${uuidArray(loadedRegionIds)}::uuid[])
         AND NOT (fias_id = ANY(${uuidArray(seen)}::uuid[]))
    `);
    report.settlements.retired = retired.rowCount ?? 0;
    return report;
  });
}

/** Loads an extracted GAR archive (its two-digit region folders). */
export function loadGarArchive(db: Db, root: string): Promise<GarLoadReport> {
  return loadGarBatches(db, readGarRegions(root));
}
