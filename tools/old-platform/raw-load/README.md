# Old-platform raw landing (`raw_*` schemas)

Issue #4420, step 1 of the old-platform migration (#1825): every export of the old
Doctor.School platform lands **1:1, raw** in the platform database, so nothing is
lost and everything sits in one DB. Mapping into the DS model is later work; these
schemas stay the archive of anything not yet mapped.

| Schema          | What lands there                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `raw_bubble`    | one table per Bubble CSV (`export_All-<type>_<date>_<time>.csv` → `<type>`), comma-separated                                                                                    |
| `raw_directual` | one table per Directual CSV (`<structure>.csv` → `<structure>`), `;`-separated                                                                                                  |
| `raw_supabase`  | the `public` tables of the Supabase plain-SQL dump, with their own column types; the engine schemas (`auth`, `storage`, `realtime`, `pgsodium`, `vault`) are skipped and logged |
| `raw_meta`      | `loads` — one row per file / dump COPY block per run (rows in the file, rows loaded, sha256); `columns` — the original header text of every CSV column                          |

Table names are the file stem lower-cased with every run of other characters turned
into `_`. Every CSV column is `text`, named by its header verbatim (quoted in SQL): an
empty header becomes `column_<position>`, a repeated one gets `_2`, `_3`, …, one over
Postgres's 63-byte identifier limit is cut to fit — the original header always stays
in `raw_meta.columns`. Values are stored exactly as written (an empty field is `''`);
no row is dropped, a record with a different field count than the header fails the
file.

The schemas live outside the Drizzle app schema: drizzle-kit reads `public` only, so
no app migration, `drizzle-kit check` or app code sees them.

## Commands

```bash
# 1. No database: columns and data rows per file, no value printed.
node tools/old-platform/raw-load/raw-load.mjs precheck <export-dir>

# 2. Load (re-runnable: each file is drop + create + insert + count check + log row
#    in one transaction), then print the reconciliation.
DATABASE_URL=… node tools/old-platform/raw-load/raw-load.mjs load <export-dir>

# 3. Reconciliation only: per table rows in the file, rows loaded, live count(*).
DATABASE_URL=… node tools/old-platform/raw-load/raw-load.mjs reconcile
```

`<export-dir>` holds `bubble/`, `directual/` and `supabase/`. Output is one JSON line
per file or table, names and counts only; a Postgres error prints its code, never its
message (a failed cast quotes the value). `reconcile.sql` is the same reconciliation
as plain SQL, per source. Exit `0` = every table's rows loaded = rows in its file =
rows now.

The export files carry personal data: they never enter git, CI, an artifact or an
image, and the loader never runs against the dev stand or a test database with them —
tests use synthetic fixtures (`apps/api/test/db/old-platform-raw-load.e2e-spec.ts`).

## Production run

Not yet available: no existing key-free mechanism puts a file from the operator's
machine onto a prod host. The prod keys are forced commands with fixed verbs
(`ds-deploy-entrypoint`, `ds-read-entrypoint`), the read path is read-only, and the
033 / 043 one-off precedents assume an operator shell on the API host. The route is
an owner decision tracked on #4420.
