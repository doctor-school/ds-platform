#!/usr/bin/env node
// tools/old-platform/mapping/check.mjs — the mapping register check (Issue #4449;
// README.md beside this file).
//
//   node tools/old-platform/mapping/check.mjs [--strict] [--inventory <csv>] [--register <dir>]
//
// Fails (exit 1) when the register and the inventory differ (an unlisted column, a
// table with no register file, a stale row or file, a column listed twice), on an
// invalid decision, a `map` target that is not a column of the Drizzle schema
// (packages/db/src/schema), a `model-change` without a `table.column` target, a
// `park` with a target, and a `model-change` / `park` without a reason. `--strict`
// also fails on any `undecided` row — the end state of the register. Prints one
// line per error and one JSON line per raw schema with its decision counts. The
// files hold names only, so every line is names and counts.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { INVENTORY_HEADER, REGISTER_HEADER, readTable } from "./csv.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const SCHEMA_INDEX = join(ROOT, "packages/db/src/schema/index.ts");

export const DECISIONS = ["map", "model-change", "park", "undecided"];
const TABLE_COLUMN = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;

/** Every `table.column` of the Drizzle schema, by the DB (snake_case) names. */
export async function drizzleColumns() {
  const { tsImport } = await import("tsx/esm/api");
  const parent = pathToFileURL(SCHEMA_INDEX).href;
  const schema = await tsImport(parent, parent);
  const { getTableConfig, PgTable } = await tsImport(
    "drizzle-orm/pg-core",
    parent,
  );
  const { is } = await tsImport("drizzle-orm", parent);
  const columns = new Set();
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    for (const column of config.columns)
      columns.add(`${config.name}.${column.name}`);
  }
  return columns;
}

/**
 * The check over already-read files: `inventory` = rows of inventory.csv,
 * `registers` = Map of file name → text, `schemaColumns` = Set of `table.column`.
 */
export function checkRegister({ inventory, registers, schemaColumns, strict }) {
  const errors = [];
  const byTable = new Map();
  for (const row of inventory) {
    if (!byTable.has(row.raw_table)) byTable.set(row.raw_table, []);
    byTable.get(row.raw_table).push(row.raw_column);
  }
  const counts = new Map(); // schema → { columns, map, model-change, park, undecided }
  const count = (table, decision) => {
    const schema = table.split(".")[0];
    if (!counts.has(schema))
      counts.set(
        schema,
        Object.fromEntries([["columns", 0], ...DECISIONS.map((d) => [d, 0])]),
      );
    const c = counts.get(schema);
    c.columns++;
    if (decision in c) c[decision]++;
  };

  for (const file of registers.keys()) {
    const table = file.replace(/\.csv$/, "");
    if (!byTable.has(table))
      errors.push(
        `${file}: stale register file — ${table} is not in the inventory`,
      );
  }
  for (const [table, columns] of byTable) {
    const file = `${table}.csv`;
    if (!registers.has(file)) {
      errors.push(`${table}: no register file ${file}`);
      columns.forEach(() => count(table, "undecided"));
      continue;
    }
    let rows;
    try {
      rows = readTable(registers.get(file), REGISTER_HEADER, file);
    } catch (error) {
      errors.push(error.message);
      continue;
    }
    const listed = new Set();
    for (const row of rows) {
      const at = `${file}: ${row.raw_column}`;
      if (listed.has(row.raw_column)) errors.push(`${at}: listed twice`);
      listed.add(row.raw_column);
      if (!columns.includes(row.raw_column)) {
        errors.push(`${at}: stale row — the column is not in the inventory`);
        continue;
      }
      count(table, row.decision);
      const { decision, target, reason } = row;
      if (!DECISIONS.includes(decision)) {
        errors.push(
          `${at}: invalid decision ${JSON.stringify(decision)} (one of ${DECISIONS.join(", ")}; nothing is dropped — a technical column is park)`,
        );
        continue;
      }
      if (decision === "map" && !schemaColumns.has(target))
        errors.push(
          `${at}: map target ${JSON.stringify(target)} is not a column of the Drizzle schema`,
        );
      if (decision === "model-change" && !TABLE_COLUMN.test(target))
        errors.push(`${at}: model-change needs a target table.column`);
      if (decision === "park" && target !== "")
        errors.push(`${at}: park takes no target`);
      if (
        (decision === "model-change" || decision === "park") &&
        reason.trim() === ""
      )
        errors.push(`${at}: ${decision} needs a reason`);
      if (strict && decision === "undecided")
        errors.push(`${at}: undecided (--strict)`);
    }
    for (const column of columns)
      if (!listed.has(column))
        errors.push(
          `${file}: ${column}: unlisted — the inventory column has no register row`,
        );
  }
  const summary = [...counts].sort().map(([schema, c]) => ({ schema, ...c }));
  return { errors, summary };
}

function parseArgs(argv) {
  const args = {
    strict: false,
    inventory: join(HERE, "inventory.csv"),
    register: join(HERE, "register"),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--strict") args.strict = true;
    else if (argv[i] === "--inventory") args.inventory = resolve(argv[++i]);
    else if (argv[i] === "--register") args.register = resolve(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  return args;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const inventory = readTable(
    readFileSync(args.inventory, "utf8"),
    INVENTORY_HEADER,
    "inventory.csv",
  );
  const registers = new Map();
  for (const file of readdirSync(args.register)
    .filter((f) => f.endsWith(".csv"))
    .sort())
    registers.set(file, readFileSync(join(args.register, file), "utf8"));
  const { errors, summary } = checkRegister({
    inventory,
    registers,
    schemaColumns: await drizzleColumns(),
    strict: args.strict,
  });
  for (const line of summary) process.stdout.write(`${JSON.stringify(line)}\n`);
  for (const error of errors) process.stdout.write(`error: ${error}\n`);
  process.stdout.write(
    `${errors.length === 0 ? "ok" : `${errors.length} error(s)`}${args.strict ? " (strict)" : ""}\n`,
  );
  return errors.length === 0 ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`check: ${error.message}\n`);
      process.exit(2);
    },
  );
}
