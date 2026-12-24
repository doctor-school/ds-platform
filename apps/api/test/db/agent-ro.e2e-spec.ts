import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  AGENT_RO_COLUMN_CLASSES,
  AGENT_RO_DENIED_SOURCE_COLUMNS,
  AGENT_RO_EXCLUDED_TABLES,
  AGENT_RO_SOURCE_COLUMNS,
  AGENT_RO_VIEWS,
} from "@ds/db/agent-ro";

import {
  AGENT_RO_VIEWS_SQL,
  applyAgentRoViews,
  dropAgentRoViews,
} from "../setup/agent-ro-views.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { RoomPollsHarness } from "../setup/room-polls-harness.js";
import { checkAll, type Manifest } from "./agent-ro-checks.js";

// Release-pipeline spec A1 «CI test» (#4399): the schema `agent_ro`, its column
// manifest and the role `agent_ro`, against the fixture database the global
// setup migrated. The committed migration + manifest must produce no violation;
// every A1 violation class is then injected inside a transaction that is always
// rolled back, and must be caught. The second suite is A1's `read-sql` leg
// (#4401).
//
// The fixture database holds the cumulative state after every migration and
// the views the migrate wrapper re-derived from `packages/db/src/agent-ro/
// views.sql` after them (#4561); the re-apply test re-runs the newest migration
// that creates the role (0082) and the derivation around it, as a migrate does.
const DRIZZLE = resolve(__dirname, "../../drizzle");
const MIGRATION = readdirSync(DRIZZLE)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(resolve(DRIZZLE, f), "utf8"))
  .filter((sql) => sql.includes("CREATE ROLE agent_ro NOLOGIN;"))
  .at(-1)!;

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
      excluded: Readonly<Record<string, string>> = AGENT_RO_EXCLUDED_TABLES,
    ): Promise<string[]> {
      return checkAll(
        c,
        manifest,
        sources,
        AGENT_RO_DENIED_SOURCE_COLUMNS,
        CLASSES,
        excluded,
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

    it("creates agent_ro NOLOGIN; the migration and the view derivation re-apply cleanly where the role already exists and never touch LOGIN", async () => {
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
          await dropAgentRoViews(c);
          for (const stmt of MIGRATION.split("--> statement-breakpoint")) {
            if (stmt.trim()) await c.query(stmt);
          }
          await applyAgentRoViews(c);
          await applyAgentRoViews(c);
          expect(await canLogin()).toEqual([{ rolcanlogin: login }]);
          expect(await violations(c)).toEqual([]);
        }
      });
    });

    it("the views are derived: dropped, a migration contracts a column they read, re-created; the stale view is not re-created and fails the manifest", async () => {
      await inRollback(async (c) => {
        // Without the drop, Postgres refuses the contracting DDL (2BP01).
        await c.query("SAVEPOINT guarded");
        await expect(
          c.query(`ALTER TABLE value_crosswalk DROP COLUMN review_status`),
        ).rejects.toMatchObject({ code: "2BP01" });
        await c.query("ROLLBACK TO SAVEPOINT guarded");

        await dropAgentRoViews(c);
        await c.query(`ALTER TABLE value_crosswalk DROP COLUMN review_status`);
        await c.query(`ALTER TABLE event_experts DROP COLUMN program_role`);
        await c.query(`DROP TABLE project_results`);
        await c.query(AGENT_RO_VIEWS_SQL);

        const { rows } = await c.query<{ relname: string }>(
          `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'agent_ro' AND c.relkind = 'v' ORDER BY 1`,
        );
        const views = rows.map((r) => r.relname);
        expect(views).not.toContain("value_crosswalk");
        expect(views).not.toContain("event_experts");
        expect(views).not.toContain("project_results");
        expect(views).toContain("users");
        expect(views).toHaveLength(Object.keys(MANIFEST).length - 3);
        const found = await violations(c);
        expect(found.join("\n")).toMatch(/value_crosswalk/);
        expect(found.join("\n")).toMatch(/event_experts/);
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

    /** Everything `agent_ro` can read that contains `key`, by view. */
    async function naming(
      c: pg.PoolClient,
      key: string,
    ): Promise<Record<string, unknown[]>> {
      await c.query("SET LOCAL ROLE agent_ro");
      const found: Record<string, unknown[]> = {};
      for (const view of Object.keys(MANIFEST)) {
        const { rows } = await c.query<{ row: unknown }>(
          `SELECT to_jsonb(v) AS row FROM agent_ro.${view} v
            WHERE strpos(to_jsonb(v)::text, $1) > 0
            ORDER BY to_jsonb(v)::text`,
          [key],
        );
        if (rows.length > 0) found[view] = rows.map((r) => r.row);
      }
      return found;
    }

    it("052: no view ties a poll vote to the account that cast it, by a key or by the moment of voting", async () => {
      await inRollback(async (c) => {
        const id = async (sql: string, values: unknown[]): Promise<string> =>
          (await c.query<{ id: string }>(`${sql} RETURNING id`, values))
            .rows[0]!.id;
        const user = await id(
          "INSERT INTO users (zitadel_sub, email) VALUES ('agent-ro-voter', 'agent-ro-voter@ds.test')",
          [],
        );
        const event = await id(
          `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
           VALUES ('agent-ro-vote', 'Vote', 'S', now(), 90, 'live', ${eventClassificationSql()})`,
          [],
        );
        const poll = await id(
          "INSERT INTO event_polls (event_id, question) VALUES ($1, 'Q')",
          [event],
        );
        const option = await id(
          "INSERT INTO event_poll_options (poll_id, position, label) VALUES ($1, 0, 'A')",
          [poll],
        );
        const vote = await id(
          "INSERT INTO event_poll_votes (poll_id, user_id, received_at) VALUES ($1, $2, now())",
          [poll, user],
        );
        await c.query(
          "INSERT INTO event_poll_vote_options (poll_id, vote_id, option_id) VALUES ($1, $2, $3)",
          [poll, vote, option],
        );

        // The whole of what `agent_ro` can learn about the vote: neither the
        // account, nor a time to compare with the account's `presence_beats`.
        expect(await naming(c, vote)).toEqual({
          event_poll_votes: [{ id: vote, poll_id: poll }],
          event_poll_vote_options: [
            { vote_id: vote, option_id: option, poll_id: poll },
          ],
        });
        // And from the side of the account: nothing names the poll.
        const account = JSON.stringify(await naming(c, user));
        expect(account).toContain(user);
        expect(account).not.toContain(poll);
      });
    }, 60_000);

    it("052 EARS-13: a vote cast in the room leaves nothing about its account in any view", async () => {
      const h = new RoomPollsHarness();
      try {
        await h.boot();
        const voter = await h.viewer();
        const eventId = await h.event([voter]);
        const poll = await h.opened(eventId);
        const about = async (...keys: string[]) => {
          const views: Record<string, unknown[]>[] = [];
          await inRollback(async (c) => {
            for (const key of keys) views.push(await naming(c, key));
          });
          return views;
        };
        // The database id and the subject: the two names of an account here.
        const before = await about(voter.userId, voter.sub);
        expect(before[0]).toHaveProperty("users");

        const optionId = poll.options[0]!.id;
        const res = await h.vote(eventId, poll.id, voter, [optionId]);
        expect(res.statusCode, res.body).toBe(200);

        expect(await about(voter.userId, voter.sub)).toEqual(before);
        const [ofPoll] = await about(poll.id);
        expect(ofPoll!.event_poll_votes).toEqual([
          { id: expect.any(String) as string, poll_id: poll.id },
        ]);
        expect(ofPoll!.event_poll_vote_options).toHaveLength(1);
      } finally {
        await h.clean();
        await h.close();
      }
    }, 90_000);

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
          for (const col of ["bio", "family_name"])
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

      it("a public table with neither an agent_ro view nor an exclusion entry", async () => {
        await inRollback(async (c) => {
          await c.query(`CREATE TABLE public.red_uncovered (id uuid)`);
          expect(await violations(c)).toContain(
            "uncovered-table: public.red_uncovered has no agent_ro view and no exclusion entry",
          );
        });
      });

      it("an exclusion entry naming no table, or a table a view reads", async () => {
        await inRollback(async (c) => {
          const found = await violations(c, MANIFEST, SOURCES, {
            ...AGENT_RO_EXCLUDED_TABLES,
            red_ghost: "no such table",
            users: "read by agent_ro.users",
          });
          expect(found).toContain("unknown-excluded-table: public.red_ghost");
          expect(found).toContain(
            "excluded-table-read: public.users is excluded yet read by a view",
          );
        });
      });

      it("a vocabulary source column with no CHECK literal list (users.role)", async () => {
        await inRollback(async (c) => {
          await c.query(
            `CREATE VIEW agent_ro.red_vocab AS SELECT id, role FROM public.users`,
          );
          const found = await violations(
            c,
            {
              ...MANIFEST,
              red_vocab: { id: "internal-id", role: "vocabulary" },
            },
            { ...SOURCES, users: { ...SOURCES.users, role: "vocabulary" } },
          );
          expect(found, found.join("\n")).toContain(
            "unproven-vocabulary: public.users.role: no validated CHECK restricts it to a literal list",
          );
        });
      });

      it("a vocabulary view column that is an expression, not a plain reference", async () => {
        await inRollback(async (c) => {
          // The note body is a classified text-shape source: only the
          // pass-through rule keeps its text out of a vocabulary column.
          await c.query(
            `CREATE VIEW agent_ro.red_vocab AS SELECT id, substring(body, 1, 40) AS kind FROM public.application_notes`,
          );
          const found = await violations(c, {
            ...MANIFEST,
            red_vocab: { id: "internal-id", kind: "vocabulary" },
          });
          expect(found, found.join("\n")).toContain(
            "unproven-vocabulary: agent_ro.red_vocab.kind is not a plain reference to a vocabulary source column",
          );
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
    "    print(json.dumps({'ok': json.loads(m.serve(sys.argv[2], sys.argv[3], '4401', q))}))",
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
