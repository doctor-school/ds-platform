import { sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { readFrmoRows, type FrmoRow } from "./frmo-rows.js";

// ADR-0016 design §2.16 (#4605) — the FRMO loader of the medical organisation
// reference book, the ONLY writer of `med_organisations`.
//
// The file is streamed into a temporary table, then every step is one
// statement over it. Idempotent by `frmo_id` (FRMO's `oid`): an unchanged row is
// not touched, so a second run on the same file reports 0 / 0 / 0. An
// organisation with a closing date, or one the file no longer holds, is retired
// (`retired_at`), never deleted; one that is open again comes back.
//
// The whole run is one transaction: a defective file leaves the book as it was.

// The loader runs against any Drizzle Postgres handle; the schema generic is
// irrelevant because every statement is raw SQL.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = NodePgDatabase<any>;

export interface FrmoLoadReport {
  /** Records in the file, and how many of them carry a closing date. */
  rows: { total: number; closed: number };
  organisations: {
    /** New to the book; a closed one is inserted already retired. */
    inserted: number;
    /** Changed or open again, not counting the retired. */
    updated: number;
    /** Open in the book before this run, closed or absent in the file. */
    retired: number;
  };
  /** How the settlement of each open record was found. */
  settlements: {
    byCode: number;
    byCityRegion: number;
    byName: number;
    unresolved: number;
  };
  /** Of the records that name a parent. */
  parents: { set: number; outsideFile: number };
}

/**
 * The share of open organisations a file may miss. FRMO keeps a closed
 * organisation in the file with a closing date, so a record that is simply gone
 * is rare, and many at once mean a partial file.
 */
const MAX_ABSENT_SHARE = 0.01;

const CHUNK = 5000;

async function affected(tx: Db, statement: SQL): Promise<number> {
  return (await tx.execute(statement)).rowCount ?? 0;
}

async function stageRows(
  tx: Db,
  batches: AsyncIterable<FrmoRow[]>,
): Promise<void> {
  await tx.execute(sql`
    CREATE TEMP TABLE frmo_rows (
      oid text PRIMARY KEY,
      title text NOT NULL,
      short_title text,
      ogrn text,
      inn text,
      type text,
      address text,
      area_fias_id uuid,
      region_code text,
      place_key text,
      place_kinds jsonb,
      place_preferred text,
      parent_oid text,
      closed boolean NOT NULL,
      region_id uuid,
      settlement_id uuid,
      settlement_rule text
    ) ON COMMIT DROP
  `);
  for await (const batch of batches) {
    for (let i = 0; i < batch.length; i += CHUNK) {
      await tx.execute(sql`
        INSERT INTO frmo_rows
               (oid, title, short_title, ogrn, inn, type, address, area_fias_id,
                region_code, place_key, place_kinds, place_preferred,
                parent_oid, closed)
        SELECT r.oid, r.title, r."shortTitle", r.ogrn, r.inn, r.type, r.address,
               r."areaFiasId", r."regionCode", r.place ->> 'key',
               nullif(r.place -> 'kinds', 'null'), r.place ->> 'preferred',
               r."parentOid", r.closed
          FROM jsonb_to_recordset(${JSON.stringify(batch.slice(i, i + CHUNK))}::jsonb)
            AS r(oid text, title text, "shortTitle" text, ogrn text, inn text,
                 type text, address text, "areaFiasId" uuid, "regionCode" text,
                 place jsonb, "parentOid" text, closed boolean)
      `);
    }
  }
  await tx.execute(sql`ANALYZE frmo_rows`);
}

/** The settlement of every record, by the rules of §2.16 in their order. */
async function resolveSettlements(tx: Db): Promise<void> {
  // 1. The address's FIAS code is a settlement of the book.
  await tx.execute(sql`
    UPDATE frmo_rows r SET settlement_id = s.id, settlement_rule = 'code'
      FROM settlements s
     WHERE s.fias_id = r.area_fias_id
  `);
  // `regions` holds no subject code, so the code → region map is read off the
  // records rule 1 resolved: the region most of that code's records are in.
  await tx.execute(sql`
    WITH votes AS (
      SELECT r.region_code, s.region_id, count(*) AS n
        FROM frmo_rows r JOIN settlements s ON s.id = r.settlement_id
       WHERE r.region_code IS NOT NULL
       GROUP BY r.region_code, s.region_id
    ), totals AS (
      SELECT v.*, sum(v.n) OVER (PARTITION BY v.region_code) AS total FROM votes v
    )
    UPDATE frmo_rows r SET region_id = t.region_id
      FROM totals t
     WHERE t.region_code = r.region_code AND t.n * 2 > t.total
  `);
  // 2. The region is itself a city: GAR gives the two one FIAS code.
  await tx.execute(sql`
    UPDATE frmo_rows r SET settlement_id = s.id, settlement_rule = 'city-region'
      FROM regions g JOIN settlements s ON s.fias_id = g.fias_id
     WHERE g.id = r.region_id AND r.settlement_id IS NULL
  `);
  // 3. By name in the region, among the kinds the address allows
  // (`frmoPlace`): the only one of the preferred kind, or, when there is none
  // of it, the only one at all.
  await tx.execute(sql`
    WITH places AS (
      SELECT DISTINCT region_id, place_key, place_kinds, place_preferred
        FROM frmo_rows
       WHERE settlement_id IS NULL AND place_key IS NOT NULL
         AND region_id IS NOT NULL
    ), found AS (
      SELECT p.*,
             CASE WHEN count(*) FILTER (WHERE s.kind = p.place_preferred) = 1
                    THEN (array_agg(s.id) FILTER (WHERE s.kind = p.place_preferred))[1]
                  WHEN count(*) = 1 THEN (array_agg(s.id))[1]
             END AS id
        FROM places p
        JOIN settlements s
          ON s.region_id = p.region_id AND s.search_title = p.place_key
       WHERE s.retired_at IS NULL
         AND (p.place_kinds IS NULL OR p.place_kinds ? s.kind)
       GROUP BY p.region_id, p.place_key, p.place_kinds, p.place_preferred
    )
    UPDATE frmo_rows r SET settlement_id = f.id, settlement_rule = 'name'
      FROM found f
     WHERE f.region_id = r.region_id AND f.place_key = r.place_key
       AND f.place_kinds IS NOT DISTINCT FROM r.place_kinds
       AND f.place_preferred IS NOT DISTINCT FROM r.place_preferred
       AND f.id IS NOT NULL AND r.settlement_id IS NULL
  `);
}

async function refusePartialFile(tx: Db): Promise<void> {
  const { rows } = await tx.execute<{ open: number; absent: number }>(sql`
    SELECT count(*)::int AS open,
           (count(*) FILTER (WHERE r.oid IS NULL))::int AS absent
      FROM med_organisations m LEFT JOIN frmo_rows r ON r.oid = m.frmo_id
     WHERE m.retired_at IS NULL
  `);
  const { open, absent } = rows[0]!;
  if (absent > open * MAX_ABSENT_SHARE) {
    throw new Error(
      `the file misses ${absent} of the ${open} open organisations of the book: it looks partial, nothing was changed`,
    );
  }
}

async function writeBook(
  tx: Db,
): Promise<Omit<FrmoLoadReport["organisations"], "inserted">> {
  const gone = await affected(
    tx,
    sql`
      UPDATE med_organisations m SET retired_at = now(), updated_at = now()
       WHERE m.retired_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM frmo_rows r WHERE r.oid = m.frmo_id)
    `,
  );
  const { rows } = await tx.execute<{ retired: number; updated: number }>(sql`
    WITH changed AS (
      SELECT m.id, r.*, (m.retired_at IS NULL AND r.closed) AS retiring
        FROM med_organisations m JOIN frmo_rows r ON r.oid = m.frmo_id
       WHERE (m.title, m.short_title, m.ogrn, m.inn, m.type, m.address,
              m.settlement_id, m.retired_at IS NOT NULL)
             IS DISTINCT FROM
             (r.title, r.short_title, r.ogrn, r.inn, r.type, r.address,
              r.settlement_id, r.closed)
    ), written AS (
      UPDATE med_organisations m
         SET title = c.title, short_title = c.short_title, ogrn = c.ogrn,
             inn = c.inn, type = c.type, address = c.address,
             settlement_id = c.settlement_id,
             retired_at = CASE WHEN c.closed THEN coalesce(m.retired_at, now()) END,
             updated_at = now()
        FROM changed c
       WHERE c.id = m.id
      RETURNING c.retiring
    )
    SELECT (count(*) FILTER (WHERE retiring))::int AS retired,
           (count(*) FILTER (WHERE NOT retiring))::int AS updated
      FROM written
  `);
  return { updated: rows[0]!.updated, retired: gone + rows[0]!.retired };
}

/** Loads a stream of FRMO records into the reference book. */
export async function loadFrmoRows(
  db: Db,
  batches: AsyncIterable<FrmoRow[]>,
): Promise<FrmoLoadReport> {
  return db.transaction(async (tx) => {
    await stageRows(tx, batches);
    await refusePartialFile(tx);
    await resolveSettlements(tx);

    const changes = await writeBook(tx);
    const inserted = await affected(
      tx,
      sql`
        INSERT INTO med_organisations
               (frmo_id, title, short_title, ogrn, inn, type, address,
                settlement_id, retired_at)
        SELECT r.oid, r.title, r.short_title, r.ogrn, r.inn, r.type, r.address,
               r.settlement_id, CASE WHEN r.closed THEN now() END
          FROM frmo_rows r
            ON CONFLICT (frmo_id) DO NOTHING
      `,
    );
    // A first load fills an empty table: without fresh statistics the joins
    // below are planned for a handful of rows.
    await tx.execute(sql`ANALYZE med_organisations`);
    // Second pass: a parent may stand after its subdivision in the file. A row
    // this run has already written carries the transaction's `now()` and is
    // counted above.
    const { rows: moved } = await tx.execute<{ updated: number }>(sql`
      WITH linked AS (
      UPDATE med_organisations m SET parent_id = l.parent_id, updated_at = now()
        FROM (SELECT r.oid, p.id AS parent_id, o.updated_at = now() AS counted
                FROM frmo_rows r
                JOIN med_organisations o ON o.frmo_id = r.oid
                LEFT JOIN frmo_rows pr ON pr.oid = r.parent_oid
                LEFT JOIN med_organisations p ON p.frmo_id = pr.oid) l
       WHERE l.oid = m.frmo_id AND m.parent_id IS DISTINCT FROM l.parent_id
      RETURNING l.counted
      )
      SELECT (count(*) FILTER (WHERE NOT counted))::int AS updated FROM linked
    `);
    changes.updated += moved[0]!.updated;

    const { rows } = await tx.execute<Record<string, number>>(sql`
      SELECT count(*)::int AS total,
             (count(*) FILTER (WHERE r.closed))::int AS closed,
             (count(*) FILTER (WHERE NOT r.closed AND r.settlement_rule = 'code'))::int AS by_code,
             (count(*) FILTER (WHERE NOT r.closed AND r.settlement_rule = 'city-region'))::int AS by_city_region,
             (count(*) FILTER (WHERE NOT r.closed AND r.settlement_rule = 'name'))::int AS by_name,
             (count(*) FILTER (WHERE NOT r.closed AND r.settlement_rule IS NULL))::int AS unresolved,
             (count(*) FILTER (WHERE p.oid IS NOT NULL))::int AS parents_set,
             (count(*) FILTER (WHERE r.parent_oid IS NOT NULL AND p.oid IS NULL))::int AS parents_outside
        FROM frmo_rows r LEFT JOIN frmo_rows p ON p.oid = r.parent_oid
    `);
    const c = rows[0]!;
    return {
      rows: { total: c.total!, closed: c.closed! },
      organisations: { inserted, ...changes },
      settlements: {
        byCode: c.by_code!,
        byCityRegion: c.by_city_region!,
        byName: c.by_name!,
        unresolved: c.unresolved!,
      },
      parents: { set: c.parents_set!, outsideFile: c.parents_outside! },
    };
  });
}

/** Loads an extracted FRMO CSV file. */
export function loadFrmoFile(db: Db, path: string): Promise<FrmoLoadReport> {
  return loadFrmoRows(db, readFrmoRows(path));
}
