// node --test tools/deploy/migration-guard.test.mjs
// The release pre-flight's migration guard (#4649; release-cycle spec §10.12 item 1):
// a contracting migration — it destroys data, or an app rollback cannot run against
// it — holds unless its register entry, decided at merge (#4704), releases it. The
// classifier reads the PostgreSQL AST against an allowlist and is pinned against
// the real `apps/api/drizzle/*.sql`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  classifyMigration,
  migrationChanges,
  migrationGuard,
  readRegisterAt,
  REGISTER_PATH,
  registerEntryProblem,
  reviewPrMigrations,
} from "./migration-guard.mjs";

/** The committed register (`apps/api/migration-review.json`). */
const realRegister = () =>
  JSON.parse(
    readFileSync(new URL(`../../${REGISTER_PATH}`, import.meta.url), "utf8"),
  );

const real = (file) =>
  readFileSync(
    new URL(`../../apps/api/drizzle/${file}`, import.meta.url),
    "utf8",
  );

const holdsOf = async (sql) => (await classifyMigration(sql)).holds;
const reasons = (holds) => holds.map((h) => h.reason).join("\n");

describe("classifyMigration — real migrations", () => {
  for (const file of [
    "0081_043_old_platform_people.sql", // new table + FK + audit trigger on it
    "0084_007_event_cancellation.sql", // a CHECK narrowing columns the code already writes
    "0085_030_project_sought_expert.sql", // FK / CHECK on columns it adds to an existing table
    "0086_030_project_show_on_home.sql", // ADD COLUMN boolean DEFAULT true NOT NULL
    "0087_4603_regions_settlements.sql", // new tables, FK, (unique) indexes
    "0088_024_lesson_video_kinescope.sql", // types, enum ADD VALUE, tables, trigger
    "0004_audit_ledger_partman.sql", // pg_partman create_parent, no retention
    // A CHECK widened by drop and same-name re-add on the same table.
    "0047_congress_program_committee_role.sql",
    "0063_telegram_connector.sql",
    "0072_048_vk_connector.sql",
  ]) {
    it(`${file} is not contracting`, async () => {
      const res = await classifyMigration(real(file));
      assert.deepEqual(res.holds, []);
      assert.equal(res.contracting, false);
    });
  }

  const held = {
    "0008_registrations_unique.sql": /DeleteStmt public\.registrations/, // dedupe before a unique index
    "0028_cultured_princess_powerful.sql": /DROP COLUMN name/,
    "0030_event_directions_rename.sql": /RenameStmt/,
    "0036_speaker_cutover.sql": /DROP TABLE event_speakers/,
    "0046_event_kinds_and_audience.sql": /DO block: DeleteStmt/,
    "0053_events_hide_sign_up_count_default_on.sql":
      /UpdateStmt public\.events SET hide_sign_up_count — rewrites/,
    // ADD COLUMN … DEFAULT … NOT NULL, then DROP DEFAULT: a rollback's inserts omit it
    "0055_projects_catalog.sql": /DROP DEFAULT stage/,
    "0089_4604_migration_provenance.sql": /RENAME VALUE/,
    // EXECUTE format(…): dynamic SQL is readable only as a lone string literal
    "0082_agent_ro_read_schema.sql": /DO block: EXECUTE of dynamic SQL/,
    "0090_4561_agent_ro_views_derived.sql": /DO block: EXECUTE of dynamic SQL/,
    // ADD COLUMN … NOT NULL without a DEFAULT on an existing table: the previous
    // release's inserts omit the column (shipped; it never re-enters a range).
    "0083_043_old_platform_consent_source.sql":
      /ADD COLUMN consent_source NOT NULL\) without a DEFAULT/,
    // CREATE OR REPLACE of a raising trigger function (shipped; round 3 decision 1).
    "0058_points_ledger.sql":
      /function points_postings_append_only: CREATE OR REPLACE … RETURNS trigger whose body raises/,
    // Write fences on existing tables (shipped; round 3 decision 1).
    "0032_speaker_migration_cutover.sql":
      /CreateTrigStmt event_speakers_migration_fence_before_write ON public\.event_speakers .*BEFORE/,
    "0059_points_rule_book.sql":
      /CreateTrigStmt points_rule_versions_no_mutate ON public\.points_rule_versions .*BEFORE/,
    "0060_points_engine.sql":
      /function points_rule_versions_immutable: CREATE OR REPLACE … RETURNS trigger whose body raises/,
  };
  for (const [file, reason] of Object.entries(held)) {
    it(`${file} holds, naming the statement`, async () => {
      const res = await classifyMigration(real(file));
      assert.equal(res.contracting, true);
      assert.ok(
        res.holds.some((h) => reason.test(h.reason)),
        reasons(res.holds),
      );
      for (const h of res.holds) assert.ok(h.statement.length > 0);
    });
  }

  it("0089 holds its DROP CONSTRAINT of a name that is neither _fk nor _check, and its RENAME VALUEs, each named (DROP NOT NULL passes)", async () => {
    const holds = await holdsOf(real("0089_4604_migration_provenance.sql"));
    assert.equal(holds.length, 3, reasons(holds));
    assert.match(
      holds[0].reason,
      /DROP CONSTRAINT old_platform_people_old_id_present\) — /,
    );
    for (const h of holds.slice(1)) assert.match(h.reason, /RENAME VALUE/);
    assert.match(holds[1].statement, /'form-registrant' TO 'form-checkbox'/);
    assert.match(holds[2].statement, /'bulk-2023' TO 'no-evidence'/);
  });

  // An added column backfilled and made required without a DEFAULT (round 4, decision 1).
  for (const [file, cols] of [
    [
      "0046_event_kinds_and_audience.sql",
      ["kind_id", "audience", "default_audience"],
    ],
    ["0055_projects_catalog.sql", ["role_id"]],
  ]) {
    it(`${file} holds SET NOT NULL on ${cols.join(", ")}`, async () => {
      const text = reasons(await holdsOf(real(file)));
      for (const col of cols) {
        assert.match(
          text,
          new RegExp(
            `SET NOT NULL ${col}\\) — a column this migration added, without a DEFAULT`,
          ),
        );
      }
    });
  }
});

describe("classifyMigration — allowlisted statements pass", () => {
  for (const sql of [
    `CREATE TABLE "t" ("id" uuid PRIMARY KEY NOT NULL);`,
    `CREATE TABLE IF NOT EXISTS public.t (id int);`,
    `CREATE INDEX "t_idx" ON "projects" USING btree ("a");`,
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "t_key" ON "projects" ("a");`,
    `CREATE INDEX "t_lower" ON "projects" (lower("a")) WHERE "b" IS NOT NULL;`,
    `CREATE SCHEMA IF NOT EXISTS agent_ro;`,
    `CREATE SEQUENCE "s" START 1;`,
    `CREATE VIEW v AS SELECT 1;`,
    `CREATE OR REPLACE VIEW agent_ro.users AS SELECT id FROM public.users;`,
    `CREATE TYPE "public"."k" AS ENUM('a', 'b');`,
    `CREATE ROLE r NOLOGIN;`,
    `CREATE EXTENSION IF NOT EXISTS pg_trgm;`,
    `CREATE TABLE "fresh" ("id" int);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON "fresh" FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
    `ALTER TABLE "projects" ADD COLUMN "note" text;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "n" integer DEFAULT 0 NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "a" uuid DEFAULT gen_random_uuid() NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "a" text GENERATED ALWAYS AS (lower(b)) STORED;`,
    `ALTER TABLE "projects" ADD COLUMN "id2" integer GENERATED ALWAYS AS IDENTITY;`,
    // A constraint on columns this migration added: the previous release never writes them.
    `ALTER TABLE "projects" ADD COLUMN "n" integer;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" > 0) NOT VALID;`,
    `ALTER TABLE "projects" ADD COLUMN "b" uuid;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "f" FOREIGN KEY ("b") REFERENCES "x"("id") ON DELETE cascade ON UPDATE no action;`,
    `ALTER TABLE "projects" ADD COLUMN "b" uuid;--> statement-breakpoint\nDO $$ BEGIN ALTER TABLE "projects" ADD CONSTRAINT "projects_b_x_id_fk" FOREIGN KEY ("b") REFERENCES "x"("id"); EXCEPTION WHEN duplicate_object THEN null; END $$;`,
    `ALTER TABLE "projects" ADD COLUMN "s" text, ADD COLUMN "k" int;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "u" UNIQUE ("s", "k");`,
    // Relaxing: an FK or a CHECK by drizzle's suffix, or a constraint this migration added.
    `ALTER TABLE "projects" DROP CONSTRAINT "projects_owner_users_id_fk";`,
    `ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_stage_check";`,
    `ALTER TABLE "projects" ADD COLUMN "n" integer;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" > 0);--> statement-breakpoint\nALTER TABLE "projects" DROP CONSTRAINT "c";`,
    `CREATE INDEX "t_idx" ON "projects" ("a");--> statement-breakpoint\nDROP INDEX "t_idx";`,
    `CREATE INDEX "t_idx" ON "projects" ("a");--> statement-breakpoint\nDROP INDEX CONCURRENTLY IF EXISTS "public"."t_idx";`,
    `ALTER TABLE "projects" ALTER COLUMN "a" DROP NOT NULL;`,
    `ALTER TABLE "projects" ALTER COLUMN "a" SET DEFAULT true;`,
    `ALTER TYPE "public"."stream_provider" ADD VALUE 'kinescope';`,
    `ALTER TYPE "public"."s" ADD VALUE IF NOT EXISTS 'x' BEFORE 'y';`,
    `GRANT SELECT (id) ON public.users TO agent_ro_owner;`,
    `GRANT agent_ro TO app;`,
    `COMMENT ON COLUMN "projects"."a" IS 'drop this; update that';`,
    `INSERT INTO "kinds" ("id") VALUES (1);`,
    `INSERT INTO "projects" ("a") SELECT "a" FROM "old" ON CONFLICT DO NOTHING;`,
    // pg_partman tuning that sets no retention: no partition is dropped.
    `UPDATE partman.part_config SET infinite_time_partitions = true WHERE parent_table = 'public.audit_ledger';`,
    `SELECT partman.create_parent(p_parent_table := 'public.t', p_control := 'created_at', p_interval := '1 month');`,
    `SELECT 1;`,
    `SELECT count(*), coalesce(max(a)::numeric(10, 2), 0) FROM "projects" WHERE a IN (1, 2);`,
    `SELECT setval('s', 10);`,
    `DROP TRIGGER IF EXISTS "t" ON "projects";`,
    `DROP POLICY IF EXISTS p ON projects;`,
    // agent_ro objects are re-derived around migrate (#4654): their DROP is not a contract.
    `DROP VIEW IF EXISTS agent_ro.users, agent_ro.events;`,
    `DROP TABLE agent_ro.scratch;`,
    `DROP SCHEMA IF EXISTS agent_ro;`,
    `CREATE TABLE "x" ("id" int)\n--> statement-breakpoint\nDROP TABLE "x";`,
    `DO $$ BEGIN PERFORM 1; EXECUTE 'SELECT 1' USING 2; END $$;`,
    `DO $$ BEGIN EXECUTE 'CREATE INDEX i ON projects (a)'; END $$;`,
    `DO $$ BEGIN CREATE ROLE agent_ro NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'k') THEN CREATE TYPE k AS ENUM ('a'); END IF; END $$;`,
    `DO $$ BEGIN IF (SELECT count(*) FROM x) > 0 THEN RAISE EXCEPTION 'no'; END IF; END $$;`,
    `CREATE TABLE fresh (id int);--> statement-breakpoint\nDO $$ BEGIN CREATE TRIGGER t AFTER INSERT ON fresh FOR EACH ROW EXECUTE FUNCTION f(); END $$;`,
    `DO $$ DECLARE n int := 0; v record; BEGIN FOR v IN SELECT relname FROM pg_class LOOP n := n + length(v.relname); END LOOP; END $$;`,
    `-- a comment that says DROP TABLE users;\nCREATE TABLE a (id int);`,
    `/* ALTER TABLE x DROP COLUMN y; */ CREATE INDEX i ON t (a);`,
  ]) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), async () => {
      assert.deepEqual(await holdsOf(sql), []);
    });
  }

  it("statements on a table the same migration creates pass (it holds no rows)", async () => {
    const sql = [
      `CREATE TABLE "fresh" ("id" uuid NOT NULL, "owner" uuid);`,
      `ALTER TABLE "fresh" ADD CONSTRAINT "fresh_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id");`,
      `ALTER TABLE "fresh" ADD COLUMN "n" integer NOT NULL;`,
      `ALTER TABLE "fresh" ALTER COLUMN "owner" SET NOT NULL;`,
      `ALTER TABLE "fresh" DROP COLUMN "n";`,
      `UPDATE "fresh" SET "owner" = NULL;`,
      `DELETE FROM "fresh";`,
      `TRUNCATE "fresh";`,
      `DROP TABLE "fresh";`,
    ].join("--> statement-breakpoint\n");
    assert.deepEqual(await holdsOf(sql), []);
  });

  it("an UPDATE that only fills columns this migration added is an expand backfill", async () => {
    const sql = [
      `ALTER TABLE "projects" ADD COLUMN "slug" text;`,
      `ALTER TABLE "projects" ADD COLUMN "rank" integer;`,
      `UPDATE "projects" SET "slug" = lower("title"), "rank" = 0 WHERE "slug" IS NULL;`,
      `UPDATE "projects" AS p SET ("slug", "rank") = (SELECT 'x', 1) FROM "orgs" o WHERE o.id = p.org_id;`,
      `DO $$ BEGIN UPDATE projects SET slug = 'y' WHERE slug = ''; END $$;`,
    ].join("--> statement-breakpoint\n");
    assert.deepEqual(await holdsOf(sql), []);
  });

  // Narrowing an existing column passes: the release rehearsal replays it on a restored
  // copy of production, so live rows that violate it fail the release before the swap.
  // A column this migration added passes only with a DEFAULT (round 4, decision 1).
  it("SET NOT NULL passes on an existing column, and on an added one with a DEFAULT", async () => {
    for (const sql of [
      `ALTER TABLE "p" ADD COLUMN "s" text DEFAULT '' ;--> statement-breakpoint\nALTER TABLE "p" ALTER COLUMN "s" SET NOT NULL;`,
      `ALTER TABLE "p" ADD COLUMN "s" text;--> statement-breakpoint\nALTER TABLE "p" ALTER COLUMN "s" SET DEFAULT 'x';--> statement-breakpoint\nALTER TABLE "p" ALTER COLUMN "s" SET NOT NULL;`,
      `ALTER TABLE "projects" ALTER COLUMN "a" SET NOT NULL;`,
      `ALTER TABLE "users" ALTER COLUMN "email" SET NOT NULL;`,
      `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "s" text DEFAULT 'x';--> statement-breakpoint\nALTER TABLE "projects" ALTER COLUMN "s" SET NOT NULL;`,
    ]) {
      assert.deepEqual(await holdsOf(sql), []);
    }
  });
});

describe("classifyMigration — everything off the allowlist holds, the statement and node named", () => {
  const cases = [
    [`DROP TABLE "projects";`, /DropStmt DROP TABLE projects/],
    [
      `DROP TABLE IF EXISTS "a", agent_ro.b;`,
      /DropStmt DROP TABLE a, agent_ro\.b/,
    ],
    [`DROP TYPE IF EXISTS "public"."k";`, /DROP TYPE public\.k/],
    [`DROP SCHEMA legacy CASCADE;`, /DROP SCHEMA legacy CASCADE/],
    [`DROP SCHEMA legacy;`, /DROP SCHEMA legacy —/],
    [
      `ALTER TABLE "projects" DROP COLUMN "a";`,
      /AT_DropColumn \(DROP COLUMN a\)/,
    ],
    [`ALTER TABLE "projects" DROP "a";`, /DROP COLUMN a/],
    [
      `ALTER TABLE "projects" ADD COLUMN "a" text, DROP COLUMN "b";`,
      /DROP COLUMN b/,
    ],
    [
      `ALTER TABLE "projects" RENAME COLUMN "a" TO "b";`,
      /RenameStmt OBJECT_COLUMN/,
    ],
    [`ALTER TABLE "projects" RENAME "a" TO "b";`, /RenameStmt/],
    [`ALTER TABLE "projects" RENAME TO "p2";`, /RenameStmt OBJECT_TABLE/],
    [`ALTER TABLE agent_ro.users RENAME TO people;`, /RenameStmt/],
    [`ALTER TRIGGER t ON projects RENAME TO t2;`, /RenameStmt/],
    [`ALTER TABLE "projects" SET SCHEMA legacy;`, /AlterObjectSchemaStmt/],
    [`ALTER TYPE "public"."k" RENAME VALUE 'a' TO 'b';`, /RENAME VALUE/],
    [`ALTER TYPE "public"."k" RENAME TO "k2";`, /RenameStmt OBJECT_TYPE/],
    [`ALTER VIEW public.v RENAME TO w;`, /RenameStmt OBJECT_VIEW/],
    [`ALTER ROLE agent_ro NOLOGIN;`, /AlterRoleStmt/],
    [
      `ALTER TABLE "projects" ALTER COLUMN "a" SET DATA TYPE integer;`,
      /ALTER COLUMN … TYPE/,
    ],
    [
      `ALTER TABLE "projects" ALTER COLUMN "a" TYPE integer USING a::int;`,
      /ALTER COLUMN … TYPE/,
    ],
    // The current type is not in the migration, so a widening is not provable either.
    [
      `ALTER TABLE "projects" ALTER COLUMN "a" SET DATA TYPE text;`,
      /ALTER COLUMN … TYPE/,
    ],
    [`ALTER TABLE "projects" ALTER COLUMN "a" DROP DEFAULT;`, /DROP DEFAULT a/],
    [
      `ALTER TABLE "projects" ALTER COLUMN "a" DROP NOT NULL, ALTER COLUMN "a" DROP DEFAULT;`,
      /DROP DEFAULT a/,
    ],
    [
      `ALTER TABLE "projects" ALTER COLUMN "id" DROP IDENTITY IF EXISTS;`,
      /DROP IDENTITY/,
    ],
    [
      `ALTER TABLE "p" ADD COLUMN "s" text DEFAULT 'x' NOT NULL;--> statement-breakpoint\nALTER TABLE "p" ALTER COLUMN "s" DROP DEFAULT;`,
      /DROP DEFAULT s/,
    ],
    [
      `ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;`,
      /ENABLE ROW LEVEL SECURITY/,
    ],
    [`ALTER TABLE "projects" DISABLE TRIGGER "t";`, /DISABLE TRIGGER t/],
    [
      `ALTER TABLE "projects" DROP CONSTRAINT "c" CASCADE;`,
      /DROP CONSTRAINT c CASCADE/,
    ],
    [
      `ALTER INDEX "i" SET TABLESPACE x;`,
      /only ALTER TABLE is on the allowlist/,
    ],
    // S3 — a new NOT NULL column the previous release's inserts never write
    [
      `ALTER TABLE "projects" ADD COLUMN "a" text NOT NULL;`,
      /ADD COLUMN a NOT NULL\) without a DEFAULT/,
    ],
    [
      `CREATE OR REPLACE VIEW public.v AS SELECT 1;`,
      /only an agent_ro view may be replaced/,
    ],
    [
      `UPDATE "projects" SET "a" = 1;`,
      /UpdateStmt public\.projects SET a — rewrites/,
    ],
    [
      `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nUPDATE "projects" SET "n" = 1, "title" = upper("title");`,
      /SET title — rewrites/,
    ],
    [
      `INSERT INTO "projects" ("id", "a") VALUES (1, 2) ON CONFLICT ("id") DO UPDATE SET "a" = excluded."a";`,
      /ON CONFLICT DO UPDATE/,
    ],
    [
      `DELETE FROM "projects" WHERE id IS NULL;`,
      /DeleteStmt public\.projects — destroys existing rows/,
    ],
    [`TRUNCATE "projects";`, /TruncateStmt/],
    [
      `TRUNCATE TABLE a, b RESTART IDENTITY;`,
      /TruncateStmt public\.a, public\.b/,
    ],
    [`DO $$ BEGIN UPDATE projects SET a = 1; END $$;`, /DO block: UpdateStmt/],
    [
      `DO $$ BEGIN IF true THEN DELETE FROM projects; END IF; END $$;`,
      /DO block: DeleteStmt/,
    ],
    [
      `DO $$ DECLARE s text := 'x'; BEGIN EXECUTE s; END $$;`,
      /DO block: EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('DROP TABLE %I', 'x'); END $$;`,
      /DO block: EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('DROP VIEW agent_ro.%I', 'p'); END $$;`,
      /DO block: EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ DECLARE v record; BEGIN FOR v IN SELECT relname FROM pg_class LOOP EXECUTE format('ALTER VIEW agent_ro.%I OWNER TO o', v.relname); END LOOP; END $$;`,
      /DO block: EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE 'DROP TABLE users'; END $$;`,
      /DO block: EXECUTE: DropStmt DROP TABLE users/,
    ],
    [`DO LANGUAGE sql $$ DELETE FROM users $$;`, /DoStmt LANGUAGE sql/],
    [
      `DO $$ BEGIN COMMIT; END $$;`,
      /PLpgSQL_stmt_commit — not on the allowlist/,
    ],
    [`DO $$ BEGIN DELETE FROM users; $$;`, /DoStmt — unparseable PL\/pgSQL/],
    [`WITH x AS (DELETE FROM y RETURNING *) SELECT 1;`, /data-modifying CTE/],
    [`SELECT 1 INTO t;`, /creates and fills a table/],
    [`VACUUM projects;`, /VacuumStmt — not on the allowlist/],
    [`CALL cleanup();`, /CallStmt CALL cleanup\(\)/],
    [
      `MERGE INTO a USING b ON a.id = b.id WHEN MATCHED THEN DELETE;`,
      /MergeStmt/,
    ],
    // DROP of any object kind but an index / trigger / policy, and any CASCADE.
    [
      `DROP EXTENSION IF EXISTS vector CASCADE;`,
      /DROP EXTENSION vector CASCADE/,
    ],
    [`DROP DOMAIN d CASCADE;`, /DROP DOMAIN/],
    [`DROP FUNCTION f();`, /DROP FUNCTION f/],
    [`DROP SEQUENCE s;`, /DROP SEQUENCE s/],
    [`DROP OWNED BY app;`, /DropOwnedStmt/],
    [`DROP VIEW "public"."v";`, /DROP VIEW public\.v/],
    [`DROP MATERIALIZED VIEW mv;`, /DROP MATVIEW mv/],
    [`DROP INDEX "t_idx" CASCADE;`, /CASCADE/],
    [
      `DROP VIEW IF EXISTS agent_ro.v CASCADE;`,
      /DROP VIEW agent_ro\.v CASCADE/,
    ],
    [`DROP SCHEMA IF EXISTS agent_ro CASCADE;`, /DROP SCHEMA agent_ro CASCADE/],
    [`CREATE TABLE "x" ("id" int); DROP TABLE "x" CASCADE;`, /CASCADE/],
    // pg_partman retention drops partitions at the next maintenance run.
    [
      `UPDATE partman.part_config SET retention = '1 day', retention_keep_table = false WHERE parent_table = 'public.audit_ledger';`,
      /SET retention, retention_keep_table — pg_partman retention/,
    ],
    [
      `INSERT INTO partman.part_config (parent_table, retention) VALUES ('public.x', '1 day');`,
      /sets retention — pg_partman retention/,
    ],
    [`INSERT INTO partman.part_config VALUES ('public.x');`, /column list/],
    // drizzle-kit runs each `--> statement-breakpoint` chunk on its own.
    [
      `CREATE TABLE "x" ("id" int)\n--> statement-breakpoint\nDROP TABLE "users";`,
      /DROP TABLE users/,
    ],
    [
      `ALTER TABLE "users" ADD COLUMN "e" text\n--> statement-breakpoint\nDELETE FROM "users";`,
      /DeleteStmt public\.users/,
    ],
    // IF NOT EXISTS is a no-op on an existing object: it proves nothing new.
    [
      `CREATE TABLE IF NOT EXISTS "users" ("id" int); TRUNCATE "users";`,
      /TruncateStmt/,
    ],
    [
      `CREATE TABLE IF NOT EXISTS "users" ("id" int); DROP TABLE "users";`,
      /DROP TABLE users/,
    ],
    [
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text; UPDATE "users" SET "email" = NULL;`,
      /UpdateStmt public\.users SET email — rewrites/,
    ],
    // Dynamic SQL is readable only as a lone string literal.
    [
      `DO $$ BEGIN EXECUTE 'ALTER TABLE users ' || 'DROP COLUMN legacy'; END $$;`,
      /EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('ALTER TABLE %I %s', 'users', 'DROP COLUMN legacy'); END $$;`,
      /EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('SELECT 1 %s', '; DROP TABLE users'); END $$;`,
      /EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('DROP TABLE %1$I', 'x'); END $$;`,
      /EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN CALL cleanup(); END $$;`,
      /DO block: CallStmt CALL cleanup\(\)/,
    ],
    [
      `DO $$ BEGIN PERFORM partman.drop_partition_time('public.audit_ledger'); END $$;`,
      /DO block: FuncCall partman\.drop_partition_time\(\)/,
    ],
    [
      `DO $$ DECLARE v int; BEGIN IF true THEN SELECT cleanup() INTO v; END IF; END $$;`,
      /DO block: FuncCall cleanup\(\)/,
    ],
    [
      `SELECT partman.drop_partition_time('public.audit_ledger');`,
      /FuncCall partman\.drop_partition_time\(\)/,
    ],
    [`SELECT cleanup();`, /FuncCall cleanup\(\)/],
    [
      `ALTER TABLE "projects" ADD COLUMN "n" int DEFAULT cleanup();`,
      /FuncCall cleanup\(\)/,
    ],
    [
      `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK (cleanup() > 0);`,
      /FuncCall cleanup\(\)/,
    ],
    [`CREATE INDEX "i" ON "projects" (cleanup(a));`, /FuncCall cleanup\(\)/],
    // The api maps unique violations by constraint / index name.
    [
      `ALTER TABLE "users" RENAME CONSTRAINT "users_phone_unique" TO "u";`,
      /RenameStmt/,
    ],
    [`ALTER INDEX "users_phone_unique" RENAME TO "u";`, /RenameStmt/],
  ];
  for (const [sql, reason] of cases) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), async () => {
      const holds = await holdsOf(sql);
      assert.ok(holds.length > 0, `expected a hold for ${sql}`);
      assert.ok(
        holds.some((h) => reason.test(h.reason)),
        reasons(holds),
      );
    });
  }

  it("names the offending statement in the hold, without its leading comment", async () => {
    const [h] = await holdsOf(
      `CREATE TABLE a (id int);--> statement-breakpoint\n-- legacy goes\nALTER TABLE "projects" DROP COLUMN "legacy";`,
    );
    assert.match(h.statement, /^ALTER TABLE "projects" DROP COLUMN "legacy"/);
  });

  it("a DO block hold names the DO statement", async () => {
    const [h] = await holdsOf(
      `CREATE TABLE a (id int);\nDO $$ BEGIN DELETE FROM users; END $$;`,
    );
    assert.match(h.statement, /^DO \$\$ BEGIN DELETE FROM users; END \$\$/);
  });

  it("an unterminated quote is unparseable → hold (uncertain → hold)", async () => {
    const res = await classifyMigration(`CREATE TABLE a (b text DEFAULT 'x);`);
    assert.equal(res.contracting, true);
    assert.match(res.holds[0].reason, /unparseable/);
  });

  it("an empty migration file is not contracting", async () => {
    assert.deepEqual(await holdsOf(""), []);
    assert.deepEqual(await holdsOf("-- nothing\n"), []);
  });

  it("the parser loads lazily — release-runner's other subcommands import this module without it", () => {
    const src = readFileSync(
      new URL("./migration-guard.mjs", import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(src, /^import[^;]*@libpg-query/m);
    assert.match(src, /import\("@libpg-query\/parser"\)/);
  });
});

describe("migrationChanges — the range's migration files", () => {
  const BASIS = "a".repeat(40);
  const TARGET = "b".repeat(40);
  const gitFake = (files) => {
    const calls = [];
    const git = (args) => {
      calls.push(args);
      if (args[0] === "diff") {
        return Object.entries(files)
          .map(([path, { status }]) => `${status}\t${path}`)
          .join("\n");
      }
      if (args[0] === "show") return files[args[1].split(":")[1]].sql;
      throw new Error(`unexpected git ${args.join(" ")}`);
    };
    return { git, calls };
  };

  it("diffs basis..target over apps/api/drizzle and reads each added .sql at the target", () => {
    const { git, calls } = gitFake({
      "apps/api/drizzle/0090_a.sql": {
        status: "A",
        sql: "CREATE TABLE a (id int);",
      },
      "apps/api/drizzle/meta/_journal.json": { status: "M" },
      "apps/api/drizzle/meta/0090_snapshot.json": { status: "A" },
    });
    const changes = migrationChanges({ basis: BASIS, target: TARGET, git });
    assert.deepEqual(changes, [
      { file: "0090_a.sql", status: "A", sql: "CREATE TABLE a (id int);" },
    ]);
    assert.deepEqual(calls[0], [
      "diff",
      "--name-status",
      "--no-renames",
      BASIS,
      TARGET,
      "--",
      "apps/api/drizzle",
    ]);
    assert.deepEqual(calls[1], [
      "show",
      `${TARGET}:apps/api/drizzle/0090_a.sql`,
    ]);
  });

  it("a modified or deleted migration file is listed without SQL", () => {
    const { git } = gitFake({
      "apps/api/drizzle/0050_old.sql": { status: "M" },
      "apps/api/drizzle/0051_gone.sql": { status: "D" },
    });
    assert.deepEqual(migrationChanges({ basis: BASIS, target: TARGET, git }), [
      { file: "0050_old.sql", status: "M", sql: null },
      { file: "0051_gone.sql", status: "D", sql: null },
    ]);
  });
});

describe("registerEntryProblem — a register entry is a reviewed decision, never a placeholder", () => {
  const safe = { verdict: "safe", reason: "drops a CHECK — only relaxes" };
  it("a safe or rollback-unsafe entry with a real reason is valid", () => {
    assert.equal(registerEntryProblem(safe), null);
    assert.equal(
      registerEntryProblem({
        verdict: "rollback-unsafe",
        reason: "renames a column the old code reads",
      }),
      null,
    );
  });
  it("an unknown verdict or a missing entry is a problem", () => {
    assert.match(registerEntryProblem(undefined), /no register entry/);
    assert.match(
      registerEntryProblem({ verdict: "ok", reason: "x y" }),
      /verdict/,
    );
    assert.match(registerEntryProblem("safe"), /not an object/);
  });
  it("a placeholder reason is invalid", () => {
    for (const reason of [
      "",
      "  ",
      "n/a",
      "N/A",
      "none",
      "tbd",
      "TODO",
      "<why>",
      "ok",
      "safe, x is unread",
      "-",
      undefined,
      3,
    ]) {
      assert.match(
        registerEntryProblem({ verdict: "safe", reason }),
        /reason/,
        JSON.stringify(reason),
      );
    }
  });
  it("destroys-data needs the owner's verbatim quote and where it was given", () => {
    const base = {
      verdict: "destroys-data",
      reason: "drops the legacy column with its data",
    };
    assert.match(registerEntryProblem(base), /ownerQuote/);
    assert.match(
      registerEntryProblem({ ...base, ownerQuote: "удаляй" }),
      /ownerQuoteSource/,
    );
    assert.match(
      registerEntryProblem({
        ...base,
        ownerQuote: "tbd",
        ownerQuoteSource: "PR #1 comment",
      }),
      /ownerQuote/,
    );
    assert.equal(
      registerEntryProblem({
        ...base,
        ownerQuote: "удаляй колонку",
        ownerQuoteSource: "chat 2026-12-11",
      }),
      null,
    );
  });
});

describe("readRegisterAt — the register as committed at a SHA", () => {
  const SHA = "b".repeat(40);
  const gitWith = (text) => (args) => {
    if (args[0] === "ls-tree") {
      assert.deepEqual(args, [
        "ls-tree",
        "--name-only",
        SHA,
        "--",
        REGISTER_PATH,
      ]);
      return text === null ? "" : `${REGISTER_PATH}\n`;
    }
    assert.deepEqual(args, ["show", `${SHA}:${REGISTER_PATH}`]);
    return text;
  };
  it("reads the JSON at the SHA, never the working tree", () => {
    assert.deepEqual(
      readRegisterAt({
        sha: SHA,
        git: gitWith('{"0090_a.sql":{"verdict":"safe","reason":"r r"}}'),
      }),
      { "0090_a.sql": { verdict: "safe", reason: "r r" } },
    );
  });
  it("no register at the SHA is an empty register", () => {
    assert.deepEqual(readRegisterAt({ sha: SHA, git: gitWith(null) }), {});
  });
  it("a register that is not a JSON object throws", () => {
    assert.throws(
      () => readRegisterAt({ sha: SHA, git: gitWith("{") }),
      /migration-review\.json/,
    );
    assert.throws(
      () => readRegisterAt({ sha: SHA, git: gitWith("[]") }),
      /object/,
    );
  });
});

describe("migrationGuard — the pre-flight verdict reads the reviewed register", () => {
  const changes = (list) => () => list;
  const registerOf = (entries) => () => entries;
  const addDrop = {
    file: "0090_drop_legacy.sql",
    status: "A",
    sql: `ALTER TABLE "projects" DROP COLUMN "legacy";`,
  };
  const addTable = {
    file: "0091_new_table.sql",
    status: "A",
    sql: `CREATE TABLE "x" ("id" int);`,
  };

  it("no migrations in the range → passes", async () => {
    const res = await migrationGuard({
      list: changes([]),
      register: registerOf({}),
    });
    assert.equal(res.ok, true);
    assert.match(res.line, /no migration/);
  });

  it("non-contracting migrations → passes, counting them", async () => {
    const res = await migrationGuard({
      list: changes([addTable]),
      register: registerOf({}),
    });
    assert.equal(res.ok, true);
    assert.match(res.line, /1 migration\(s\) non-contracting/);
  });

  it("a held migration without a register entry holds — the remedy is a register entry landed by PR", async () => {
    const res = await migrationGuard({
      list: changes([addTable, addDrop]),
      register: registerOf({}),
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /0090_drop_legacy\.sql/);
    assert.match(res.reason, /ALTER TABLE "projects" DROP COLUMN "legacy"/);
    assert.match(res.reason, /apps\/api\/migration-review\.json/);
    assert.match(res.reason, /PR/);
    assert.doesNotMatch(res.reason, /owner_quote|owner's word/);
    assert.doesNotMatch(res.reason, /0091_new_table/);
  });

  it("a held migration with a valid entry passes and the line names its verdict and reason", async () => {
    for (const entry of [
      { verdict: "safe", reason: "the column is unread since 0080" },
      { verdict: "rollback-unsafe", reason: "the old code reads the column" },
      {
        verdict: "destroys-data",
        reason: "drops the legacy column with its data",
        ownerQuote: "удаляй legacy",
        ownerQuoteSource: "PR #1 comment, 2026-12-11",
      },
    ]) {
      const res = await migrationGuard({
        list: changes([addTable, addDrop]),
        register: registerOf({ "0090_drop_legacy.sql": entry }),
      });
      assert.equal(res.ok, true, res.reason);
      assert.match(
        res.line,
        new RegExp(
          `0090_drop_legacy\\.sql: ${entry.verdict} — ${entry.reason}`,
        ),
      );
    }
  });

  it("an invalid entry does not release the migration, and says why", async () => {
    const res = await migrationGuard({
      list: changes([addDrop]),
      register: registerOf({
        "0090_drop_legacy.sql": {
          verdict: "destroys-data",
          reason: "drops the data for real",
        },
      }),
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /ownerQuote/);
  });

  it("an entry for one held migration does not release another", async () => {
    const res = await migrationGuard({
      list: changes([
        addDrop,
        {
          file: "0092_rename.sql",
          status: "A",
          sql: `ALTER TABLE a RENAME TO b;`,
        },
      ]),
      register: registerOf({
        "0090_drop_legacy.sql": {
          verdict: "safe",
          reason: "the column is unread since 0080",
        },
      }),
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /0092_rename\.sql/);
    assert.doesNotMatch(res.reason, /0090_drop_legacy\.sql:/);
  });

  it("a modified or deleted migration file holds, whatever the register says", async () => {
    for (const status of ["M", "D"]) {
      const res = await migrationGuard({
        list: changes([{ file: "0050_old.sql", status, sql: null }]),
        register: registerOf({
          "0050_old.sql": {
            verdict: "safe",
            reason: "trust me, it is safe now",
          },
        }),
      });
      assert.equal(res.ok, false);
      assert.match(res.reason, /0050_old\.sql/);
      assert.match(res.reason, /already-shipped migration file/);
    }
  });

  it("a range or register that cannot be read holds (fail closed)", async () => {
    const res = await migrationGuard({
      list: () => {
        throw new Error("git exited 128: bad revision");
      },
      register: registerOf({}),
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /cannot enumerate .*bad revision/);
    const bad = await migrationGuard({
      list: changes([addDrop]),
      register: () => {
        throw new Error("apps/api/migration-review.json is not JSON");
      },
    });
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /cannot read the migration register.*not JSON/);
  });

  it("the real 0089 and 0090 pass through their committed register entries (release run 48713628754)", async () => {
    const list = changes(
      [
        "0089_4604_migration_provenance.sql",
        "0090_4561_agent_ro_views_derived.sql",
        "0091_4604_merge_candidates.sql",
      ].map((file) => ({ file, status: "A", sql: real(file) })),
    );
    const held = await migrationGuard({ list, register: registerOf({}) });
    assert.equal(held.ok, false);
    assert.match(held.reason, /0089_4604_migration_provenance\.sql/);
    assert.match(held.reason, /0090_4561_agent_ro_views_derived\.sql/);
    const res = await migrationGuard({ list, register: () => realRegister() });
    assert.equal(res.ok, true, res.reason);
    assert.match(res.line, /0089_4604_migration_provenance\.sql: safe — /);
    assert.match(res.line, /0090_4561_agent_ro_views_derived\.sql: safe — /);
    assert.doesNotMatch(res.line, /0091_4604_merge_candidates\.sql:/);
  });

  it("every committed register entry is valid", () => {
    for (const [file, entry] of Object.entries(realRegister())) {
      assert.equal(registerEntryProblem(entry), null, file);
    }
  });
});

describe("reviewPrMigrations — the PR guard: the decision is made at merge", () => {
  const add = (file, sql) => ({ file, status: "A", sql });
  const drop = add("0095_drop.sql", `ALTER TABLE "p" DROP COLUMN "x";`);
  const table = add("0096_t.sql", `CREATE TABLE "t" ("id" int);`);
  // The migration files at the PR head: the ones each case changes or names.
  const review = (args) =>
    reviewPrMigrations({
      migrationFiles: new Set(["0050_old.sql", "0095_drop.sql", "0096_t.sql"]),
      ...args,
    });

  it("an additive migration needs no entry", async () => {
    const r = await review({ changes: [table], register: {} });
    assert.deepEqual(r, { errors: [], warnings: [] });
  });

  it("a held migration without an entry fails, naming file, statement, reason and remedy", async () => {
    const { errors } = await review({
      changes: [drop],
      register: {},
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /0095_drop\.sql/);
    assert.match(errors[0], /ALTER TABLE "p" DROP COLUMN "x"/);
    assert.match(errors[0], /DROP COLUMN/);
    assert.match(errors[0], /add an entry .*apps\/api\/migration-review\.json/);
  });

  it("a placeholder reason fails", async () => {
    const { errors } = await review({
      changes: [drop],
      register: { "0095_drop.sql": { verdict: "safe", reason: "n/a" } },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /0095_drop\.sql.*reason/);
  });

  it("destroys-data without the owner's quote and its source fails", async () => {
    const { errors } = await review({
      changes: [drop],
      register: {
        "0095_drop.sql": {
          verdict: "destroys-data",
          reason: "drops x with its data",
        },
      },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /ownerQuote/);
  });

  it("a held migration with a valid entry passes", async () => {
    const r = await review({
      changes: [drop, table],
      register: {
        "0095_drop.sql": {
          verdict: "rollback-unsafe",
          reason: "the old code reads x",
        },
      },
    });
    assert.deepEqual(r, { errors: [], warnings: [] });
  });

  it("a modified or deleted shipped migration fails, entry or not", async () => {
    for (const status of ["M", "D"]) {
      const { errors } = await review({
        changes: [{ file: "0050_old.sql", status, sql: null }],
        register: {
          "0050_old.sql": {
            verdict: "safe",
            reason: "edited in place, it is safe",
          },
        },
      });
      assert.equal(errors.length, 1);
      assert.match(errors[0], /0050_old\.sql.*already-shipped/);
    }
  });

  it("an entry for a migration the classifier passes only warns", async () => {
    const r = await review({
      changes: [table],
      register: {
        "0096_t.sql": {
          verdict: "safe",
          reason: "a new table, no app code reads it yet",
        },
      },
    });
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /0096_t\.sql/);
  });

  it("an invalid entry anywhere in the register fails", async () => {
    const { errors } = await review({
      changes: [],
      register: { "0050_old.sql": { verdict: "maybe", reason: "x" } },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /0050_old\.sql/);
  });

  it("an entry for a migration file absent at the PR head fails", async () => {
    const { errors } = await review({
      changes: [],
      register: {
        "0099_future.sql": {
          verdict: "safe",
          reason: "decided before the migration was written",
        },
      },
    });
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /0099_future\.sql: no such migration file in apps\/api\/drizzle\//,
    );
  });
});

describe("classifyMigration — every false pass from the Mode (a) reviews holds", () => {
  // Reviews 6274590037 and 6274772724 on PR #4663.
  const cases = [
    // round 1 — DROP of other object kinds, CASCADE
    `DROP EXTENSION IF EXISTS vector CASCADE;`,
    `DROP DOMAIN d CASCADE;`,
    `DROP FUNCTION f() CASCADE;`,
    `DROP SEQUENCE s CASCADE;`,
    `DROP OWNED BY app;`,
    `DROP VIEW "public"."v";`,
    `DROP MATERIALIZED VIEW mv;`,
    // round 1 — partman retention
    `UPDATE partman.part_config SET retention = '1 day', retention_keep_table = false WHERE parent_table = 'public.audit_ledger';`,
    `INSERT INTO partman.part_config (parent_table, retention) VALUES ('public.x', '1 day');`,
    // round 1 — statement-breakpoint without a trailing ';'
    `CREATE TABLE "x" ("id" int)\n--> statement-breakpoint\nDROP TABLE "users";`,
    `ALTER TABLE "users" ADD COLUMN "e" text\n--> statement-breakpoint\nDELETE FROM "users";`,
    // round 1 — IF NOT EXISTS proves nothing new
    `CREATE TABLE IF NOT EXISTS "users" ("id" int); TRUNCATE "users";`,
    `CREATE TABLE IF NOT EXISTS "users" ("id" int); DROP TABLE "users";`,
    `CREATE TABLE IF NOT EXISTS "users" ("id" int); DELETE FROM "users";`,
    `CREATE TABLE IF NOT EXISTS "users" ("id" int); UPDATE "users" SET "id" = 1;`,
    `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text; UPDATE "users" SET "email" = NULL;`,
    // round 1 — SQL the guard cannot read
    `DO $$ BEGIN EXECUTE 'ALTER TABLE users ' || 'DROP COLUMN legacy'; END $$;`,
    `DO $$ BEGIN EXECUTE format('ALTER TABLE %I %s', 'users', 'DROP COLUMN legacy'); END $$;`,
    `DO $$ BEGIN EXECUTE format('SELECT 1 %s', '; DROP TABLE users'); END $$;`,
    `DO $$ BEGIN CALL cleanup(); END $$;`,
    `DO $$ BEGIN PERFORM partman.drop_partition_time('public.audit_ledger'); END $$;`,
    `SELECT partman.drop_partition_time('public.audit_ledger');`,
    // round 1 — WITH … INSERT … ON CONFLICT DO UPDATE, S3, composite types, N3
    `WITH s AS (SELECT 1 AS id) INSERT INTO users (id, email) SELECT id, 'a' FROM s ON CONFLICT (id) DO UPDATE SET email = excluded.email;`,
    `ALTER TABLE "users" ADD COLUMN "n" integer NOT NULL;`,
    `ALTER TABLE "users" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY;`,
    `ALTER TYPE "addr" DROP ATTRIBUTE "zip";`,
    `ALTER TYPE "addr" ALTER ATTRIBUTE "zip" TYPE integer;`,
    `DO $$ BEGIN EXECUTE format('CREATE TABLE %I (id int); DROP TABLE %I', 'a', 'users'); END $$;`,
    `DO $$ BEGIN EXECUTE 'CREATE TABLE users (id int); DROP TABLE users'; END $$;`,
    // round 2 — SQL in PL/pgSQL query positions
    `DO $$ DECLARE r record; BEGIN FOR r IN DELETE FROM users RETURNING id LOOP END LOOP; END $$;`,
    `DO $$ DECLARE r record; BEGIN FOR r IN UPDATE users SET email = NULL RETURNING id LOOP END LOOP; END $$;`,
    `DO $$ DECLARE r record; BEGIN FOR r IN EXECUTE 'DELETE FROM users RETURNING id' LOOP END LOOP; END $$;`,
    `DO $$ DECLARE c refcursor; BEGIN OPEN c FOR DELETE FROM users RETURNING id; END $$;`,
    // round 2 — function calls in PL/pgSQL expressions
    `DO $$ DECLARE n int; BEGIN n := partman.drop_partition_time('public.audit_ledger'); END $$;`,
    `DO $$ DECLARE n int := cleanup(); BEGIN END $$;`,
    `DO $$ BEGIN IF cleanup() > 0 THEN RAISE NOTICE 'x'; END IF; END $$;`,
    // round 2 — function calls in any position of a top-level statement
    `INSERT INTO audit_note (n) SELECT partman.drop_partition_time('public.audit_ledger');`,
    `INSERT INTO audit_note (n) VALUES (cleanup());`,
    `CREATE TABLE tmp_x AS SELECT cleanup() AS n;`,
    `ALTER TABLE users ADD COLUMN n int; UPDATE users SET n = cleanup();`,
    // round 2 — SQL after the breakpoint marker on the same line
    `CREATE TABLE "x" ("id" int);\n--> statement-breakpoint DROP TABLE "users";`,
    `CREATE TABLE "x" ("id" int);--> statement-breakpoint DELETE FROM "users";`,
    `-- tidy --> statement-breakpoint TRUNCATE "users";`,
    // round 2 — sub_retention, DETACH PARTITION
    `UPDATE partman.part_config_sub SET sub_retention = '1 day';`,
    `ALTER TABLE "audit_ledger" DETACH PARTITION "audit_ledger_p2020";`,
  ];
  for (const sql of cases) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), async () => {
      const res = await classifyMigration(sql);
      assert.ok(res.holds.length > 0, `expected a hold for ${sql}`);
      assert.equal(res.contracting, true);
    });
  }
});

describe("classifyMigration — the security review's escapes hold (relation identity, function bodies, privileges)", () => {
  const holds = [
    // 1. A TEMP table is never «created by this migration»; unqualified means public.
    [
      `CREATE TEMP TABLE users(id int); DROP TABLE public.users;`,
      /DROP TABLE public\.users/,
    ],
    [
      `CREATE TEMPORARY TABLE users(id int); DELETE FROM public.users;`,
      /DeleteStmt public\.users/,
    ],
    [
      `CREATE TEMP TABLE users(id int); UPDATE public.users SET id = 1;`,
      /UpdateStmt public\.users/,
    ],
    // 2. A function body passes the same allowlist; UPDATE / DELETE in it always hold.
    [
      `CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM users; END $$;`,
      /function f: DeleteStmt/,
    ],
    [
      `CREATE OR REPLACE FUNCTION f() RETURNS int AS $$ BEGIN DELETE FROM x; RETURN 1; END $$ LANGUAGE plpgsql;`,
      /function f: DeleteStmt/,
    ],
    [
      `CREATE OR REPLACE FUNCTION t() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE users SET a = 1; RETURN NEW; END $$;`,
      /function t: UpdateStmt/,
    ],
    [
      `CREATE TABLE fresh (id int);--> statement-breakpoint\nCREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM fresh; END $$;`,
      /function f: DeleteStmt public\.fresh/,
    ],
    [
      `ALTER TABLE users ADD COLUMN n int;--> statement-breakpoint\nCREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE users SET n = 1; END $$;`,
      /function f: UpdateStmt/,
    ],
    [
      `CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM users $$;`,
      /function f: DeleteStmt/,
    ],
    [
      `CREATE FUNCTION f() RETURNS void LANGUAGE sql BEGIN ATOMIC DELETE FROM users; END;`,
      /function f: DeleteStmt/,
    ],
    [
      `CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'DROP TABLE users'; END $$;`,
      /function f: EXECUTE: DropStmt/,
    ],
    [
      `CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM cleanup(); END $$;`,
      /function f: FuncCall cleanup\(\)/,
    ],
    [`CREATE FUNCTION f() RETURNS int LANGUAGE c AS 'lib', 'f';`, /LANGUAGE c/],
    [
      `CREATE PROCEDURE p() LANGUAGE sql AS $$ TRUNCATE users $$;`,
      /function p: TruncateStmt/,
    ],
    // A call to a function this migration created passes only when its body passed.
    [
      `CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$ DELETE FROM users RETURNING 1 $$;--> statement-breakpoint\nSELECT f();`,
      /FuncCall f\(\)/,
    ],
    // A function named like an allowlisted built-in shadows it: every unqualified call holds.
    [
      `CREATE FUNCTION public.setval(regclass, bigint) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;--> statement-breakpoint\nSELECT setval('s', 1);`,
      /FuncCall setval\(\)/,
    ],
    [
      `CREATE FUNCTION lower(text) RETURNS text LANGUAGE sql AS $$ SELECT 'x' $$;--> statement-breakpoint\nCREATE INDEX i ON projects (lower(a));`,
      /FuncCall lower\(\)/,
    ],
    [
      `CREATE DOMAIN d AS int CHECK (cleanup(VALUE) > 0);`,
      /FuncCall cleanup\(\)/,
    ],
    // A trigger runs its function on the previous release's writes too.
    [
      `CREATE TRIGGER t AFTER INSERT ON "projects" FOR EACH ROW EXECUTE FUNCTION f();`,
      /CreateTrigStmt t ON public\.projects EXECUTE public\.f\(\)/,
    ],
    [
      `CREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    [
      `CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM users; RETURN NEW; END $$;--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION f();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    [
      `CREATE TEMP TABLE users (id int);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    [
      `CREATE TABLE IF NOT EXISTS fresh (id int);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON fresh FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
      /CreateTrigStmt t ON public\.fresh/,
    ],
    [
      `CREATE TABLE fresh (id int);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON fresh FOR EACH ROW WHEN (cleanup(NEW.id)) EXECUTE FUNCTION set_updated_at();`,
      /FuncCall cleanup\(\)/,
    ],
    // A function created in a DO block or dynamic SQL may be conditional: never vetted.
    [
      `DO $$ BEGIN CREATE FUNCTION public.g() RETURNS int LANGUAGE sql AS 'SELECT 1'; END $$;--> statement-breakpoint\nSELECT g();`,
      /FuncCall g\(\)/,
    ],
    [
      `DO $$ BEGIN EXECUTE 'CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $b$ BEGIN RETURN NEW; END $b$'; END $$;--> statement-breakpoint\nCREATE TRIGGER t BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    // Overloads: two functions by one name in this migration are never vetted.
    [
      `CREATE FUNCTION g() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;--> statement-breakpoint\nCREATE FUNCTION g(a int) RETURNS int LANGUAGE sql AS $$ SELECT a $$;--> statement-breakpoint\nSELECT g();`,
      /FuncCall g\(\)/,
    ],
    // A trigger function is vetted only as the zero-argument overload.
    [
      `CREATE FUNCTION public.touch(a int) RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;--> statement-breakpoint\nCREATE TRIGGER t BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    // A partition / child of an existing table receives the previous release's writes.
    [
      `CREATE TABLE users_p1 PARTITION OF users FOR VALUES IN (1);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON users_p1 FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
      /CreateTrigStmt t ON public\.users_p1/,
    ],
    [
      `CREATE TABLE users_c () INHERITS (users);--> statement-breakpoint\nUPDATE users_c SET name = 'x';`,
      /UpdateStmt public\.users_c/,
    ],
    [
      `CREATE TABLE users_p1 PARTITION OF users FOR VALUES IN (1);--> statement-breakpoint\nDROP TABLE users_p1;`,
      /DROP TABLE users_p1/,
    ],
    // 3. Privileges.
    [`REVOKE SELECT ON users FROM app;`, /REVOKE/],
    [`REVOKE ALL ON SCHEMA agent_ro FROM PUBLIC;`, /REVOKE/],
    [`REVOKE app_role FROM app;`, /REVOKE/],
    [`GRANT pg_read_server_files TO app;`, /pg_read_server_files/],
    [`CREATE ROLE r SUPERUSER;`, /SUPERUSER/i],
    [`CREATE ROLE r BYPASSRLS;`, /BYPASSRLS/i],
    [`CREATE ROLE r CREATEROLE;`, /CREATEROLE/i],
    [`CREATE ROLE r REPLICATION;`, /REPLICATION/i],
    [`ALTER ROLE app SUPERUSER;`, /AlterRoleStmt/],
    [`CREATE ROLE r IN ROLE pg_read_server_files;`, /pg_read_server_files/],
    [`CREATE ROLE r ROLE pg_monitor;`, /pg_monitor/],
    [`CREATE ROLE r ADMIN pg_write_server_files;`, /pg_write_server_files/],
  ];
  for (const [sql, reason] of holds) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), async () => {
      const res = await holdsOf(sql);
      assert.ok(res.length > 0, `expected a hold for ${sql}`);
      assert.ok(
        res.some((h) => reason.test(h.reason)),
        reasons(res),
      );
    });
  }

  for (const sql of [
    `CREATE FUNCTION t() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); INSERT INTO audit (id) VALUES (NEW.id); RETURN NEW; END $$;`,
    `CREATE OR REPLACE FUNCTION t() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit (id) VALUES (NEW.id); RETURN NEW; END $$;`,
    `CREATE FUNCTION g() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;--> statement-breakpoint\nSELECT g();`,
    `CREATE FUNCTION g() RETURNS int LANGUAGE sql IMMUTABLE BEGIN ATOMIC SELECT 1; END;`,
    `CREATE FUNCTION public.setval(regclass, bigint) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;--> statement-breakpoint\nSELECT pg_catalog.setval('s', 1);`,
    `CREATE ROLE r NOLOGIN NOSUPERUSER NOBYPASSRLS;`,
    `GRANT agent_ro TO app;`,
    `CREATE DOMAIN d AS int CHECK (VALUE > 0);`,
    // (a) an AFTER trigger on an existing table, its function created and vetted here,
    // never refusing, dropping or rewriting the row, with a vetted WHEN.
    `CREATE OR REPLACE FUNCTION public.note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit (id) VALUES (NEW.id); RAISE NOTICE 'x'; RETURN NEW; END $$;--> statement-breakpoint\nCREATE TRIGGER t AFTER UPDATE ON users FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION note();`,
    // A partition of a table this migration created is new too.
    `CREATE TABLE fresh (id int) PARTITION BY LIST (id);--> statement-breakpoint\nCREATE TABLE fresh_1 PARTITION OF fresh FOR VALUES IN (1);--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON fresh_1 FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
    `CREATE ROLE r NOLOGIN IN ROLE app_role;`,
    // (b) a shipped function on a table this migration plain-created.
    `CREATE TABLE fresh (id int);--> statement-breakpoint\nCREATE TRIGGER t BEFORE UPDATE ON fresh FOR EACH ROW EXECUTE FUNCTION set_updated_at();`,
  ]) {
    it(`passes: ${sql.replace(/\s+/g, " ").slice(0, 80)}`, async () => {
      assert.deepEqual(await holdsOf(sql), []);
    });
  }
});

describe("classifyMigration — round 3: what the previous release's writes cannot survive holds", () => {
  // Review 6276176342 on PR #4663; spec §10.12 item 1: contracting = destroys data,
  // or the previous release's app cannot run against the new schema.
  const fence = (body) =>
    `CREATE FUNCTION gate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$;--> statement-breakpoint\n`;
  const holds = [
    // 1. A write-blocking trigger on an existing table: refuses, drops or rewrites the row.
    [
      `CREATE FUNCTION fence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'fenced'; END IF; RETURN NEW; END $$;--> statement-breakpoint\nCREATE TRIGGER f BEFORE INSERT OR UPDATE OR DELETE ON "event_speakers" FOR EACH ROW EXECUTE FUNCTION fence();`,
      /CreateTrigStmt f ON public\.event_speakers .*BEFORE/,
    ],
    [
      `${fence("RETURN NULL;")}CREATE TRIGGER t BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION gate();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    [
      `${fence("IF NEW.consent_source IS NULL THEN RAISE EXCEPTION 'consent'; END IF; RETURN NEW;")}CREATE TRIGGER t BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION gate();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    [
      `${fence("NEW.email := NULL; RETURN NEW;")}CREATE TRIGGER t BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION gate();`,
      /CreateTrigStmt t ON public\.users/,
    ],
    // An AFTER trigger whose body refuses the write: RAISE (EXCEPTION is the default
    // level) or ASSERT. Its return value and NEW are ignored after the write.
    ...[
      "RAISE EXCEPTION 'no'; RETURN NEW;",
      "RAISE 'no'; RETURN NEW;",
      "ASSERT NEW.id > 0; RETURN NEW;",
    ].map((body) => [
      `${fence(body)}CREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION gate();`,
      /CreateTrigStmt t ON public\.users EXECUTE public\.gate\(\) — its function (raises|asserts)/,
    ]),
    // A blocking body under CREATE OR REPLACE may already be a BEFORE trigger's function:
    // its attachments and their timing are not in this file.
    [
      `CREATE OR REPLACE FUNCTION gate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append-only'; END $$;`,
      /function gate: CREATE OR REPLACE … RETURNS trigger whose body raises/,
    ],
    [
      `CREATE OR REPLACE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;`,
      /function touch: CREATE OR REPLACE … RETURNS trigger whose body assigns NEW/,
    ],
    // 0013's audit shape — a known residual: a replaced function returning NULL holds
    // even when every attachment is AFTER, which a single file cannot show.
    [
      `CREATE OR REPLACE FUNCTION audit_row_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit_ledger (t) VALUES (TG_TABLE_NAME); RETURN NULL; END $$;`,
      /function audit_row_change: CREATE OR REPLACE … RETURNS trigger whose body returns NULL/,
    ],
    // 2. Dropping uniqueness breaks the previous release's ON CONFLICT (target).
    [
      `DROP INDEX IF EXISTS "users_zitadel_sub_unique";`,
      /DROP INDEX users_zitadel_sub_unique — an index this migration did not create/,
    ],
    [
      `DROP INDEX CONCURRENTLY IF EXISTS "projects_idx";`,
      /DROP INDEX projects_idx/,
    ],
    [
      `CREATE INDEX IF NOT EXISTS "i" ON "projects" ("a");--> statement-breakpoint\nDROP INDEX "i";`,
      /DROP INDEX i/,
    ],
    [
      `ALTER TABLE "users" DROP CONSTRAINT "users_zitadel_sub_unique";`,
      /DROP CONSTRAINT users_zitadel_sub_unique\) — /,
    ],
    [
      `ALTER TABLE "event_speakers" DROP CONSTRAINT "event_speakers_pkey";`,
      /DROP CONSTRAINT event_speakers_pkey\)/,
    ],
    [
      `ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "c";`,
      /DROP CONSTRAINT c\)/,
    ],
    // A constraint whose columns cannot be read: CHECK (false) rejects every write.
    [
      `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK (false);`,
      /ADD CONSTRAINT c\) — no column/,
    ],
    [
      `ALTER TABLE "projects" ADD CONSTRAINT "u" UNIQUE USING INDEX "projects_a_idx";`,
      /ADD CONSTRAINT u\) — no column/,
    ],
  ];
  for (const [sql, reason] of holds) {
    it(sql.replace(/\s+/g, " ").slice(0, 110), async () => {
      const res = await holdsOf(sql);
      assert.ok(res.length > 0, `expected a hold for ${sql}`);
      assert.ok(
        res.some((h) => reason.test(h.reason)),
        reasons(res),
      );
    });
  }

  for (const sql of [
    // A fresh blocking function never attached, or attached only to a table created here.
    `${fence("RAISE EXCEPTION 'no';")}SELECT 1;`,
    `CREATE TABLE "fresh" ("id" int);--> statement-breakpoint\n${fence("RETURN NULL;")}CREATE TRIGGER t BEFORE INSERT ON "fresh" FOR EACH ROW EXECUTE FUNCTION gate();`,
    // An AFTER audit trigger on an existing table, its function vetted here and not blocking.
    `CREATE OR REPLACE FUNCTION audit_row_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit_ledger (t, op) VALUES (TG_TABLE_NAME, TG_OP); RETURN NEW; END $$;--> statement-breakpoint\nCREATE TRIGGER a AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION audit_row_change();`,
    // An AFTER trigger on an existing table ignores its function's return value and
    // its writes to NEW: only a RAISE / ASSERT refuses the write.
    ...[
      "IF TG_OP = 'DELETE' THEN RETURN NULL; END IF; RETURN NEW;",
      "RETURN NULL;",
      "NEW.a = 1; RETURN NEW;",
      "NEW.x := now(); RETURN NEW;",
      "NEW := OLD; RETURN NEW;",
      "SELECT 1 INTO NEW.b; RETURN NEW;",
    ].map(
      (body) =>
        `${fence(body)}CREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION gate();`,
    ),
    // Narrowing an existing column: the release rehearsal replays it on a restored copy
    // of production, so live rows that violate it fail the release before the swap.
    `ALTER TABLE "users" ADD CONSTRAINT "c" CHECK ("consent_source" IS NOT NULL);`,
    `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("a" > 0) NOT VALID;`,
    `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" > "a");`,
    `ALTER TABLE "projects" ADD CONSTRAINT "f" FOREIGN KEY ("b") REFERENCES "x"("id");`,
    `ALTER TABLE "projects" ADD CONSTRAINT "u" UNIQUE ("a");`,
    `ALTER TABLE "projects" ADD PRIMARY KEY ("id");`,
    `ALTER TABLE "rooms" ADD CONSTRAINT "x" EXCLUDE USING gist ("room" WITH =, "during" WITH &&);`,
    `DO $$ BEGIN ALTER TABLE "projects" ADD CONSTRAINT "projects_b_x_id_fk" FOREIGN KEY ("b") REFERENCES "x"("id"); EXCEPTION WHEN duplicate_object THEN null; END $$;`,
    // A constraint added here (on an existing column) may be dropped again here.
    `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("a" > 0);--> statement-breakpoint\nALTER TABLE "projects" DROP CONSTRAINT "c";`,
    // 5. Read-only built-ins and index expressions on a table created here.
    `ALTER TABLE "projects" ADD COLUMN "at" timestamp DEFAULT (now() AT TIME ZONE 'utc') NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('russian', coalesce("title", ''))) STORED;`,
    `CREATE TABLE "t" ("id" int, "title" text);--> statement-breakpoint\nCREATE INDEX "t_fts" ON "t" USING gin (to_tsvector('russian', "title"));`,
    `CREATE TABLE "t" ("id" int, "title" text);--> statement-breakpoint\nCREATE INDEX "t_x" ON "t" (some_udf("title")) WHERE some_udf("title") IS NOT NULL;`,
  ]) {
    it(`passes: ${sql.replace(/\s+/g, " ").slice(0, 100)}`, async () => {
      assert.deepEqual(await holdsOf(sql), []);
    });
  }
});

describe("classifyMigration — round 4: added columns made required, raising helpers, same-name re-adds, RETURN OLD", () => {
  // Review 6276664252 on PR #4663.
  const raising = `CREATE FUNCTION chk(v text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NULL THEN RAISE EXCEPTION 'consent'; END IF; END $$;--> statement-breakpoint\n`;
  const after = (fn) =>
    `CREATE TRIGGER t AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION ${fn}();`;
  const holds = [
    // 1. A column this migration added, made required without a DEFAULT: the previous
    // release's inserts omit it, whatever the backfill filled in.
    [
      `ALTER TABLE "projects" ADD COLUMN "slug" text;--> statement-breakpoint\nALTER TABLE "projects" ALTER COLUMN "slug" SET NOT NULL;`,
      /SET NOT NULL slug\) — a column this migration added, without a DEFAULT/,
    ],
    // 0055's shape: added, backfilled, then SET NOT NULL.
    [
      `ALTER TABLE "project_organisations" ADD COLUMN "role_id" uuid;--> statement-breakpoint\nUPDATE "project_organisations" SET "role_id" = '03200000-0000-4000-8000-000000000001';--> statement-breakpoint\nALTER TABLE "project_organisations" ALTER COLUMN "role_id" SET NOT NULL;`,
      /SET NOT NULL role_id\) — a column this migration added/,
    ],
    // 0046's shape: two added columns, backfilled in a DO block, then SET NOT NULL each.
    [
      `ALTER TABLE "events" ADD COLUMN "kind_id" uuid;--> statement-breakpoint\nALTER TABLE "events" ADD COLUMN "audience" "event_audience";--> statement-breakpoint\nDO $$ BEGIN UPDATE events SET kind_id = '00460046-0000-4000-8000-000000000002', audience = 'doctors'; END $$;--> statement-breakpoint\nALTER TABLE "events" ALTER COLUMN "kind_id" SET NOT NULL;--> statement-breakpoint\nALTER TABLE "events" ALTER COLUMN "audience" SET NOT NULL;`,
      /SET NOT NULL audience\) — a column this migration added/,
    ],
    // IF NOT EXISTS may add the column: without a DEFAULT it is treated as added.
    [
      `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "s" text;--> statement-breakpoint\nALTER TABLE "projects" ALTER COLUMN "s" SET NOT NULL;`,
      /SET NOT NULL s\) — a column this migration added/,
    ],
    // A constraint that implies NOT NULL over such a column.
    [
      `ALTER TABLE "projects" ADD COLUMN "k" uuid;--> statement-breakpoint\nALTER TABLE "projects" ADD PRIMARY KEY ("k");`,
      /ADD CONSTRAINT\) — implies NOT NULL on k, a column this migration added, without a DEFAULT/,
    ],
    [
      `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" IS NOT NULL AND "a" > 0);`,
      /ADD CONSTRAINT c\) — implies NOT NULL on n/,
    ],
    // 2. Blocking is transitive through functions this migration created.
    [
      `${raising}CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM chk(NEW.consent_source); RETURN NULL; END $$;--> statement-breakpoint\n${after("f")}`,
      /CreateTrigStmt t ON public\.users EXECUTE public\.f\(\) — its function calls public\.chk, which raises/,
    ],
    [
      `${raising}CREATE OR REPLACE FUNCTION fence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM chk(NEW.consent_source); RETURN NEW; END $$;`,
      /function fence: CREATE OR REPLACE … RETURNS trigger whose body calls public\.chk, which raises/,
    ],
    // Through a chain, a SQL-language function included.
    [
      `${raising}CREATE FUNCTION mid(v text) RETURNS void LANGUAGE sql AS $$ SELECT chk(v) $$;--> statement-breakpoint\nCREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM mid(NEW.consent_source); RETURN NEW; END $$;--> statement-breakpoint\n${after("f")}`,
      /its function calls public\.mid, which raises/,
    ],
    // A call cycle counts as blocking.
    [
      `CREATE FUNCTION a() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; END $$;--> statement-breakpoint\nCREATE FUNCTION b() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM a(); END $$;--> statement-breakpoint\nCREATE FUNCTION g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM b(); RETURN NEW; END $$;--> statement-breakpoint\nCREATE OR REPLACE FUNCTION a() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM b(); END $$;--> statement-breakpoint\n${after("g")}`,
      /its function calls public\.b, which is in a call cycle/,
    ],
    // 3. A same-name re-add that can restore uniqueness, or none, holds.
    [
      `ALTER TABLE "projects" DROP CONSTRAINT "projects_slug_key";--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "projects_slug_key" UNIQUE ("slug", "org_id");`,
      /DROP CONSTRAINT projects_slug_key\) — /,
    ],
    [
      `ALTER TABLE "projects" DROP CONSTRAINT "projects_bounds";--> statement-breakpoint\nALTER TABLE "orgs" ADD CONSTRAINT "projects_bounds" CHECK ("a" > 0);`,
      /DROP CONSTRAINT projects_bounds\) — /,
    ],
    [
      `ALTER TABLE "projects" DROP CONSTRAINT "projects_bounds";--> statement-breakpoint\nDO $$ BEGIN ALTER TABLE "projects" ADD CONSTRAINT "projects_bounds" CHECK ("a" > 0); END $$;`,
      /DROP CONSTRAINT projects_bounds\) — /,
    ],
    // 4. RETURN OLD in a replaced trigger function: a BEFORE UPDATE attachment discards the update.
    [
      `CREATE OR REPLACE FUNCTION freeze() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.published THEN RETURN OLD; END IF; RETURN NEW; END $$;`,
      /function freeze: CREATE OR REPLACE … RETURNS trigger whose body returns OLD/,
    ],
  ];
  for (const [sql, reason] of holds) {
    it(sql.replace(/\s+/g, " ").slice(0, 110), async () => {
      const res = await holdsOf(sql);
      assert.ok(res.length > 0, `expected a hold for ${sql}`);
      assert.ok(
        res.some((h) => reason.test(h.reason)),
        reasons(res),
      );
    });
  }

  for (const sql of [
    // 1. An added column with a DEFAULT, from its ADD or a later SET DEFAULT.
    `ALTER TABLE "projects" ADD COLUMN "k" text DEFAULT 'x';--> statement-breakpoint\nALTER TABLE "projects" ADD PRIMARY KEY ("k");`,
    `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nALTER TABLE "projects" ALTER COLUMN "n" SET DEFAULT 0;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" IS NOT NULL);`,
    `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" UNIQUE ("n");`,
    `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("n" IS NOT NULL OR "a" > 0);`,
    // 2. A trigger function calling a helper that cannot refuse the write.
    `CREATE FUNCTION note(v text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE '%', v; END $$;--> statement-breakpoint\nCREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM note(NEW.email); RETURN NEW; END $$;--> statement-breakpoint\n${after("f")}`,
    // 3. Widening a CHECK / FK by drop and same-name re-add on the same table (0047, 0063, 0072).
    `ALTER TABLE "event_role_grants" DROP CONSTRAINT "event_role_grants_role_known";--> statement-breakpoint\nALTER TABLE "event_role_grants" ADD CONSTRAINT "event_role_grants_role_known" CHECK ("event_role_grants"."role" IN ('event-registrar', 'congress-program-committee'));`,
    `ALTER TABLE "feed_entries" DROP CONSTRAINT "feed_entries_title_bounds";--> statement-breakpoint\nALTER TABLE "x" ADD COLUMN "y" int;--> statement-breakpoint\nALTER TABLE "feed_entries" ADD CONSTRAINT "feed_entries_title_bounds" CHECK (char_length("feed_entries"."title") <= 501);`,
    `ALTER TABLE "feed_sources" DROP CONSTRAINT "feed_sources_address_pattern";--> statement-breakpoint\nALTER TABLE "feed_sources" ADD CONSTRAINT "feed_sources_address_pattern" CHECK ("feed_sources"."address" ~ '^[a-z0-9_.]{2,32}$');`,
    `ALTER TABLE "projects" DROP CONSTRAINT "projects_owner";--> statement-breakpoint\nALTER TABLE "projects" ADD CONSTRAINT "projects_owner" FOREIGN KEY ("owner") REFERENCES "users"("id");`,
    // 4. RETURN OLD from an AFTER trigger is ignored.
    `CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$;--> statement-breakpoint\n${after("f")}`,
  ]) {
    it(`passes: ${sql.replace(/\s+/g, " ").slice(0, 100)}`, async () => {
      assert.deepEqual(await holdsOf(sql), []);
    });
  }
});
