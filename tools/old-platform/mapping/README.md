# Old-platform mapping register

Issue #4449, step 3 of the old-platform migration (#1825,
`apps/docs/content/specs/product/old-platform-migration/brief.md`): nothing of the old
platform is lost, so every column landed in the raw schemas (`../raw-load/`) has one
recorded decision about where it goes in the DS Platform model. The left side of the
register is generated from the raw schemas, so a column nobody decided on fails a
check.

| File                            | What it holds                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `inventory.csv`                 | one row per raw column: `raw_table, ordinal, raw_column, header, rows, non_empty` — generated, never edited by hand        |
| `register/<schema>.<table>.csv` | one file per raw table, one row per raw column: `raw_column, decision, target, rule, reason` — edited by the domain Issues |
| `inventory.mjs`                 | reads the raw schemas of a database and writes `inventory.csv`, then seeds the register                                    |
| `check.mjs`                     | the check (below); run in CI by `packages/db/src/old-platform-mapping-register.spec.ts`                                    |
| `csv.mjs`                       | RFC 4180 read/write shared by both scripts — headers hold spaces, Cyrillic, commas and quotes                              |

`raw_table` is `<schema>.<table>`. `raw_column` is the column name as landed (the key
of a register row); `header` is the original CSV header from `raw_meta.columns` for
`raw_bubble` / `raw_directual`, and the column's data type for `raw_supabase` (its
tables come from a SQL dump with their own types and have no CSV header). `rows` is
the table's row count; `non_empty` the rows where the column is neither NULL nor `''`.
The raw tables hold personal data: the inventory carries names and counts only, never
a value.

## Decisions

| `decision`     | `target`                               | `reason`                                |
| -------------- | -------------------------------------- | --------------------------------------- |
| `map`          | an existing DS column, `table.column`  | optional                                |
| `model-change` | the proposed DS column, `table.column` | required — the product reason           |
| `park`         | empty — the column stays in raw        | required — why, or which future feature |
| `undecided`    | —                                      | — (only until its domain Issue lands)   |

A `model-change` row becomes `map` in the PR that adds its column to the schema, so the
check then resolves its target like any other `map` row; its reason stays.

There is no drop: a technical column (a Bubble `Modified Date`, an internal flag) is
`park` with that reason. `rule` is the transform in one line — a cast, a lookup
through the person crosswalk, an enum map. `table` and `column` are the database
(snake_case) names of the Drizzle schema in `packages/db/src/schema`.

## Commands

```bash
# Take the inventory of a database's raw schemas (read-only transaction, names and
# counts only) and seed the register: a missing table file is written with every
# column `undecided`, a new column of an existing file is appended as `undecided`,
# a row already there is never rewritten.
DATABASE_URL=… node tools/old-platform/mapping/inventory.mjs

# Seed the register from the committed inventory.csv only (no database).
node tools/old-platform/mapping/inventory.mjs seed

# The check. Non-strict (CI): fails on a register/inventory difference or an
# invalid row, prints the decision counts per schema. --strict also fails on any
# `undecided` — the end state of the register.
node tools/old-platform/mapping/check.mjs [--strict]
```

After a new raw load (#4421 adds tables), re-run the inventory against the database
the load went to and commit `inventory.csv` with the seeded register files; the
domain Issues then decide the new `undecided` rows. A column that disappeared from
raw stays in its register file and fails the check as a stale row until it is
removed by hand — so a vanished column is noticed, not silently forgotten.

## The check

`check.mjs` exits `1` when:

- an inventory column has no register row (unlisted), or an inventory table has no
  register file;
- a register row or file names a column or table the inventory does not have
  (stale), or a column is listed twice;
- a `decision` is not one of the four above;
- a `map` target is not a column of the Drizzle schema;
- a `model-change` target is not `table.column`, or a `park` has a target;
- a `model-change` or `park` has no reason;
- with `--strict`, any row is `undecided`.

It prints one JSON line per raw schema (`columns` and the count per decision) and
one `error:` line per finding — names only.
