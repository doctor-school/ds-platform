import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// #4420 — the old-platform raw landing (tools/old-platform/raw-load). Synthetic
// fixtures only: every export file of the old platform carries personal data and
// never enters the repo or a test. Each run uses its own schema prefix, so the
// suite never touches the real `raw_*` schemas and drops everything it made.
type RawLoad = {
  tableNameFor(source: string, fileName: string): string;
  columnNamesFor(headers: readonly string[]): string[];
  loadAll(
    client: pg.ClientBase,
    options: { exportDir: string; prefix?: string },
  ): Promise<LoadResult[]>;
  reconcile(
    client: pg.ClientBase,
    options?: { prefix?: string },
  ): Promise<ReconcileRow[]>;
  precheck(exportDir: string): Promise<PrecheckRow[]>;
};
type LoadResult = {
  source: string;
  fileName: string;
  sourceObject: string | null;
  targetTable: string | null;
  outcome: "loaded" | "skipped";
  rowsInFile: number;
  rowsLoaded: number;
};
type ReconcileRow = {
  targetTable: string;
  rowsInFile: number;
  rowsLoaded: number;
  rowsNow: number;
};
type PrecheckRow = {
  source: string;
  fileName: string;
  sourceObject: string | null;
  targetTable: string | null;
  columns: number;
  rows: number;
  raggedRows: number;
};

const raw = (await import(
  new URL(
    "../../../../tools/old-platform/raw-load/raw-load.mjs",
    import.meta.url,
  ).href
)) as RawLoad;

const BUBBLE = "export_All-Users_2026-11-27_07-08-05.csv";
const BUBBLE_HEADER = '"first name",Город,email,email,,"say ""hi"""\r\n';
const BUBBLE_ROWS =
  'Ann,"Москва, центр",a@x.test,b@x.test,,"line1\r\nline2"\r\n' +
  'Bob,,c@x.test,,"","he said ""no"""\r\n';

const DUMP = `--
-- PostgreSQL database dump
--

CREATE SCHEMA auth;

CREATE TABLE auth.users (
    id uuid NOT NULL,
    email text
);

CREATE TABLE public.views_logs (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id text,
    event_id text
);

ALTER TABLE public.views_logs OWNER TO postgres;

COPY auth.users (id, email) FROM stdin;
\\.

COPY auth.schema_migrations (version) FROM stdin;
20171026211738
20171026211808
\\.

COPY public.views_logs (id, created_at, user_id, event_id) FROM stdin;
1\t2025-01-02 03:04:05+00\tu1\te1
2\t2025-01-02 03:04:06+00\t\\N\ttab\\there
3\t2025-01-02 03:04:07+00\tback\\\\slash\tnew\\nline
\\.

SELECT pg_catalog.setval('public.views_logs_id_seq', 3, true);
`;

function writeExport(dir: string): void {
  mkdirSync(join(dir, "bubble"));
  mkdirSync(join(dir, "directual"));
  mkdirSync(join(dir, "supabase"));
  writeFileSync(join(dir, "bubble", BUBBLE), "﻿" + BUBBLE_HEADER + BUBBLE_ROWS);
  writeFileSync(join(dir, "directual", "MailLog.csv"), ""); // empty file
  writeFileSync(join(dir, "directual", "city.csv"), "id;title\n"); // header only; Directual writes `;`
  writeFileSync(
    join(dir, "directual", "work_place.csv"),
    'id;title\r\n1;a, b\r\n2;"c; ""d"""\r\n',
  );
  writeFileSync(join(dir, "supabase", "db_cluster-test.backup"), DUMP);
}

describe("old-platform raw landing — naming (#4420)", () => {
  it("names a Bubble table by its type and a Directual table by its structure", () => {
    expect(raw.tableNameFor("bubble", BUBBLE)).toBe("users");
    expect(
      raw.tableNameFor(
        "bubble",
        "export_All--depricated--contacs-suppliers_2026-11-30_04-24-29.csv",
      ),
    ).toBe("depricated_contacs_suppliers");
    expect(raw.tableNameFor("directual", "MailLog.csv")).toBe("maillog");
  });

  it("keeps every header, names an empty one by position and suffixes duplicates", () => {
    expect(
      raw.columnNamesFor([
        "first name",
        "Город",
        "email",
        "email",
        "",
        'say "hi"',
      ]),
    ).toEqual([
      "first name",
      "Город",
      "email",
      "email_2",
      "column_5",
      'say "hi"',
    ]);
  });

  it("fits a header over the 63-byte identifier limit without a collision", () => {
    const long = "Ж".repeat(40); // 80 bytes in UTF-8
    const names = raw.columnNamesFor([long, long]);
    for (const n of names)
      expect(Buffer.byteLength(n, "utf8")).toBeLessThanOrEqual(63);
    expect(new Set(names).size).toBe(2);
  });
});

describe("old-platform raw landing — precheck (#4420)", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "raw-load-precheck-"));
    writeExport(dir);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("counts columns and data rows per file, quoted newlines included, without values", async () => {
    const rows = await raw.precheck(dir);
    const by = (t: string | null) => rows.find((r) => r.targetTable === t);
    expect(by("raw_bubble.users")).toMatchObject({
      columns: 6,
      rows: 2,
      raggedRows: 0,
    });
    expect(by("raw_directual.maillog")).toMatchObject({ columns: 0, rows: 0 });
    expect(by("raw_directual.city")).toMatchObject({ columns: 2, rows: 0 });
    expect(by("raw_directual.work_place")).toMatchObject({
      columns: 2,
      rows: 2,
      raggedRows: 0,
    });
    expect(by("raw_supabase.views_logs")).toMatchObject({
      columns: 4,
      rows: 3,
    });
    expect(
      rows.find((r) => r.sourceObject === "auth.schema_migrations"),
    ).toMatchObject({ targetTable: null, rows: 2 });
    expect(JSON.stringify(rows)).not.toContain("x.test");
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  "old-platform raw landing — load into the database (#4420, e2e)",
  () => {
    const prefix = `rawtest_${process.pid}_`;
    let client: pg.Client;
    let dir: string;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), "raw-load-"));
      writeExport(dir);
      client = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      for (const s of ["meta", "bubble", "directual", "supabase"]) {
        await client.query(`DROP SCHEMA IF EXISTS "${prefix}${s}" CASCADE`);
      }
      await client.end();
      rmSync(dir, { recursive: true, force: true });
    });

    it("lands every CSV row and header as text, values untouched", async () => {
      await raw.loadAll(client, { exportDir: dir, prefix });
      const cols = await client.query<{
        column_name: string;
        data_type: string;
      }>(
        `SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'users' ORDER BY ordinal_position`,
        [`${prefix}bubble`],
      );
      expect(cols.rows.map((c) => c.column_name)).toEqual([
        "first name",
        "Город",
        "email",
        "email_2",
        "column_5",
        'say "hi"',
      ]);
      expect(new Set(cols.rows.map((c) => c.data_type))).toEqual(
        new Set(["text"]),
      );
      const rows = await client.query<Record<string, string>>(
        `SELECT * FROM "${prefix}bubble".users ORDER BY "first name"`,
      );
      expect(rows.rows).toEqual([
        {
          "first name": "Ann",
          Город: "Москва, центр",
          email: "a@x.test",
          email_2: "b@x.test",
          column_5: "",
          'say "hi"': "line1\r\nline2",
        },
        {
          "first name": "Bob",
          Город: "",
          email: "c@x.test",
          email_2: "",
          column_5: "",
          'say "hi"': 'he said "no"',
        },
      ]);
      const headers = await client.query<{ header: string }>(
        `SELECT header FROM "${prefix}meta".columns
          WHERE target_table = $1 ORDER BY ordinal`,
        [`${prefix}bubble.users`],
      );
      expect(headers.rows.map((h) => h.header)).toEqual([
        "first name",
        "Город",
        "email",
        "email",
        "",
        'say "hi"',
      ]);
    });

    it("lands an empty and a header-only file as tables with 0 rows", async () => {
      const t = await client.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1`,
        [`${prefix}directual`],
      );
      expect(t.rows.map((r) => r.table_name)).toEqual([
        "city",
        "maillog",
        "work_place",
      ]);
      const wp = await client.query<{ title: string }>(
        `SELECT title FROM "${prefix}directual".work_place ORDER BY id`,
      );
      expect(wp.rows.map((r) => r.title)).toEqual(["a, b", 'c; "d"']);
      const n = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM "${prefix}directual".city`,
      );
      expect(n.rows[0]?.n).toBe("0");
    });

    it("restores the dump's public tables with their types and skips the engine schemas", async () => {
      const cols = await client.query<{
        column_name: string;
        data_type: string;
      }>(
        `SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'views_logs' ORDER BY ordinal_position`,
        [`${prefix}supabase`],
      );
      expect(cols.rows).toEqual([
        { column_name: "id", data_type: "bigint" },
        { column_name: "created_at", data_type: "timestamp with time zone" },
        { column_name: "user_id", data_type: "text" },
        { column_name: "event_id", data_type: "text" },
      ]);
      const rows = await client.query<{
        id: string;
        user_id: string | null;
        event_id: string;
      }>(
        `SELECT id, user_id, event_id FROM "${prefix}supabase".views_logs ORDER BY id`,
      );
      expect(rows.rows).toEqual([
        { id: "1", user_id: "u1", event_id: "e1" },
        { id: "2", user_id: null, event_id: "tab\there" },
        { id: "3", user_id: "back\\slash", event_id: "new\nline" },
      ]);
      const skipped = await client.query<{
        source_object: string;
        rows_in_file: string;
      }>(
        `SELECT source_object, rows_in_file FROM "${prefix}meta".loads
          WHERE outcome = 'skipped' ORDER BY source_object`,
      );
      expect(skipped.rows).toEqual([
        { source_object: "auth.schema_migrations", rows_in_file: "2" },
        { source_object: "auth.users", rows_in_file: "0" },
      ]);
      const engine = await client.query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema LIKE $1 AND table_name = 'schema_migrations'`,
        [`${prefix}%`],
      );
      expect(engine.rowCount).toBe(0);
    });

    it("logs rows and sha256 per file and reconciles rows loaded with rows in the file", async () => {
      const loads = await client.query<{ file_sha256: string }>(
        `SELECT file_sha256 FROM "${prefix}meta".loads WHERE outcome = 'loaded'`,
      );
      expect(loads.rowCount).toBe(5);
      for (const l of loads.rows)
        expect(l.file_sha256).toMatch(/^[0-9a-f]{64}$/);
      const rec = await raw.reconcile(client, { prefix });
      expect(
        rec.map((r) => [r.targetTable, r.rowsInFile, r.rowsLoaded, r.rowsNow]),
      ).toEqual([
        [`${prefix}bubble.users`, 2, 2, 2],
        [`${prefix}directual.city`, 0, 0, 0],
        [`${prefix}directual.maillog`, 0, 0, 0],
        [`${prefix}directual.work_place`, 2, 2, 2],
        [`${prefix}supabase.views_logs`, 3, 3, 3],
      ]);
    });

    it("a re-run over the same files yields the same counts", async () => {
      await raw.loadAll(client, { exportDir: dir, prefix });
      const rec = await raw.reconcile(client, { prefix });
      expect(rec.map((r) => [r.targetTable, r.rowsNow])).toEqual([
        [`${prefix}bubble.users`, 2],
        [`${prefix}directual.city`, 0],
        [`${prefix}directual.maillog`, 0],
        [`${prefix}directual.work_place`, 2],
        [`${prefix}supabase.views_logs`, 3],
      ]);
    });

    it("rolls a file back whole when a record has more fields than the header", async () => {
      writeFileSync(
        join(dir, "directual", "city.csv"),
        "id;title\n1;a;extra\n",
      );
      await expect(
        raw.loadAll(client, { exportDir: dir, prefix }),
      ).rejects.toThrow(/city\.csv: record 1 has 3 fields, the header has 2/);
      const n = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM "${prefix}directual".city`,
      );
      expect(n.rows[0]?.n).toBe("0");
    });
  },
);
