import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 012 EARS-13 (#4664) — a link write racing the confirmation of a retire that
// the link is incident to. Both sides are the real HTTP commands in their own
// transactions; the interleaving is forced by PostgreSQL locks the test holds,
// and each step waits until the previous command is observed BLOCKED:
//
//   - «link first»: a SHARE ROW EXCLUSIVE lock on the join table stops the link
//     write at its INSERT/UPDATE, after everything it does to its parents; the
//     confirmation is then started and has to wait for it. It took its snapshot
//     before the link committed, so it must answer 412, not confirm a preview
//     that no longer holds;
//   - «retire first»: a lock on the parent row queues the confirmation, then the
//     link write behind it. The retire commits and the create is refused.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "012 EARS-13 link writes racing a lifecycle-impact confirmation (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };
    const password = "Aa1!ufficiently-long-pw";
    const email = `lcr-admin-${randomUUID()}@ds.test`;
    const ROLE_ID = "03200000-0000-4000-8000-000000000001";
    let adminSid: string;

    const ids = {
      events: [] as string[],
      projects: [] as string[],
      directions: [] as string[],
      experts: [] as string[],
      organisations: [] as string[],
      keys: [] as string[],
    };

    type Response = { statusCode: number; payload: string };
    type Parent = { table: "projects" | "directions"; id: string };

    function post(
      url: string,
      payload: object,
      headers: Record<string, string> = {},
    ): Promise<Response> {
      const key = randomUUID();
      ids.keys.push(key);
      // Awaited here so the request is on its way when this returns: `inject`
      // is lazy until something subscribes to it.
      return (async () =>
        await app.inject({
          method: "POST",
          url,
          headers: {
            ...device,
            ...adminHeaders(adminSid),
            "content-type": "application/json",
            "idempotency-key": key,
            ...headers,
          },
          payload,
        }))();
    }

    interface Preview {
      version: number;
      affected: { kind: string; id: string }[];
      impactToken: string;
    }

    async function previewed(
      resource: string,
      id: string,
      transition = "retire",
    ): Promise<Preview> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/${resource}/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode, res.payload).toBe(200);
      return res.json() as Preview;
    }

    function confirm(
      resource: string,
      id: string,
      preview: Preview,
      transition = "retire",
    ): Promise<Response> {
      return post(
        `/v1/admin/${resource}/${id}/${transition}`,
        {},
        {
          "if-match": `W/"${preview.version}"`,
          "lifecycle-impact-token": preview.impactToken,
        },
      );
    }

    // ── Fixtures ───────────────────────────────────────────────────────────

    async function insert(
      table: keyof Omit<typeof ids, "keys">,
      text: string,
      values: unknown[],
    ): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(text, values);
      ids[table].push(rows[0]!.id);
      return rows[0]!.id;
    }

    const project = () =>
      insert(
        "projects",
        `INSERT INTO projects (slug, stage, default_audience, title, description)
         VALUES ($1, 'running', 'doctors', 'Проект 4664', 'Описание') RETURNING id`,
        [`p-4664-${randomUUID()}`],
      );
    const direction = () =>
      insert(
        "directions",
        `INSERT INTO directions (slug, title) VALUES ($1, $2) RETURNING id`,
        [`d-4664-${randomUUID()}`, `Направление ${randomUUID().slice(0, 8)}`],
      );
    const event = () =>
      insert(
        "events",
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 4664', 'Кардиология', now(), 90, 'published', ${eventClassificationSql()})
         RETURNING id`,
        [`e-4664-${randomUUID()}`],
      );
    const expert = () =>
      insert(
        "experts",
        `INSERT INTO experts
           (slug, family_name, given_name, professional_role, credentials, affiliation, status, first_published_at)
         VALUES ($1, 'Петрова', 'А. А.', 'Кардиолог', 'д.м.н.', 'НМИЦ', 'published', now()) RETURNING id`,
        [`x-4664-${randomUUID()}`],
      );
    async function organisation(): Promise<string> {
      const id = await insert(
        "organisations",
        `INSERT INTO organisations (slug, title, website_url, status, first_published_at)
         VALUES ($1, $2, 'https://partner.example', 'published', now()) RETURNING id`,
        [`o-4664-${randomUUID()}`, `Организация ${randomUUID().slice(0, 8)}`],
      );
      await pool.query(
        `INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)`,
        [id, ROLE_ID],
      );
      return id;
    }
    async function specialty(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM specialties_minzdrav ORDER BY code LIMIT 1",
      );
      return rows[0]!.id;
    }

    async function statusOf(parent: Parent): Promise<string> {
      const { rows } = await pool.query<{ status: string }>(
        `SELECT status::text FROM ${parent.table} WHERE id = $1`,
        [parent.id],
      );
      return rows[0]!.status;
    }

    // ── Lock-driven ordering ───────────────────────────────────────────────

    /** Wait until `n` commands are blocked on a lock, or `early` finished. */
    async function untilBlocked(
      n: number,
      early?: Promise<unknown>,
    ): Promise<void> {
      let done = false;
      void early?.finally(() => {
        done = true;
      });
      for (let i = 0; i < 400 && !done; i += 1) {
        const { rows } = await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database()
              AND cardinality(pg_blocking_pids(pid)) > 0`,
        );
        if (rows[0]!.n >= n) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!done) throw new Error(`no ${n} blocked command(s) appeared`);
    }

    /** Run `first` then `second` behind one lock, then release it. */
    async function ordered(
      gateSql: string,
      first: () => Promise<Response>,
      second: () => Promise<Response>,
    ): Promise<[Response, Response]> {
      const gate = await pool.connect();
      try {
        await gate.query("BEGIN");
        await gate.query(gateSql);
        const a = first();
        await untilBlocked(1);
        const b = second();
        await untilBlocked(2, b);
        await gate.query("COMMIT");
        return await Promise.all([a, b]);
      } finally {
        await gate.query("ROLLBACK");
        gate.release();
      }
    }

    function expectStale(res: Response): void {
      expect(res.statusCode, res.payload).toBe(412);
      expect(JSON.parse(res.payload)).toMatchObject({
        errorCode: "LIFECYCLE_IMPACT_STALE",
      });
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(RELAXED_RATE_LIMIT)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      expect(reg.statusCode).toBe(200);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
      adminSid = (
        await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        })
      ).sid;
    });

    afterEach(async () => {
      // Children first — every FK is RESTRICT by design.
      const projects = ids.projects.splice(0);
      const directions = ids.directions.splice(0);
      const organisations = ids.organisations.splice(0);
      for (const table of [
        "project_organisations",
        "project_experts",
        "event_projects",
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE project_id = ANY($1)`, [
          projects,
        ]);
      }
      await pool.query(
        "DELETE FROM direction_adjacency WHERE direction_id = ANY($1) OR adjacent_direction_id = ANY($1)",
        [directions],
      );
      for (const table of ["direction_specialties", "event_directions"]) {
        await pool.query(`DELETE FROM ${table} WHERE direction_id = ANY($1)`, [
          directions,
        ]);
      }
      for (const id of ids.events.splice(0)) await deleteEventFixture(pool, id);
      await pool.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
      await pool.query("DELETE FROM directions WHERE id = ANY($1)", [
        directions,
      ]);
      await pool.query(
        "DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1)",
        [organisations],
      );
      await pool.query("DELETE FROM organisations WHERE id = ANY($1)", [
        organisations,
      ]);
      await pool.query("DELETE FROM experts WHERE id = ANY($1)", [
        ids.experts.splice(0),
      ]);
      await pool.query("DELETE FROM idempotency_keys WHERE key = ANY($1)", [
        ids.keys.splice(0),
      ]);
    });

    afterAll(async () => {
      await deleteUserFixture(pool, "email", email);
      await app.close();
    });

    /** Every create path whose parent has an impact-gated retire. */
    interface Case {
      link: string;
      joinTable: string;
      /** The create is refused when the parent is already retired. */
      refusesRetired: boolean;
      arrange(): Promise<{ parent: Parent; create: () => Promise<Response> }>;
    }

    const CASES: Case[] = [
      {
        link: "event↔project",
        joinTable: "event_projects",
        refusesRetired: true,
        arrange: async () => {
          const [eventId, projectId] = [await event(), await project()];
          return {
            parent: { table: "projects", id: projectId },
            create: () =>
              post("/v1/admin/event-projects", { eventId, projectId }),
          };
        },
      },
      {
        link: "event↔direction",
        joinTable: "event_directions",
        refusesRetired: true,
        arrange: async () => {
          const [eventId, directionId] = [await event(), await direction()];
          return {
            parent: { table: "directions", id: directionId },
            create: () =>
              post("/v1/admin/event-directions", { eventId, directionId }),
          };
        },
      },
      {
        link: "direction↔specialty",
        joinTable: "direction_specialties",
        refusesRetired: true,
        arrange: async () => {
          const directionId = await direction();
          const specialtyMinzdravId = await specialty();
          return {
            parent: { table: "directions", id: directionId },
            create: () =>
              post("/v1/admin/direction-specialties", {
                directionId,
                specialtyMinzdravId,
              }),
          };
        },
      },
      ...(["source", "target"] as const).map((end): Case => ({
        link: `direction↔direction (retiring the ${end})`,
        joinTable: "direction_adjacency",
        refusesRetired: true,
        arrange: async () => {
          const directionId = await direction();
          const adjacentDirectionId = await direction();
          return {
            parent: {
              table: "directions",
              id: end === "source" ? directionId : adjacentDirectionId,
            },
            create: () =>
              post("/v1/admin/direction-adjacency", {
                directionId,
                adjacentDirectionId,
                kind: "related",
              }),
          };
        },
      })),
      {
        link: "project↔organisation",
        joinTable: "project_organisations",
        refusesRetired: false,
        arrange: async () => {
          const [projectId, partnerId] = [
            await project(),
            await organisation(),
          ];
          return {
            parent: { table: "projects", id: projectId },
            create: () =>
              post("/v1/admin/project-partners", {
                projectId,
                partnerId,
                roleId: ROLE_ID,
                isPrimary: false,
              }),
          };
        },
      },
      {
        link: "project↔expert",
        joinTable: "project_experts",
        refusesRetired: false,
        arrange: async () => {
          const [projectId, expertId] = [await project(), await expert()];
          return {
            parent: { table: "projects", id: projectId },
            create: () =>
              post("/v1/admin/project-experts", {
                projectId,
                expertId,
                role: "member",
              }),
          };
        },
      },
      ...(["projects", "directions"] as const).map((table): Case => ({
        link: `event copy carrying its ${table} link`,
        joinTable: table === "projects" ? "event_projects" : "event_directions",
        refusesRetired: false,
        arrange: async () => {
          const sourceId = await event();
          const parentId =
            table === "projects" ? await project() : await direction();
          await pool.query(
            table === "projects"
              ? "INSERT INTO event_projects (event_id, project_id) VALUES ($1, $2)"
              : "INSERT INTO event_directions (event_id, direction_id) VALUES ($1, $2)",
            [sourceId, parentId],
          );
          return {
            parent: { table, id: parentId },
            create: async () => {
              const res = await post(`/v1/admin/events/${sourceId}/copy`, {
                startsAt: "2027-02-01T10:00:00+03:00",
              });
              if (res.statusCode === 201) {
                ids.events.push((JSON.parse(res.payload) as { id: string }).id);
              }
              return res;
            },
          };
        },
      })),
    ];

    for (const { link, joinTable, arrange } of CASES) {
      it(`012 EARS-13: when a link write is in flight as the parent's retire is confirmed, the confirmation shall be 412 LIFECYCLE_IMPACT_STALE and the parent stay as it was — ${link}`, async () => {
        const { parent, create } = await arrange();
        const before = await statusOf(parent);
        const preview = await previewed(parent.table, parent.id);

        const [created, retired] = await ordered(
          `LOCK TABLE ${joinTable} IN SHARE ROW EXCLUSIVE MODE`,
          create,
          () => confirm(parent.table, parent.id, preview),
        );

        expect(created.statusCode, created.payload).toBe(201);
        expectStale(retired);
        expect(await statusOf(parent)).toBe(before);

        // A fresh preview accounts for the link and confirms.
        const fresh = await confirm(
          parent.table,
          parent.id,
          await previewed(parent.table, parent.id),
        );
        expect(fresh.statusCode, fresh.payload).toBe(200);
      });
    }

    for (const { link, joinTable, arrange } of CASES.filter(
      (c) => c.refusesRetired,
    )) {
      it(`012 EARS-13: when a link create waits behind the parent's retire, the create shall be refused with 409 and leave no link — ${link}`, async () => {
        const { parent, create } = await arrange();
        const preview = await previewed(parent.table, parent.id);

        const [retired, created] = await ordered(
          `SELECT 1 FROM ${parent.table} WHERE id = '${parent.id}' FOR UPDATE`,
          () => confirm(parent.table, parent.id, preview),
          create,
        );

        expect(retired.statusCode, retired.payload).toBe(200);
        expect(created.statusCode, created.payload).toBe(409);
        expect(JSON.parse(created.payload)).toMatchObject({
          errorCode: "RELATIONSHIP_CONFLICT",
        });
        expect(await statusOf(parent)).toBe("retired");
        const column =
          parent.table === "projects" ? "project_id" : "direction_id";
        const { rows } = await pool.query(
          `SELECT id FROM ${joinTable} WHERE ${column} = $1${
            joinTable === "direction_adjacency"
              ? " OR adjacent_direction_id = $1"
              : ""
          }`,
          [parent.id],
        );
        expect(rows).toHaveLength(0);
      });
    }

    it("012 EARS-13: when a retired direction↔specialty link is being restored as the direction's retire is confirmed, the confirmation shall be 412", async () => {
      const directionId = await direction();
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO direction_specialties (direction_id, specialty_minzdrav_id, status, deleted_at)
         VALUES ($1, $2, 'retired', now()) RETURNING id`,
        [directionId, await specialty()],
      );
      const preview = await previewed("directions", directionId);
      const [restored, retired] = await ordered(
        "LOCK TABLE direction_specialties IN SHARE ROW EXCLUSIVE MODE",
        () =>
          post(
            `/v1/admin/direction-specialties/${rows[0]!.id}/restore`,
            {},
            { "if-match": 'W/"1"' },
          ),
        () => confirm("directions", directionId, preview),
      );
      expect(restored.statusCode, restored.payload).toBe(200);
      expectStale(retired);
    });

    it("012 EARS-13: when a direction↔direction link is being restored as either end's retire is confirmed, the confirmation shall be 412", async () => {
      const [source, target] = [await direction(), await direction()];
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO direction_adjacency (direction_id, adjacent_direction_id, kind, status, deleted_at)
         VALUES ($1, $2, 'related', 'retired', now()) RETURNING id`,
        [source, target],
      );
      const preview = await previewed("directions", target);
      const [restored, retired] = await ordered(
        "LOCK TABLE direction_adjacency IN SHARE ROW EXCLUSIVE MODE",
        () =>
          post(
            `/v1/admin/direction-adjacency/${rows[0]!.id}/restore`,
            {},
            { "if-match": 'W/"1"' },
          ),
        () => confirm("directions", target, preview),
      );
      expect(restored.statusCode, restored.payload).toBe(200);
      expectStale(retired);
    });

    it("012 EARS-13: when another project is being linked to the event as a link of that event is retired, the link's confirmation shall be 412", async () => {
      const [eventId, linked, other] = [
        await event(),
        await project(),
        await project(),
      ];
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO event_projects (event_id, project_id) VALUES ($1, $2) RETURNING id",
        [eventId, linked],
      );
      const preview = await previewed("event-projects", rows[0]!.id);
      const [created, retired] = await ordered(
        "LOCK TABLE event_projects IN SHARE ROW EXCLUSIVE MODE",
        () => post("/v1/admin/event-projects", { eventId, projectId: other }),
        () => confirm("event-projects", rows[0]!.id, preview),
      );
      expect(created.statusCode, created.payload).toBe(201);
      expectStale(retired);
    });

    it("012 EARS-13: when the organisation is being linked to another project as one of its links is retired, the link's confirmation shall be 412", async () => {
      const [partnerId, linked, other] = [
        await organisation(),
        await project(),
        await project(),
      ];
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO project_organisations (project_id, organisation_id, role_id, is_primary)
         VALUES ($1, $2, $3, false) RETURNING id`,
        [linked, partnerId, ROLE_ID],
      );
      const preview = await previewed("project-partners", rows[0]!.id);
      const [created, retired] = await ordered(
        "LOCK TABLE project_organisations IN SHARE ROW EXCLUSIVE MODE",
        () =>
          post("/v1/admin/project-partners", {
            projectId: other,
            partnerId,
            roleId: ROLE_ID,
            isPrimary: false,
          }),
        () => confirm("project-partners", rows[0]!.id, preview),
      );
      expect(created.statusCode, created.payload).toBe(201);
      expectStale(retired);
    });

    it("012 EARS-13: when an event is classified under the direction between the preview and the confirmation, the confirmation shall be 412 and a fresh preview shall list the link", async () => {
      const [eventId, directionId] = [await event(), await direction()];
      await pool.query(
        "UPDATE directions SET status = 'published', first_published_at = now() WHERE id = $1",
        [directionId],
      );
      const preview = await previewed("directions", directionId);
      const created = await post("/v1/admin/event-directions", {
        eventId,
        directionId,
      });
      expect(created.statusCode, created.payload).toBe(201);

      expectStale(await confirm("directions", directionId, preview));
      const fresh = await previewed("directions", directionId);
      expect(fresh.affected).toContainEqual(
        expect.objectContaining({
          kind: "event↔direction",
          id: (JSON.parse(created.payload) as { id: string }).id,
        }),
      );
    });

    it("012 EARS-13: when the two mirrored direction↔direction links are authored at once, both shall be created — the parent locks never deadlock", async () => {
      const [a, b] = [await direction(), await direction()];
      const edge = (directionId: string, adjacentDirectionId: string) =>
        post("/v1/admin/direction-adjacency", {
          directionId,
          adjacentDirectionId,
          kind: "related",
        });
      // The gate holds the LOWER id. In id order both queue there holding
      // nothing, so they run one after the other; in source-then-target order
      // the second would hold the higher one while it waits, and the first
      // needs that row next.
      const [lo, hi] = [a, b].sort();
      const responses = await ordered(
        `SELECT 1 FROM directions WHERE id = '${lo}' FOR UPDATE`,
        () => edge(lo!, hi!),
        () => edge(hi!, lo!),
      );
      expect(responses.map((r) => r.statusCode)).toEqual([201, 201]);
    });

    it("012 EARS-13: a link create shall leave its parents' versions and audit trail untouched", async () => {
      const [eventId, projectId] = [await event(), await project()];
      const trail = async () =>
        (
          await pool.query(
            `SELECT event_type FROM audit_ledger
              WHERE metadata -> 'pk' ->> 'id' = ANY($1) ORDER BY created_at`,
            [[eventId, projectId]],
          )
        ).rows;
      const before = await trail();
      const res = await post("/v1/admin/event-projects", {
        eventId,
        projectId,
      });
      expect(res.statusCode, res.payload).toBe(201);
      expect(await trail()).toEqual(before);
      const { rows } = await pool.query<{ version: number }>(
        `SELECT version FROM events WHERE id = $1
         UNION ALL SELECT version FROM projects WHERE id = $2`,
        [eventId, projectId],
      );
      expect(rows.map((r) => r.version)).toEqual([1, 1]);
    });
  },
);
