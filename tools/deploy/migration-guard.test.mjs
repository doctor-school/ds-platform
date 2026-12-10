// node --test tools/deploy/migration-guard.test.mjs
// The release pre-flight's migration guard (#4649; release-cycle spec §10.12 item 1):
// a contracting migration — it destroys data, or an app rollback cannot run against
// it — holds for the owner's word on that migration; everything else ships. The
// classifier is pinned against the real `apps/api/drizzle/*.sql`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  classifyMigration,
  migrationChanges,
  migrationGuard,
  releasedByQuote,
} from "./migration-guard.mjs";

const real = (file) =>
  readFileSync(
    new URL(`../../apps/api/drizzle/${file}`, import.meta.url),
    "utf8",
  );

const holdsOf = (sql) => classifyMigration(sql).holds;

describe("classifyMigration — real migrations", () => {
  for (const file of [
    "0081_043_old_platform_people.sql", // new table + FK + audit trigger on it
    "0083_043_old_platform_consent_source.sql", // ADD COLUMN … NOT NULL, no default
    "0084_007_event_cancellation.sql", // CHECK on an existing table
    "0085_030_project_sought_expert.sql", // FK / CHECK on an existing table
    "0086_030_project_show_on_home.sql", // ADD COLUMN boolean DEFAULT true NOT NULL
    "0087_4603_regions_settlements.sql", // new tables, FK, (unique) indexes
    "0088_024_lesson_video_kinescope.sql", // types, enum ADD VALUE, tables, trigger
    "0058_points_ledger.sql", // pg_partman part_config tuning
  ]) {
    it(`${file} is not contracting`, () => {
      const res = classifyMigration(real(file));
      assert.deepEqual(res.holds, []);
      assert.equal(res.contracting, false);
    });
  }

  const held = {
    "0008_registrations_unique.sql": /DELETE/, // dedupe before a unique index
    "0028_cultured_princess_powerful.sql": /DROP COLUMN/,
    "0030_event_directions_rename.sql": /RENAME/,
    "0036_speaker_cutover.sql": /DROP TABLE/,
    "0046_event_kinds_and_audience.sql": /DO block: DELETE/,
    "0053_events_hide_sign_up_count_default_on.sql":
      /UPDATE rewrites existing column\(s\) hide_sign_up_count/,
    // ADD COLUMN … DEFAULT … NOT NULL, then DROP DEFAULT: a rollback's inserts omit it
    "0055_projects_catalog.sql": /DROP DEFAULT on a column not proven nullable/,
    "0089_4604_migration_provenance.sql": /RENAME VALUE/,
    // EXECUTE format('… %s …'): %s splices SQL text, not a quoted name or value
    "0082_agent_ro_read_schema.sql": /DO block: EXECUTE of dynamic SQL/,
  };
  for (const [file, reason] of Object.entries(held)) {
    it(`${file} holds, naming the statement`, () => {
      const res = classifyMigration(real(file));
      assert.equal(res.contracting, true);
      assert.ok(
        res.holds.some((h) => reason.test(h.reason)),
        res.holds.map((h) => h.reason).join("\n"),
      );
      for (const h of res.holds) assert.ok(h.statement.length > 0);
    });
  }

  it("0089 holds only its RENAME VALUEs, each named (DROP CONSTRAINT / DROP NOT NULL pass)", () => {
    const holds = holdsOf(real("0089_4604_migration_provenance.sql"));
    assert.equal(holds.length, 2, holds.map((h) => h.reason).join("\n"));
    for (const h of holds) assert.match(h.reason, /RENAME VALUE/);
    assert.match(holds[0].statement, /'form-registrant' TO 'form-checkbox'/);
    assert.match(holds[1].statement, /'bulk-2023' TO 'no-evidence'/);
  });
});

describe("classifyMigration — non-contracting statements pass", () => {
  for (const sql of [
    `CREATE TABLE "t" ("id" uuid PRIMARY KEY NOT NULL);`,
    `CREATE TABLE IF NOT EXISTS public.t (id int);`,
    `CREATE INDEX "t_idx" ON "projects" USING btree ("a");`,
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "t_key" ON "projects" ("a");`,
    `CREATE SCHEMA IF NOT EXISTS agent_ro;`,
    `CREATE VIEW v AS SELECT 1;`,
    `CREATE OR REPLACE VIEW agent_ro.users AS SELECT id FROM public.users;`,
    `CREATE TYPE "public"."k" AS ENUM('a', 'b');`,
    `CREATE OR REPLACE FUNCTION f() RETURNS int AS $$ BEGIN DELETE FROM x; RETURN 1; END $$ LANGUAGE plpgsql;`,
    `CREATE ROLE r NOLOGIN;`,
    `CREATE EXTENSION IF NOT EXISTS pg_trgm;`,
    `CREATE TRIGGER t AFTER INSERT ON "projects" FOR EACH ROW EXECUTE FUNCTION f();`,
    `ALTER TABLE "projects" ADD COLUMN "note" text;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "n" integer DEFAULT 0 NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "a" text NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "a" uuid DEFAULT gen_random_uuid() NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN "a" text GENERATED ALWAYS AS (lower(b)) STORED;`,
    `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("a" > 0);`,
    `ALTER TABLE "projects" ADD CONSTRAINT "c" CHECK ("a" > 0) NOT VALID;`,
    `ALTER TABLE "projects" ADD CONSTRAINT "f" FOREIGN KEY ("b") REFERENCES "x"("id") ON DELETE cascade ON UPDATE no action;`,
    `ALTER TABLE "projects" ADD CONSTRAINT "u" UNIQUE ("a");`,
    // pg_partman tuning that sets no retention: no partition is dropped.
    `UPDATE partman.part_config SET infinite_time_partitions = true WHERE parent_table = 'public.audit_ledger';`,
    `SELECT partman.create_parent(p_parent_table := 'public.t', p_control := 'created_at', p_interval := '1 month');`,
    `SELECT 1;`,
    `SELECT count(*), coalesce(max(a)::numeric(10, 2), 0) FROM "projects" WHERE a IN (1, 2);`,
    `DO $$ BEGIN PERFORM 1; EXECUTE 'SELECT 1' USING 2; END $$;`,
    `DO $$ BEGIN EXECUTE format('DROP VIEW agent_ro.%I', 'p'); END $$;`,
    `DROP INDEX IF EXISTS "t_idx";`,
    `DROP TRIGGER IF EXISTS "t" ON "projects";`,
    `DROP VIEW IF EXISTS agent_ro.v CASCADE;`,
    `CREATE TABLE "x" ("id" int)\n--> statement-breakpoint\nDROP TABLE "x";`,
    `ALTER TABLE "projects" ADD PRIMARY KEY ("id");`,
    `ALTER TABLE "projects" DROP CONSTRAINT "c";`,
    `ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "c";`,
    `ALTER TABLE "projects" ALTER COLUMN "a" SET NOT NULL;`,
    `ALTER TABLE "projects" ALTER COLUMN "a" DROP NOT NULL;`,
    `ALTER TABLE "projects" ALTER COLUMN "a" SET DEFAULT true;`,
    `ALTER TABLE "projects" ALTER COLUMN "a" DROP NOT NULL, ALTER COLUMN "a" DROP DEFAULT;`,
    `ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE "projects" DISABLE TRIGGER "t";`,
    `ALTER TABLE agent_ro.users RENAME TO people;`,
    `ALTER TRIGGER t ON projects RENAME TO t2;`,
    `ALTER ROLE agent_ro NOLOGIN;`,
    `ALTER TYPE "public"."stream_provider" ADD VALUE 'kinescope';`,
    `ALTER TYPE "public"."s" ADD VALUE IF NOT EXISTS 'x' BEFORE 'y';`,
    `GRANT SELECT (id) ON public.users TO agent_ro_owner;`,
    `REVOKE ALL ON SCHEMA agent_ro FROM PUBLIC;`,
    `COMMENT ON COLUMN "projects"."a" IS 'drop this; update that';`,
    `INSERT INTO "kinds" ("id") VALUES (1);`,
    `INSERT INTO "projects" ("a") SELECT "a" FROM "old" ON CONFLICT DO NOTHING;`,
    `SELECT setval('s', 10);`,
    `UPDATE partman.part_config SET infinite_time_partitions = true WHERE parent_table = 'public.x';`,
    `DROP INDEX IF EXISTS "projects_idx";`,
    `DROP TRIGGER IF EXISTS t ON projects;`,
    // agent_ro objects are re-derived around migrate (#4654): their DROP is not a contract.
    `DROP VIEW IF EXISTS agent_ro.users, agent_ro.events CASCADE;`,
    `DROP TABLE agent_ro.scratch;`,
    `DROP SCHEMA IF EXISTS agent_ro CASCADE;`,
    `DO $$ BEGIN CREATE ROLE agent_ro NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'k') THEN CREATE TYPE k AS ENUM ('a'); END IF; END $$;`,
    `DO $$ BEGIN IF (SELECT count(*) FROM x) > 0 THEN RAISE EXCEPTION 'no'; END IF; END $$;`,
    `DO $$ BEGIN CREATE TRIGGER t AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION f(); END $$;`,
    `DO $$ DECLARE v record; BEGIN FOR v IN SELECT relname FROM pg_class LOOP EXECUTE format('ALTER VIEW agent_ro.%I OWNER TO o', v.relname); END LOOP; END $$;`,
    `-- a comment that says DROP TABLE users;\nCREATE TABLE a (id int);`,
    `/* ALTER TABLE x DROP COLUMN y; */ CREATE INDEX i ON t (a);`,
  ]) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), () => {
      assert.deepEqual(holdsOf(sql), []);
    });
  }

  it("statements on a table the same migration creates pass (it holds no rows)", () => {
    const sql = [
      `CREATE TABLE "fresh" ("id" uuid NOT NULL, "owner" uuid);`,
      `ALTER TABLE "fresh" ADD CONSTRAINT "fresh_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id");`,
      `ALTER TABLE "fresh" ADD COLUMN "n" integer NOT NULL;`,
      `ALTER TABLE "fresh" DROP COLUMN "n";`,
      `UPDATE "fresh" SET "owner" = NULL;`,
      `DELETE FROM "fresh";`,
      `DROP TABLE "fresh";`,
    ].join("--> statement-breakpoint\n");
    assert.deepEqual(holdsOf(sql), []);
  });

  it("an UPDATE that only fills columns this migration added is an expand backfill", () => {
    const sql = [
      `ALTER TABLE "projects" ADD COLUMN "slug" text;`,
      `ALTER TABLE "projects" ADD COLUMN "rank" integer;`,
      `UPDATE "projects" SET "slug" = lower("title"), "rank" = 0 WHERE "slug" IS NULL;`,
      `UPDATE "projects" AS p SET ("slug", "rank") = (SELECT 'x', 1) FROM "orgs" o WHERE o.id = p.org_id;`,
      `DO $$ BEGIN UPDATE projects SET slug = 'y' WHERE slug = ''; END $$;`,
      `ALTER TABLE "projects" ALTER COLUMN "slug" SET NOT NULL;`,
    ].join("--> statement-breakpoint\n");
    assert.deepEqual(holdsOf(sql), []);
  });
});

describe("classifyMigration — contracting statements hold, the statement named", () => {
  const cases = [
    [`DROP TABLE "projects";`, /DROP TABLE/],
    [`DROP TABLE IF EXISTS "a", agent_ro.b;`, /DROP TABLE — destroys a$/],
    [`DROP TYPE IF EXISTS "public"."k";`, /DROP TYPE/],
    [`DROP SCHEMA legacy CASCADE;`, /DROP SCHEMA/],
    [`ALTER TABLE "projects" DROP COLUMN "a";`, /DROP COLUMN/],
    [`ALTER TABLE "projects" DROP "a";`, /DROP COLUMN/],
    [
      `ALTER TABLE "projects" ADD COLUMN "a" text, DROP COLUMN "b";`,
      /DROP COLUMN/,
    ],
    [`ALTER TABLE "projects" RENAME COLUMN "a" TO "b";`, /RENAME/],
    [`ALTER TABLE "projects" RENAME "a" TO "b";`, /RENAME/],
    [`ALTER TABLE "projects" RENAME TO "p2";`, /RENAME/],
    [`ALTER TABLE "projects" SET SCHEMA legacy;`, /SET SCHEMA/],
    [`ALTER TYPE "public"."k" RENAME VALUE 'a' TO 'b';`, /RENAME VALUE/],
    [`ALTER TYPE "public"."k" RENAME TO "k2";`, /ALTER TYPE … RENAME/],
    [`ALTER VIEW public.v RENAME TO w;`, /ALTER VIEW … RENAME/],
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
    [
      `ALTER TABLE "projects" ALTER COLUMN "a" DROP DEFAULT;`,
      /DROP DEFAULT on a column not proven nullable/,
    ],
    [
      `ALTER TABLE "projects" ALTER COLUMN "id" DROP IDENTITY IF EXISTS;`,
      /DROP IDENTITY on a column not proven nullable/,
    ],
    [
      `ALTER TABLE "p" ADD COLUMN "s" text DEFAULT 'x' NOT NULL;--> statement-breakpoint\nALTER TABLE "p" ALTER COLUMN "s" DROP DEFAULT;`,
      /DROP DEFAULT on a column not proven nullable/,
    ],
    [
      `UPDATE "projects" SET "a" = 1;`,
      /UPDATE rewrites existing column\(s\) a/,
    ],
    [
      `ALTER TABLE "projects" ADD COLUMN "n" int;--> statement-breakpoint\nUPDATE "projects" SET "n" = 1, "title" = upper("title");`,
      /UPDATE rewrites existing column\(s\) title —/,
    ],
    [
      `INSERT INTO "projects" ("id", "a") VALUES (1, 2) ON CONFLICT ("id") DO UPDATE SET "a" = excluded."a";`,
      /UPDATE rewrites existing column\(s\) a/,
    ],
    [
      `DELETE FROM "projects" WHERE id IS NULL;`,
      /DELETE — destroys existing rows/,
    ],
    [`TRUNCATE "projects";`, /TRUNCATE/],
    [`TRUNCATE TABLE a, b RESTART IDENTITY;`, /TRUNCATE/],
    [`DO $$ BEGIN UPDATE projects SET a = 1; END $$;`, /DO block: UPDATE/],
    [
      `DO $$ BEGIN IF true THEN DELETE FROM projects; END IF; END $$;`,
      /DO block: DELETE/,
    ],
    [
      `DO $$ DECLARE s text := 'x'; BEGIN EXECUTE s; END $$;`,
      /DO block: EXECUTE of dynamic SQL/,
    ],
    [
      `DO $$ BEGIN EXECUTE format('DROP TABLE %I', 'x'); END $$;`,
      /DO block: DROP TABLE/,
    ],
    [`WITH x AS (DELETE FROM y RETURNING *) SELECT 1;`, /data-modifying CTE/],
    [`VACUUM projects;`, /cannot read/],
    // DROP of any object kind but an index / trigger / policy, and any CASCADE.
    [`DROP EXTENSION IF EXISTS vector CASCADE;`, /DROP EXTENSION/],
    [`DROP DOMAIN d CASCADE;`, /DROP DOMAIN/],
    [`DROP FUNCTION f();`, /DROP FUNCTION/],
    [`DROP SEQUENCE s;`, /DROP SEQUENCE/],
    [`DROP OWNED BY app;`, /DROP OWNED/],
    [`DROP VIEW "public"."v";`, /DROP VIEW — destroys public\.v/],
    [`DROP MATERIALIZED VIEW mv;`, /DROP MATERIALIZED VIEW/],
    [`DROP INDEX "t_idx" CASCADE;`, /CASCADE/],
    [`CREATE TABLE "x" ("id" int); DROP TABLE "x" CASCADE;`, /CASCADE/],
    // pg_partman retention drops partitions at the next maintenance run.
    [
      `UPDATE partman.part_config SET retention = '1 day', retention_keep_table = false WHERE parent_table = 'public.audit_ledger';`,
      /retention/,
    ],
    [
      `INSERT INTO partman.part_config (parent_table, retention) VALUES ('public.x', '1 day');`,
      /retention/,
    ],
    [`INSERT INTO partman.part_config VALUES ('public.x');`, /column list/],
    // drizzle-kit runs each `--> statement-breakpoint` chunk on its own.
    [
      `CREATE TABLE "x" ("id" int)\n--> statement-breakpoint\nDROP TABLE "users";`,
      /DROP TABLE — destroys users/,
    ],
    [
      `ALTER TABLE "users" ADD COLUMN "e" text\n--> statement-breakpoint\nDELETE FROM "users";`,
      /DELETE/,
    ],
    // IF NOT EXISTS is a no-op on an existing object: it proves nothing new.
    [
      `CREATE TABLE IF NOT EXISTS "users" ("id" int); TRUNCATE "users";`,
      /TRUNCATE/,
    ],
    [
      `CREATE TABLE IF NOT EXISTS "users" ("id" int); DROP TABLE "users";`,
      /DROP TABLE/,
    ],
    [
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text; UPDATE "users" SET "email" = NULL;`,
      /UPDATE rewrites existing column\(s\) email/,
    ],
    // SQL the guard cannot read holds.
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
      `DO $$ BEGIN EXECUTE format('CREATE TABLE %I (id int)', 'a'); EXECUTE format('DROP TABLE %I', 'users'); END $$;`,
      /DROP TABLE/,
    ],
    [`DO $$ BEGIN CALL cleanup(); END $$;`, /DO block: .*CALL/],
    [
      `DO $$ BEGIN PERFORM partman.drop_partition_time('public.audit_ledger'); END $$;`,
      /DO block: .*partman\.drop_partition_time/,
    ],
    [
      `DO $$ BEGIN IF true THEN SELECT cleanup() INTO v; END IF; END $$;`,
      /DO block: .*cleanup/,
    ],
    [
      `SELECT partman.drop_partition_time('public.audit_ledger');`,
      /partman\.drop_partition_time/,
    ],
    [`SELECT cleanup();`, /cleanup/],
    // The api maps unique violations by constraint / index name.
    [
      `ALTER TABLE "users" RENAME CONSTRAINT "users_phone_unique" TO "u";`,
      /RENAME/,
    ],
    [`ALTER INDEX "users_phone_unique" RENAME TO "u";`, /RENAME/],
  ];
  for (const [sql, reason] of cases) {
    it(sql.replace(/\s+/g, " ").slice(0, 90), () => {
      const holds = holdsOf(sql);
      assert.ok(holds.length > 0, `expected a hold for ${sql}`);
      assert.ok(
        holds.some((h) => reason.test(h.reason)),
        holds.map((h) => h.reason).join("\n"),
      );
    });
  }

  it("names the offending statement in the hold", () => {
    const [h] = holdsOf(
      `CREATE TABLE a (id int);--> statement-breakpoint\nALTER TABLE "projects" DROP COLUMN "legacy";`,
    );
    assert.match(h.statement, /^ALTER TABLE "projects" DROP COLUMN "legacy"/);
  });

  it("an unterminated quote is unparseable → hold (uncertain → hold)", () => {
    const res = classifyMigration(`CREATE TABLE a (b text DEFAULT 'x);`);
    assert.equal(res.contracting, true);
    assert.match(res.holds[0].reason, /unparseable/);
  });

  it("an empty migration file is not contracting", () => {
    assert.deepEqual(classifyMigration("").holds, []);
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

describe("releasedByQuote — the owner's word names the migration file", () => {
  const FILE = "0085_030_project_sought_expert.sql";
  it("the file name, with or without .sql, releases it", () => {
    assert.ok(
      releasedByQuote(
        "го в прод, миграция 0085_030_project_sought_expert ок",
        FILE,
      ),
    );
    assert.ok(
      releasedByQuote("0085_030_project_sought_expert.sql — выпускай", FILE),
    );
  });
  it("another file, a prefix of the name or the number alone does not", () => {
    assert.ok(!releasedByQuote("го в прод", FILE));
    assert.ok(!releasedByQuote("", FILE));
    assert.ok(!releasedByQuote(undefined, FILE));
    assert.ok(!releasedByQuote("миграция 0085 ок", FILE));
    assert.ok(!releasedByQuote("0085_030_project_sought ок", FILE));
    assert.ok(!releasedByQuote("0085_030_project_sought_expert_v2 ок", FILE));
    assert.ok(!releasedByQuote("0086_030_project_show_on_home ок", FILE));
  });
});

describe("migrationGuard — the pre-flight verdict", () => {
  const changes = (list) => () => list;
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

  it("no migrations in the range → passes", () => {
    const res = migrationGuard({ list: changes([]), ownerQuote: "" });
    assert.equal(res.ok, true);
    assert.match(res.line, /no migration/);
  });

  it("non-contracting migrations → passes, counting them", () => {
    const res = migrationGuard({ list: changes([addTable]), ownerQuote: "" });
    assert.equal(res.ok, true);
    assert.match(res.line, /1 migration\(s\) non-contracting/);
  });

  it("a contracting migration holds without a quote naming it (an automatic release never carries one)", () => {
    for (const ownerQuote of [undefined, "", "го в прод"]) {
      const res = migrationGuard({
        list: changes([addTable, addDrop]),
        ownerQuote,
      });
      assert.equal(res.ok, false);
      assert.match(res.reason, /0090_drop_legacy\.sql/);
      assert.match(res.reason, /DROP COLUMN/);
      assert.match(res.reason, /ALTER TABLE "projects" DROP COLUMN "legacy"/);
      assert.match(res.reason, /owner_quote/);
      assert.doesNotMatch(res.reason, /0091_new_table/);
    }
  });

  it("the owner's word naming the migration releases it, and is reported", () => {
    const res = migrationGuard({
      list: changes([addTable, addDrop]),
      ownerQuote: "го в прод, 0090_drop_legacy ок",
    });
    assert.equal(res.ok, true);
    assert.match(
      res.line,
      /0090_drop_legacy\.sql released by the owner's word/,
    );
  });

  it("a quote naming one held migration does not release another", () => {
    const res = migrationGuard({
      list: changes([
        addDrop,
        {
          file: "0092_rename.sql",
          status: "A",
          sql: `ALTER TABLE a RENAME TO b;`,
        },
      ]),
      ownerQuote: "0090_drop_legacy ок",
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /0092_rename\.sql/);
    assert.doesNotMatch(res.reason, /0090_drop_legacy\.sql:/);
  });

  it("a modified or deleted migration file holds (uncertain → hold)", () => {
    for (const status of ["M", "D"]) {
      const res = migrationGuard({
        list: changes([{ file: "0050_old.sql", status, sql: null }]),
        ownerQuote: "",
      });
      assert.equal(res.ok, false);
      assert.match(res.reason, /0050_old\.sql/);
      assert.match(res.reason, /already-shipped migration file/);
    }
  });

  it("a range that cannot be read holds (fail closed)", () => {
    const res = migrationGuard({
      list: () => {
        throw new Error("git exited 128: bad revision");
      },
      ownerQuote: "",
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /cannot enumerate .*bad revision/);
  });
});
