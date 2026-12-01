import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  AGENT_RO_COLUMN_CLASSES,
  AGENT_RO_DENIED_SOURCE_COLUMNS,
  AGENT_RO_VIEWS,
} from "@ds/db/agent-ro";

import { checkAll, type Manifest } from "./agent-ro-checks.js";

// Release-pipeline spec A1 «CI test» (#4399): the schema `agent_ro`, its column
// manifest and the role `agent_ro`, against the fixture database the global
// setup migrated. The committed migration + manifest must produce no violation;
// every A1 violation class is then injected inside a transaction that is always
// rolled back, and must be caught. The second suite is A1's `read-sql` leg
// (#4401).
const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0082_agent_ro_read_schema.sql"),
  "utf8",
);

const CLASSES: readonly string[] = AGENT_RO_COLUMN_CLASSES;
const MANIFEST: Manifest = AGENT_RO_VIEWS;

describe.skipIf(!process.env.DATABASE_URL)(
  "agent_ro read schema — spec A1 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    /** Runs `body` in a transaction that is always rolled back. */
    async function inRollback<T>(
      body: (c: pg.PoolClient) => Promise<T>,
    ): Promise<T> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        return await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    async function violations(
      c: pg.PoolClient,
      manifest: Manifest = MANIFEST,
    ): Promise<string[]> {
      return checkAll(c, manifest, AGENT_RO_DENIED_SOURCE_COLUMNS, CLASSES);
    }

    it("the committed migration and manifest have no A1 violation", async () => {
      const c = await pool.connect();
      try {
        expect(await violations(c)).toEqual([]);
      } finally {
        c.release();
      }
    });

    it("creates agent_ro NOLOGIN; the migration re-applies cleanly where the role already exists and never touches LOGIN", async () => {
      expect(MIGRATION).toMatch(/CREATE ROLE agent_ro NOLOGIN;/);
      await inRollback(async (c) => {
        const canLogin = async () =>
          (
            await c.query<{ rolcanlogin: boolean }>(
              `SELECT rolcanlogin FROM pg_roles WHERE rolname = 'agent_ro'`,
            )
          ).rows;
        // LOGIN is per-box converge state (A1 «Activation order», #4400): the
        // dev stand's `dev:up` sets it, a box without the marker clears it. A
        // prod-shaped cluster — role, schema and views already exist — in both
        // states keeps it across a re-applied migration.
        for (const login of [false, true]) {
          await c.query(`ALTER ROLE agent_ro ${login ? "LOGIN" : "NOLOGIN"}`);
          for (const stmt of MIGRATION.split("--> statement-breakpoint")) {
            if (stmt.trim()) await c.query(stmt);
          }
          expect(await canLogin()).toEqual([{ rolcanlogin: login }]);
          expect(await violations(c)).toEqual([]);
        }
      });
    });

    it("agent_ro reads every declared view and is refused on public tables and writes", async () => {
      await inRollback(async (c) => {
        await c.query("SET LOCAL ROLE agent_ro");
        for (const view of Object.keys(MANIFEST)) {
          await c.query(`SELECT * FROM agent_ro.${view} LIMIT 1`);
        }
        const refused = async (sql: string): Promise<string | undefined> => {
          await c.query("SAVEPOINT probe");
          try {
            await c.query(sql);
            return undefined;
          } catch (e) {
            return (e as { code?: string }).code;
          } finally {
            await c.query("ROLLBACK TO SAVEPOINT probe");
          }
        };
        expect(await refused("SELECT email FROM public.users LIMIT 1")).toBe(
          "42501",
        );
        expect(await refused("SELECT id FROM public.users LIMIT 1")).toBe(
          "42501",
        );
        expect(await refused("DELETE FROM agent_ro.presence_beats")).toBe(
          "42501",
        );
        expect(
          await refused("CREATE TABLE public.agent_ro_probe (id int)"),
        ).toBe("42501");
        expect(
          await refused("CREATE VIEW agent_ro.probe AS SELECT 1 AS n"),
        ).toBe("42501");
      });
    });

    describe("each A1 violation class is caught", () => {
      const expectKind = (found: string[], kind: string): void => {
        expect(
          found.some((line) => line.startsWith(`${kind}:`)),
          found.join("\n"),
        ).toBe(true);
      };

      it("a view column absent from the manifest", async () => {
        await inRollback(async (c) => {
          const { beat_at: _dropped, ...rest } = AGENT_RO_VIEWS.presence_beats;
          expectKind(
            await violations(c, { ...MANIFEST, presence_beats: rest }),
            "undeclared-column",
          );
        });
      });

      it("a view absent from the manifest", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_undeclared AS SELECT id FROM public.presence_beats`,
          );
          expectKind(await violations(c), "undeclared-view");
        });
      });

      it("a manifest class outside the closed set", async () => {
        await inRollback(async (c) => {
          const bad = {
            ...MANIFEST,
            presence_beats: {
              ...AGENT_RO_VIEWS.presence_beats,
              beat_at: "free-text",
            },
          };
          expectKind(await violations(c, bad), "class-outside-set");
        });
      });

      it("a manifest column absent from its view", async () => {
        await inRollback(async (c) => {
          const bad = {
            ...MANIFEST,
            presence_beats: {
              ...AGENT_RO_VIEWS.presence_beats,
              ghost: "number",
            },
          };
          expectKind(await violations(c, bad), "missing-column");
        });
      });

      it("a column type that does not fit its class (text declared enum)", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_text AS SELECT id, 'doctor'::text AS role FROM public.presence_beats`,
          );
          const bad = {
            ...MANIFEST,
            red_text: { id: "internal-id", role: "enum" },
          };
          expectKind(await violations(c, bad), "type-class-mismatch");
        });
      });

      it("a view that reads a denied source column", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_denied AS SELECT id, (email IS NOT NULL) AS has_email FROM public.users`,
          );
          const bad = {
            ...MANIFEST,
            red_denied: { id: "internal-id", has_email: "boolean" },
          };
          expectKind(await violations(c, bad), "denied-column");
        });
      });

      it("a whole-row reference (refobjsubid = 0) counts as reading every column", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_row AS SELECT u.id, length(to_jsonb(u)::text) AS n FROM public.users u`,
          );
          const bad = {
            ...MANIFEST,
            red_row: { id: "internal-id", n: "number" },
          };
          expectKind(await violations(c, bad), "whole-row");
        });
        // Whole-row alone: Postgres records the `refobjsubid = 0` dependency.
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_row AS SELECT length(to_jsonb(e)::text) AS n FROM public.events e`,
          );
          const bad = { ...MANIFEST, red_row: { n: "number" } };
          expectKind(await violations(c, bad), "whole-row");
        });
      });

      it("a view that calls a non-built-in function", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE FUNCTION public.red_fn(uuid) RETURNS uuid LANGUAGE sql IMMUTABLE AS 'SELECT $1'`,
          );
          await c.query(
            `CREATE VIEW agent_ro.red_fn AS SELECT public.red_fn(id) AS id FROM public.presence_beats`,
          );
          const bad = { ...MANIFEST, red_fn: { id: "internal-id" } };
          expectKind(await violations(c, bad), "non-builtin-function");
        });
      });

      it("an object in agent_ro other than a view", async () => {
        await inRollback(async (c) => {
          await c.query(`CREATE TABLE agent_ro.red_table (id uuid)`);
          expectKind(await violations(c), "non-view-object");
        });
      });

      it("SELECT on a relation outside the agent_ro views", async () => {
        await inRollback(async (c) => {
          await c.query(`GRANT SELECT (id) ON public.users TO agent_ro`);
          expectKind(await violations(c), "relation-privilege");
        });
      });

      it("a write privilege reached through PUBLIC", async () => {
        await inRollback(async (c) => {
          await c.query(`GRANT INSERT ON public.presence_beats TO PUBLIC`);
          expectKind(await violations(c), "relation-privilege");
        });
      });

      it("CREATE on a schema", async () => {
        await inRollback(async (c) => {
          await c.query(`GRANT CREATE ON SCHEMA public TO PUBLIC`);
          expectKind(await violations(c), "schema-privilege");
        });
      });

      it("an explicit grant on another database", async () => {
        await inRollback(async (c) => {
          await c.query(`GRANT CONNECT ON DATABASE postgres TO agent_ro`);
          expectKind(await violations(c), "database-privilege");
        });
      });

      // Only where a zitadel database exists: the dev stand, and the api-e2e CI
      // cluster, where Zitadel creates it and the job applies agent-ro-boundary.sql.
      it("CONNECT on zitadel through PUBLIC (the boundary revoke undone)", async () => {
        await inRollback(async (c) => {
          const { rowCount } = await c.query(
            `SELECT 1 FROM pg_database WHERE datname = 'zitadel'`,
          );
          if (!rowCount) return;
          await c.query(`GRANT CONNECT ON DATABASE zitadel TO PUBLIC`);
          expectKind(await violations(c), "database-privilege");
        });
      });

      it("a SECURITY DEFINER function callable through PUBLIC", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE FUNCTION public.red_definer() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'`,
          );
          expectKind(await violations(c), "definer-function");
        });
      });

      it("a role attribute or membership beyond A1", async () => {
        await inRollback(async (c) => {
          await c.query(`ALTER ROLE agent_ro INHERIT`);
          await c.query(`GRANT agent_ro_owner TO agent_ro`);
          const found = await violations(c);
          expectKind(found, "role-attribute");
          expectKind(found, "role-membership");
        });
      });
    });
  },
);

// Release-pipeline spec A1 «CI test», last sentence (#4401): `read-sql` end to end
// as `agent_ro` against the migrated fixture database — the data box's READ_SQL_PY,
// taken verbatim from infra/deploy/bin/ds-deploy-entrypoint, connects over the
// fixture container's local socket (ci.yml mounts its socket directory at
// AGENT_RO_SOCKET_DIR) exactly as on ds-data-prod. The fixture grants LOGIN for
// this suite only (on a box it is the activation marker's converge state).
const ENTRYPOINT = resolve(
  __dirname,
  "../../../../infra/deploy/bin/ds-deploy-entrypoint",
);
const SOCKET_DIR = process.env.AGENT_RO_SOCKET_DIR;

type ReadSql =
  | {
      ok: {
        verb: string;
        columns: { name: string; type: string }[];
        rows: unknown[][];
        rowCount: number;
        truncated: boolean;
        outcome: string;
        reason?: string;
        sqlstate?: string | null;
      };
    }
  | { stop: [number, string] };

/** READ_SQL_PY's check and serve() for `query`, as `read-sql` runs them. */
function readSql(query: string, database: string): ReadSql {
  const text = readFileSync(ENTRYPOINT, "utf8").replace(/\r\n/g, "\n");
  const body = text.match(
    /\nread -r -d '' READ_SQL_PY <<'PY' \|\| true\n([\s\S]*?)\nPY\n/,
  );
  if (!body) throw new Error("the entrypoint defines READ_SQL_PY");
  const code = [
    "import json, sys, types",
    "m = types.ModuleType('read_sql')",
    "exec(compile(sys.argv[1], 'read_sql', 'exec'), m.__dict__)",
    "try:",
    "    q = m.check_query(sys.stdin.buffer.read())",
    "    print(json.dumps({'ok': m.serve(sys.argv[2], sys.argv[3], '4401', q)}))",
    "except m.Stop as e:",
    "    print(json.dumps({'stop': [e.code, e.reason]}))",
  ].join("\n");
  const r = spawnSync(
    "python3",
    [
      "-I",
      "-X",
      "utf8",
      "-c",
      code,
      body[1],
      `${SOCKET_DIR}/.s.PGSQL.5432`,
      database,
    ],
    { input: query, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`python3: ${r.stderr}`);
  return JSON.parse(r.stdout) as ReadSql;
}

describe.skipIf(!process.env.DATABASE_URL || !SOCKET_DIR)(
  "agent_ro read-sql — spec A1 (e2e)",
  () => {
    let pool: pg.Pool;
    let database: string;

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      database = (
        await pool.query<{ db: string }>(`SELECT current_database() AS db`)
      ).rows[0]!.db;
      await pool.query(`ALTER ROLE agent_ro LOGIN`);
    });

    afterAll(async () => {
      await pool.query(`ALTER ROLE agent_ro NOLOGIN`);
      await pool.end();
    });

    // A database-side outcome is an answer (encrypted by the api box), never a plaintext
    // refusal: it depends on the data (spec §4).
    const refused = (query: string, state: string) =>
      expect(readSql(query, database)).toMatchObject({
        ok: {
          verb: "sql",
          outcome: "refused",
          reason: `the database refused the query (SQLSTATE ${state})`,
          sqlstate: state,
          rows: [],
          rowCount: 0,
        },
      });

    it("a declared view answers, as agent_ro, with its columns' names and types", () => {
      const got = readSql(
        "SELECT count(*) AS n, current_user::text AS who FROM agent_ro.users",
        database,
      );
      expect(got).toMatchObject({
        ok: {
          verb: "sql",
          columns: [
            { name: "n", type: "bigint" },
            { name: "who", type: "text" },
          ],
          rowCount: 1,
          truncated: false,
        },
      });
      if ("ok" in got) expect(got.ok.rows[0]![1]).toBe("agent_ro");
    });

    it("a source table outside agent_ro is refused by the database", () => {
      refused("SELECT id FROM public.users", "42501");
    });

    it("a second statement is refused by the protocol; a psql meta-command is SQL text the server refuses", () => {
      refused("SELECT 1; SELECT 2", "42601");
      refused("SELECT 1) q; SELECT * FROM (SELECT 2", "42601");
      refused("\\! id", "42601");
      refused("SELECT 1 \\g /tmp/agent-ro-meta", "42601");
    });

    it("a write is refused: no subquery write, no nested data-modifying CTE, no read-write switch", () => {
      refused("DELETE FROM agent_ro.users", "42601");
      refused(
        "WITH d AS (DELETE FROM agent_ro.users RETURNING 1) SELECT * FROM d",
        "0A000",
      );
      refused(
        "SELECT set_config('transaction_read_only', 'off', false)",
        "25001",
      );
    });

    it("contact- and code-shaped literals are refused before any connection", () => {
      for (const [query, kind] of [
        ["SELECT 1 WHERE 'doctor@example.test' = ''", "an email"],
        ["SELECT '+79990001122'", "a phone"],
        ["SELECT '482913'", "a code"],
      ] as const)
        expect(readSql(query, database)).toEqual({
          stop: [2, `the query carries ${kind}-shaped literal`],
        });
    });

    it("the row and byte ceilings cut the answer with truncated:true", () => {
      const rows = readSql(
        "SELECT g FROM generate_series(1, 5000) g",
        database,
      );
      expect(rows).toMatchObject({ ok: { rowCount: 1000, truncated: true } });
      const bytes = readSql(
        "SELECT repeat('x', 4000) AS pad FROM generate_series(1, 400) g",
        database,
      );
      expect(bytes).toMatchObject({ ok: { truncated: true } });
      if ("ok" in bytes) expect(bytes.ok.rowCount).toBeLessThan(400);
    });

    it("the statement timeout answers the timed-out outcome inside the answer", () => {
      expect(readSql("SELECT pg_sleep(15)", database)).toMatchObject({
        ok: {
          outcome: "timed-out",
          reason: "the read timed out",
          sqlstate: "57014",
          rows: [],
        },
      });
    }, 30_000);
  },
);
