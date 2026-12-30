import type pg from "pg";

import { ImportRefusal } from "./import-run.js";
import { readCarried, type Carried } from "./source-traces.js";

/** Who wrote a stored row, read from the audit ledger. */
export interface Authorship {
  /** The migration inserted it. */
  readonly made: boolean;
  /** The columns, by their field names here, that somebody else has changed. */
  readonly edited: ReadonlySet<string>;
}

/** The columns the plan compares, by their field names in it. */
export type ComparedFields = Readonly<Record<string, string>>;

const nobody: Authorship = { made: false, edited: new Set() };

/**
 * Who wrote the rows of several tables, in one scan of the ledger: it has no
 * index for this, and on stage it holds millions of rows. The trigger of the
 * audit ledger records an insert with all its columns and an update with the
 * changed ones, whoever made it; the writes of an import have the source
 * «migration».
 */
export async function readAuthorships<T extends string>(
  client: pg.ClientBase,
  tables: Readonly<Record<T, ComparedFields>>,
): Promise<(table: T, id: string) => Authorship> {
  const names = Object.keys(tables) as T[];
  const { rows } = await client.query<{
    table: T;
    id: string;
    made: boolean;
    edited: string[];
  }>(
    `SELECT split_part(l.event_type, '.', 2) AS "table",
            l.metadata->'pk'->>'id' AS id,
            bool_or(l.event_type = ANY($1::text[]) AND l.metadata->>'source' = 'migration') AS made,
            coalesce(array_agg(DISTINCT d.name) FILTER (
              WHERE l.event_type = ANY($2::text[]) AND l.metadata->>'source' <> 'migration'
                AND d.name IS NOT NULL), '{}') AS edited
       FROM audit_ledger l
       LEFT JOIN LATERAL jsonb_object_keys(l.metadata->'diff') AS d(name)
         ON l.event_type = ANY($2::text[])
      WHERE l.event_type = ANY($1::text[] || $2::text[])
      GROUP BY 1, 2`,
    [
      names.map((t) => `data.${t}.insert`),
      names.map((t) => `data.${t}.update`),
    ],
  );
  const known = new Map(
    rows.map((r) => [
      `${r.table} ${r.id}`,
      {
        made: r.made,
        edited: new Set(r.edited.flatMap((c) => tables[r.table][c] ?? [])),
      },
    ]),
  );
  return (table, id) => known.get(`${table} ${id}`) ?? nobody;
}

/** Who wrote the rows of one table. */
export async function readAuthorship(
  client: pg.ClientBase,
  table: string,
  fields: ComparedFields,
): Promise<(id: string) => Authorship> {
  const wrote = await readAuthorships(client, { [table]: fields });
  return (id) => wrote(table, id);
}

/** What earlier runs carried into `table`; refuses a crosswalk row that points at none of `rows`. */
export async function readCarriedTo(
  client: pg.ClientBase,
  table: string,
  rows: readonly { readonly id: string }[],
): Promise<ReadonlyMap<string, Carried>> {
  const known = new Set(rows.map((r) => r.id));
  const carried = await readCarried(client, table);
  const lost = [...carried.values()].filter((c) => !known.has(c.targetId));
  if (lost.length > 0)
    throw new ImportRefusal(
      `${lost.length} crosswalk row(s) point at no row of ${table}`,
    );
  return carried;
}

/** What a source changes in a stored row, and what it may not. Undefined: the source says nothing. */
export function sourceChanges<V extends object>(
  held: V & Authorship,
  open: boolean,
  source: Partial<V>,
): { patch: Partial<V>; kept: string[] } {
  const patch: Partial<V> = {};
  const kept: string[] = [];
  const plain = (v: unknown) => (v instanceof Date ? v.getTime() : v);
  for (const field of Object.keys(source) as (keyof V & string)[]) {
    if (
      source[field] === undefined ||
      plain(source[field]) === plain(held[field])
    )
      continue;
    if (open && held.made && !held.edited.has(field))
      patch[field] = source[field];
    else kept.push(field);
  }
  return { patch, kept };
}
