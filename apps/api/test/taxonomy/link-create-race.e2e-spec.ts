import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { LEARNING_SCHOOL_DIRECTION_RETIRED } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { mediaFile } from "../setup/media-files.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import {
  eventClassification,
  eventClassificationSql,
} from "../setup/event-classification.js";
import { EventsRepository } from "../../src/events/events.repository.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

// 012 EARS-13 (#4664) — a link write racing the confirmation of a retire that
// the link is incident to. Both sides are the real HTTP commands in their own
// transactions; the interleaving is forced by PostgreSQL locks the test holds,
// and each step waits until the previous command is observed BLOCKED:
//
//   - «link first»: a SHARE ROW EXCLUSIVE lock on the join table stops the link
//     write at its INSERT/UPDATE, after everything it does to its parents; the
//     confirmation is then started and has to wait for it. It took its snapshot
//     before the link committed, so it must answer 412, not confirm a preview
//     that no longer holds (an event write is stopped the same way, at `events`);
//   - «retire first»: a lock on the parent row queues the confirmation, then the
//     link write behind it. The retire commits and the create is refused.
//
// The deadlock cases (#4734, #4737) queue their commands behind one lock in the
// order that closes a circle when either side takes its rows out of order.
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
      organisation_roles: [] as string[],
      event_kinds: [] as string[],
      keys: [] as string[],
    };

    type Response = { statusCode: number; payload: string };
    type Parent = {
      table: "projects" | "directions" | "experts" | "organisations";
      id: string;
    };

    function post(
      url: string,
      payload: object,
      headers: Record<string, string> = {},
      method: "POST" | "PATCH" = "POST",
    ): Promise<Response> {
      const key = randomUUID();
      ids.keys.push(key);
      // Awaited here so the request is on its way when this returns: `inject`
      // is lazy until something subscribes to it.
      return (async () =>
        await app.inject({
          method,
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
    const eventKind = () =>
      insert(
        "event_kinds",
        `INSERT INTO event_kinds (slug, title, allowed_formats, status, first_published_at)
         VALUES ($1, $2, '{online}', 'published', now()) RETURNING id`,
        [`k-4734-${randomUUID()}`, `Вид ${randomUUID().slice(0, 8)}`],
      );
    const event = (kindId?: string) =>
      insert(
        "events",
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 4664', 'Кардиология', now(), 90, 'published', ${eventClassificationSql("experts", kindId)})
         RETURNING id`,
        [`e-4664-${randomUUID()}`],
      );
    const expert = (status: "draft" | "published" = "published") =>
      insert(
        "experts",
        `INSERT INTO experts
           (slug, family_name, given_name, professional_role, credentials, affiliation, bio, status, first_published_at)
         VALUES ($1, 'Петрова', 'А. А.', 'Кардиолог', 'д.м.н.', 'НМИЦ', 'Биография', $2,
                 ${status === "published" ? "now()" : "NULL"}) RETURNING id`,
        [`x-4664-${randomUUID()}`, status],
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

    async function kindStatus(id: string): Promise<string> {
      const { rows } = await pool.query<{ status: string }>(
        "SELECT status::text FROM event_kinds WHERE id = $1",
        [id],
      );
      return rows[0]!.status;
    }
    async function speaker(eventId: string, expertId: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO event_experts (event_id, expert_id, position)
         VALUES ($1, $2, 0) RETURNING id`,
        [eventId, expertId],
      );
      return rows[0]!.id;
    }
    async function cancelled(eventId: string): Promise<void> {
      await pool.query(
        `UPDATE events SET state = 'cancelled', cancelled_from = 'published',
                cancellation_reason = 'other' WHERE id = $1`,
        [eventId],
      );
    }

    // ── Event and expert commands ──────────────────────────────────────────

    /** The event form: one JSON `payload` part of a multipart body. */
    async function eventForm(
      method: "POST" | "PATCH",
      url: string,
      payload: object,
      headers: Record<string, string> = {},
    ): Promise<Response> {
      const form = new FormData();
      form.set("payload", JSON.stringify(payload));
      const encoded = new globalThis.Response(form);
      return await app.inject({
        method,
        url,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": encoded.headers.get("content-type")!,
          ...headers,
        },
        payload: Buffer.from(await encoded.arrayBuffer()),
      });
    }
    /** Remember the event a 201 created, for the teardown. */
    async function keepEvent(res: Response): Promise<Response> {
      if (res.statusCode === 201) {
        ids.events.push((JSON.parse(res.payload) as { id: string }).id);
      }
      return res;
    }
    const createEvent = (kindId: string) => async () =>
      keepEvent(
        await eventForm("POST", "/v1/admin/events", {
          title: `Эфир 4734 ${randomUUID().slice(0, 8)}`,
          school: "Кардиология",
          startsAtMsk: "2031-03-17T19:00",
          durationMin: 90,
          specialties: ["cardiology"],
          ...eventClassification("experts", kindId),
        }),
      );
    const createLegacy = (kindId: string) => async () =>
      keepEvent(
        await post("/v1/admin/legacy-broadcasts", {
          title: `Архивный эфир 4734 ${randomUUID().slice(0, 8)}`,
          heldAtMsk: "2025-03-17T19:00",
          ...eventClassification("experts", kindId),
          durationMin: 90,
          specialties: ["cardiology"],
          recording: {
            kind: "edited",
            provider: "youtube",
            embedRef: "dQw4w9WgXcQ",
          },
        }),
      );
    const copyEvent =
      (
        sourceId: string,
        body: object = {},
        headers: Record<string, string> = {},
      ) =>
      async () =>
        keepEvent(
          await post(
            `/v1/admin/events/${sourceId}/copy`,
            { startsAt: "2027-02-01T10:00:00+03:00", ...body },
            headers,
          ),
        );
    const patchEvent = (id: string, payload: object) =>
      eventForm("PATCH", `/v1/admin/events/${id}`, payload, {
        "if-match": 'W/"1"',
      });
    const publishExpert = (id: string) =>
      post(`/v1/admin/experts/${id}/publish`, {}, { "if-match": 'W/"1"' });
    const patchSpeaker = (id: string, payload: object) =>
      post(
        `/v1/admin/event-experts/${id}`,
        payload,
        { "if-match": 'W/"1"' },
        "PATCH",
      );

    const createSchool = (refs: {
      directionId: string;
      leadExpertId: string;
      projectId: string;
    }) =>
      post("/v1/admin/learning/schools", {
        ...refs,
        slug: `s-4749-${randomUUID()}`,
        title: "Школа 4749",
      });

    const createColumn = (expertId: string) =>
      post("/v1/admin/materials", {
        kind: "column",
        title: "Колонка 1295",
        expertId,
      });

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

    /** Start the commands one by one behind one lock, then release it. */
    async function ordered<T extends readonly (() => Promise<unknown>)[]>(
      gateSql: string,
      ...commands: T
    ): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
      const gate = await pool.connect();
      try {
        await gate.query("BEGIN");
        await gate.query(gateSql);
        const running: Promise<unknown>[] = [];
        for (const command of commands) {
          const started = command();
          running.push(started);
          await untilBlocked(running.length, started);
        }
        await gate.query("COMMIT");
        return (await Promise.all(running)) as {
          -readonly [K in keyof T]: Awaited<ReturnType<T[K]>>;
        };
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
      await app.register(multipart);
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
      const courses = `SELECT c.id FROM learning_courses c
        JOIN learning_schools s ON s.id = c.school_id WHERE s.direction_id = ANY($1)`;
      const modules = `SELECT id FROM learning_modules WHERE course_id IN (${courses})`;
      const lessons = `SELECT id FROM learning_lessons WHERE module_id IN (${modules})`;
      for (const statement of [
        `DELETE FROM learning_rule_layers WHERE scope_kind = 'lesson'
            AND scope_id IN (SELECT id::text FROM (${lessons}) AS l)`,
        `DELETE FROM learning_steps WHERE lesson_id IN (${lessons})`,
        `DELETE FROM learning_lessons WHERE module_id IN (${modules})`,
        `DELETE FROM learning_modules WHERE course_id IN (${courses})`,
        `DELETE FROM learning_courses WHERE id IN (${courses})`,
      ]) {
        await pool.query(statement, [directions]);
      }
      for (const table of [
        "direction_specialties",
        "event_directions",
        "learning_schools",
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE direction_id = ANY($1)`, [
          directions,
        ]);
      }
      for (const id of ids.events.splice(0)) await deleteEventFixture(pool, id);
      await pool.query("DELETE FROM event_kinds WHERE id = ANY($1)", [
        ids.event_kinds.splice(0),
      ]);
      await deleteProjectResults(pool, projects);
      await pool.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
      await pool.query("DELETE FROM directions WHERE id = ANY($1)", [
        directions,
      ]);
      await pool.query(
        "DELETE FROM materials WHERE partner_organisation_id = ANY($1)",
        [organisations],
      );
      await pool.query(
        "DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1)",
        [organisations],
      );
      await pool.query("DELETE FROM organisations WHERE id = ANY($1)", [
        organisations,
      ]);
      await pool.query("DELETE FROM organisation_roles WHERE id = ANY($1)", [
        ids.organisation_roles.splice(0),
      ]);
      const experts = ids.experts.splice(0);
      await pool.query("DELETE FROM materials WHERE expert_id = ANY($1)", [
        experts,
      ]);
      await pool.query("DELETE FROM experts WHERE id = ANY($1)", [experts]);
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
      /** How that refusal reads; a link's 409 when absent. */
      refusal?: { status: number; body: object };
      arrange(): Promise<{ parent: Parent; create: () => Promise<Response> }>;
    }

    /** A school under a direction of this suite, so the teardown finds its courses. */
    async function seededSchool(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO learning_schools (direction_id, lead_expert_id, project_id, slug, title)
         VALUES ($1, $2, $3, $4, 'Школа 3493') RETURNING id`,
        [
          await direction(),
          await expert(),
          await project(),
          `s-3493-${randomUUID()}`,
        ],
      );
      return rows[0]!.id;
    }
    async function seededLesson(): Promise<string> {
      const [schoolId, projectId] = [await seededSchool(), await project()];
      const { rows } = await pool.query<{ id: string }>(
        `WITH c AS (
           INSERT INTO learning_courses (school_id, project_id, slug, title)
           VALUES ($1, $2, $3, 'Курс 3493') RETURNING id),
         m AS (
           INSERT INTO learning_modules (course_id, position, title)
           SELECT id, 1, 'Модуль 1' FROM c RETURNING id)
         INSERT INTO learning_lessons (module_id, project_id, position, title)
         SELECT id, $2, 1, 'Урок 3493' FROM m RETURNING id`,
        [schoolId, projectId, `l-3493-${randomUUID()}`],
      );
      return rows[0]!.id;
    }

    const PARTNER_REFUSED = {
      status: 400,
      body: {
        errorCode: "VALIDATION_FAILED",
        errors: [expect.objectContaining({ path: "partnerOrganisationId" })],
      },
    };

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
      {
        // Not a join: the school row itself carries the direction (#4749).
        link: "school→direction",
        joinTable: "learning_schools",
        refusesRetired: true,
        refusal: {
          status: 400,
          body: {
            errorCode: "VALIDATION_FAILED",
            errors: [
              {
                path: "directionId",
                message: LEARNING_SCHOOL_DIRECTION_RETIRED,
              },
            ],
          },
        },
        arrange: async () => {
          const [directionId, leadExpertId, projectId] = [
            await direction(),
            await expert(),
            await project(),
          ];
          return {
            parent: { table: "directions", id: directionId },
            create: () =>
              createSchool({ directionId, leadExpertId, projectId }),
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
      // ── #1295: the expert, the parent every one of these writes names ─────
      {
        link: "event↔expert",
        joinTable: "event_experts",
        refusesRetired: false,
        arrange: async () => {
          const [eventId, expertId] = [await event(), await expert()];
          return {
            parent: { table: "experts", id: expertId },
            create: () =>
              post("/v1/admin/event-experts", {
                eventId,
                expertId,
                programRole: "speaker",
                position: 0,
              }),
          };
        },
      },
      {
        link: "project↔expert (retiring the expert)",
        joinTable: "project_experts",
        refusesRetired: true,
        refusal: {
          status: 400,
          body: {
            errorCode: "VALIDATION_FAILED",
            errors: [expect.objectContaining({ path: "expertId" })],
          },
        },
        arrange: async () => {
          const [projectId, expertId] = [await project(), await expert()];
          return {
            parent: { table: "experts", id: expertId },
            create: () =>
              post("/v1/admin/project-experts", {
                projectId,
                expertId,
                role: "member",
              }),
          };
        },
      },
      {
        link: "event copy carrying its expert link",
        joinTable: "event_experts",
        refusesRetired: false,
        arrange: async () => {
          const [sourceId, expertId] = [await event(), await expert()];
          await speaker(sourceId, expertId);
          return {
            parent: { table: "experts", id: expertId },
            create: copyEvent(sourceId),
          };
        },
      },
      {
        link: "school→leading expert",
        joinTable: "learning_schools",
        refusesRetired: false,
        arrange: async () => {
          const [directionId, leadExpertId, projectId] = [
            await direction(),
            await expert(),
            await project(),
          ];
          return {
            parent: { table: "experts", id: leadExpertId },
            create: () =>
              createSchool({ directionId, leadExpertId, projectId }),
          };
        },
      },
      {
        link: "column→expert",
        joinTable: "materials",
        refusesRetired: true,
        refusal: {
          status: 400,
          body: {
            errorCode: "VALIDATION_FAILED",
            errors: [expect.objectContaining({ path: "expertId" })],
          },
        },
        arrange: async () => {
          const expertId = await expert();
          return {
            parent: { table: "experts", id: expertId },
            create: () => createColumn(expertId),
          };
        },
      },
      // ── #3493: the organisation, the parent every one of these writes names ─
      {
        link: "project↔organisation (retiring the organisation)",
        joinTable: "project_organisations",
        refusesRetired: true,
        refusal: { status: 404, body: { errorCode: "RESOURCE_NOT_FOUND" } },
        arrange: async () => {
          const [projectId, partnerId] = [
            await project(),
            await organisation(),
          ];
          return {
            parent: { table: "organisations", id: partnerId },
            create: () =>
              post("/v1/admin/project-partners", {
                projectId,
                partnerId,
                roleId: ROLE_ID,
              }),
          };
        },
      },
      {
        link: "event↔organisation (retiring the organisation)",
        joinTable: "event_organisations",
        refusesRetired: true,
        refusal: { status: 404, body: { errorCode: "RESOURCE_NOT_FOUND" } },
        arrange: async () => {
          const [eventId, partnerId] = [await event(), await organisation()];
          return {
            parent: { table: "organisations", id: partnerId },
            create: () =>
              post("/v1/admin/event-partners", {
                eventId,
                partnerId,
                roleId: ROLE_ID,
              }),
          };
        },
      },
      {
        link: "material→organisation",
        joinTable: "materials",
        refusesRetired: true,
        refusal: PARTNER_REFUSED,
        arrange: async () => {
          const partnerId = await organisation();
          return {
            parent: { table: "organisations", id: partnerId },
            create: () =>
              post("/v1/admin/materials", {
                kind: "news",
                title: "Новость 3493",
                partnerOrganisationId: partnerId,
              }),
          };
        },
      },
      {
        link: "course→organisation",
        joinTable: "learning_courses",
        refusesRetired: true,
        refusal: PARTNER_REFUSED,
        arrange: async () => {
          const [schoolId, projectId, partnerId] = [
            await seededSchool(),
            await project(),
            await organisation(),
          ];
          return {
            parent: { table: "organisations", id: partnerId },
            create: () =>
              post("/v1/admin/learning/courses", {
                schoolId,
                projectId,
                slug: `c-3493-${randomUUID()}`,
                title: "Курс 3493",
                description: "",
                academicHours: 0,
                documentKind: "certificate",
                documentPrerequisites: "",
                partnerOrganisationId: partnerId,
              }),
          };
        },
      },
      {
        link: "lesson step→organisation",
        joinTable: "learning_steps",
        refusesRetired: true,
        refusal: PARTNER_REFUSED,
        arrange: async () => {
          const [lessonId, partnerId] = [
            await seededLesson(),
            await organisation(),
          ];
          return {
            parent: { table: "organisations", id: partnerId },
            create: () =>
              post("/v1/admin/learning/steps", {
                lessonId,
                type: "download",
                title: "Памятка",
                durationMin: 3,
                payload: { fileName: "a.pdf" },
                partnerOrganisationId: partnerId,
              }),
          };
        },
      },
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

    for (const { link, joinTable, refusal, arrange } of CASES.filter(
      (c) => c.refusesRetired,
    )) {
      it(`012 EARS-13: when a link create waits behind the parent's retire, the create shall be refused and leave no link — ${link}`, async () => {
        const { parent, create } = await arrange();
        const preview = await previewed(parent.table, parent.id);

        const [retired, created] = await ordered(
          `SELECT 1 FROM ${parent.table} WHERE id = '${parent.id}' FOR UPDATE`,
          () => confirm(parent.table, parent.id, preview),
          create,
        );

        expect(retired.statusCode, retired.payload).toBe(200);
        expect(created.statusCode, created.payload).toBe(
          refusal?.status ?? 409,
        );
        expect(JSON.parse(created.payload)).toMatchObject(
          refusal?.body ?? { errorCode: "RELATIONSHIP_CONFLICT" },
        );
        expect(await statusOf(parent)).toBe("retired");
        const column = {
          projects: "project_id",
          directions: "direction_id",
          experts: "expert_id",
          organisations: joinTable.endsWith("_organisations")
            ? "organisation_id"
            : "partner_organisation_id",
        }[parent.table];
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

    // ── #1295: the interactive series of a lesson, whose payload names experts ─

    /** A draft lesson and two publishable experts for the options of its series. */
    async function seriesFixture() {
      const [directionId, projectId, leadExpertId, other, expertId] = [
        await direction(),
        await project(),
        await expert(),
        await expert(),
        await expert(),
      ];
      for (const id of [other, expertId])
        await pool.query(
          "UPDATE experts SET photo_file_id = $2 WHERE id = $1",
          [id, await mediaFile(pool, "expert_photo", `experts/${id}.webp`)],
        );
      const { rows } = await pool.query<{ id: string }>(
        `WITH s AS (
           INSERT INTO learning_schools (direction_id, lead_expert_id, project_id, slug, title)
           VALUES ($1, $2, $3, $4, 'Школа 1295') RETURNING id),
         c AS (
           INSERT INTO learning_courses (school_id, project_id, slug, title)
           SELECT id, $3, $4, 'Курс 1295' FROM s RETURNING id),
         m AS (
           INSERT INTO learning_modules (course_id, position, title)
           SELECT id, 1, 'Модуль 1' FROM c RETURNING id)
         INSERT INTO learning_lessons (module_id, project_id, position, title)
         SELECT id, $3, 1, 'Урок 1295' FROM m RETURNING id`,
        [directionId, leadExpertId, projectId, `l-1295-${randomUUID()}`],
      );
      const lessonId = rows[0]!.id;
      await pool.query(
        `INSERT INTO learning_rule_layers (scope_kind, scope_id, values)
         VALUES ('lesson', $1, '{"test.exitRequired": false}')`,
        [lessonId],
      );
      const options = [expertId, other].map((id, i) => ({
        expertId: id,
        approach: `Подход ${i + 1}`,
      }));
      const choice = { heading: "Кто прав?", prompt: "Выберите мнение" };
      return {
        expertId,
        lessonId,
        createSeries: () =>
          post("/v1/admin/learning/steps", {
            lessonId,
            type: "interactive-series",
            title: "Две тактики",
            durationMin: 3,
            payload: { choice, options },
          }),
        /** The same series, whole, already stored: its lesson can be published. */
        seedSeries: async () => {
          const part = () => ({
            partId: randomUUID(),
            provider: "youtube",
            embedRef: "dQw4w9WgXcQ",
            durationSec: 40,
          });
          await pool.query(
            `INSERT INTO learning_steps (lesson_id, position, type, title, duration_min, payload)
             VALUES ($1, 1, 'interactive-series', 'Две тактики', 3, $2)`,
            [
              lessonId,
              JSON.stringify({
                intro: part(),
                choice,
                options: options.map((o) => ({ ...part(), ...o })),
              }),
            ],
          );
        },
        publishLesson: () =>
          post(
            `/v1/admin/learning/lessons/${lessonId}/publish`,
            {},
            { "if-match": 'W/"1"' },
          ),
      };
    }

    it("012 EARS-13: when a series naming the expert is being written as the expert's retire is confirmed, the confirmation shall be 412", async () => {
      const { expertId, createSeries } = await seriesFixture();
      const preview = await previewed("experts", expertId);
      const [created, retired] = await ordered(
        "LOCK TABLE learning_steps IN SHARE ROW EXCLUSIVE MODE",
        createSeries,
        () => confirm("experts", expertId, preview),
      );
      expect(created.statusCode, created.payload).toBe(201);
      expectStale(retired);
    });

    it("012 EARS-13: when a series write waits behind the retire of an expert it names, the write shall be refused on that option and leave no step", async () => {
      const { expertId, lessonId, createSeries } = await seriesFixture();
      const preview = await previewed("experts", expertId);
      const [retired, created] = await ordered(
        `SELECT 1 FROM experts WHERE id = '${expertId}' FOR UPDATE`,
        () => confirm("experts", expertId, preview),
        createSeries,
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(created.statusCode, created.payload).toBe(400);
      expect(JSON.parse(created.payload)).toMatchObject({
        errors: [{ path: "payload.options.0.expertId" }],
      });
      const { rows } = await pool.query(
        "SELECT id FROM learning_steps WHERE lesson_id = $1",
        [lessonId],
      );
      expect(rows).toHaveLength(0);
    });

    it("012 EARS-13: when a lesson whose series names the expert is being published as the expert's retire is confirmed, the confirmation shall be 412", async () => {
      const { expertId, seedSeries, publishLesson } = await seriesFixture();
      await seedSeries();
      const preview = await previewed("experts", expertId);
      const [published, retired] = await ordered(
        "LOCK TABLE learning_lessons IN SHARE ROW EXCLUSIVE MODE",
        publishLesson,
        () => confirm("experts", expertId, preview),
      );
      expect(published.statusCode, published.payload).toBe(200);
      expectStale(retired);
    });

    it("012 EARS-13: when a lesson publish waits behind the retire of an expert of its series, the publish shall be refused and the lesson stay a draft", async () => {
      const { expertId, lessonId, seedSeries, publishLesson } =
        await seriesFixture();
      await seedSeries();
      const preview = await previewed("experts", expertId);
      const [retired, published] = await ordered(
        `SELECT 1 FROM experts WHERE id = '${expertId}' FOR UPDATE`,
        () => confirm("experts", expertId, preview),
        publishLesson,
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(published.statusCode, published.payload).toBe(409);
      expect(JSON.parse(published.payload)).toMatchObject({
        errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
        errors: [{ path: "steps.0.payload.options.0.expertId" }],
      });
      const { rows } = await pool.query<{ state: string }>(
        "SELECT state FROM learning_lessons WHERE id = $1",
        [lessonId],
      );
      expect(rows[0]!.state).toBe("draft");
    });

    it("012 EARS-13: when a project is being published as its curator's retire is confirmed, the confirmation shall be 412 and the published project keep its curator", async () => {
      const [projectId, expertId] = [await project(), await expert()];
      await seedProjectResult(pool, projectId);
      await pool.query(
        "INSERT INTO project_experts (project_id, expert_id, role) VALUES ($1, $2, 'curator')",
        [projectId, expertId],
      );
      const preview = await previewed("experts", expertId);
      // The publish stops at the project row, after it took its curator.
      const [published, retired] = await ordered(
        `SELECT 1 FROM projects WHERE id = '${projectId}' FOR UPDATE`,
        () =>
          post(
            `/v1/admin/projects/${projectId}/publish`,
            {},
            { "if-match": 'W/"1"' },
          ),
        () => confirm("experts", expertId, preview),
      );
      expect(published.statusCode, published.payload).toBe(200);
      expectStale(retired);
      expect(await statusOf({ table: "experts", id: expertId })).toBe(
        "published",
      );
    });

    it("012 EARS-13: when a project publish waits behind its curator's retire, the publish shall be refused and the project stay a draft", async () => {
      const [projectId, expertId] = [await project(), await expert()];
      await seedProjectResult(pool, projectId);
      await pool.query(
        "INSERT INTO project_experts (project_id, expert_id, role) VALUES ($1, $2, 'curator')",
        [projectId, expertId],
      );
      const preview = await previewed("experts", expertId);
      const [retired, published] = await ordered(
        `SELECT 1 FROM experts WHERE id = '${expertId}' FOR UPDATE`,
        () => confirm("experts", expertId, preview),
        () =>
          post(
            `/v1/admin/projects/${projectId}/publish`,
            {},
            { "if-match": 'W/"1"' },
          ),
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(published.statusCode, published.payload).toBe(409);
      expect(await statusOf({ table: "projects", id: projectId })).toBe(
        "draft",
      );
    });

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

    // ── #4734: the event kind, the parent every event write carries ────────

    it.each([
      ["create", (kindId: string) => createEvent(kindId), 201],
      ["archival create", (kindId: string) => createLegacy(kindId), 201],
      ["copy", async (kindId: string) => copyEvent(await event(kindId)), 201],
      [
        "edit that takes the kind",
        async (kindId: string) => {
          const eventId = await event();
          return () => patchEvent(eventId, { kindId });
        },
        200,
      ],
    ] as const)(
      "012 EARS-13: when an event write carrying the kind is in flight as the kind's retire is confirmed, the confirmation shall be 412 and the kind stay published — %s",
      async (_name, arrange, status) => {
        const kindId = await eventKind();
        const write = await arrange(kindId);
        const preview = await previewed("event-kinds", kindId);

        const [written, retired] = await ordered(
          "LOCK TABLE events IN SHARE ROW EXCLUSIVE MODE",
          write,
          () => confirm("event-kinds", kindId, preview),
        );

        expect(written.statusCode, written.payload).toBe(status);
        expectStale(retired);
        expect(await kindStatus(kindId)).toBe("published");

        // A fresh preview accounts for the event and confirms.
        const fresh = await confirm(
          "event-kinds",
          kindId,
          await previewed("event-kinds", kindId),
        );
        expect(fresh.statusCode, fresh.payload).toBe(200);
      },
    );

    it("012 EARS-13: when an event is leaving the kind as the kind's retire is confirmed, the confirmation shall be 412", async () => {
      const [kindId, other] = [await eventKind(), await eventKind()];
      const eventId = await event(kindId);
      const preview = await previewed("event-kinds", kindId);
      const [edited, retired] = await ordered(
        "LOCK TABLE events IN SHARE ROW EXCLUSIVE MODE",
        () => patchEvent(eventId, { kindId: other }),
        () => confirm("event-kinds", kindId, preview),
      );
      expect(edited.statusCode, edited.payload).toBe(200);
      expectStale(retired);
    });

    it("012 EARS-13: when an event create waits behind the kind's retire, the create shall be refused and leave no event", async () => {
      const kindId = await eventKind();
      const preview = await previewed("event-kinds", kindId);
      const [retired, created] = await ordered(
        `SELECT 1 FROM event_kinds WHERE id = '${kindId}' FOR UPDATE`,
        () => confirm("event-kinds", kindId, preview),
        createEvent(kindId),
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(created.statusCode, created.payload).toBe(400);
      const { rows } = await pool.query(
        "SELECT id FROM events WHERE kind_id = $1",
        [kindId],
      );
      expect(rows).toHaveLength(0);
    });

    // The gate holds the LOWER id: in id order both edits queue there holding no
    // kind. In any other order the later one would hold the higher kind while it
    // waits, and the earlier one needs that next; the two start orders cover
    // old-then-new and new-then-old.
    it.each(["lower", "higher"] as const)(
      "012 EARS-13: when two events swap kinds at once, both edits shall be saved — the kind claims never deadlock (the event of the %s kind id first)",
      async (first) => {
        const [lo, hi] = [await eventKind(), await eventKind()].sort();
        const [one, two] = [await event(lo), await event(hi)];
        const swaps = [
          () => patchEvent(one, { kindId: hi! }),
          () => patchEvent(two, { kindId: lo! }),
        ] as const;
        const responses = await ordered(
          `SELECT 1 FROM event_kinds WHERE id = '${lo}' FOR UPDATE`,
          ...(first === "lower" ? swaps : ([swaps[1], swaps[0]] as const)),
        );
        expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
      },
    );

    it("012 EARS-13: an event create shall leave the kind's version and audit trail untouched", async () => {
      const kindId = await eventKind();
      const state = async () => ({
        trail: (
          await pool.query(
            `SELECT event_type FROM audit_ledger
              WHERE metadata -> 'pk' ->> 'id' = $1 ORDER BY created_at`,
            [kindId],
          )
        ).rows,
        kind: (
          await pool.query(
            "SELECT version, updated_at FROM event_kinds WHERE id = $1",
            [kindId],
          )
        ).rows,
      });
      const before = await state();
      const created = await createEvent(kindId)();
      expect(created.statusCode, created.payload).toBe(201);
      expect(await state()).toEqual(before);
    });

    it("012 EARS-13: when a replacement copy overlaps an event write on its source, the two shall not deadlock — the source goes before the kind", async () => {
      const kindId = await eventKind();
      const sourceId = await event(kindId);
      await cancelled(sourceId);
      // Through the repository: the service refuses an edit of an event it read
      // as cancelled, so only an edit that read it earlier gets this far.
      const [edited, copied] = await ordered(
        `SELECT 1 FROM events WHERE id = '${sourceId}' FOR UPDATE`,
        () =>
          app
            .get(EventsRepository)
            .updateEvent(sourceId, { title: "Позже" }, 1),
        copyEvent(sourceId, { asReplacement: true }, { "if-match": 'W/"1"' }),
      );
      expect(edited?.event.title).toBe("Позже");
      // The edit moved the source, so the replacement is refused, not aborted.
      expect(copied.statusCode, copied.payload).toBe(412);
    });

    it("012 EARS-13: when a replacement copy overlaps an event↔expert write on its source, both shall finish — the experts go before the source", async () => {
      const [sourceId, expertId] = [await event(), await expert()];
      const linkId = await speaker(sourceId, expertId);
      await cancelled(sourceId);
      const [copied, linked] = await ordered(
        `SELECT 1 FROM events WHERE id = '${sourceId}' FOR UPDATE`,
        copyEvent(sourceId, { asReplacement: true }, { "if-match": 'W/"1"' }),
        () => patchSpeaker(linkId, { role: "Модератор" }),
      );
      expect(copied.statusCode, copied.payload).toBe(201);
      expect(linked.statusCode, linked.payload).toBe(200);
    });

    it("012 EARS-13: when a copy, an expert publication and an event edit overlap on one kind and one expert, all three shall finish", async () => {
      const kindId = await eventKind();
      const expertId = await expert("draft");
      const [edited, copied] = [await event(kindId), await event(kindId)];
      await speaker(edited, expertId);
      await speaker(copied, expertId);
      // The edit queues on its event, the publication on the same event holding
      // the expert. A copy that held the kind before it reached the expert would
      // close the circle with the edit, which needs the kind next.
      const responses = await ordered(
        `SELECT 1 FROM events WHERE id = '${edited}' FOR UPDATE`,
        () => patchEvent(edited, { title: "Эфир 4734" }),
        () => publishExpert(expertId),
        copyEvent(copied),
      );
      expect(responses.map((r) => r.statusCode)).toEqual([200, 200, 201]);
    });

    it("012 EARS-13: when a school create, an event↔expert write and an event↔direction create overlap, all three shall finish — the school takes its expert before its direction", async () => {
      const [eventId, expertId, directionId, projectId] = [
        await event(),
        await expert(),
        await direction(),
        await project(),
      ];
      const linkId = await speaker(eventId, expertId);
      // Both event writes queue on the event, the second one holding the expert,
      // and the school create queues on that expert. Holding the direction there
      // would close the circle: the first event write needs the direction next.
      const responses = await ordered(
        `SELECT 1 FROM events WHERE id = '${eventId}' FOR UPDATE`,
        () => post("/v1/admin/event-directions", { eventId, directionId }),
        () => patchSpeaker(linkId, { role: "Модератор" }),
        () => createSchool({ directionId, leadExpertId: expertId, projectId }),
      );
      expect(responses.map((r) => r.statusCode)).toEqual([201, 200, 201]);
    });

    // ── #4737: expert publication and event↔expert writes ──────────────────

    it("012 EARS-5: when an event↔expert write queues behind the expert's publication, both shall finish — neither holds the row the other needs", async () => {
      const [eventId, expertId] = [await event(), await expert("draft")];
      const linkId = await speaker(eventId, expertId);
      const [published, linked] = await ordered(
        `SELECT 1 FROM events WHERE id = '${eventId}' FOR UPDATE`,
        () => publishExpert(expertId),
        () => patchSpeaker(linkId, { role: "Модератор" }),
      );
      expect(published.statusCode, published.payload).toBe(200);
      expect(linked.statusCode, linked.payload).toBe(200);
    });

    it.each([
      ["keeps the slot", { role: "Модератор" }, 200],
      ["moves the slot", { position: 5 }, 412],
    ] as const)(
      "012 EARS-5.11: when the expert's publication queues behind an event↔expert write that %s, it shall finish without a deadlock and be refused only if the links changed",
      async (_name, patch, status) => {
        const [eventId, expertId] = [await event(), await expert("draft")];
        const linkId = await speaker(eventId, expertId);
        const [linked, published] = await ordered(
          `SELECT 1 FROM events WHERE id = '${eventId}' FOR UPDATE`,
          () => patchSpeaker(linkId, patch),
          () => publishExpert(expertId),
        );
        expect(linked.statusCode, linked.payload).toBe(200);
        expect(published.statusCode, published.payload).toBe(status);
        if (status === 412) {
          expect(JSON.parse(published.payload)).toMatchObject({
            errorCode: "PRECONDITION_FAILED",
          });
        }
        const { rows } = await pool.query<{ status: string }>(
          "SELECT status::text FROM experts WHERE id = $1",
          [expertId],
        );
        expect(rows[0]!.status).toBe(status === 200 ? "published" : "draft");
      },
    );

    // ── 032 EARS-4 / EARS-6 (#3493): no published organisation is ever left
    // with only retired roles, whichever of the two commands goes first ──────

    async function organisationRole(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO organisation_roles (slug, title) VALUES ($1, $2) RETURNING id",
        [`r-3493-${randomUUID()}`, `Роль ${randomUUID()}`],
      );
      ids.organisation_roles.push(rows[0]!.id);
      return rows[0]!.id;
    }
    async function roleStatus(id: string): Promise<string> {
      const { rows } = await pool.query<{ status: string }>(
        "SELECT status::text FROM organisation_roles WHERE id = $1",
        [id],
      );
      return rows[0]!.status;
    }
    async function heldRoles(id: string): Promise<string[]> {
      const { rows } = await pool.query<{ role_id: string }>(
        "SELECT role_id FROM organisation_role_assignments WHERE organisation_id = $1",
        [id],
      );
      return rows.map((row) => row.role_id);
    }
    const retireRole = (id: string) => () =>
      post(
        `/v1/admin/organisation-roles/${id}/retire`,
        {},
        { "if-match": 'W/"1"' },
      );
    /** Give a published organisation the role in place of the one it holds. */
    const takeRole = (id: string, roleId: string) => () =>
      post(
        `/v1/admin/organisations/${id}`,
        { roleIds: [roleId] },
        { "if-match": 'W/"1"' },
        "PATCH",
      );
    const publishOrganisation = (id: string) => () =>
      post(
        `/v1/admin/organisations/${id}/publish`,
        {},
        { "if-match": 'W/"1"' },
      );
    async function draftHoldingOnly(id: string, roleId: string): Promise<void> {
      await pool.query(
        "UPDATE organisation_role_assignments SET role_id = $2 WHERE organisation_id = $1",
        [id, roleId],
      );
      await pool.query(
        "UPDATE organisations SET status = 'draft' WHERE id = $1",
        [id],
      );
    }
    const gateOn = (table: string, id: string) =>
      `SELECT 1 FROM ${table} WHERE id = '${id}' FOR UPDATE`;

    it("032 EARS-4: when an edit is giving a published organisation the role as the role's retire arrives, the retire shall be refused naming that organisation", async () => {
      const [id, roleId] = [await organisation(), await organisationRole()];
      const [edited, retired] = await ordered(
        // Stops the edit after it has locked the role, at its assignment write.
        "LOCK TABLE organisation_role_assignments IN SHARE ROW EXCLUSIVE MODE",
        takeRole(id, roleId),
        retireRole(roleId),
      );
      expect(edited.statusCode, edited.payload).toBe(200);
      expect(retired.statusCode, retired.payload).toBe(409);
      expect(JSON.parse(retired.payload)).toMatchObject({
        errorCode: "ORGANISATION_ROLE_IN_USE",
        errors: [expect.objectContaining({ path: `organisations.${id}` })],
      });
      expect(await roleStatus(roleId)).toBe("active");
    });

    it("032 EARS-6: when an edit that gives a published organisation the role waits behind the role's retire, the edit shall be refused and the organisation keep its active role", async () => {
      const [id, roleId] = [await organisation(), await organisationRole()];
      const [retired, edited] = await ordered(
        gateOn("organisation_roles", roleId),
        retireRole(roleId),
        takeRole(id, roleId),
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(edited.statusCode, edited.payload).toBe(400);
      expect(await heldRoles(id)).toEqual([ROLE_ID]);
    });

    it("032 EARS-6: when a publish waits behind the retire of the organisation's only role, the publish shall be refused and the organisation stay a draft", async () => {
      const [id, roleId] = [await organisation(), await organisationRole()];
      await draftHoldingOnly(id, roleId);
      // The gate is the retire itself, decided while the organisation was
      // retired and not committed yet: a role a draft holds is never retired.
      const [published] = await ordered(
        `UPDATE organisation_roles SET status = 'retired', deleted_at = now() WHERE id = '${roleId}'`,
        publishOrganisation(id),
      );
      expect(published.statusCode, published.payload).toBe(409);
      expect(JSON.parse(published.payload)).toMatchObject({
        errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
      });
      expect(await statusOf({ table: "organisations", id })).toBe("draft");
    });

    it("032 EARS-4: when a publish holds the organisation's role as the role's retire arrives, the retire shall be refused and the organisation be published", async () => {
      const [id, roleId] = [await organisation(), await organisationRole()];
      await draftHoldingOnly(id, roleId);
      const [published, retired] = await ordered(
        // Stops the publish after it has locked the role, at its ledger row.
        "LOCK TABLE audit_ledger IN EXCLUSIVE MODE",
        publishOrganisation(id),
        retireRole(roleId),
      );
      expect(published.statusCode, published.payload).toBe(200);
      expect(retired.statusCode, retired.payload).toBe(409);
      expect(await roleStatus(roleId)).toBe("active");
      expect(await statusOf({ table: "organisations", id })).toBe("published");
    });
  },
);
