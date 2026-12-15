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
import { LifecycleImpactService } from "../../src/taxonomy/lifecycle-impact.service.js";

import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

// 012 EARS-13 / EARS-14 (#1295, #1296) applied to the EXPERT entity, over the
// real stack: Fastify + the 011 admin session + Postgres. The protocol is the
// project one (`project-lifecycle.e2e-spec.ts`); what is particular here:
//   - the sole curator of a published project is refused, naming the projects;
//   - an editorially removed expert is never restored (§2.4);
//   - a stale target version is 412 `LIFECYCLE_IMPACT_STALE` (§5.3, §6);
//   - one retire takes the person off every public read that names them.
// The concurrent cases are in `link-create-race.e2e-spec.ts`.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "012 EARS-13/14 expert retire and restore (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const ids = {
      projects: [] as string[],
      experts: [] as string[],
      events: [] as string[],
      directions: [] as string[],
    };
    const usedKeys: string[] = [];
    let adminSid: string;

    function key(): string {
      const k = randomUUID();
      usedKeys.push(k);
      return k;
    }

    async function adminSession(): Promise<string> {
      const email = `xl-admin-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
      const admin = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      return admin.sid;
    }

    // ── Fixtures ───────────────────────────────────────────────────────────

    async function insert(
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> {
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO ${table} (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      if (table in ids) ids[table as keyof typeof ids].push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function insertExpert(
      overrides: Record<string, unknown> = {},
    ): Promise<{ id: string; slug: string }> {
      const slug = `x-1295-${randomUUID()}`;
      const id = await insert("experts", {
        slug,
        family_name: "Петрова",
        given_name: "Анна",
        professional_role: "Кардиолог",
        credentials: "д.м.н.",
        affiliation: "НМИЦ",
        bio: "Биография",
        status: "published",
        first_published_at: new Date("2026-01-15T00:00:00Z"),
        ...overrides,
      });
      return { id, slug };
    }

    const draftExpert = () =>
      insertExpert({ status: "draft", first_published_at: null });

    async function insertProject(
      expertId: string,
      role: "curator" | "member",
      status: "draft" | "published" = "published",
    ): Promise<{ id: string; slug: string; title: string; linkId: string }> {
      const slug = `p-1295-${randomUUID()}`;
      const title = `Проект ${slug.slice(7, 13)}`;
      const id = await insert("projects", {
        slug,
        stage: "running",
        default_audience: "doctors",
        title,
        description: "Описание проекта",
        status,
        first_published_at: status === "published" ? new Date() : null,
      });
      await seedProjectResult(pool, id);
      const linkId = await insert("project_experts", {
        project_id: id,
        expert_id: expertId,
        role,
      });
      return { id, slug, title, linkId };
    }

    async function insertEvent(
      expertId: string,
      state: "draft" | "published" = "published",
    ): Promise<{ id: string; slug: string; linkId: string }> {
      const slug = `e-1295-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 1295', 'Кардиология', now() + interval '3 days', 90, $2, ${eventClassificationSql("experts")})
         RETURNING id`,
        [slug, state],
      );
      const id = rows[0]!.id;
      ids.events.push(id);
      const linkId = await insert("event_experts", {
        event_id: id,
        expert_id: expertId,
        position: 0,
      });
      return { id, slug, linkId };
    }

    /** A published column of the expert and its card in the home feed. */
    async function insertColumn(
      expertId: string,
    ): Promise<{ id: string; slug: string }> {
      const slug = `m-1295-${randomUUID()}`;
      const id = await insert("materials", {
        slug,
        kind: "column",
        title: "Колонка 1295",
        expert_id: expertId,
        status: "published",
        first_published_at: new Date(),
        body: JSON.stringify({
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Текст" }] },
          ],
        }),
      });
      await pool.query(
        `INSERT INTO feed_entries
           (source_platform, source_ref, material_id, kind, title, source_name, href, published_at, author_expert_id)
         VALUES ('academy', $1::text, $1::text::uuid, 'column', 'Колонка 1295', 'Академия', $2, now(), $3)`,
        [id, `/materials/${slug}`, expertId],
      );
      return { id, slug };
    }

    async function insertSchool(
      expertId: string,
      projectId: string,
    ): Promise<string> {
      const directionId = await insert("directions", {
        slug: `d-1295-${randomUUID()}`,
        title: `Направление ${randomUUID().slice(0, 8)}`,
      });
      return insert("learning_schools", {
        direction_id: directionId,
        lead_expert_id: expertId,
        project_id: projectId,
        slug: `s-1295-${randomUUID()}`,
        title: "Школа 1295",
        state: "published",
      });
    }

    async function expertRow(id: string) {
      const { rows } = await pool.query<{
        id: string;
        slug: string;
        status: string;
        version: number;
        deleted_at: Date | null;
        first_published_at: Date | null;
      }>(
        "SELECT id, slug, status, version, deleted_at, first_published_at FROM experts WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    /** Every join of the expert with its own lifecycle — EARS-13 changes none. */
    async function joinStates(expertId: string): Promise<string[]> {
      const { rows } = await pool.query<{
        t: string;
        status: string;
        version: number;
      }>(
        `SELECT 'event_experts' AS t, status::text, version FROM event_experts WHERE expert_id = $1
         UNION ALL
         SELECT 'project_experts', status::text, version FROM project_experts WHERE expert_id = $1
         ORDER BY 1`,
        [expertId],
      );
      return rows.map((r) => `${r.t}:${r.status}:${r.version}`);
    }

    async function auditRows(
      id: string,
    ): Promise<{ event_type: string; actor: string | null }[]> {
      const { rows } = await pool.query<{
        event_type: string;
        actor: string | null;
      }>(
        `SELECT event_type, subject_id::text AS actor FROM audit_ledger
          WHERE metadata -> 'pk' ->> 'id' = $1 ORDER BY created_at`,
        [id],
      );
      return rows;
    }

    // ── Request helpers ────────────────────────────────────────────────────

    type Transition = "retire" | "restore";
    interface Preview {
      transition: string;
      version: number;
      affected: {
        kind: string;
        id: string;
        title: string;
        slug: string | null;
        status: string;
      }[];
      impactToken: string;
    }

    function readPreview(id: string, transition: string) {
      return app.inject({
        method: "GET",
        url: `/v1/admin/experts/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
    }

    async function previewed(
      id: string,
      transition: Transition,
    ): Promise<Preview> {
      const res = await readPreview(id, transition);
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload) as Preview;
    }

    function confirm(
      id: string,
      transition: Transition,
      opts: { version: number; token: string | null; key?: string },
    ) {
      const headers: Record<string, string> = {
        ...device,
        ...adminHeaders(adminSid),
        "content-type": "application/json",
        "idempotency-key": opts.key ?? key(),
        "if-match": `W/"${opts.version}"`,
      };
      if (opts.token !== null) headers["lifecycle-impact-token"] = opts.token;
      return app.inject({
        method: "POST",
        url: `/v1/admin/experts/${id}/${transition}`,
        headers,
        payload: {},
      });
    }

    /** Preview, then confirm exactly what was previewed. */
    async function move(id: string, transition: Transition) {
      const preview = await previewed(id, transition);
      return confirm(id, transition, {
        version: preview.version,
        token: preview.impactToken,
      });
    }

    /** The refusal changed nothing: the row, its joins and the audit trail. */
    async function expectUntouched(
      id: string,
      run: () => Promise<{ statusCode: number; payload: string }>,
      status: number,
      errorCode: string,
    ) {
      const before = [
        await expertRow(id),
        await joinStates(id),
        await auditRows(id),
      ];
      const res = await run();
      expect(res.statusCode, res.payload).toBe(status);
      const problem = JSON.parse(res.payload) as {
        errorCode: string;
        errors?: { path: string; message: string }[];
      };
      expect(problem.errorCode).toBe(errorCode);
      expect([
        await expertRow(id),
        await joinStates(id),
        await auditRows(id),
      ]).toEqual(before);
      return problem;
    }

    async function publicJson<T>(url: string): Promise<T> {
      const res = await app.inject({ method: "GET", url, headers: device });
      expect(res.statusCode, `${url} ${res.payload}`).toBe(200);
      return JSON.parse(res.payload) as T;
    }

    async function publicStatus(url: string): Promise<number> {
      return (await app.inject({ method: "GET", url, headers: device }))
        .statusCode;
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
      adminSid = await adminSession();
    });

    afterEach(async () => {
      // Children first — every FK is RESTRICT by design.
      const experts = ids.experts.splice(0);
      const projects = ids.projects.splice(0);
      for (const statement of [
        "DELETE FROM feed_entries WHERE author_expert_id = ANY($1)",
        "DELETE FROM materials WHERE expert_id = ANY($1)",
        "DELETE FROM learning_schools WHERE lead_expert_id = ANY($1)",
        "DELETE FROM event_experts WHERE expert_id = ANY($1)",
        "DELETE FROM project_experts WHERE expert_id = ANY($1)",
      ]) {
        await pool.query(statement, [experts]);
      }
      for (const id of ids.events.splice(0)) await deleteEventFixture(pool, id);
      await deleteProjectResults(pool, projects);
      await pool.query(
        "DELETE FROM project_experts WHERE project_id = ANY($1)",
        [projects],
      );
      await pool.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
      await pool.query("DELETE FROM directions WHERE id = ANY($1)", [
        ids.directions.splice(0),
      ]);
      await pool.query("DELETE FROM experts WHERE id = ANY($1)", [experts]);
      await pool.query("DELETE FROM idempotency_keys WHERE key = ANY($1)", [
        usedKeys.splice(0),
      ]);
    });

    afterAll(async () => {
      for (const email of createdEmails) {
        await deleteUserFixture(pool, "email", email);
      }
      await app.close();
    });

    // ── EARS-13: preview and retire ───────────────────────────────────────

    it("012 EARS-13: when a platform_admin previews retiring a published expert, the system shall list every public page that names the person — the expert, public events, published projects with the role, schools and columns", async () => {
      const expert = await insertExpert();
      const event = await insertEvent(expert.id);
      await insertEvent(expert.id, "draft");
      const project = await insertProject(expert.id, "member");
      await insertProject(expert.id, "curator", "draft");
      const schoolId = await insertSchool(expert.id, project.id);
      const column = await insertColumn(expert.id);

      const preview = await previewed(expert.id, "retire");

      expect(preview).toMatchObject({ transition: "retire", version: 1 });
      expect(preview.impactToken).not.toHaveLength(0);
      expect(preview.affected).toEqual([
        {
          kind: "expert",
          id: expert.id,
          title: "Петрова Анна",
          slug: expert.slug,
          status: "published",
        },
        {
          kind: "event↔expert",
          id: event.linkId,
          title: "«Эфир 1295 — Петрова Анна»",
          slug: null,
          status: "active",
        },
        {
          kind: "project↔expert",
          id: project.linkId,
          title: `«${project.title} — Петрова Анна, участник»`,
          slug: null,
          status: "active",
        },
        expect.objectContaining({
          kind: "school",
          id: schoolId,
          title: "Школа 1295",
          status: "published",
        }),
        {
          kind: "material",
          id: column.id,
          title: "Колонка 1295",
          slug: column.slug,
          status: "published",
        },
      ]);
    });

    it("012 EARS-13: when a draft expert is previewed and retired, the system shall list nothing and move the row to retired", async () => {
      const expert = await draftExpert();
      await insertEvent(expert.id);
      const preview = await previewed(expert.id, "retire");
      expect(preview.affected).toEqual([]);
      const res = await confirm(expert.id, "retire", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(await expertRow(expert.id)).toMatchObject({
        status: "retired",
        first_published_at: null,
      });
    });

    it("012 EARS-13: when a previewed retire is confirmed, the system shall retire the SAME row once, keep every join, audit the change and take the person off every public read on the next request", async () => {
      const expert = await insertExpert();
      const event = await insertEvent(expert.id);
      const project = await insertProject(expert.id, "member");
      const column = await insertColumn(expert.id);
      const joins = await joinStates(expert.id);
      const audited = (await auditRows(expert.id)).length;

      const experts = async () => {
        const slugs: string[] = [];
        let cursor: string | null = "";
        while (cursor !== null) {
          const page: {
            data: { slug: string }[];
            pagination: { nextCursor: string | null };
          } = await publicJson(
            `/v1/public/experts?limit=24${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          );
          slugs.push(...page.data.map((row) => row.slug));
          cursor = page.pagination.nextCursor;
        }
        return slugs;
      };
      const count = async () =>
        (await publicJson<{ count: number }>("/v1/public/experts/count")).count;
      /** Each read that names the person, as the raw text a visitor is served. */
      const naming = async () => ({
        speakers: JSON.stringify(
          await publicJson(`/v1/public/events/${event.slug}/speakers`),
        ).includes(expert.slug),
        eventPage: JSON.stringify(
          await publicJson(`/v1/public/events/${event.slug}`),
        ).includes("Петрова"),
        team: JSON.stringify(
          await publicJson(`/v1/public/projects/${project.slug}/experts`),
        ).includes(expert.slug),
        home: (await experts()).includes(expert.slug),
        feed: JSON.stringify(
          await publicJson("/v1/public/feed?limit=24"),
        ).includes(column.slug),
        facet: JSON.stringify(
          await publicJson(
            `/v1/public/events?timeframe=upcoming&expert=${expert.slug}`,
          ),
        ).includes(event.slug),
      });

      const countBefore = await count();
      expect(await naming()).toEqual({
        speakers: true,
        eventPage: true,
        team: true,
        home: true,
        feed: true,
        facet: true,
      });
      expect(await publicStatus(`/v1/public/materials/${column.slug}`)).toBe(
        200,
      );
      expect(
        await publicStatus(`/v1/public/experts/${expert.slug}/projects`),
      ).toBe(200);

      const res = await move(expert.id, "retire");
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers["etag"]).toBe('W/"2"');
      expect(JSON.parse(res.payload)).toMatchObject({
        id: expert.id,
        slug: expert.slug,
        status: "retired",
        version: 2,
      });

      const row = await expertRow(expert.id);
      expect(row).toMatchObject({
        id: expert.id,
        slug: expert.slug,
        status: "retired",
        version: 2,
      });
      expect(row.deleted_at).not.toBeNull();
      expect(row.first_published_at).toEqual(new Date("2026-01-15T00:00:00Z"));
      expect(await joinStates(expert.id)).toEqual(joins);
      const trail = await auditRows(expert.id);
      expect(trail).toHaveLength(audited + 1);
      expect(trail.at(-1)!.event_type).toContain("experts");

      expect(await naming()).toEqual({
        speakers: false,
        eventPage: false,
        team: false,
        home: false,
        feed: false,
        facet: false,
      });
      expect(await count()).toBe(countBefore - 1);
      expect(await publicStatus(`/v1/public/materials/${column.slug}`)).toBe(
        404,
      );
      expect(
        await publicStatus(`/v1/public/experts/${expert.slug}/projects`),
      ).toBe(404);
    });

    it("012 EARS-13: when a retire is confirmed without a lifecycle-impact token, the system shall answer 428 LIFECYCLE_IMPACT_REQUIRED and change nothing", async () => {
      const { id } = await insertExpert();
      await expectUntouched(
        id,
        () => confirm(id, "retire", { version: 1, token: null }),
        428,
        "LIFECYCLE_IMPACT_REQUIRED",
      );
    });

    it("012 EARS-13: when the token is tampered, expired, of the other transition or of another expert, the system shall answer 412 LIFECYCLE_IMPACT_STALE and change nothing", async () => {
      const { id } = await insertExpert();
      const other = await insertExpert();
      const { impactToken } = await previewed(id, "retire");
      const [body, signature] = impactToken.split(".") as [string, string];
      const payload = JSON.parse(
        Buffer.from(body, "base64url").toString("utf8"),
      ) as { i: string; v: number; f: string };
      const forged = Buffer.from(
        JSON.stringify({ ...payload, v: payload.v + 1 }),
      ).toString("base64url");
      const issue = (transition: Transition, now?: number) =>
        app.get(LifecycleImpactService).issue(
          {
            transition,
            targetKind: "expert",
            targetId: id,
            targetVersion: payload.v,
            fingerprint: payload.f,
          },
          now,
        );
      const stale = [
        `${forged}.${signature}`,
        `${body}.${signature.slice(0, -2)}`,
        issue("retire", Date.now() - 15 * 60 * 1000 - 1),
        issue("restore"),
        (await previewed(other.id, "retire")).impactToken,
      ];
      for (const token of stale) {
        await expectUntouched(
          id,
          () => confirm(id, "retire", { version: 1, token }),
          412,
          "LIFECYCLE_IMPACT_STALE",
        );
      }
    });

    it("012 EARS-13: when the expert was edited after the preview, the system shall answer 412 LIFECYCLE_IMPACT_STALE for the old and for the new version", async () => {
      const { id } = await insertExpert();
      const { impactToken } = await previewed(id, "retire");
      await pool.query("UPDATE experts SET version = 2 WHERE id = $1", [id]);
      for (const version of [1, 2]) {
        await expectUntouched(
          id,
          () => confirm(id, "retire", { version, token: impactToken }),
          412,
          "LIFECYCLE_IMPACT_STALE",
        );
      }
    });

    it.each([
      [
        "an event link appeared",
        async (expertId: string) => void (await insertEvent(expertId)),
      ],
      [
        "a project link appeared",
        async (expertId: string) =>
          void (await insertProject(expertId, "member")),
      ],
      [
        "a column appeared",
        async (expertId: string) => void (await insertColumn(expertId)),
      ],
      [
        "a linked event stopped being public",
        async (_expertId: string, eventId: string) =>
          void (await pool.query(
            "UPDATE events SET state = 'draft' WHERE id = $1",
            [eventId],
          )),
      ],
    ])(
      "012 EARS-13: when, since the preview, %s, the system shall answer 412 LIFECYCLE_IMPACT_STALE, change nothing, and confirm a fresh preview",
      async (_name, change) => {
        const { id } = await insertExpert();
        const event = await insertEvent(id);
        const preview = await previewed(id, "retire");
        await change(id, event.id);
        await expectUntouched(
          id,
          () =>
            confirm(id, "retire", {
              version: preview.version,
              token: preview.impactToken,
            }),
          412,
          "LIFECYCLE_IMPACT_STALE",
        );
        expect((await move(id, "retire")).statusCode).toBe(200);
      },
    );

    it("012 EARS-13: when the expert is the sole curator of published projects, the system shall refuse the retire with 409 PUBLISHED_PROJECT_REQUIRES_CURATOR naming those projects and change nothing", async () => {
      const { id } = await insertExpert();
      const first = await insertProject(id, "curator");
      const second = await insertProject(id, "curator");
      await insertProject(id, "curator", "draft");
      await insertProject(id, "member");
      const preview = await previewed(id, "retire");
      expect(preview.affected.map((row) => row.title)).toContain(
        `«${first.title} — Петрова Анна, куратор»`,
      );
      const problem = await expectUntouched(
        id,
        () =>
          confirm(id, "retire", {
            version: preview.version,
            token: preview.impactToken,
          }),
        409,
        "PUBLISHED_PROJECT_REQUIRES_CURATOR",
      );
      expect(problem.errors).toHaveLength(2);
      expect(problem.errors).toEqual(
        expect.arrayContaining(
          [first, second].map((project) => ({
            path: `projects.${project.id}`,
            message: project.title,
          })),
        ),
      );

      // Once each project is handed over, the same expert retires.
      await pool.query(
        "UPDATE project_experts SET role = 'member' WHERE expert_id = $1",
        [id],
      );
      expect((await move(id, "retire")).statusCode).toBe(200);
    });

    it("012 EARS-17: when the same confirmation is sent twice, the system shall replay the stored answer and write once", async () => {
      const { id } = await insertExpert();
      const preview = await previewed(id, "retire");
      const request = {
        version: preview.version,
        token: preview.impactToken,
        key: key(),
      };
      const first = await confirm(id, "retire", request);
      const trail = await auditRows(id);
      const again = await confirm(id, "retire", request);
      expect(first.statusCode, first.payload).toBe(200);
      expect(again.statusCode).toBe(200);
      expect(JSON.parse(again.payload)).toEqual(JSON.parse(first.payload));
      expect(again.headers["etag"]).toBe(first.headers["etag"]);
      expect(await auditRows(id)).toEqual(trail);
      expect((await expertRow(id)).version).toBe(2);
    });

    it("012 EARS-13: when the transition does not apply to the expert's status, the preview shall be refused with 409 INVALID_TRANSITION; an unknown transition is 400 and an unknown expert 404", async () => {
      const { id } = await insertExpert();
      const restoring = await readPreview(id, "restore");
      expect(restoring.statusCode).toBe(409);
      expect(JSON.parse(restoring.payload)).toMatchObject({
        errorCode: "INVALID_TRANSITION",
      });
      expect((await move(id, "retire")).statusCode).toBe(200);
      expect((await readPreview(id, "retire")).statusCode).toBe(409);
      expect((await readPreview(id, "delete")).statusCode).toBe(400);
      expect((await readPreview(randomUUID(), "retire")).statusCode).toBe(404);
    });

    // ── EARS-14: restore ──────────────────────────────────────────────────

    it("012 EARS-14: when a retired expert is restored, the system shall return the SAME row as a draft with its links, and the person shall be public again only after a later publish", async () => {
      const expert = await insertExpert();
      const event = await insertEvent(expert.id);
      const joins = await joinStates(expert.id);
      expect((await move(expert.id, "retire")).statusCode).toBe(200);

      const preview = await previewed(expert.id, "restore");
      expect(preview.affected).toEqual([]);
      const res = await confirm(expert.id, "restore", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(res.statusCode, res.payload).toBe(200);
      const row = await expertRow(expert.id);
      expect(row).toMatchObject({
        id: expert.id,
        slug: expert.slug,
        status: "draft",
        version: 3,
        deleted_at: null,
      });
      expect(row.first_published_at).toEqual(new Date("2026-01-15T00:00:00Z"));
      expect(await joinStates(expert.id)).toEqual(joins);

      const speakers = async () =>
        JSON.stringify(
          await publicJson(`/v1/public/events/${event.slug}/speakers`),
        );
      expect(await speakers()).not.toContain(expert.slug);
      const published = await app.inject({
        method: "POST",
        url: `/v1/admin/experts/${expert.id}/publish`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"3"',
        },
        payload: {},
      });
      expect(published.statusCode, published.payload).toBe(200);
      expect(await speakers()).toContain(expert.slug);
    });

    it("012 EARS-14: when the expert was editorially removed, the system shall refuse the restore with 409 CONTENT_REMOVED and change nothing", async () => {
      const { id } = await insertExpert({
        family_name: null,
        given_name: null,
        professional_role: null,
        credentials: null,
        affiliation: null,
        bio: null,
        status: "retired",
        deleted_at: new Date(),
        content_removed_at: new Date(),
      });
      const preview = await previewed(id, "restore");
      await expectUntouched(
        id,
        () =>
          confirm(id, "restore", {
            version: preview.version,
            token: preview.impactToken,
          }),
        409,
        "CONTENT_REMOVED",
      );
    });

    it("012 EARS-14: the expert surface shall expose no Delete route", async () => {
      const { id } = await insertExpert();
      const res = await app.inject({
        method: "DELETE",
        url: `/v1/admin/experts/${id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode).toBe(404);
      expect((await expertRow(id)).status).toBe("published");
    });
  },
);
