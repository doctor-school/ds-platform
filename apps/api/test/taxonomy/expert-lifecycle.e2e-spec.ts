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
    const COURSES_OF_LEADS = `FROM learning_courses c
      JOIN learning_schools s ON s.id = c.school_id WHERE s.lead_expert_id = ANY($1)`;
    const LESSONS_OF_LEADS = `FROM learning_lessons l
      JOIN learning_modules m ON m.id = l.module_id
      JOIN learning_courses c ON c.id = m.course_id
      JOIN learning_schools s ON s.id = c.school_id WHERE s.lead_expert_id = ANY($1)`;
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
      { results = true }: { results?: boolean } = {},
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
      if (results) await seedProjectResult(pool, id);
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
      audience: "experts" | "doctors" = "experts",
    ): Promise<{ id: string; slug: string; linkId: string }> {
      const slug = `e-1295-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 1295', 'Кардиология', now() + interval '3 days', 90, $2, ${eventClassificationSql(audience)})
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

    /** A school of its own with one course, the parent of the lessons below. */
    async function insertCourse(
      leadExpertId: string,
      projectId: string,
      state: "draft" | "published" = "published",
    ): Promise<{ slug: string; projectId: string; moduleId: string }> {
      const slug = `c-1295-${randomUUID()}`;
      const courseId = await insert("learning_courses", {
        school_id: await insertSchool(leadExpertId, projectId),
        project_id: projectId,
        slug,
        title: "Курс 1295",
        state,
      });
      const moduleId = await insert("learning_modules", {
        course_id: courseId,
        position: 1,
        title: "Модуль 1",
      });
      return { slug, projectId, moduleId };
    }

    /** A lesson with one interactive series whose options name the experts. */
    async function insertSeriesLesson(
      course: { projectId: string; moduleId: string },
      title: string,
      expertIds: string[],
      opts: { state?: "draft" | "published"; removed?: boolean } = {},
    ): Promise<string> {
      const lessonId = await insert("learning_lessons", {
        module_id: course.moduleId,
        project_id: course.projectId,
        position: 1,
        title,
        state: opts.state ?? "published",
      });
      const part = () => ({
        partId: randomUUID(),
        provider: "youtube",
        embedRef: "dQw4w9WgXcQ",
        durationSec: 40,
      });
      await insert("learning_steps", {
        lesson_id: lessonId,
        position: 1,
        type: "interactive-series",
        title: "Две тактики",
        duration_min: 3,
        payload: JSON.stringify({
          intro: part(),
          choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
          options: expertIds.map((expertId, i) => ({
            ...part(),
            expertId,
            approach: `Подход ${i + 1}`,
          })),
        }),
        removed_at: opts.removed ? new Date() : null,
      });
      return lessonId;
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
        `DELETE FROM learning_steps WHERE lesson_id IN (SELECT l.id ${LESSONS_OF_LEADS})`,
        `DELETE FROM learning_lessons WHERE id IN (SELECT l.id ${LESSONS_OF_LEADS})`,
        `DELETE FROM learning_modules WHERE course_id IN (SELECT c.id ${COURSES_OF_LEADS})`,
        `DELETE FROM learning_courses WHERE id IN (SELECT c.id ${COURSES_OF_LEADS})`,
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

    it("012 EARS-13: when a platform_admin previews retiring a published expert, the system shall list every public page that names the person — the expert, public events, published projects with the role, schools and columns, the events last", async () => {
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
        {
          kind: "event↔expert",
          id: event.linkId,
          title: "«Эфир 1295 — Петрова Анна»",
          slug: null,
          status: "active",
        },
      ]);
    });

    it("012 EARS-13: when the expert has an option in an interactive series, the preview shall list each lesson doctors can open once, and no draft, withdrawn or unrelated one", async () => {
      const expert = await insertExpert();
      const other = await insertExpert();
      const project = await insertProject(other.id, "member");
      const course = await insertCourse(other.id, project.id);
      const draftCourse = await insertCourse(other.id, project.id, "draft");
      const shown = await insertSeriesLesson(course, "Урок с мнением", [
        other.id,
        expert.id,
      ]);
      await insertSeriesLesson(course, "Чужой урок", [other.id]);
      await insertSeriesLesson(course, "Черновик урока", [expert.id], {
        state: "draft",
      });
      await insertSeriesLesson(course, "Снятый шаг", [expert.id], {
        removed: true,
      });
      await insertSeriesLesson(draftCourse, "Урок закрытого курса", [
        expert.id,
      ]);

      const { affected } = await previewed(expert.id, "retire");
      expect(affected.slice(1)).toEqual([
        {
          kind: "lesson",
          id: shown,
          title: "Урок с мнением",
          slug: null,
          status: "published",
        },
      ]);
    });

    it("012 EARS-13: when a published project of the expert has no public page, the preview shall not list it", async () => {
      const expert = await insertExpert();
      const hidden = await insertProject(expert.id, "member", "published", {
        results: false,
      });
      expect(await publicStatus(`/v1/public/projects/${hidden.slug}`)).toBe(
        404,
      );
      const before = await previewed(expert.id, "retire");
      expect(before.affected.map((row) => row.kind)).toEqual(["expert"]);

      // A first result gives the project its page, so the preview is spent.
      await seedProjectResult(pool, hidden.id);
      await expectUntouched(
        expert.id,
        () =>
          confirm(expert.id, "retire", {
            version: before.version,
            token: before.impactToken,
          }),
        412,
        "LIFECYCLE_IMPACT_STALE",
      );
      const after = await previewed(expert.id, "retire");
      expect(after.affected.map((row) => row.id)).toContain(hidden.linkId);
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
      const course = await insertCourse(expert.id, project.id);
      const doctorEvent = await insertEvent(expert.id, "published", "doctors");
      const column = await insertColumn(expert.id);
      const joins = await joinStates(expert.id);
      const audited = (await auditRows(expert.id)).length;

      const experts = async () => {
        const list = await publicJson<{
          data: { slug: string }[];
          total: number;
        }>("/v1/public/experts?limit=1000");
        // The whole list was read, so an absent slug is absent from the site.
        expect(list.data).toHaveLength(list.total);
        return list.data.map((row) => row.slug);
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
        // 050 EARS-10: a value that is no longer public is ignored, so the
        // person leaves the filter by leaving its options.
        facet: (
          await publicJson<{ facets: { expert: { value?: string }[] } }>(
            `/v1/public/events?timeframe=upcoming&expert=${expert.slug}`,
          )
        ).facets.expert.some((option) => option.value === expert.slug),
        projectExperts: (
          await publicJson<{ expertCount: number }>(
            `/v1/public/projects/${project.slug}`,
          )
        ).expertCount,
        courseAuthor:
          (
            await publicJson<{ author: { name: string } | null }>(
              `/v1/learning/courses/${course.slug}/path`,
            )
          ).author?.name ?? null,
        doctorFeedSpeaker: (
          await publicJson<{
            days: { items: { id: string; speaker: string }[] }[];
          }>("/v1/storefront/doctor/events")
        ).days
          .flatMap((day) => day.items)
          .find((card) => card.id === doctorEvent.id)?.speaker,
      });

      const countBefore = await count();
      expect(await naming()).toEqual({
        speakers: true,
        eventPage: true,
        team: true,
        home: true,
        feed: true,
        facet: true,
        projectExperts: 1,
        courseAuthor: "Петрова Анна",
        doctorFeedSpeaker: "Петрова Анна",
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
        projectExperts: 0,
        courseAuthor: null,
        doctorFeedSpeaker: "",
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

      // The refused retire leaves the curator on each project's page.
      expect(
        (
          await publicJson<{ curatorName: string | null }>(
            `/v1/public/projects/${first.slug}`,
          )
        ).curatorName,
      ).toBe("Петрова Анна");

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

    it("012 EARS-17: when a stale confirmation is sent twice, the system shall replay the exact 412, even after the world is back as previewed, and write nothing", async () => {
      const { id } = await insertExpert();
      const event = await insertEvent(id);
      const preview = await previewed(id, "retire");
      const setState = (state: string) =>
        pool.query("UPDATE events SET state = $2 WHERE id = $1", [
          event.id,
          state,
        ]);
      const request = {
        version: preview.version,
        token: preview.impactToken,
        key: key(),
      };
      const send = () => confirm(id, "retire", request);

      await setState("draft");
      const first = await send();
      expect(first.statusCode, first.payload).toBe(412);
      expect(JSON.parse(first.payload)).toMatchObject({
        errorCode: "LIFECYCLE_IMPACT_STALE",
      });

      // The same envelope would pass now; the stored refusal answers instead.
      await setState("published");
      await expectUntouched(id, send, 412, "LIFECYCLE_IMPACT_STALE");
      expect(JSON.parse((await send()).payload)).toEqual(
        JSON.parse(first.payload),
      );

      // The same envelope under a new key confirms: nothing but the record refused.
      const fresh = await confirm(id, "retire", { ...request, key: key() });
      expect(fresh.statusCode, fresh.payload).toBe(200);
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

    it("031 EARS-18: when an expert is published, retired, restored and published again, the next read of the page, the list, the count, the facet and the speakers shall reflect it, at the same address", async () => {
      const expert = await draftExpert();
      const event = await insertEvent(expert.id, "published", "doctors");
      const project = await insertProject(expert.id, "member");

      /** Every public read that names the person, read afresh. */
      const seen = async () => {
        const page = `/v1/public/experts/${expert.slug}`;
        const list = await publicJson<{
          data: { slug: string }[];
          listTotal: number;
          facets: { project: { value: string }[] };
        }>("/v1/public/experts?limit=1000");
        return {
          page: await publicStatus(page),
          broadcasts: await publicStatus(`${page}/broadcasts`),
          projects: await publicStatus(`${page}/projects`),
          list: list.data.some((row) => row.slug === expert.slug),
          facet: list.facets.project.some((o) => o.value === project.slug),
          speakers: JSON.stringify(
            await publicJson(`/v1/public/events/${event.slug}/speakers`),
          ).includes(expert.slug),
          listTotal: list.listTotal,
          count: (
            await publicJson<{ count: number }>("/v1/public/experts/count")
          ).count,
        };
      };
      const publish = async () => {
        const { version } = await expertRow(expert.id);
        const res = await app.inject({
          method: "POST",
          url: `/v1/admin/experts/${expert.id}/publish`,
          headers: {
            ...device,
            ...adminHeaders(adminSid),
            "content-type": "application/json",
            "idempotency-key": key(),
            "if-match": `W/"${version}"`,
          },
          payload: {},
        });
        expect(res.statusCode, res.payload).toBe(200);
      };

      const hidden = await seen();
      expect(hidden).toMatchObject({
        page: 404,
        broadcasts: 404,
        projects: 404,
        list: false,
        facet: false,
        speakers: false,
      });
      const shown = {
        page: 200,
        broadcasts: 200,
        projects: 200,
        list: true,
        facet: true,
        speakers: true,
        listTotal: hidden.listTotal + 1,
        count: hidden.count + 1,
      };

      await publish();
      expect(await seen()).toEqual(shown);
      expect((await move(expert.id, "retire")).statusCode).toBe(200);
      expect(await seen()).toEqual(hidden);
      expect((await move(expert.id, "restore")).statusCode).toBe(200);
      expect(await seen()).toEqual(hidden);
      await publish();
      expect(await seen()).toEqual(shown);

      // EARS-18 — a retired project and a retired broadcast leave the page too.
      await pool.query(
        "UPDATE projects SET status = 'retired', deleted_at = now() WHERE id = $1",
        [project.id],
      );
      await pool.query(
        "UPDATE events SET record_status = 'retired', deleted_at = now() WHERE id = $1",
        [event.id],
      );
      expect(
        await publicJson<{ data: unknown[] }>(
          `/v1/public/experts/${expert.slug}/projects`,
        ),
      ).toMatchObject({ data: [] });
      expect(
        await publicJson(`/v1/public/experts/${expert.slug}/broadcasts`),
      ).toEqual({ live: [], upcoming: [], past: { data: [], total: 0 } });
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
