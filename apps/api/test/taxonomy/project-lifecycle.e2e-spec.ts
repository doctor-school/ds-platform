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
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

// 012 EARS-13 / EARS-14 (#4656) applied to the PROJECT entity and to the
// project↔organisation link, over the real stack: Fastify + the 011 admin
// session + Postgres. 030 EARS-7 («Снять с публикации» / «Вернуть») and 030
// EARS-4 (the organisation link follows 012 EARS-13/14) stand on these routes.
//
// What the suite pins is the §3.1 contract, not one happy path:
//   - a confirmation without the signed preview token is 428 and moves nothing;
//   - a dependency that changed between preview and confirmation is 412
//     `LIFECYCLE_IMPACT_STALE` with zero mutation, and a fresh preview recovers;
//   - retire keeps the row, its id, its slug and every join; restore hands back
//     the SAME row as a draft; there is no Delete route;
//   - the public reads hide a project retired THROUGH THE API — by filtering.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "012 EARS-13/14 project retire/restore and the project↔organisation link envelope (e2e)",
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
    const createdProjectIds: string[] = [];
    const createdPartnerIds: string[] = [];
    const createdExpertIds: string[] = [];
    const createdEventIds: string[] = [];
    const usedKeys: string[] = [];
    let adminSid: string;

    function key(): string {
      const k = randomUUID();
      usedKeys.push(k);
      return k;
    }

    async function adminSession(): Promise<string> {
      const email = `pl-admin-${Date.now()}-${Math.random()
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

    async function insertProject(
      overrides: Record<string, unknown> = {},
    ): Promise<{ id: string; slug: string }> {
      const row = {
        slug: `p-4656-${randomUUID()}`,
        stage: "running",
        default_audience: "doctors",
        title: `Проект ${Math.random().toString(36).slice(2, 8)}`,
        description: "Описание проекта",
        ...overrides,
      } as Record<string, unknown>;
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string; slug: string }>(
        `INSERT INTO projects (${cols.map((c) => `"${c}"`).join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id, slug`,
        cols.map((c) => row[c]),
      );
      createdProjectIds.push(rows[0]!.id);
      return rows[0]!;
    }

    async function insertPartner(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO organisations (slug, title, website_url, status, first_published_at)
         VALUES ($1, $2, 'https://partner.example', 'published', now()) RETURNING id`,
        [`pt-4656-${randomUUID()}`, `Партнёр ${randomUUID().slice(0, 6)}`],
      );
      createdPartnerIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function insertExpert(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO experts
           (slug, family_name, given_name, professional_role, credentials, affiliation, status,
            first_published_at)
         VALUES ($1, 'Петрова', 'А. А.', 'Кардиолог', 'д.м.н.', 'НМИЦ', 'published', now())
         RETURNING id`,
        [`x-4656-${randomUUID()}`],
      );
      createdExpertIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function insertEvent(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 4656', 'Кардиология', now(), 90, 'published', ${eventClassificationSql()})
         RETURNING id`,
        [`e-4656-${randomUUID()}`],
      );
      createdEventIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    /**
     * A PUBLICLY VISIBLE project: published, one result (030 EARS-17), one
     * eligible curator (§3.2), plus a published event and a published partner
     * linked to it — every join kind the retire preview has to account for.
     */
    async function publicProject() {
      const project = await insertProject({
        status: "published",
        first_published_at: new Date("2026-01-15T00:00:00Z"),
      });
      await seedProjectResult(pool, project.id);
      const expertId = await insertExpert();
      await pool.query(
        `INSERT INTO project_experts (project_id, expert_id, role) VALUES ($1, $2, 'curator')`,
        [project.id, expertId],
      );
      const eventId = await insertEvent();
      await pool.query(
        `INSERT INTO event_projects (event_id, project_id, status) VALUES ($1, $2, 'active')`,
        [eventId, project.id],
      );
      const partnerId = await insertPartner();
      await linkPartner(project.id, partnerId, true);
      return { ...project, expertId, eventId, partnerId };
    }

    /** 030 EARS-17: every link holds a role — the 032 investor seed role. */
    async function linkPartner(
      projectId: string,
      partnerId: string,
      isPrimary: boolean,
    ): Promise<void> {
      await pool.query(
        `INSERT INTO project_organisations (project_id, organisation_id, is_primary, role_id)
         VALUES ($1, $2, $3, '03200000-0000-4000-8000-000000000001')`,
        [projectId, partnerId, isPrimary],
      );
    }

    async function projectRow(id: string) {
      const { rows } = await pool.query<{
        id: string;
        slug: string;
        status: string;
        version: number;
        deleted_at: Date | null;
        first_published_at: Date | null;
      }>(
        "SELECT id, slug, status, version, deleted_at, first_published_at FROM projects WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    /** Every join of the project with its own lifecycle — EARS-13 changes none. */
    async function joinStates(projectId: string): Promise<string[]> {
      const { rows } = await pool.query<{
        t: string;
        status: string;
        version: number;
      }>(
        `SELECT 'event_projects' AS t, status::text, version FROM event_projects WHERE project_id = $1
         UNION ALL
         SELECT 'project_experts', status::text, version FROM project_experts WHERE project_id = $1
         UNION ALL
         SELECT 'project_organisations', status::text, version FROM project_organisations WHERE project_id = $1
         ORDER BY 1`,
        [projectId],
      );
      return rows.map((r) => `${r.t}:${r.status}:${r.version}`);
    }

    async function auditRows(id: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_ledger WHERE metadata -> 'pk' ->> 'id' = $1`,
        [id],
      );
      return Number(rows[0]!.n);
    }

    // ── Request helpers ────────────────────────────────────────────────────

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

    async function previewed(
      resource: "projects" | "project-partners",
      id: string,
      transition: "retire" | "restore",
    ): Promise<Preview> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/${resource}/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload) as Preview;
    }

    function confirm(
      resource: "projects" | "project-partners",
      id: string,
      transition: "retire" | "restore",
      opts: { version: number; token: string | null },
    ) {
      const headers: Record<string, string> = {
        ...device,
        ...adminHeaders(adminSid),
        "content-type": "application/json",
        "idempotency-key": key(),
        "if-match": `W/"${opts.version}"`,
      };
      if (opts.token !== null) headers["lifecycle-impact-token"] = opts.token;
      return app.inject({
        method: "POST",
        url: `/v1/admin/${resource}/${id}/${transition}`,
        headers,
        payload: {},
      });
    }

    /** Preview, then confirm exactly what was previewed. */
    async function move(
      resource: "projects" | "project-partners",
      id: string,
      transition: "retire" | "restore",
    ) {
      const preview = await previewed(resource, id, transition);
      return confirm(resource, id, transition, {
        version: preview.version,
        token: preview.impactToken,
      });
    }

    function problem(res: { payload: string }): { errorCode: string } {
      return JSON.parse(res.payload) as { errorCode: string };
    }

    function publicGet(url: string) {
      return app.inject({ method: "GET", url, headers: { ...device } });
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
      for (const id of createdProjectIds.splice(0)) {
        for (const table of [
          "project_organisations",
          "project_experts",
          "event_projects",
        ]) {
          await pool.query(`DELETE FROM ${table} WHERE project_id = $1`, [id]);
        }
        await deleteProjectResults(pool, [id]);
        await pool.query("DELETE FROM projects WHERE id = $1", [id]);
      }
      for (const id of createdEventIds.splice(0)) {
        await pool.query("DELETE FROM event_projects WHERE event_id = $1", [
          id,
        ]);
        await pool.query("DELETE FROM events WHERE id = $1", [id]);
      }
      for (const id of createdPartnerIds.splice(0)) {
        await pool.query(
          "DELETE FROM project_organisations WHERE organisation_id = $1",
          [id],
        );
        await pool.query("DELETE FROM organisations WHERE id = $1", [id]);
      }
      for (const id of createdExpertIds.splice(0)) {
        await pool.query("DELETE FROM project_experts WHERE expert_id = $1", [
          id,
        ]);
        await pool.query("DELETE FROM experts WHERE id = $1", [id]);
      }
      for (const k of usedKeys.splice(0)) {
        await pool.query("DELETE FROM idempotency_keys WHERE key = $1", [k]);
      }
    });

    afterAll(async () => {
      for (const email of createdEmails.splice(0)) {
        await deleteUserFixture(pool, "email", email);
      }
      await app.close();
    });

    // ── The project entity ────────────────────────────────────────────────

    it("012 EARS-13: when a project retire is confirmed without a lifecycle-impact token, the system shall answer 428 LIFECYCLE_IMPACT_REQUIRED and change nothing", async () => {
      const project = await insertProject();
      const res = await confirm("projects", project.id, "retire", {
        version: 1,
        token: null,
      });
      expect(res.statusCode, res.payload).toBe(428);
      expect(problem(res).errorCode).toBe("LIFECYCLE_IMPACT_REQUIRED");
      expect(await projectRow(project.id)).toMatchObject({
        status: "draft",
        version: 1,
        deleted_at: null,
      });
    });

    it("012 EARS-13: when a platform_admin previews retiring a public project, the system shall list the project and its public links and hand back a signed token", async () => {
      const project = await publicProject();
      const preview = await previewed("projects", project.id, "retire");
      expect(preview).toMatchObject({ transition: "retire", version: 1 });
      expect(preview.impactToken).toBeTypeOf("string");
      expect(preview.affected.map((row) => row.kind).sort()).toEqual(
        [
          "event↔project",
          "project",
          "project↔expert",
          "project↔partner",
        ].sort(),
      );
      expect(
        preview.affected.find((row) => row.kind === "project"),
      ).toMatchObject({
        id: project.id,
        slug: project.slug,
        status: "published",
      });
    });

    it("012 EARS-13: when a previewed project retire is confirmed, the system shall withdraw the SAME row once, keep every join, and the public reads shall stop serving it by filtering", async () => {
      const project = await publicProject();
      const before = await joinStates(project.id);
      expect(
        (await publicGet(`/v1/public/projects/${project.slug}`)).statusCode,
      ).toBe(200);

      const res = await move("projects", project.id, "retire");
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers.etag).toBe('W/"2"');
      expect(JSON.parse(res.payload)).toMatchObject({
        id: project.id,
        slug: project.slug,
        status: "retired",
        version: 2,
      });
      const row = await projectRow(project.id);
      expect(row.status).toBe("retired");
      expect(row.deleted_at).not.toBeNull();
      expect(row.slug).toBe(project.slug);
      // EARS-13: no related lifecycle state changes — every join untouched.
      expect(await joinStates(project.id)).toEqual(before);

      // EARS-13.5 — removed from the public projections ONLY by filtering.
      expect(
        (await publicGet(`/v1/public/projects/${project.slug}`)).statusCode,
      ).toBe(404);
      const events = await publicGet(
        `/v1/public/events/${project.eventId}/projects`,
      );
      expect(events.statusCode).toBe(200);
      expect(JSON.stringify(events.json())).not.toContain(project.id);

      // Once: a second retire is refused at the preview.
      const again = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${project.id}/lifecycle-impact?transition=retire`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(again.statusCode).toBe(409);
      expect(problem(again).errorCode).toBe("INVALID_TRANSITION");
    });

    it("012 EARS-14: when a retired project is restored, the system shall return the SAME row as a draft, clear deleted_at and keep first_published_at", async () => {
      const project = await publicProject();
      const firstPublishedAt = (await projectRow(project.id))
        .first_published_at;
      expect((await move("projects", project.id, "retire")).statusCode).toBe(
        200,
      );

      const preview = await previewed("projects", project.id, "restore");
      // §3.1: an entity restore returns to draft, so nothing becomes public.
      expect(preview.affected).toEqual([]);
      const res = await confirm("projects", project.id, "restore", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        id: project.id,
        slug: project.slug,
        status: "draft",
        version: 3,
      });
      const row = await projectRow(project.id);
      expect(row.deleted_at).toBeNull();
      expect(row.first_published_at).toEqual(firstPublishedAt);
      // A draft is still not public.
      expect(
        (await publicGet(`/v1/public/projects/${project.slug}`)).statusCode,
      ).toBe(404);
    });

    it("012 EARS-13: when a link to the project appears between preview and confirmation, the system shall answer 412 LIFECYCLE_IMPACT_STALE with zero mutation, and a fresh preview shall confirm", async () => {
      const project = await insertProject();
      const preview = await previewed("projects", project.id, "retire");
      const auditBefore = await auditRows(project.id);

      const partnerId = await insertPartner();
      await linkPartner(project.id, partnerId, false);

      const stale = await confirm("projects", project.id, "retire", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(stale.statusCode, stale.payload).toBe(412);
      expect(problem(stale).errorCode).toBe("LIFECYCLE_IMPACT_STALE");
      expect(await projectRow(project.id)).toMatchObject({
        status: "draft",
        version: 1,
        deleted_at: null,
      });
      expect(await auditRows(project.id)).toBe(auditBefore);

      const ok = await move("projects", project.id, "retire");
      expect(ok.statusCode, ok.payload).toBe(200);
    });

    it("012 EARS-13: a retire preview shall not authorize a restore — the envelope binds its transition", async () => {
      const project = await insertProject();
      const retirePreview = await previewed("projects", project.id, "retire");
      expect((await move("projects", project.id, "retire")).statusCode).toBe(
        200,
      );
      const res = await confirm("projects", project.id, "restore", {
        version: 2,
        token: retirePreview.impactToken,
      });
      expect(res.statusCode, res.payload).toBe(412);
      expect(problem(res).errorCode).toBe("LIFECYCLE_IMPACT_STALE");
      expect((await projectRow(project.id)).status).toBe("retired");
    });

    it("012 EARS-14: the project surface shall expose no Delete route", async () => {
      const project = await insertProject();
      const res = await app.inject({
        method: "DELETE",
        url: `/v1/admin/projects/${project.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
      });
      expect(res.statusCode).toBe(404);
      expect(await projectRow(project.id)).toMatchObject({ status: "draft" });
    });

    // ── 030 EARS-7: «Снять с публикации» / «Вернуть» on the Academy reads ──

    /** The slugs of a public catalog read (`&onHome=true` for the home block). */
    async function catalogSlugs(query = ""): Promise<string[]> {
      const res = await publicGet(`/v1/public/projects?limit=1000${query}`);
      expect(res.statusCode, res.payload).toBe(200);
      return (JSON.parse(res.payload) as { data: { slug: string }[] }).data.map(
        (item) => item.slug,
      );
    }

    async function scaleProjects(): Promise<number> {
      const res = await publicGet("/v1/public/projects/scale");
      expect(res.statusCode, res.payload).toBe(200);
      return (JSON.parse(res.payload) as { projects: number }).projects;
    }

    async function resultCount(projectId: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM project_results WHERE project_id = $1",
        [projectId],
      );
      return Number(rows[0]!.n);
    }

    /** The admin publish (030 EARS-6) — the only way back onto the Academy. */
    function publish(id: string, version: number) {
      return app.inject({
        method: "POST",
        url: `/v1/admin/projects/${id}/publish`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": `W/"${version}"`,
        },
        payload: {},
      });
    }

    it("030 EARS-7: when a platform administrator retires a public project through the impact preview, the system shall keep every result, event, expert and organisation link and remove it at once from the catalog, the home block, the scale line and the project reads", async () => {
      const project = await publicProject();
      await pool.query(
        "UPDATE projects SET show_on_home = true WHERE id = $1",
        [project.id],
      );
      expect(await catalogSlugs()).toContain(project.slug);
      expect(await catalogSlugs("&onHome=true")).toContain(project.slug);
      const scaleBefore = await scaleProjects();
      const joinsBefore = await joinStates(project.id);
      const resultsBefore = await resultCount(project.id);
      expect(resultsBefore).toBeGreaterThan(0);

      const res = await move("projects", project.id, "retire");
      expect(res.statusCode, res.payload).toBe(200);

      // Gone from every public read on the very next request.
      expect(await catalogSlugs()).not.toContain(project.slug);
      expect(await catalogSlugs("&onHome=true")).not.toContain(project.slug);
      expect(await scaleProjects()).toBe(scaleBefore - 1);
      for (const key of [project.slug, project.id]) {
        expect((await publicGet(`/v1/public/projects/${key}`)).statusCode).toBe(
          404,
        );
        expect(
          (await publicGet(`/v1/public/projects/${key}/results`)).statusCode,
        ).toBe(404);
      }
      // Kept: every link in its own state and every result.
      expect(await joinStates(project.id)).toEqual(joinsBefore);
      expect(await resultCount(project.id)).toBe(resultsBefore);
    });

    it("030 EARS-7: when the administrator restores a retired project, the system shall return it to draft with its fields, results and links, and it shall reappear publicly only after a later publish", async () => {
      const project = await publicProject();
      const before = await projectRow(project.id);
      const joinsBefore = await joinStates(project.id);
      const resultsBefore = await resultCount(project.id);
      expect((await move("projects", project.id, "retire")).statusCode).toBe(
        200,
      );

      const restored = await move("projects", project.id, "restore");
      expect(restored.statusCode, restored.payload).toBe(200);
      const detail = JSON.parse(restored.payload) as {
        status: string;
        title: string;
        slug: string;
        version: number;
      };
      expect(detail).toMatchObject({ status: "draft", slug: project.slug });
      const { rows: fields } = await pool.query<{ title: string }>(
        "SELECT title FROM projects WHERE id = $1",
        [project.id],
      );
      expect(detail.title).toBe(fields[0]!.title);
      expect(await joinStates(project.id)).toEqual(joinsBefore);
      expect(await resultCount(project.id)).toBe(resultsBefore);

      // A draft is nowhere public.
      expect(await catalogSlugs()).not.toContain(project.slug);
      expect(
        (await publicGet(`/v1/public/projects/${project.slug}`)).statusCode,
      ).toBe(404);

      // A later publish brings it back, with the same slug and first publish.
      const published = await publish(project.id, detail.version);
      expect(published.statusCode, published.payload).toBe(200);
      expect(await catalogSlugs()).toContain(project.slug);
      expect(
        (await publicGet(`/v1/public/projects/${project.slug}`)).statusCode,
      ).toBe(200);
      expect((await projectRow(project.id)).first_published_at).toEqual(
        before.first_published_at,
      );
    });

    // ── The project↔organisation link ─────────────────────────────────────

    it("012 EARS-13: when a project↔organisation link retire is confirmed without a lifecycle-impact token, the system shall answer 428 and change nothing", async () => {
      const project = await publicProject();
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM project_organisations WHERE project_id = $1",
        [project.id],
      );
      const linkId = rows[0]!.id;
      const res = await confirm("project-partners", linkId, "retire", {
        version: 1,
        token: null,
      });
      expect(res.statusCode, res.payload).toBe(428);
      expect(problem(res).errorCode).toBe("LIFECYCLE_IMPACT_REQUIRED");
      expect(await joinStates(project.id)).toContain(
        "project_organisations:active:1",
      );
    });

    it("012 EARS-13/14: when a platform_admin previews and confirms a link retire, then a restore, the system shall list the public link and move the SAME row retired → active", async () => {
      const project = await publicProject();
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM project_organisations WHERE project_id = $1",
        [project.id],
      );
      const linkId = rows[0]!.id;

      const preview = await previewed("project-partners", linkId, "retire");
      expect(preview.affected).toEqual([
        expect.objectContaining({
          kind: "project↔partner",
          id: linkId,
          slug: null,
          status: "active",
        }),
      ]);
      const retired = await confirm("project-partners", linkId, "retire", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(JSON.parse(retired.payload)).toMatchObject({
        id: linkId,
        status: "retired",
        version: 2,
      });
      // The project itself is untouched by a link move.
      expect(await projectRow(project.id)).toMatchObject({
        status: "published",
        version: 1,
      });

      const restored = await move("project-partners", linkId, "restore");
      expect(restored.statusCode, restored.payload).toBe(200);
      expect(JSON.parse(restored.payload)).toMatchObject({
        id: linkId,
        status: "active",
        version: 3,
      });
    });

    it("012 EARS-13: when another link of the same project appears between preview and confirmation, the link retire shall answer 412 LIFECYCLE_IMPACT_STALE with zero mutation", async () => {
      const project = await publicProject();
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM project_organisations WHERE project_id = $1",
        [project.id],
      );
      const linkId = rows[0]!.id;
      const preview = await previewed("project-partners", linkId, "retire");
      const auditBefore = await auditRows(linkId);

      const second = await insertPartner();
      await linkPartner(project.id, second, false);

      const stale = await confirm("project-partners", linkId, "retire", {
        version: preview.version,
        token: preview.impactToken,
      });
      expect(stale.statusCode, stale.payload).toBe(412);
      expect(problem(stale).errorCode).toBe("LIFECYCLE_IMPACT_STALE");
      expect(await auditRows(linkId)).toBe(auditBefore);
      expect(await joinStates(project.id)).toEqual(
        [
          "project_experts:active:1",
          "event_projects:active:1",
          "project_organisations:active:1",
          "project_organisations:active:1",
        ].sort(),
      );
    });
  },
);
