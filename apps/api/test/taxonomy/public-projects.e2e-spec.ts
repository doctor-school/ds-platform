import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import {
  PublicOrganisationCountSchema,
  PublicProjectCatalogSchema,
  PublicProjectResultListSchema,
  PublicProjectScaleSchema,
  PublicProjectSchema,
  PublicProjectSummarySchema,
  type PublicProjectScale,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { mediaFile } from "../setup/media-files.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteProjectResults,
  TEST_OUTPUT_KIND_ID,
} from "../setup/project-results.js";

/**
 * 030 EARS-8 / EARS-9 / EARS-13 (#3505) — the public project reads (V-6).
 *
 * Three public projects — "Ортобиология" (running), "Ревматология" (soon, with
 * its note) and "Кто стоит за брендом" (completed) — ordered by the operator
 * completed-first, so the catalog's stage grouping is what puts the completed
 * one last. Beside them: a published project WITHOUT results, a draft and a
 * retired one (each with a result) that every read must treat as absent.
 *
 * The suites run with `fileParallelism: false`, so the scale line is asserted
 * as the delta this fixture adds over a baseline read taken before seeding.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "030 public project reads — catalog, scale line, project and results (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let baseline: PublicProjectScale;

    const tag = randomUUID().slice(0, 8);
    // Slugs are ASCII (the `projects_slug_pattern` CHECK); titles stay Russian.
    const latin: Record<string, string> = {
      Ортобиология: "ortho",
      Ревматология: "rheuma",
      "Кто стоит за брендом": "brand",
      "Без результатов": "no-results",
      Черновик: "draft",
      Снятый: "retired",
      Кураторова: "curator",
      Участникова: "member",
      Черновикова: "draft-member",
    };
    const slug = (name: string) => `pp-${latin[name] ?? name}-${tag}`;
    const ids: Record<string, string> = {};
    const projectIds: string[] = [];
    const eventIds: string[] = [];
    const orgIds: string[] = [];
    const expertIds: string[] = [];
    const roleIds: string[] = [];
    const kindIds: string[] = [];
    const linkRows: { table: string; id: string }[] = [];

    const get = (url: string) => app.inject({ method: "GET", url });
    const one = async (
      sql: string,
      params: unknown[],
      bucket: string[],
    ): Promise<string> => {
      const { rows } = await pool.query<{ id: string }>(sql, params);
      bucket.push(rows[0]!.id);
      return rows[0]!.id;
    };
    const link = async (sql: string, params: unknown[], table: string) => {
      const { rows } = await pool.query<{ id: string }>(sql, params);
      linkRows.push({ table, id: rows[0]!.id });
    };

    const project = (
      name: string,
      fields: {
        stage: "running" | "soon" | "completed";
        stageNote?: string;
        position: number;
        status?: "draft" | "published" | "retired";
        firstPublishedAt?: string | null;
      },
    ) =>
      one(
        `INSERT INTO projects
           (slug, stage, stage_note, title, description, default_audience,
            status, deleted_at, first_published_at, display_position)
         VALUES ($1, $2, $3, $4, $5, 'experts', $6::taxonomy_status,
                 CASE WHEN $6::taxonomy_status = 'retired' THEN now() END, $7, $8)
         RETURNING id`,
        [
          slug(name),
          fields.stage,
          fields.stageNote ?? null,
          `${name} ${tag}`,
          `О проекте ${name}`,
          fields.status ?? "published",
          fields.firstPublishedAt === undefined
            ? new Date().toISOString()
            : fields.firstPublishedAt,
          fields.position,
        ],
        projectIds,
      );

    const result = (
      projectId: string,
      position: number,
      kindId: string,
      title: string,
      storefrontUrl: string | null = null,
    ) =>
      pool.query(
        `INSERT INTO project_results (project_id, output_kind_id, position, title, description, storefront_url)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          projectId,
          kindId,
          position,
          title,
          `Описание ${title}`,
          storefrontUrl,
        ],
      );

    const event = (name: string, state: string, startsAt: string) =>
      one(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, $2, 'Школа', $3, 60, $4, ${eventClassificationSql("experts")})
         RETURNING id`,
        [slug(name), `Эфир ${name}`, startsAt, state],
        eventIds,
      );

    const linkEvent = (eventId: string, projectId: string) =>
      link(
        "INSERT INTO event_projects (event_id, project_id, status) VALUES ($1, $2, 'active') RETURNING id",
        [eventId, projectId],
        "event_projects",
      );

    const scale = async (): Promise<PublicProjectScale> => {
      const res = await get("/v1/public/projects/scale");
      expect(res.statusCode).toBe(200);
      return PublicProjectScaleSchema.parse(res.json());
    };

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(new FakeIdpClient())
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      baseline = await scale();

      // Output kinds: the migration seed «Школа» and one suite-owned kind.
      const podcastKind = await one(
        "INSERT INTO project_output_kinds (slug, title) VALUES ($1, $2) RETURNING id",
        [slug("podcast"), `Подкаст ${tag}`],
        kindIds,
      );
      const clinicRole = await one(
        "INSERT INTO organisation_roles (slug, title) VALUES ($1, $2) RETURNING id",
        [slug("clinic"), `Клиническая площадка ${tag}`],
        roleIds,
      );
      const investorRole = "03200000-0000-4000-8000-000000000001";

      ids.ortho = await project("Ортобиология", {
        stage: "running",
        position: 1_000_002,
      });
      ids.rheuma = await project("Ревматология", {
        stage: "soon",
        stageNote: "идёт набор команды",
        position: 1_000_001,
      });
      ids.brand = await project("Кто стоит за брендом", {
        stage: "completed",
        position: 1_000_000,
        firstPublishedAt: "2023-05-01T09:00:00Z",
      });
      ids.noResults = await project("Без результатов", {
        stage: "running",
        position: 1_000_003,
      });
      ids.draft = await project("Черновик", {
        stage: "running",
        position: 1_000_004,
        status: "draft",
        firstPublishedAt: null,
      });
      ids.retired = await project("Снятый", {
        stage: "running",
        position: 1_000_005,
        status: "retired",
      });

      await result(
        ids.ortho,
        0,
        TEST_OUTPUT_KIND_ID,
        "Школа ортобиологии",
        "https://doctor.school/schools/ortho",
      );
      await result(ids.ortho, 1, podcastKind, "Подкаст об ортобиологии");
      await result(ids.ortho, 2, TEST_OUTPUT_KIND_ID, "Вторая школа");
      await result(ids.rheuma, 0, podcastKind, "Подкаст о ревматологии");
      await result(ids.brand, 0, TEST_OUTPUT_KIND_ID, "Школа бренда");
      await result(ids.draft, 0, TEST_OUTPUT_KIND_ID, "Итог черновика");
      await result(ids.retired, 0, TEST_OUTPUT_KIND_ID, "Итог снятого");

      // Organisations: a logo-hidden investor, a name-hidden investor, a site.
      const org = async (
        name: string,
        nameVisible: boolean,
        logoVisible: boolean,
      ) =>
        one(
          `INSERT INTO organisations (slug, title, status, first_published_at, logo_file_id, public_name_visible, public_logo_visible)
           VALUES ($1, $2, 'published', now(), $3, $4, $5) RETURNING id`,
          [
            slug(name),
            `${name} ${tag}`,
            await mediaFile(pool, "logo", `organisations/${tag}/${name}.webp`),
            nameVisible,
            logoVisible,
          ],
          orgIds,
        );
      ids.farma = await org("pharma", true, false);
      ids.hidden = await org("hidden", false, true);
      ids.cito = await org("cito", true, true);

      const partnerLink = (
        projectId: string,
        orgId: string,
        isPrimary: boolean,
        roleId: string,
        note: string | null,
      ) =>
        link(
          `INSERT INTO project_organisations (project_id, organisation_id, is_primary, role_id, note)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [projectId, orgId, isPrimary, roleId, note],
          "project_organisations",
        );
      await partnerLink(ids.ortho, ids.farma, true, investorRole, null);
      await partnerLink(
        ids.ortho,
        ids.cito,
        false,
        clinicRole,
        "база исследований",
      );
      await partnerLink(ids.rheuma, ids.hidden, true, investorRole, null);

      // Experts: the curator, a published member, a draft member (not counted).
      const expert = (name: string, status: "draft" | "published") =>
        one(
          `INSERT INTO experts (slug, family_name, given_name, patronymic, status, first_published_at)
           VALUES ($1, $2, 'Анна', 'Сергеевна', $3::taxonomy_status,
                   CASE WHEN $3::taxonomy_status = 'published' THEN now() END) RETURNING id`,
          [slug(name), `${name}${tag}`, status],
          expertIds,
        );
      ids.curator = await expert("Кураторова", "published");
      ids.member = await expert("Участникова", "published");
      ids.draftMember = await expert("Черновикова", "draft");
      const expertLink = (expertId: string, role: "curator" | "member") =>
        link(
          "INSERT INTO project_experts (project_id, expert_id, role, status) VALUES ($1, $2, $3, 'active') RETURNING id",
          [ids.ortho, expertId, role],
          "project_experts",
        );
      await expertLink(ids.curator, "curator");
      await expertLink(ids.member, "member");
      await expertLink(ids.draftMember, "member");

      // Events: two public ones linked to public projects (one shared by two
      // projects — counted once), a draft one and one under a non-public project.
      ids.e2024 = await event("e2024", "published", "2024-03-01T10:00:00Z");
      ids.e2025 = await event("e2025", "ended", "2025-02-01T10:00:00Z");
      ids.eDraft = await event("edraft", "draft", "2019-01-10T10:00:00Z");
      ids.eHidden = await event("ehidden", "published", "2018-01-10T10:00:00Z");
      // A removed event (#1278) keeps its public `state` — only `record_status`
      // says it is gone, so it must count nowhere.
      ids.eRetired = await event("eretired", "ended", "2017-01-10T10:00:00Z");
      await pool.query(
        "UPDATE events SET record_status = 'retired', deleted_at = now() WHERE id = $1",
        [ids.eRetired],
      );
      await linkEvent(ids.e2024, ids.ortho);
      await linkEvent(ids.e2025, ids.ortho);
      await linkEvent(ids.e2025, ids.rheuma);
      await linkEvent(ids.eDraft, ids.ortho);
      await linkEvent(ids.eHidden, ids.noResults);
      await linkEvent(ids.eRetired, ids.ortho);
    }, 60_000);

    afterAll(async () => {
      if (pool) {
        for (const row of linkRows) {
          await pool.query(`DELETE FROM ${row.table} WHERE id = $1`, [row.id]);
        }
        for (const id of eventIds) await deleteEventFixture(pool, id);
        await deleteProjectResults(pool, projectIds);
        await pool.query("DELETE FROM projects WHERE id = ANY($1)", [
          projectIds,
        ]);
        await pool.query(
          "DELETE FROM project_output_kinds WHERE id = ANY($1)",
          [kindIds],
        );
        await pool.query("DELETE FROM experts WHERE id = ANY($1)", [expertIds]);
        await pool.query("DELETE FROM organisations WHERE id = ANY($1)", [
          orgIds,
        ]);
        await pool.query("DELETE FROM organisation_roles WHERE id = ANY($1)", [
          roleIds,
        ]);
      }
      await app?.close();
    });

    const catalogMine = async () => {
      const res = await get("/v1/public/projects?limit=1000");
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: Record<string, unknown>[] };
      for (const item of body.data) expect(item).not.toHaveProperty("kind");
      const catalog = PublicProjectCatalogSchema.parse(body);
      return catalog.data.filter((item) => item.slug.endsWith(`-${tag}`));
    };

    it("EARS-8: the catalog shall list the running and soon projects in the operator's order, then the completed ones, with no kind", async () => {
      const mine = await catalogMine();
      expect(mine.map((item) => item.slug)).toEqual([
        slug("Ревматология"),
        slug("Ортобиология"),
        slug("Кто стоит за брендом"),
      ]);
      const [rheuma, ortho, brand] = mine;
      expect(rheuma).toMatchObject({
        title: `Ревматология ${tag}`,
        description: "О проекте Ревматология",
        coverUrl: null,
        stage: "soon",
        stageNote: "идёт набор команды",
      });
      expect(ortho).toMatchObject({ stage: "running", stageNote: null });
      expect(brand).toMatchObject({ stage: "completed", investor: null });
    });

    it("EARS-8: the outputs shall be the titles of the distinct kinds of the results, in result order", async () => {
      const [rheuma, ortho] = await catalogMine();
      const school = (
        await pool.query<{ title: string }>(
          "SELECT title FROM project_output_kinds WHERE id = $1",
          [TEST_OUTPUT_KIND_ID],
        )
      ).rows[0]!.title;
      expect(ortho!.outputs).toEqual([school, `Подкаст ${tag}`]);
      expect(rheuma!.outputs).toEqual([`Подкаст ${tag}`]);
    });

    it("EARS-8: a name-hidden investor shall be absent and a logo-hidden one shall carry logoUrl null", async () => {
      const [rheuma, ortho] = await catalogMine();
      expect(ortho!.investor).toEqual({
        slug: slug("pharma"),
        title: `pharma ${tag}`,
        logoUrl: null,
      });
      expect(rheuma!.investor).toBeNull();
      expect(JSON.stringify(rheuma)).not.toContain(`hidden ${tag}`);
    });

    it("032 EARS-24, 030 EARS-8, EARS-13: an organisation hidden from the partners catalogue shall keep its name and logo rules and carry slug null in both reads", async () => {
      const hide = (hidden: boolean) =>
        pool.query(
          "UPDATE organisations SET catalogue_hidden = $2 WHERE id = ANY($1)",
          [[ids.farma, ids.cito], hidden],
        );
      await hide(true);
      try {
        const [rheuma, ortho] = await catalogMine();
        expect(ortho!.investor).toEqual({
          slug: null,
          title: `pharma ${tag}`,
          logoUrl: null,
        });
        // The name rule still omits the whole organisation, not only its link.
        expect(rheuma!.investor).toBeNull();
        const page = PublicProjectSchema.parse(
          (await get(`/v1/public/projects/${slug("Ортобиология")}`)).json(),
        );
        expect(page.organisations).toMatchObject([
          { slug: null, title: `pharma ${tag}`, logoUrl: null },
          { slug: null, title: `cito ${tag}`, logoUrl: expect.any(String) },
        ]);
      } finally {
        await hide(false);
      }
    });

    it("EARS-8: a published project without results, a draft and a retired project shall be absent from the catalog", async () => {
      const slugs = (await catalogMine()).map((item) => item.slug);
      for (const name of ["Без результатов", "Черновик", "Снятый"]) {
        expect(slugs).not.toContain(slug(name));
      }
    });

    it("EARS-8: the project summaries embedded in the relationship reads shall carry the stage and no kind", async () => {
      const res = await get(`/v1/public/events/${slug("e2024")}/projects`);
      expect(res.statusCode).toBe(200);
      const [item] = (res.json() as { data: Record<string, unknown>[] }).data;
      expect(item).not.toHaveProperty("kind");
      const { isPrimary: _isPrimary, ...summary } = item as Record<
        string,
        unknown
      >;
      expect(PublicProjectSummarySchema.parse(summary)).toMatchObject({
        id: ids.ortho,
        stage: "running",
      });
    });

    it("EARS-9: the scale line shall count public projects, the 032 published organisations, public events of public projects and their first year", async () => {
      const now = await scale();
      expect(now.projects - baseline.projects).toBe(3);
      expect(now.broadcasts - baseline.broadcasts).toBe(2);
      expect(now.firstBroadcastYear).toBe(
        baseline.firstBroadcastYear === null
          ? 2024
          : Math.min(baseline.firstBroadcastYear, 2024),
      );
      expect(now.partners - baseline.partners).toBe(3);
    });

    it("EARS-9: a removed event of a public project shall not count as a broadcast nor set the first year", async () => {
      const removed = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM event_projects ep
           JOIN events e ON e.id = ep.event_id
          WHERE ep.project_id = $1 AND e.record_status = 'retired' AND e.state = 'ended'`,
        [ids.ortho],
      );
      expect(removed.rows[0]!.n).toBe(1);
      const now = await scale();
      expect(now.broadcasts - baseline.broadcasts).toBe(2);
      expect(now.firstBroadcastYear).not.toBe(2017);
    });

    it("EARS-9: the scale-line partners figure shall equal the 032 EARS-12 count for the same data", async () => {
      const count = PublicOrganisationCountSchema.parse(
        (await get("/v1/public/organisations/count")).json(),
      );
      expect((await scale()).partners).toBe(count.count);
    });

    it("EARS-13: the project read shall answer the hero fields, the curator's name only, the counts, the since-year and the projected organisations", async () => {
      const investorRoleTitle = (
        await pool.query<{ title: string }>(
          "SELECT title FROM organisation_roles WHERE id = '03200000-0000-4000-8000-000000000001'",
        )
      ).rows[0]!.title;
      for (const key of [slug("Ортобиология"), ids.ortho!]) {
        const res = await get(`/v1/public/projects/${key}`);
        expect(res.statusCode, key).toBe(200);
        const body = PublicProjectSchema.parse(res.json());
        expect(body).toEqual({
          slug: slug("Ортобиология"),
          title: `Ортобиология ${tag}`,
          description: "О проекте Ортобиология",
          coverUrl: null,
          stage: "running",
          stageNote: null,
          curatorName: `Кураторова${tag} Анна Сергеевна`,
          resultCount: 3,
          expertCount: 2,
          sinceYear: 2024,
          organisations: [
            {
              slug: slug("pharma"),
              title: `pharma ${tag}`,
              logoUrl: null,
              roleTitle: investorRoleTitle,
              note: null,
              isInvestor: true,
            },
            {
              slug: slug("cito"),
              title: `cito ${tag}`,
              logoUrl: expect.any(String),
              roleTitle: `Клиническая площадка ${tag}`,
              note: "база исследований",
              isInvestor: false,
            },
          ],
          investorPlaceOpen: false,
          soughtExpert: null,
        });
      }
    });

    it("EARS-13: a removed event linked to the project shall not set its since-year", async () => {
      const body = PublicProjectSchema.parse(
        (await get(`/v1/public/projects/${slug("Ортобиология")}`)).json(),
      );
      expect(body.sinceYear).toBe(2024);
    });

    it("EARS-13: a name-hidden investor shall close the investor place without being disclosed", async () => {
      const res = await get(`/v1/public/projects/${slug("Ревматология")}`);
      expect(res.statusCode).toBe(200);
      const body = PublicProjectSchema.parse(res.json());
      expect(body.organisations).toEqual([]);
      expect(body.investorPlaceOpen).toBe(false);
      expect(body.curatorName).toBeNull();
      expect(body.sinceYear).toBe(2025);
    });

    it("EARS-13: a project with no investor link shall open the place and take its since-year from the first publish", async () => {
      const body = PublicProjectSchema.parse(
        (
          await get(`/v1/public/projects/${slug("Кто стоит за брендом")}`)
        ).json(),
      );
      expect(body.investorPlaceOpen).toBe(true);
      expect(body.sinceYear).toBe(2023);
      expect(body.stage).toBe("completed");
    });

    it("EARS-13: the results read shall answer the results in order with kind title, title, description and storefront link", async () => {
      const res = await get(
        `/v1/public/projects/${slug("Ортобиология")}/results`,
      );
      expect(res.statusCode).toBe(200);
      const body = PublicProjectResultListSchema.parse(res.json());
      expect(body.data.map((r) => r.title)).toEqual([
        "Школа ортобиологии",
        "Подкаст об ортобиологии",
        "Вторая школа",
      ]);
      expect(body.data[0]).toMatchObject({
        description: "Описание Школа ортобиологии",
        storefrontUrl: "https://doctor.school/schools/ortho",
      });
      expect(body.data[1]).toMatchObject({
        kindTitle: `Подкаст ${tag}`,
        storefrontUrl: null,
      });
      for (const row of body.data) expect(row).not.toHaveProperty("id");
    });

    it("EARS-13: a draft, retired, non-public or unknown project shall be answered 404 alike", async () => {
      const keys = [
        slug("Черновик"),
        slug("Снятый"),
        slug("Без результатов"),
        ids.draft!,
        `pp-unknown-${tag}`,
        randomUUID(),
      ];
      const bodies = new Set<string>();
      for (const key of keys) {
        for (const suffix of ["", "/results"]) {
          const res = await get(`/v1/public/projects/${key}${suffix}`);
          expect(res.statusCode, `${key}${suffix}`).toBe(404);
          // `instance` and `traceId` are the two per-request problem fields.
          const {
            instance: _instance,
            traceId: _traceId,
            ...problem
          } = res.json() as Record<string, unknown>;
          bodies.add(JSON.stringify(problem));
        }
      }
      expect(bodies.size).toBe(1);
    });

    // ── 030 EARS-12 / EARS-22 (#4564): the home selection ─────────────────

    const homeMine = async () => {
      const res = await get("/v1/public/projects?onHome=true&limit=1000");
      expect(res.statusCode, res.payload).toBe(200);
      const body = res.json() as { data: Record<string, unknown>[] };
      for (const item of body.data)
        expect(item).not.toHaveProperty("showOnHome");
      return PublicProjectCatalogSchema.parse(body).data.filter((item) =>
        item.slug.endsWith(`-${tag}`),
      );
    };

    it("EARS-22: ?onHome=true shall return only the marked public projects in catalog order, and the catalog, the scale and the project read shall ignore the mark", async () => {
      // Every pre-existing / inserted row is marked by the column default.
      expect((await homeMine()).map((item) => item.slug)).toEqual(
        (await catalogMine()).map((item) => item.slug),
      );
      const scaleBefore = await scale();
      await pool.query(
        "UPDATE projects SET show_on_home = false WHERE id = $1",
        [ids.ortho],
      );
      try {
        const home = await homeMine();
        expect(home.map((item) => item.slug)).toEqual([
          slug("Ревматология"),
          slug("Кто стоит за брендом"),
        ]);
        // Same item shape as the catalog card.
        const catalog = await catalogMine();
        expect(home[0]).toEqual(catalog[0]);
        expect(catalog.map((item) => item.slug)).toEqual([
          slug("Ревматология"),
          slug("Ортобиология"),
          slug("Кто стоит за брендом"),
        ]);
        expect(await scale()).toEqual(scaleBefore);
        const page = await get(`/v1/public/projects/${slug("Ортобиология")}`);
        expect(page.statusCode).toBe(200);
        expect(page.json()).not.toHaveProperty("showOnHome");
      } finally {
        await pool.query(
          "UPDATE projects SET show_on_home = true WHERE id = $1",
          [ids.ortho],
        );
      }
    });

    it("EARS-12: with none of its public projects marked, the home selection shall have no item of them while the catalog keeps them", async () => {
      const mine = [ids.ortho!, ids.rheuma!, ids.brand!];
      await pool.query(
        "UPDATE projects SET show_on_home = false WHERE id = ANY($1)",
        [mine],
      );
      try {
        expect(await homeMine()).toEqual([]);
        expect(await catalogMine()).toHaveLength(3);
      } finally {
        await pool.query(
          "UPDATE projects SET show_on_home = true WHERE id = ANY($1)",
          [mine],
        );
      }
    });

    it("EARS-22: any value of onHome other than true shall be refused 400", async () => {
      for (const value of ["false", "1", "", "TRUE", "yes"]) {
        const res = await get(`/v1/public/projects?onHome=${value}`);
        expect(res.statusCode, value).toBe(400);
      }
    });

    // ── 050 EARS-19 / EARS-20 (#4824): the catalog as a list ──────────────

    describe("the catalog on the list contract", () => {
      /** A word in the title of these projects alone: its search finds no other. */
      const word = `list${tag}`;
      const kinds: Record<string, string> = {};
      const kindId: Record<string, string> = {};

      const kind = async (name: string, title: string, retired = false) => {
        kinds[name] = slug(`kind-${name}`);
        kindId[name] = await one(
          `INSERT INTO project_output_kinds (slug, title, status, deleted_at)
           VALUES ($1, $2, CASE WHEN $3 THEN 'retired' ELSE 'active' END::project_output_kind_status,
                   CASE WHEN $3 THEN now() END)
           RETURNING id`,
          [kinds[name], `${title} ${tag}`, retired],
          kindIds,
        );
      };
      const listed = async (
        name: string,
        fields: {
          title: string;
          stage: "running" | "soon" | "completed";
          kinds: string[];
          description?: string | null;
          status?: "draft" | "published";
          onHome?: boolean;
        },
      ) => {
        ids[name] = await project(name, {
          stage: fields.stage,
          stageNote: fields.stage === "soon" ? "идёт набор" : undefined,
          position: 2_000_000 + projectIds.length,
          status: fields.status,
          firstPublishedAt: fields.status === "draft" ? null : undefined,
        });
        await pool.query(
          "UPDATE projects SET title = $2, description = $3, show_on_home = $4 WHERE id = $1",
          [
            ids[name],
            `${fields.title} ${word}`,
            fields.description ?? null,
            fields.onHome ?? true,
          ],
        );
        for (const [position, name_] of fields.kinds.entries())
          await result(ids[name]!, position, kindId[name_]!, `Итог ${name_}`);
      };

      const list = async (query = "") => {
        const res = await get(`/v1/public/projects${query}`);
        expect(res.statusCode, `${query} ${res.payload}`).toBe(200);
        return PublicProjectCatalogSchema.parse(res.json());
      };
      type Answer = Awaited<ReturnType<typeof list>>;
      /** The projects of this block, narrowed further by `query`. */
      const own = (query = "") => list(`?q=${word}${query}`);
      const names = (body: Answer) =>
        body.data.map((item) => item.slug.slice(3, -tag.length - 1));
      const stagesOf = (body: Answer) =>
        Object.fromEntries(body.facets.stage.map((o) => [o.value, o.count]));
      /** The counts of this block's own kinds, by the name they have here. */
      const outputsOf = (body: Answer) => {
        const counts = new Map(
          body.facets.output.map((o) => [o.value as string, o.count]),
        );
        return Object.fromEntries(
          Object.entries(kinds)
            .filter(([, value]) => counts.has(value))
            .map(([name, value]) => [name, counts.get(value)]),
        );
      };

      beforeAll(async () => {
        await kind("club", "Клуб");
        await kind("atlas", "Атлас");
        await kind("old", "Бюллетень", true);
        await kind("draft", "Только в черновике");
        await kind("unheld", "Ничей");
        await listed("l-soon", {
          title: "Осенний набор",
          stage: "soon",
          kinds: ["atlas", "club", "atlas"],
          onHome: false,
        });
        await listed("l-done", {
          title: "Завершённая школа",
          stage: "completed",
          kinds: ["old"],
        });
        await listed("l-first", {
          title: "Школа Щёголева",
          stage: "running",
          kinds: ["club"],
          description: "Эхокардиография: 100% практики",
        });
        await listed("l-second", {
          title: "Подкаст о сердце",
          stage: "running",
          kinds: ["atlas"],
          description: "1000 случаев из практики",
        });
        await listed("l-draft", {
          title: "Черновик",
          stage: "running",
          kinds: ["draft", "club"],
          status: "draft",
        });
        await listed("l-empty", {
          title: "Без результатов",
          stage: "running",
          kinds: [],
        });
      });

      it("050 EARS-19, 030 EARS-8: the answer shall hold the public projects in the order of the catalog, both totals and the options, a draft and a project without results in none of them", async () => {
        const body = await own();
        expect(names(body)).toEqual([
          "l-soon",
          "l-first",
          "l-second",
          "l-done",
        ]);
        expect(body.total).toBe(4);
        expect(body.listTotal).toBe((await scale()).projects);
        expect(stagesOf(body)).toEqual({ running: 2, soon: 1, completed: 1 });
        // «draft» stands on a draft alone; a retired kind a card names is an option.
        expect(outputsOf(body)).toEqual({ club: 2, atlas: 2, old: 1 });
      });

      it("050 EARS-4, EARS-20: the stages shall keep their declared order and names, the kinds shall stand by title", async () => {
        const { facets } = await own();
        expect(facets.stage.map((o) => [o.value, o.label])).toEqual([
          ["running", "Проект идёт"],
          ["soon", "Скоро"],
          ["completed", "Завершён"],
        ]);
        const mine = new Set(Object.values(kinds));
        expect(
          facets.output.filter((o) => mine.has(o.value)).map((o) => o.label),
        ).toEqual([`Атлас ${tag}`, `Бюллетень ${tag}`, `Клуб ${tag}`]);
      });

      it("050 EARS-5, EARS-20: the search shall look at the title and the description, whatever the case, the order of the words and «ё», with % and _ as text", async () => {
        const found = async (q: string) =>
          names(await list(`?q=${encodeURIComponent(`${q} ${word}`)}`));
        expect(await found("щеголева ШКОЛА")).toEqual(["l-first"]);
        expect(await found("ЩЁГОЛЕВА")).toEqual(["l-first"]);
        expect(await found("завершенная")).toEqual(["l-done"]);
        // A word of the title and a word of the description, together.
        expect(await found("практики сердце")).toEqual(["l-second"]);
        expect(await found("100%")).toEqual(["l-first"]);
        expect(await found("100_")).toEqual([]);
      });

      it("050 EARS-6: the picked values of one facet shall match any, the two facets and the search all", async () => {
        expect(names(await own("&stage=soon&stage=completed"))).toEqual([
          "l-soon",
          "l-done",
        ]);
        // Any result of a project counts, not only its first one.
        expect(names(await own(`&output=${kinds.club}`))).toEqual([
          "l-soon",
          "l-first",
        ]);
        expect(
          names(await own(`&output=${kinds.club}&output=${kinds.old}`)),
        ).toEqual(["l-soon", "l-first", "l-done"]);
        const both = await own(`&stage=running&output=${kinds.club}`);
        expect([names(both), both.total]).toEqual([["l-first"], 1]);
        const none = await own(`&stage=completed&output=${kinds.club}`);
        expect([names(none), none.total]).toEqual([[], 0]);
      });

      it("050 EARS-19: an option shall count the matches under the other facet and the search, and never leave the list; listTotal shall ignore both", async () => {
        const all = await own();
        const running = await own("&stage=running");
        expect(outputsOf(running)).toEqual({ club: 1, atlas: 1, old: 0 });
        // A pick does not narrow its own facet.
        expect(stagesOf(running)).toEqual(stagesOf(all));

        const club = await own(`&output=${kinds.club}`);
        expect(stagesOf(club)).toEqual({ running: 1, soon: 1, completed: 0 });
        expect(outputsOf(club)).toEqual(outputsOf(all));

        const both = await own(`&stage=running&output=${kinds.club}`);
        expect(stagesOf(both)).toEqual(stagesOf(club));
        expect(outputsOf(both)).toEqual(outputsOf(running));

        const nothing = await list(`?q=no-such-${tag}`);
        expect(stagesOf(nothing)).toEqual({
          running: 0,
          soon: 0,
          completed: 0,
        });
        expect(outputsOf(nothing)).toEqual({ club: 0, atlas: 0, old: 0 });
        for (const body of [running, club, both, nothing])
          expect(body.listTotal).toBe(all.listTotal);
      });

      it("050 EARS-10: a kind that is no option of the list shall be ignored, in the matches and in the counts", async () => {
        const all = await own();
        for (const unknown of [`no-such-${tag}`, kinds.draft, kinds.unheld])
          expect(await own(`&output=${unknown}`), unknown).toEqual(all);
        expect(
          await own(`&output=${kinds.club}&output=no-such-${tag}`),
        ).toEqual(await own(`&output=${kinds.club}`));
      });

      it("030 EARS-22, 050 EARS-19: onHome=true shall be a fixed filter: the projects kept off the home are in no total and no count", async () => {
        const home = await own("&onHome=true");
        expect(names(home)).toEqual(["l-first", "l-second", "l-done"]);
        expect(home.total).toBe(3);
        expect(stagesOf(home).running).toBe(2);
        expect(stagesOf(home).soon ?? 0).toBe(0);
        expect(outputsOf(home)).toEqual({ club: 1, atlas: 1, old: 1 });
        // The database may keep other projects off the home as well.
        const whole = await list("?onHome=true&limit=1000");
        expect(home.listTotal).toBe(whole.data.length);
        expect((await own()).listTotal).toBeGreaterThan(home.listTotal);
      });

      it("050 EARS-10, EARS-19: a stage no project of the list has shall be no option, and a pick of it shall be ignored", async () => {
        const others = await pool.query<{ id: string }>(
          `UPDATE projects SET show_on_home = false
            WHERE show_on_home AND stage = 'soon' RETURNING id`,
        );
        try {
          const home = await own("&onHome=true");
          expect(Object.keys(stagesOf(home))).toEqual(["running", "completed"]);
          expect(await own("&onHome=true&stage=soon")).toEqual(home);
        } finally {
          await pool.query(
            "UPDATE projects SET show_on_home = true WHERE id = ANY($1)",
            [others.rows.map((row) => row.id)],
          );
        }
      });

      it("050 EARS-19, 030 EARS-12: the read shall give 12 projects first and 1 to 1000 on request; the running option shall count them all, past the first twelve", async () => {
        const before = projectIds.length;
        for (let i = 0; i < 11; i += 1)
          await listed(`row-${i}`, {
            title: "Ряд",
            stage: "running",
            kinds: ["atlas"],
          });
        const first = await own();
        expect([first.data.length, first.total]).toEqual([12, 15]);
        const wider = await own("&limit=24");
        expect(wider.data).toHaveLength(15);
        expect(wider.data.slice(0, 12)).toEqual(first.data);

        // What the Academy home reads: one record, and the number of all.
        const hero = await list("?limit=1");
        expect(hero.data).toHaveLength(1);
        const whole = await list("?limit=1000");
        expect(whole.data).toHaveLength(whole.listTotal);
        expect(stagesOf(hero).running).toBe(
          whole.data.filter((item) => item.stage === "running").length,
        );
        const selection = await list("?onHome=true&limit=1000");
        expect((await list("?onHome=true&limit=3")).data).toEqual(
          selection.data.slice(0, 3),
        );
        expect(projectIds).toHaveLength(before + 11);
      });

      it("050 EARS-19: the number of queries shall not grow with the number of cards", async () => {
        const queries = vi.spyOn(pool, "query");
        try {
          expect((await own("&limit=1")).data).toHaveLength(1);
          const forOne = queries.mock.calls.length;
          queries.mockClear();
          expect((await own("&limit=1000")).data.length).toBeGreaterThan(1);
          expect(forOne).toBeGreaterThan(0);
          expect(queries.mock.calls).toHaveLength(forOne);
        } finally {
          queries.mockRestore();
        }
      });

      it("050 EARS-19: a malformed query shall be refused 400", async () => {
        for (const query of [
          "limit=0",
          "limit=1001",
          "limit=abc",
          "cursor=a",
          "stage=paused",
          "output=Not%20A%20Slug",
          "onHome=true&onHome=true",
          `q=${"a".repeat(161)}`,
        ])
          expect(
            (await get(`/v1/public/projects?${query}`)).statusCode,
            query,
          ).toBe(400);
      });
    });
  },
);
