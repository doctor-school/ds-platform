import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  AGENT_RO_COLUMN_CLASSES,
  AGENT_RO_DENIED_SOURCE_COLUMNS,
  AGENT_RO_SOURCE_COLUMNS,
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
const SOURCES: Manifest = AGENT_RO_SOURCE_COLUMNS;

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
      sources: Manifest = SOURCES,
    ): Promise<string[]> {
      return checkAll(
        c,
        manifest,
        sources,
        AGENT_RO_DENIED_SOURCE_COLUMNS,
        CLASSES,
      );
    }

    it("the committed migration and manifest have no A1 violation", async () => {
      const c = await pool.connect();
      try {
        expect(await violations(c)).toEqual([]);
      } finally {
        c.release();
      }
    });

    it("creates agent_ro NOLOGIN; the migration re-applies cleanly where the role already exists", async () => {
      await inRollback(async (c) => {
        const { rows } = await c.query<{ rolcanlogin: boolean }>(
          `SELECT rolcanlogin FROM pg_roles WHERE rolname = 'agent_ro'`,
        );
        expect(rows).toEqual([{ rolcanlogin: false }]);
        // A prod-shaped cluster: role, schema and views already exist.
        for (const stmt of MIGRATION.split("--> statement-breakpoint")) {
          if (stmt.trim()) await c.query(stmt);
        }
        expect(await violations(c)).toEqual([]);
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

      it("a view over an unclassified source column — an expert's name or bio, on no deny list", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_expert AS SELECT id, length(bio) AS bio_len, (family_name IS NULL) AS unnamed FROM public.experts`,
          );
          const bad = {
            ...MANIFEST,
            red_expert: {
              id: "internal-id",
              bio_len: "text-shape",
              unnamed: "boolean",
            },
          };
          const found = await violations(c, bad);
          for (const col of ["id", "bio", "family_name"])
            expect(found, found.join("\n")).toContain(
              `unclassified-source-column: agent_ro.red_expert reads public.experts.${col}`,
            );
        });
      });

      it("a classified source column that is denied, absent, unread or of the wrong type", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_denied AS SELECT id, (email IS NOT NULL) AS has_email FROM public.users`,
          );
          const bad = {
            ...MANIFEST,
            red_denied: { id: "internal-id", has_email: "boolean" },
          };
          const sources = {
            ...SOURCES,
            users: { ...SOURCES.users, email: "text-shape" },
            experts: { ghost: "number", bio: "enum", slug: "text-shape" },
          };
          const found = await violations(c, bad, sources);
          expect(found, found.join("\n")).toContain(
            "denied-column: agent_ro.red_denied reads public.users.email",
          );
          expectKind(found, "unknown-source-column");
          expectKind(found, "source-type-class-mismatch");
          expectKind(found, "unread-source-column");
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

      it("USAGE on a schema outside agent_ro and the PUBLIC defaults", async () => {
        await inRollback(async (c) => {
          await c.query(`CREATE SCHEMA red_usage`);
          await c.query(`GRANT USAGE ON SCHEMA red_usage TO agent_ro`);
          expectKind(await violations(c), "schema-privilege");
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

      describe("the view owner agent_ro_owner is pinned", () => {
        it("an attribute", async () => {
          await inRollback(async (c) => {
            await c.query(`ALTER ROLE agent_ro_owner LOGIN INHERIT`);
            const found = await violations(c);
            expect(found).toContain("owner-attribute: rolcanlogin = true");
            expect(found).toContain("owner-attribute: rolinherit = true");
          });
        });

        it("a membership either way", async () => {
          await inRollback(async (c) => {
            await c.query(`CREATE ROLE red_member NOLOGIN`);
            await c.query(`GRANT agent_ro_owner TO red_member`);
            expectKind(await violations(c), "owner-membership");
          });
          await inRollback(async (c) => {
            await c.query(`GRANT pg_read_all_data TO agent_ro_owner`);
            expectKind(await violations(c), "owner-membership");
          });
        });

        it("a column grant beyond the classified source columns", async () => {
          await inRollback(async (c) => {
            await c.query(
              `GRANT SELECT (bio) ON public.experts TO agent_ro_owner`,
            );
            expect(await violations(c)).toContain(
              "owner-grant: SELECT (bio) on public.experts",
            );
          });
        });

        it("a table-level grant, a write grant, a missing grant, CREATE", async () => {
          await inRollback(async (c) => {
            await c.query(`GRANT SELECT ON public.experts TO agent_ro_owner`);
            await c.query(
              `GRANT UPDATE (record_status) ON public.users TO agent_ro_owner`,
            );
            await c.query(
              `REVOKE SELECT (beat_at) ON public.presence_beats FROM agent_ro_owner`,
            );
            await c.query(`GRANT CREATE ON SCHEMA agent_ro TO agent_ro_owner`);
            const found = await violations(c);
            expect(found).toContain(
              "owner-grant: table-level SELECT on public.experts",
            );
            expect(found).toContain(
              "owner-grant: UPDATE (record_status) on public.users",
            );
            expect(found).toContain(
              "owner-grant: no SELECT (beat_at) on public.presence_beats",
            );
            expect(found).toContain("owner-grant: CREATE on schema agent_ro");
          });
        });

        it("an object other than an agent_ro view", async () => {
          await inRollback(async (c) => {
            await c.query(`CREATE TABLE public.red_owned (id uuid)`);
            await c.query(
              `ALTER TABLE public.red_owned OWNER TO agent_ro_owner`,
            );
            expectKind(await violations(c), "owner-object");
          });
        });
      });
    });
  },
);
