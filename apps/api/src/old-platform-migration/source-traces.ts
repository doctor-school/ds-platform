import type pg from "pg";

import { ImportRefusal } from "./import-run.js";

/** One source record, as `migration_crosswalk` names it. */
export interface SourceRecordKey {
  readonly system: "bubble" | "directual";
  readonly entity: string;
  readonly id: string;
  /** The record's last change in the source. */
  readonly modifiedAt: Date | null;
}

/** What an earlier run made of a source record. */
export interface Carried {
  readonly targetId: string;
  readonly modifiedAt: Date | null;
}

export const traceKey = (r: Omit<SourceRecordKey, "modifiedAt">) =>
  `${r.system}:${r.entity}:${r.id}`;

/** Refuses a table whose rows cannot be told apart by their id. */
export function assertDistinctIds(records: readonly SourceRecordKey[]): void {
  const seen = new Set<string>();
  for (const r of records) {
    const key = traceKey(r);
    if (r.id === "" || seen.has(key))
      throw new ImportRefusal(
        `an empty or repeated id in raw_${r.system}.${r.entity}`,
      );
    seen.add(key);
  }
}

/** The records already carried whose source date moved. */
export const touchedRecords = <T extends SourceRecordKey>(
  records: readonly T[],
  carried: ReadonlyMap<string, Carried>,
): T[] =>
  records.filter((r) => {
    const held = carried.get(traceKey(r));
    return (
      held !== undefined &&
      r.modifiedAt !== null &&
      held.modifiedAt?.getTime() !== r.modifiedAt.getTime()
    );
  });

export async function readCarried(
  client: pg.ClientBase,
  targetTable: string,
): Promise<Map<string, Carried>> {
  const { rows } = await client.query<
    Omit<SourceRecordKey, "modifiedAt"> & Carried
  >(
    `SELECT source_system AS system, source_entity AS entity, source_id AS id,
            target_id AS "targetId", source_modified_at AS "modifiedAt"
       FROM migration_crosswalk
      WHERE target_table = $1`,
    [targetTable],
  );
  return new Map(
    rows.map((r) => [
      traceKey(r),
      { targetId: r.targetId, modifiedAt: r.modifiedAt },
    ]),
  );
}

export const BATCH = 5000;
export function* batches<T>(rows: readonly T[]): Generator<readonly T[]> {
  for (let i = 0; i < rows.length; i += BATCH) yield rows.slice(i, i + BATCH);
}

/** One crosswalk row per record carried by this run; the source date of `touched`. */
export async function writeTraces(
  client: pg.ClientBase,
  targetTable: string,
  carried: readonly {
    readonly record: SourceRecordKey;
    readonly targetId: string;
  }[],
  touched: readonly SourceRecordKey[],
): Promise<void> {
  for (const rows of batches(carried))
    await client.query(
      `INSERT INTO migration_crosswalk
         (source_system, source_entity, source_id, target_table, target_id,
          source_modified_at, first_run_at, last_run_at)
       SELECT s.system::migration_source_system, s.entity, s.id, $1::text, s.target,
              s.modified, now(), now()
         FROM unnest($2::text[], $3::text[], $4::text[], $5::uuid[], $6::timestamptz[])
           AS s(system, entity, id, target, modified)`,
      [
        targetTable,
        rows.map((r) => r.record.system),
        rows.map((r) => r.record.entity),
        rows.map((r) => r.record.id),
        rows.map((r) => r.targetId),
        rows.map((r) => r.record.modifiedAt),
      ],
    );
  for (const rows of batches(touched))
    await client.query(
      `UPDATE migration_crosswalk c
          SET source_modified_at = s.modified, last_run_at = now()
         FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[])
           AS s(system, entity, id, modified)
        WHERE c.source_system = s.system::migration_source_system
          AND c.source_entity = s.entity AND c.source_id = s.id`,
      [
        rows.map((r) => r.system),
        rows.map((r) => r.entity),
        rows.map((r) => r.id),
        rows.map((r) => r.modifiedAt),
      ],
    );
}
