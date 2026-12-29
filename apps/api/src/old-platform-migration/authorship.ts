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

/**
 * Who wrote the rows of a table; `fields` names the columns the plan compares.
 * The trigger of the audit ledger records an insert with all its columns and an
 * update with the changed ones, whoever made it; the writes of an import have
 * the source «migration».
 */
export async function readAuthorship(
  client: pg.ClientBase,
  table: string,
  fields: Readonly<Record<string, string>>,
): Promise<(id: string) => Authorship> {
  const { rows } = await client.query<{
    id: string;
    made: boolean;
    edited: string[];
  }>(
    `SELECT l.metadata->'pk'->>'id' AS id,
            bool_or(l.event_type = $1 AND l.metadata->>'source' = 'migration') AS made,
            coalesce(array_agg(DISTINCT d.name) FILTER (
              WHERE l.event_type = $2 AND l.metadata->>'source' <> 'migration'
                AND d.name IS NOT NULL), '{}') AS edited
       FROM audit_ledger l
       LEFT JOIN LATERAL jsonb_object_keys(l.metadata->'diff') AS d(name)
         ON l.event_type = $2
      WHERE l.event_type IN ($1, $2)
      GROUP BY 1`,
    [`data.${table}.insert`, `data.${table}.update`],
  );
  const byId = new Map(
    rows.map((r) => [
      r.id,
      {
        made: r.made,
        edited: new Set(r.edited.flatMap((c) => fields[c] ?? [])),
      },
    ]),
  );
  const nobody: Authorship = { made: false, edited: new Set() };
  return (id) => byId.get(id) ?? nobody;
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
