#!/usr/bin/env node
// tools/old-platform/raw-load/raw-load.mjs — land every old-platform export 1:1 in
// the raw_* schemas (Issue #4420; README.md beside this file).
//
//   node tools/old-platform/raw-load/raw-load.mjs precheck <export-dir>
//   DATABASE_URL=… node tools/old-platform/raw-load/raw-load.mjs load <export-dir>
//   DATABASE_URL=… node tools/old-platform/raw-load/raw-load.mjs reconcile
//
// <export-dir> holds `bubble/*.csv`, `directual/*.csv` and `supabase/<dump>` (a
// plain-SQL pg_dump). Every CSV becomes one table of `text` columns named by its
// original headers; the dump's `public` tables are restored with their own types
// into raw_supabase; the engine schemas (auth, storage, realtime, …) are skipped
// and their row counts logged. Each file loads in one transaction (drop + create +
// insert + count check + log row), so a re-run replaces a table from its file.
//
// The export files carry personal data: this script prints names and counts
// only, never a value. Node builtins + `pg` only.

import { createHash } from "node:crypto";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Postgres NAMEDATALEN - 1: a longer identifier is silently truncated. */
export const PG_NAME_MAX_BYTES = 63;
/** Postgres caps a statement at 65535 bind parameters. */
const MAX_PARAMS = 60000;
const MAX_BATCH_ROWS = 1000;
export const CSV_SOURCES = ["bubble", "directual"];
/** The field delimiter of each source's CSV export (Directual writes `;`). */
export const CSV_DELIMITER = { bubble: ",", directual: ";" };
export const DUMP_SOURCE = "supabase";
/** The dump schema restored into raw_supabase; every other schema is skipped. */
const DUMP_RESTORED_SCHEMA = "public";

// ---------------------------------------------------------------- names

/** `"…"` with embedded quotes doubled. */
export function quoteIdent(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

function truncateBytes(text, maxBytes) {
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const b = Buffer.byteLength(ch, "utf8");
    if (bytes + b > maxBytes) break;
    out += ch;
    bytes += b;
  }
  return out;
}

/**
 * The table of an export file: the file stem lower-cased, every run of
 * characters outside [a-z0-9] turned into one `_`. A Bubble file
 * `export_All-<type>_<YYYY-MM-DD>_<HH-MM-SS>.csv` is named by its <type> only, so a
 * later export of the same type replaces the same table.
 */
export function tableNameFor(source, fileName) {
  let stem = fileName.replace(/\.[^.]*$/, "");
  if (source === "bubble") {
    stem = stem
      .replace(/^export_All-/, "")
      .replace(/_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/, "");
  }
  const name = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (name === "")
    throw new Error(
      `${fileName}: no table name can be made from the file name`,
    );
  return truncateBytes(
    /^[0-9]/.test(name) ? `t_${name}` : name,
    PG_NAME_MAX_BYTES,
  );
}

/**
 * The column names of a CSV header: each header verbatim (quoted in SQL), an empty
 * one named `column_<position>`, a name over 63 bytes cut to fit, and a repeated
 * name suffixed `_2`, `_3`, … The original header text is kept in raw_meta.columns.
 */
export function columnNamesFor(headers) {
  const used = new Set();
  return headers.map((header, i) => {
    const base = truncateBytes(
      header === "" ? `column_${i + 1}` : header,
      PG_NAME_MAX_BYTES,
    );
    let name = base;
    for (let n = 2; used.has(name); n++) {
      const suffix = `_${n}`;
      name = truncateBytes(base, PG_NAME_MAX_BYTES - suffix.length) + suffix;
    }
    used.add(name);
    return name;
  });
}

// ---------------------------------------------------------------- reading

export async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * RFC 4180 records of a CSV file, streamed: `delimiter`-separated, `"`-quoted fields
 * may hold the delimiter, quotes (doubled) and line breaks; CRLF, LF or CR end a record; a
 * leading UTF-8 BOM is dropped; a line with no character at all is not a record.
 * Values are yielded exactly as written in the file (empty stays "").
 */
export async function* csvRecords(path, delimiter = ",") {
  const decoder = new StringDecoder("utf8");
  let record = [];
  let field = "";
  let started = false; // the current record has consumed a character
  let inQuotes = false;
  let quoteSeen = false; // a `"` inside quotes: an escape or the closing quote
  let skipLf = false;
  let first = true;

  function* consume(text) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (skipLf) {
        skipLf = false;
        if (ch === "\n") continue;
      }
      if (inQuotes) {
        if (quoteSeen) {
          quoteSeen = false;
          if (ch === '"') {
            field += '"';
            continue;
          }
          inQuotes = false; // closing quote; fall through to the plain handling
        } else if (ch === '"') {
          quoteSeen = true;
          continue;
        } else {
          field += ch;
          continue;
        }
      }
      if (ch === delimiter) {
        record.push(field);
        field = "";
        started = true;
      } else if (ch === "\n" || ch === "\r") {
        if (started || field !== "") {
          record.push(field);
          yield record;
        }
        record = [];
        field = "";
        started = false;
        skipLf = ch === "\r";
      } else if (ch === '"' && field === "" && !inQuotes) {
        inQuotes = true;
        started = true;
      } else {
        field += ch;
        started = true;
      }
    }
  }

  for await (const chunk of createReadStream(path)) {
    let text = decoder.write(chunk);
    if (first && text.length > 0) {
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      first = false;
    }
    yield* consume(text);
  }
  yield* consume(decoder.end());
  if (quoteSeen) {
    inQuotes = false;
    quoteSeen = false;
  }
  if (inQuotes)
    throw new Error(`${basename(path)}: the file ends inside a quoted field`);
  if (started || field !== "") {
    record.push(field);
    yield record;
  }
}

/** Decodes one field of COPY text format; `\N` is NULL. */
export function decodeCopyField(field) {
  if (field === "\\N") return null;
  if (!field.includes("\\")) return field;
  return field.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_, e) => {
    switch (e[0]) {
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "v":
        return "\v";
      case "x":
        return String.fromCharCode(parseInt(e.slice(1), 16));
      default:
        return /^[0-7]+$/.test(e) ? String.fromCharCode(parseInt(e, 8)) : e;
    }
  });
}

const COPY_RE =
  /^COPY ([A-Za-z0-9_"]+)\.([A-Za-z0-9_"]+) \((.*)\) FROM stdin;$/;
const CREATE_TABLE_RE = /^CREATE TABLE ([A-Za-z0-9_"]+)\.([A-Za-z0-9_"]+) \($/;
const unquote = (id) =>
  id.startsWith('"') ? id.slice(1, -1).replaceAll('""', '"') : id;

/**
 * The events of a plain-SQL pg_dump, streamed: `{ kind: "table", schema, table, ddl }`
 * for each CREATE TABLE, then `{ kind: "copy", schema, table, columns, rows }` where
 * `rows` is an async iterator of decoded COPY rows that MUST be drained before the
 * next event.
 */
export async function* dumpEvents(path) {
  const lines = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  const it = lines[Symbol.asyncIterator]();
  for (;;) {
    const { value: line, done } = await it.next();
    if (done) return;
    const create = CREATE_TABLE_RE.exec(line);
    if (create) {
      const body = [];
      for (;;) {
        const next = await it.next();
        if (next.done)
          throw new Error(
            `${basename(path)}: CREATE TABLE ${line} is not closed`,
          );
        if (next.value === ");") break;
        body.push(next.value);
      }
      yield {
        kind: "table",
        schema: unquote(create[1]),
        table: unquote(create[2]),
        body: body.join("\n"),
      };
      continue;
    }
    const copy = COPY_RE.exec(line);
    if (copy) {
      const columns = copy[3].split(", ").map(unquote);
      const fileName = basename(path);
      const rows = (async function* () {
        for (;;) {
          const next = await it.next();
          if (next.done)
            throw new Error(
              `${fileName}: COPY ${copy[1]}.${copy[2]} is not closed`,
            );
          if (next.value === "\\.") return;
          yield next.value.split("\t").map(decodeCopyField);
        }
      })();
      yield {
        kind: "copy",
        schema: unquote(copy[1]),
        table: unquote(copy[2]),
        columns,
        rows,
      };
    }
  }
}

// ---------------------------------------------------------------- files

function listFiles(exportDir) {
  const files = [];
  for (const source of CSV_SOURCES) {
    const dir = join(exportDir, source);
    for (const name of readdirSync(dir)
      .filter((n) => n.toLowerCase().endsWith(".csv"))
      .sort()) {
      files.push({
        source,
        fileName: name,
        path: join(dir, name),
        table: tableNameFor(source, name),
      });
    }
  }
  const dumpDir = join(exportDir, DUMP_SOURCE);
  for (const name of readdirSync(dumpDir).sort()) {
    if (statSync(join(dumpDir, name)).isFile()) {
      files.push({
        source: DUMP_SOURCE,
        fileName: name,
        path: join(dumpDir, name),
      });
    }
  }
  const seen = new Map();
  for (const f of files.filter((x) => x.table)) {
    const key = `${f.source}.${f.table}`;
    if (seen.has(key))
      throw new Error(`${f.fileName} and ${seen.get(key)} both land in ${key}`);
    seen.set(key, f.fileName);
  }
  return files;
}

const schemaOf = (prefix, source) => `${prefix}${source}`;

/**
 * Header-only / count-only pass over the real files (no database): per file its
 * columns and data rows, and per dump COPY block its rows — never a value.
 * `raggedRows` counts records whose field count differs from the header's.
 */
export async function precheck(exportDir, { prefix = "raw_" } = {}) {
  const out = [];
  for (const f of listFiles(exportDir)) {
    if (f.source === DUMP_SOURCE) {
      for await (const ev of dumpEvents(f.path)) {
        if (ev.kind !== "copy") continue;
        let rows = 0;
        let ragged = 0;
        for await (const r of ev.rows) {
          rows++;
          if (r.length !== ev.columns.length) ragged++;
        }
        const restored = ev.schema === DUMP_RESTORED_SCHEMA;
        out.push({
          source: f.source,
          fileName: f.fileName,
          sourceObject: `${ev.schema}.${ev.table}`,
          targetTable: restored
            ? `${schemaOf(prefix, f.source)}.${ev.table}`
            : null,
          columns: ev.columns.length,
          rows,
          raggedRows: ragged,
        });
      }
      continue;
    }
    let header = null;
    let rows = 0;
    let ragged = 0;
    for await (const r of csvRecords(f.path, CSV_DELIMITER[f.source])) {
      if (header === null) header = r;
      else {
        rows++;
        if (r.length !== header.length) ragged++;
      }
    }
    out.push({
      source: f.source,
      fileName: f.fileName,
      sourceObject: null,
      targetTable: `${schemaOf(prefix, f.source)}.${f.table}`,
      columns: header ? header.length : 0,
      rows,
      raggedRows: ragged,
    });
  }
  return out;
}

// ---------------------------------------------------------------- loading

export async function ensureSchemas(client, prefix = "raw_") {
  const sql = readFileSync(join(HERE, "schema.sql"), "utf8").replace(
    /\braw_(meta|bubble|directual|supabase)\b/g,
    (_, s) => quoteIdent(`${prefix}${s}`),
  );
  await client.query(sql);
}

async function insertBatches(client, target, columns, rows, fileName) {
  const width = columns.length;
  const per = Math.max(
    1,
    Math.min(MAX_BATCH_ROWS, Math.floor(MAX_PARAMS / Math.max(1, width))),
  );
  const colSql = columns.map(quoteIdent).join(", ");
  let batch = [];
  let count = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    const values = [];
    const tuples = batch.map((row, r) => {
      values.push(...row);
      return `(${row.map((_, c) => `$${r * width + c + 1}`).join(", ")})`;
    });
    await client.query(
      `INSERT INTO ${target} (${colSql}) VALUES ${tuples.join(", ")}`,
      values,
    );
    batch = [];
  };
  for await (const row of rows) {
    count++;
    if (row.length !== width) {
      throw new Error(
        `${fileName}: record ${count} has ${row.length} fields, the header has ${width}`,
      );
    }
    if (width === 0) continue;
    batch.push(row);
    if (batch.length >= per) await flush();
  }
  await flush();
  return count;
}

async function inTransaction(client, body) {
  await client.query("BEGIN");
  try {
    const result = await body();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function logLoad(client, prefix, entry) {
  await client.query(
    `INSERT INTO ${quoteIdent(`${prefix}meta`)}.loads
       (source, file_name, source_object, target_table, outcome, rows_in_file, rows_loaded, file_sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.source,
      entry.fileName,
      entry.sourceObject,
      entry.targetTable,
      entry.outcome,
      entry.rowsInFile,
      entry.rowsLoaded,
      entry.sha256,
    ],
  );
}

async function countRows(client, target) {
  const r = await client.query(`SELECT count(*)::bigint AS n FROM ${target}`);
  return Number(r.rows[0].n);
}

async function loadCsv(client, prefix, f, sha256) {
  const schema = schemaOf(prefix, f.source);
  const target = `${quoteIdent(schema)}.${quoteIdent(f.table)}`;
  const label = `${schema}.${f.table}`;
  return inTransaction(client, async () => {
    const records = csvRecords(f.path, CSV_DELIMITER[f.source]);
    const first = await records.next();
    const headers = first.done ? [] : first.value;
    const columns = columnNamesFor(headers);
    await client.query(`DROP TABLE IF EXISTS ${target}`);
    await client.query(
      `CREATE TABLE ${target} (${columns.map((c) => `${quoteIdent(c)} text`).join(", ")})`,
    );
    await client.query(
      `DELETE FROM ${quoteIdent(`${prefix}meta`)}.columns WHERE target_table = $1`,
      [label],
    );
    for (const [i, c] of columns.entries()) {
      await client.query(
        `INSERT INTO ${quoteIdent(`${prefix}meta`)}.columns (target_table, ordinal, column_name, header) VALUES ($1, $2, $3, $4)`,
        [label, i + 1, c, headers[i]],
      );
    }
    const rowsInFile = await insertBatches(
      client,
      target,
      columns,
      records,
      f.fileName,
    );
    const rowsLoaded = await countRows(client, target);
    if (rowsLoaded !== rowsInFile) {
      throw new Error(
        `${f.fileName}: ${rowsLoaded} rows landed, the file has ${rowsInFile}`,
      );
    }
    const entry = {
      source: f.source,
      fileName: f.fileName,
      sourceObject: null,
      targetTable: label,
      outcome: "loaded",
      rowsInFile,
      rowsLoaded,
      sha256,
    };
    await logLoad(client, prefix, entry);
    return entry;
  });
}

async function loadDump(client, prefix, f, sha256) {
  const schema = schemaOf(prefix, f.source);
  const tables = new Map(); // public table -> its CREATE TABLE body
  const results = [];
  for await (const ev of dumpEvents(f.path)) {
    if (ev.kind === "table") {
      if (ev.schema === DUMP_RESTORED_SCHEMA) tables.set(ev.table, ev.body);
      continue;
    }
    const sourceObject = `${ev.schema}.${ev.table}`;
    if (ev.schema !== DUMP_RESTORED_SCHEMA) {
      let rowsInFile = 0;
      for await (const row of ev.rows) if (row) rowsInFile++;
      const entry = {
        source: f.source,
        fileName: f.fileName,
        sourceObject,
        targetTable: null,
        outcome: "skipped",
        rowsInFile,
        rowsLoaded: 0,
        sha256,
      };
      await logLoad(client, prefix, entry);
      results.push(entry);
      continue;
    }
    const body = tables.get(ev.table);
    if (body === undefined)
      throw new Error(
        `${f.fileName}: COPY ${sourceObject} has no CREATE TABLE before it`,
      );
    const target = `${quoteIdent(schema)}.${quoteIdent(ev.table)}`;
    const label = `${schema}.${ev.table}`;
    const entry = await inTransaction(client, async () => {
      await client.query(`DROP TABLE IF EXISTS ${target}`);
      await client.query(`CREATE TABLE ${target} (\n${body}\n)`);
      const rowsInFile = await insertBatches(
        client,
        target,
        ev.columns,
        ev.rows,
        f.fileName,
      );
      const rowsLoaded = await countRows(client, target);
      if (rowsLoaded !== rowsInFile) {
        throw new Error(
          `${f.fileName}: ${sourceObject}: ${rowsLoaded} rows landed, the dump has ${rowsInFile}`,
        );
      }
      const e = {
        source: f.source,
        fileName: f.fileName,
        sourceObject,
        targetTable: label,
        outcome: "loaded",
        rowsInFile,
        rowsLoaded,
        sha256,
      };
      await logLoad(client, prefix, e);
      return e;
    });
    results.push(entry);
  }
  return results;
}

/** Lands every file of <exportDir>; returns one entry per table / skipped object. */
export async function loadAll(
  client,
  { exportDir, prefix = "raw_", log = () => {} },
) {
  await ensureSchemas(client, prefix);
  const results = [];
  for (const f of listFiles(exportDir)) {
    const sha256 = await sha256File(f.path);
    if (f.source === DUMP_SOURCE) {
      for (const e of await loadDump(client, prefix, f, sha256)) {
        results.push(e);
        log(e);
      }
    } else {
      const e = await loadCsv(client, prefix, f, sha256);
      results.push(e);
      log(e);
    }
  }
  return results;
}

/** The newest load per target table with its live count(*). */
export async function reconcile(client, { prefix = "raw_" } = {}) {
  const r = await client.query(
    `SELECT DISTINCT ON (target_table) target_table, rows_in_file, rows_loaded
       FROM ${quoteIdent(`${prefix}meta`)}.loads
      WHERE outcome = 'loaded'
      ORDER BY target_table, id DESC`,
  );
  const out = [];
  for (const row of r.rows) {
    const [schema, ...rest] = row.target_table.split(".");
    out.push({
      targetTable: row.target_table,
      rowsInFile: Number(row.rows_in_file),
      rowsLoaded: Number(row.rows_loaded),
      rowsNow: await countRows(
        client,
        `${quoteIdent(schema)}.${quoteIdent(rest.join("."))}`,
      ),
    });
  }
  return out;
}

// ---------------------------------------------------------------- CLI

async function main(argv) {
  const [verb, exportDir] = argv;
  const print = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  if (verb === "precheck" && exportDir) {
    for (const row of await precheck(exportDir)) print(row);
    return 0;
  }
  if ((verb === "load" && exportDir) || verb === "reconcile") {
    if (!process.env.DATABASE_URL) {
      process.stderr.write("raw-load: DATABASE_URL is not set\n");
      return 2;
    }
    const { default: pg } = await import("pg");
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    try {
      if (verb === "load") await loadAll(client, { exportDir, log: print });
      let bad = 0;
      for (const row of await reconcile(client)) {
        print(row);
        if (row.rowsInFile !== row.rowsLoaded || row.rowsLoaded !== row.rowsNow)
          bad++;
      }
      return bad === 0 ? 0 : 1;
    } finally {
      await client.end();
    }
  }
  process.stderr.write(
    "usage: raw-load.mjs precheck <export-dir> | load <export-dir> | reconcile\n",
  );
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      // This script's own messages name a file, a table and counts. A Postgres error
      // message can quote a value (a failed cast), so only its code and the
      // statement position are printed.
      const text = error.code
        ? `postgres error ${error.code}${error.table ? ` on ${error.table}` : ""}`
        : error.message;
      process.stderr.write(`raw-load: ${text}\n`);
      process.exit(1);
    },
  );
}
