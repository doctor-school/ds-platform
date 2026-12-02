#!/usr/bin/env node
// tools/old-platform/mapping/inventory.mjs — the left side of the mapping register
// (Issue #4449; README.md beside this file).
//
//   DATABASE_URL=… node tools/old-platform/mapping/inventory.mjs [--inventory <csv>] [--register <dir>]
//   node tools/old-platform/mapping/inventory.mjs seed [--inventory <csv>] [--register <dir>]
//
// The first form reads every table of the raw schemas (raw_bubble, raw_directual,
// raw_supabase) and writes inventory.csv — `raw_table, ordinal, raw_column, header,
// rows, non_empty` — then seeds the register. `seed` only seeds the register from
// an existing inventory.csv. Seeding writes a missing `<schema>.<table>.csv` with
// every column `undecided` and appends a new column of an existing file as
// `undecided`; it never rewrites or removes a row already there (a stale row is
// left for check.mjs to report).
//
// The raw tables carry personal data: this script reads names and counts only
// (`count(*)`, `count(*) FILTER (…)`), never a value, and prints names and counts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatCsv,
  INVENTORY_HEADER,
  REGISTER_HEADER,
  readTable,
} from "./csv.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const RAW_SCHEMAS = ["raw_bubble", "raw_directual", "raw_supabase"];
/** CSV-loaded schemas: their original headers sit in raw_meta.columns. */
const CSV_SCHEMAS = new Set(["raw_bubble", "raw_directual"]);

function quoteIdent(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

/** The inventory rows of every raw table, read through `client` (a `pg` client). */
export async function readInventory(client, log = () => {}) {
  const { rows: tables } = await client.query(
    `SELECT table_schema, table_name FROM information_schema.tables
      WHERE table_schema = ANY($1) AND table_type = 'BASE TABLE'
      ORDER BY table_schema, table_name`,
    [RAW_SCHEMAS],
  );
  const out = [];
  for (const { table_schema: schema, table_name: table } of tables) {
    const rawTable = `${schema}.${table}`;
    const { rows: columns } = await client.query(
      `SELECT ordinal_position AS ordinal, column_name, data_type
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position`,
      [schema, table],
    );
    let headers = columns.map((c) => c.data_type);
    if (CSV_SCHEMAS.has(schema)) {
      const { rows: meta } = await client.query(
        `SELECT ordinal, column_name, header FROM raw_meta.columns
          WHERE target_table = $1 ORDER BY ordinal`,
        [rawTable],
      );
      const same =
        meta.length === columns.length &&
        meta.every((m, i) => m.column_name === columns[i].column_name);
      if (!same)
        throw new Error(
          `${rawTable}: raw_meta.columns (${meta.length}) does not match the table's ${columns.length} columns`,
        );
      headers = meta.map((m) => m.header);
    }
    const filters = columns.map(
      (c, i) =>
        `count(*) FILTER (WHERE ${quoteIdent(c.column_name)} IS NOT NULL AND ${quoteIdent(c.column_name)}::text <> '') AS c${i}`,
    );
    const {
      rows: [counts],
    } = await client.query(
      `SELECT count(*) AS n${filters.length ? `, ${filters.join(", ")}` : ""}
         FROM ${quoteIdent(schema)}.${quoteIdent(table)}`,
    );
    columns.forEach((c, i) =>
      out.push({
        raw_table: rawTable,
        ordinal: String(i + 1),
        raw_column: c.column_name,
        header: headers[i],
        rows: String(counts.n),
        non_empty: String(counts[`c${i}`]),
      }),
    );
    log({ table: rawTable, columns: columns.length, rows: Number(counts.n) });
  }
  return out;
}

export function writeInventory(path, rows) {
  writeFileSync(
    path,
    formatCsv(
      INVENTORY_HEADER,
      rows.map((r) => INVENTORY_HEADER.map((k) => r[k])),
    ),
  );
}

/**
 * Seeds the register from the inventory rows: a missing table file is written with
 * every column `undecided`; an existing file gets its missing columns appended as
 * `undecided`, its rows kept verbatim. Returns one `{ table, file, added }` per table.
 */
export function seedRegister(inventory, registerDir) {
  mkdirSync(registerDir, { recursive: true });
  const byTable = new Map();
  for (const row of inventory) {
    if (!byTable.has(row.raw_table)) byTable.set(row.raw_table, []);
    byTable.get(row.raw_table).push(row.raw_column);
  }
  const result = [];
  for (const [table, columns] of byTable) {
    const file = join(registerDir, `${table}.csv`);
    const existing = existsSync(file)
      ? readTable(readFileSync(file, "utf8"), REGISTER_HEADER, `${table}.csv`)
      : [];
    const listed = new Set(existing.map((r) => r.raw_column));
    const added = columns.filter((c) => !listed.has(c));
    if (existing.length > 0 && added.length === 0) {
      result.push({ table, file: "kept", added: 0 });
      continue;
    }
    const rows = [
      ...existing.map((r) => REGISTER_HEADER.map((k) => r[k])),
      ...added.map((c) => [c, "undecided", "", "", ""]),
    ];
    writeFileSync(file, formatCsv(REGISTER_HEADER, rows));
    result.push({
      table,
      file: existing.length ? "extended" : "created",
      added: added.length,
    });
  }
  return result;
}

function parseArgs(argv) {
  const args = {
    seedOnly: false,
    inventory: join(HERE, "inventory.csv"),
    register: join(HERE, "register"),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "seed" && i === 0) args.seedOnly = true;
    else if (argv[i] === "--inventory") args.inventory = resolve(argv[++i]);
    else if (argv[i] === "--register") args.register = resolve(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  return args;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
  let inventory;
  if (args.seedOnly) {
    inventory = readTable(
      readFileSync(args.inventory, "utf8"),
      INVENTORY_HEADER,
      "inventory.csv",
    );
  } else {
    if (!process.env.DATABASE_URL) {
      process.stderr.write("inventory: DATABASE_URL is not set\n");
      return 2;
    }
    const { default: pg } = await import("pg");
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    try {
      // Read-only: the inventory never writes to the database.
      await client.query("BEGIN READ ONLY");
      inventory = await readInventory(client, print);
      await client.query("COMMIT");
    } finally {
      await client.end();
    }
    writeInventory(args.inventory, inventory);
  }
  for (const line of seedRegister(inventory, args.register)) print(line);
  const tables = new Set(inventory.map((r) => r.raw_table));
  print({ tables: tables.size, columns: inventory.length });
  return 0;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      // A Postgres error message can quote a value: print its code only.
      const text = error.code ? `postgres error ${error.code}` : error.message;
      process.stderr.write(`inventory: ${text}\n`);
      process.exit(1);
    },
  );
}
