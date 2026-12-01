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
// rolled back, and must be caught. The `read-sql` end-to-end leg of A1 belongs
// to the `sql` verb (#4401).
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
