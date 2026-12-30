import type pg from "pg";

const RAW_SCHEMAS = ["bubble", "directual", "supabase"] as const;
/** `supabase` holds the presence log alone. */
export type RawSchema = (typeof RAW_SCHEMAS)[number];

/** The raw layer of the old platform: which columns of which table a transform reads. */
export interface RawTable<
  Schema extends RawSchema = Exclude<RawSchema, "supabase">,
> {
  readonly schema: Schema;
  readonly table: string;
  readonly columns: readonly string[];
  /** Top-level fields read out of a column of JSON text, as the cell `<column>.<field>`. */
  readonly json?: {
    readonly column: string;
    readonly fields: readonly string[];
  };
}

/** One raw row; every cell is text, a null cell is "". An empty JSON field (null, `{}`) is "" too. */
export type RawCells = Record<string, string>;

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** `<prefix><schema>.<table>`, quoted. */
export const rawTableName = (prefix: string, t: RawTable<RawSchema>) =>
  `${ident(prefix + t.schema)}.${ident(t.table)}`;

/** The columns of `tables` the raw layer does not hold, as `raw_<schema>.<table>.<column>`. */
export async function missingRawColumns(
  client: pg.ClientBase,
  prefix: string,
  tables: readonly RawTable<RawSchema>[],
): Promise<string[]> {
  const { rows } = await client.query<{ s: string; t: string; c: string }>(
    `SELECT table_schema AS s, table_name AS t, column_name AS c
       FROM information_schema.columns
      WHERE table_schema = ANY($1::text[])`,
    [RAW_SCHEMAS.map((s) => prefix + s)],
  );
  const present = new Set(rows.map((r) => `${r.s}.${r.t}.${r.c}`));
  return tables.flatMap((t) =>
    [...t.columns, ...(t.json === undefined ? [] : [t.json.column])]
      .filter((c) => !present.has(`${prefix}${t.schema}.${t.table}.${c}`))
      .map((c) => `raw_${t.schema}.${t.table}.${c}`),
  );
}

/** The named columns only, so a run never holds a payload body or a service column in memory. */
export async function readRawTable(
  client: pg.ClientBase,
  prefix: string,
  t: RawTable,
): Promise<RawCells[]> {
  const cells = t.columns.map(
    (c) => `coalesce(${ident(c)}, '') AS ${ident(c)}`,
  );
  if (t.json !== undefined) {
    const { column, fields } = t.json;
    const c = ident(column);
    for (const f of fields)
      cells.push(
        `CASE WHEN ${c} IS JSON OBJECT
              THEN coalesce(nullif(${c}::json ->> ${literal(f)}, '{}'), '')
              ELSE '' END AS ${ident(`${column}.${f}`)}`,
      );
  }
  const { rows } = await client.query<RawCells>(
    `SELECT ${cells.join(", ")} FROM ${rawTableName(prefix, t)}`,
  );
  return rows;
}
