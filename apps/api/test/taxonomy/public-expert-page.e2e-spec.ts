import { randomUUID } from "node:crypto";
import { Logger, VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import {
  type ExpertBroadcasts,
  ExpertBroadcastsSchema,
  type PublicExpertProjectItemPage,
  PublicExpertProjectItemPageSchema,
  PublicExpertSchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import {
  eventClassificationSql,
  type TestEventAudience,
} from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// 031 V-1 (#4827) and the «one audience» half of V-2: the public reads behind
// the Academy expert page on real Postgres. The lifecycle half of V-2 is in
// `expert-lifecycle.e2e-spec.ts`, which owns the admin session.
describe.skipIf(!process.env.DATABASE_URL)(
  "031 public reads of the expert page (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const expertIds: string[] = [];
    const eventIds: string[] = [];
    const projectIds: string[] = [];
    const outputKindIds: string[] = [];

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
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      const experts = expertIds.splice(0);
      const projects = projectIds.splice(0);
      await pool.query("DELETE FROM event_experts WHERE expert_id = ANY($1)", [
        experts,
      ]);
      await pool.query(
        "DELETE FROM project_experts WHERE expert_id = ANY($1)",
        [experts],
      );
      for (const id of eventIds.splice(0)) await deleteEventFixture(pool, id);
      await deleteProjectResults(pool, projects);
      await pool.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
      await pool.query("DELETE FROM project_output_kinds WHERE id = ANY($1)", [
        outputKindIds.splice(0),
      ]);
      await pool.query("DELETE FROM experts WHERE id = ANY($1)", [experts]);
    });

    afterAll(async () => {
      await app?.close();
    });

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
      return rows[0]!.id;
    }

    async function insertExpert(
      overrides: Record<string, unknown> = {},
    ): Promise<{ id: string; slug: string }> {
      const slug = `x-4827-${randomUUID()}`;
      const id = await insert("experts", {
        slug,
        family_name: "Страницына",
        given_name: "Вера",
        status: "published",
        first_published_at: new Date("2026-01-15T00:00:00Z"),
        ...overrides,
      });
      expertIds.push(id);
      return { id, slug };
    }

    /** One event `offset` ms from now with the expert on its programme. */
    async function insertEvent(
      expertId: string,
      state: string,
      offset: number | Date,
      opts: {
        audience?: TestEventAudience;
        programRole?: "speaker" | "moderator";
        row?: Record<string, unknown>;
        link?: Record<string, unknown>;
      } = {},
    ): Promise<string> {
      const row: Record<string, unknown> = {
        slug: `e-4827-${randomUUID()}`,
        title: "Эфир 4827",
        school: "Кардиология",
        starts_at:
          offset instanceof Date ? offset : new Date(Date.now() + offset),
        duration_min: 90,
        state,
        ...opts.row,
      };
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (${cols.join(", ")}, kind_id, audience)
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, ${eventClassificationSql(opts.audience)})
         RETURNING id`,
        Object.values(row),
      );
      const id = rows[0]!.id;
      eventIds.push(id);
      await insert("event_experts", {
        event_id: id,
        expert_id: expertId,
        program_role: opts.programRole ?? "speaker",
        position: 0,
        ...opts.link,
      });
      return id;
    }

    const cancelledFrom = (from: "draft" | "published") => ({
      cancelled_from: from,
      cancellation_reason: "other",
    });

    function get(url: string) {
      return app.inject({ method: "GET", url });
    }

    async function broadcasts(
      slug: string,
      query = "",
    ): Promise<ExpertBroadcasts> {
      const res = await get(`/v1/public/experts/${slug}/broadcasts${query}`);
      expect(res.statusCode, res.payload).toBe(200);
      return ExpertBroadcastsSchema.parse(JSON.parse(res.payload));
    }

    const idsOf = (cards: readonly { id: string }[]) =>
      cards.map((card) => card.id);

    it("031 EARS-1: when a published expert is read by address, the system shall answer the public expert with the biography and nothing internal", async () => {
      const full = await insertExpert({
        patronymic: "Олеговна",
        professional_role: "Кардиолог",
        credentials: "д.м.н.",
        affiliation: "НМИЦ",
        bio: "Биография",
      });
      const res = await get(`/v1/public/experts/${full.slug}`);
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers["cache-control"]).toBe("public, max-age=30");
      const body: unknown = JSON.parse(res.payload);
      expect(body).toEqual({
        id: full.id,
        slug: full.slug,
        name: "Страницына Вера Олеговна",
        professionalRole: "Кардиолог",
        credentials: "д.м.н.",
        affiliation: "НМИЦ",
        bio: "Биография",
        photoUrl: null,
        initials: "СВ",
      });
      expect(PublicExpertSchema.parse(body)).toEqual(body);

      const bare = await insertExpert();
      const nameOnly: unknown = JSON.parse(
        (await get(`/v1/public/experts/${bare.slug}`)).payload,
      );
      expect(nameOnly).toMatchObject({
        name: "Страницына Вера",
        professionalRole: "",
        credentials: "",
        affiliation: "",
        bio: "",
      });
      // A canonical UUID addresses by id, as on every 012 public read.
      expect((await get(`/v1/public/experts/${full.id}`)).payload).toBe(
        res.payload,
      );
    });

    it("031 EARS-1: when the expert is unknown, draft, retired or removed, the system shall answer one identical 404 on the three reads of an address", async () => {
      const draft = await insertExpert({
        status: "draft",
        first_published_at: null,
      });
      const retired = await insertExpert({
        status: "retired",
        deleted_at: new Date(),
      });
      const removed = await insertExpert({
        family_name: null,
        given_name: null,
        status: "retired",
        deleted_at: new Date(),
        content_removed_at: new Date(),
      });
      for (const part of ["", "/broadcasts", "/projects"]) {
        const answers = await Promise.all(
          [`no-such-expert-${randomUUID()}`, randomUUID()]
            .concat(draft.slug, draft.id, retired.slug, retired.id)
            .concat(removed.slug, removed.id)
            .map(async (key) => {
              const res = await get(`/v1/public/experts/${key}${part}`);
              // Only the requested address and the request's own trace id differ.
              const { traceId, ...body } = JSON.parse(
                res.payload.replaceAll(key, "KEY"),
              ) as { traceId: string };
              expect(traceId).toBeTruthy();
              return [res.statusCode, JSON.stringify(body)];
            }),
        );
        expect(answers[0]![0], part).toBe(404);
        expect(answers[0]![1]).toContain("RESOURCE_NOT_FOUND");
        for (const answer of answers) expect(answer).toEqual(answers[0]);
      }
    });

    it("031 EARS-1: the number of experts shall keep its own address", async () => {
      const res = await get("/v1/public/experts/count");
      expect(res.statusCode).toBe(200);
      expect(Object.keys(JSON.parse(res.payload) as object)).toEqual(["count"]);
    });

    it("031 EARS-3: when an expert's broadcasts are read, the system shall group every public one of both audiences, each once, in the order of its group", async () => {
      const { id, slug } = await insertExpert();
      const liveLong = await insertEvent(id, "live", -20 * HOUR, {
        audience: "doctors",
      });
      const liveNow = await insertEvent(id, "live", -HOUR, {
        programRole: "moderator",
      });
      const later = await insertEvent(id, "published", 5 * DAY, {
        audience: "doctors",
      });
      const cancelled = await insertEvent(id, "cancelled", 3 * DAY, {
        row: cancelledFrom("published"),
      });
      const soon = await insertEvent(id, "published", DAY, {
        programRole: "moderator",
      });
      const late = await insertEvent(id, "published", -2 * HOUR);
      const archived = await insertEvent(id, "in_archive", -400 * DAY);
      const yesterday = await insertEvent(id, "ended", -DAY, {
        audience: "doctors",
      });
      const sameStart = new Date(Date.now() - 2 * DAY);
      const twins = [
        await insertEvent(id, "ended", sameStart),
        await insertEvent(id, "ended", sameStart, { audience: "doctors" }),
      ].sort((a, b) => (a < b ? 1 : -1));

      // In no group.
      await insertEvent(id, "published", -7 * HOUR);
      await insertEvent(id, "cancelled", -HOUR, {
        row: cancelledFrom("published"),
      });
      await insertEvent(id, "cancelled", DAY, { row: cancelledFrom("draft") });
      await insertEvent(id, "draft", DAY);
      await insertEvent(id, "hidden", -DAY);
      await insertEvent(id, "ended", -DAY, {
        row: { record_status: "retired", deleted_at: new Date() },
      });
      await insertEvent(id, "ended", -DAY, {
        link: { status: "retired", deleted_at: new Date() },
      });
      await insertEvent((await insertExpert()).id, "ended", -DAY);

      const page = await broadcasts(slug);
      expect(idsOf(page.live)).toEqual([liveLong, liveNow]);
      expect(page.live.map((card) => card.audience)).toEqual([
        "doctors",
        "experts",
      ]);
      expect(idsOf(page.upcoming)).toEqual([late, soon, cancelled, later]);
      expect(page.upcoming.map((card) => [card.state, card.audience])).toEqual([
        ["published", "experts"],
        ["published", "experts"],
        ["cancelled", "experts"],
        ["published", "doctors"],
      ]);
      expect(idsOf(page.past.data)).toEqual([yesterday, ...twins, archived]);
      expect(page.past.total).toBe(4);
      expect(page.past.data.map((card) => card.state)).toEqual(
        Array(4).fill("ended"),
      );
      expect(page.past.data[0]).toMatchObject({
        audience: "doctors",
        speakers: [{ name: "Страницына Вера" }],
      });
    });

    it("031 EARS-3: a past broadcast shall stand once among the past ones and count once — the person has one link to it, and another person on its programme adds no item", async () => {
      const { id, slug } = await insertExpert();
      const older = await insertEvent(id, "ended", -3 * DAY);
      const moderated = await insertEvent(id, "ended", -2 * DAY, {
        programRole: "moderator",
      });
      const newer = await insertEvent(id, "ended", -DAY);
      // A person has one programme link and one role per broadcast: a second
      // link of the same pair, in the other role, is refused.
      await expect(
        insert("event_experts", {
          event_id: moderated,
          expert_id: id,
          program_role: "speaker",
          position: 1,
        }),
      ).rejects.toMatchObject({
        code: "23505",
        constraint: "event_experts_event_expert_key",
      });
      // Another person speaking at the broadcast the person moderates adds no
      // second item.
      await insert("event_experts", {
        event_id: moderated,
        expert_id: (await insertExpert()).id,
        program_role: "speaker",
        position: 1,
      });

      const page = await broadcasts(slug);
      expect(idsOf(page.past.data)).toEqual([newer, moderated, older]);
      expect(page.past.total).toBe(3);
      expect([page.live, page.upcoming]).toEqual([[], []]);
    });

    it("031 EARS-3: the length shall cover the past broadcasts only, 5 without one, and the number shall count them all", async () => {
      const { id, slug } = await insertExpert();
      for (let i = 1; i <= 12; i += 1) await insertEvent(id, "ended", -i * DAY);
      for (let i = 1; i <= 6; i += 1) {
        await insertEvent(id, "published", i * DAY);
      }
      const first = await broadcasts(slug);
      expect([
        first.upcoming.length,
        first.past.data.length,
        first.past.total,
      ]).toEqual([6, 5, 12]);
      const wider = await broadcasts(slug, "?limit=15");
      expect(wider.past.data).toHaveLength(12);
      expect(wider.past.data.slice(0, 5)).toEqual(first.past.data);

      const url = `/v1/public/experts/${slug}/broadcasts`;
      for (const query of ["limit=0", "limit=1001", "limit=x", "cursor=a"]) {
        expect((await get(`${url}?${query}`)).statusCode, query).toBe(400);
      }
      expect((await get(`${url}?limit=1000`)).statusCode).toBe(200);
    });

    it("031 EARS-3: a hidden sign-up count shall be null, and a past broadcast shall carry its recording answer", async () => {
      const { id, slug } = await insertExpert();
      await insertEvent(id, "published", DAY, {
        row: { hide_sign_up_count: true },
      });
      await insertEvent(id, "published", 2 * DAY, {
        row: { hide_sign_up_count: false },
      });
      await insertEvent(id, "ended", -2 * DAY);
      const recorded = await insertEvent(id, "ended", -DAY);
      await insert("event_recordings", {
        event_id: recorded,
        kind: "edited",
        provider: "kinescope",
        embed_ref: randomUUID(),
        status: "published",
        first_published_at: new Date(),
      });
      const page = await broadcasts(slug);
      expect(page.upcoming.map((card) => card.signUpCount)).toEqual([null, 0]);
      expect(page.past.data.map((card) => card.recording.state)).toEqual([
        "montage",
        "preparing",
      ]);
    });

    it("031 EARS-3: a published expert without a broadcast shall answer three empty groups", async () => {
      const { slug } = await insertExpert();
      expect(await broadcasts(slug)).toEqual({
        live: [],
        upcoming: [],
        past: { data: [], total: 0 },
      });
    });

    it("031 EARS-3: the number of database queries shall be the same for 1 and for 12 broadcasts of each group", async () => {
      async function queriesFor(perGroup: number): Promise<number> {
        const { id, slug } = await insertExpert();
        for (let i = 1; i <= perGroup; i += 1) {
          const row = { hide_sign_up_count: false };
          await insertEvent(id, "live", -i * HOUR, { row });
          await insertEvent(id, "published", i * DAY, { row });
          await insertEvent(id, "ended", -i * DAY, { row });
        }
        // The least of three reads: a scheduled job may query in between.
        const counts: number[] = [];
        for (let run = 0; run < 3; run += 1) {
          const query = vi.spyOn(pool, "query");
          const page = await broadcasts(slug, "?limit=50");
          counts.push(query.mock.calls.length);
          query.mockRestore();
          expect([
            page.live.length,
            page.upcoming.length,
            page.past.data.length,
          ]).toEqual([perGroup, perGroup, perGroup]);
        }
        return Math.min(...counts);
      }
      const one = await queriesFor(1);
      expect(one).toBeGreaterThanOrEqual(5);
      expect(await queriesFor(12)).toBe(one);
    });

    it("031 EARS-3: the running and the upcoming broadcasts shall be bounded at 100 each, and reaching the bound shall be logged", async () => {
      const { id, slug } = await insertExpert();
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         SELECT 'e-4827-' || gen_random_uuid(), 'Эфир 4827', 'Кардиология',
                now() + n * interval '1 day', 90, 'published', ${eventClassificationSql()}
           FROM generate_series(1, 101) n RETURNING id`,
      );
      eventIds.push(...rows.map((row) => row.id));
      await pool.query(
        `INSERT INTO event_experts (event_id, expert_id, position)
         SELECT e, $2, 0 FROM unnest($1::uuid[]) e`,
        [rows.map((row) => row.id), id],
      );
      const warn = vi.spyOn(Logger.prototype, "warn");
      const page = await broadcasts(slug);
      expect(page.upcoming).toHaveLength(100);
      const logged = warn.mock.calls.map((call) => String(call[0]));
      expect(
        logged.filter((line) => line.includes("upcoming") && line.includes(id)),
      ).toHaveLength(1);
    });

    it("031 EARS-18: outside the expert page every event list shall still hold one audience", async () => {
      const { id, slug } = await insertExpert();
      const of = async (audience: TestEventAudience) => ({
        live: await insertEvent(id, "live", -HOUR, { audience }),
        upcoming: await insertEvent(id, "published", HOUR, { audience }),
        past: await insertEvent(id, "ended", -HOUR, { audience }),
      });
      const doctors = await of("doctors");
      const experts = await of("experts");
      const page = await broadcasts(slug);
      expect(idsOf(page.live).sort()).toEqual(
        [doctors.live, experts.live].sort(),
      );

      const month = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
      }).format(new Date());
      const academy = [
        `/v1/public/events?timeframe=upcoming&expert=${slug}`,
        `/v1/public/events?timeframe=past&expert=${slug}`,
        `/v1/public/events?month=${month}&expert=${slug}`,
        "/v1/public/events/live",
      ];
      const doctor = [
        "/v1/storefront/doctor/events",
        "/v1/storefront/doctor/events?tense=past",
        `/v1/storefront/doctor/events/month?month=${month}`,
        "/v1/storefront/doctor/events/live",
      ];
      const read = async (urls: string[]) => {
        let all = "";
        for (const url of urls) {
          const res = await get(url);
          expect(res.statusCode, `${url} ${res.payload}`).toBe(200);
          all += res.payload;
        }
        return all;
      };
      const onAcademy = await read(academy);
      const onDoctor = await read(doctor);
      for (const event of Object.values(experts)) {
        expect(onAcademy).toContain(event);
        expect(onDoctor).not.toContain(event);
      }
      for (const event of Object.values(doctors)) {
        expect(onAcademy).not.toContain(event);
        expect(onDoctor).toContain(event);
      }
    });

    it("031 EARS-7: an expert's project shall carry its role and the line of its outputs, and a draft project or one without a result shall be absent", async () => {
      const { id, slug } = await insertExpert();
      const project = async (
        title: string,
        role: "curator" | "member",
        status: "published" | "draft" = "published",
      ) => {
        const projectId = await insert("projects", {
          slug: `p-4827-${randomUUID()}`,
          stage: "running",
          default_audience: "doctors",
          title,
          status,
          first_published_at: status === "published" ? new Date() : null,
        });
        projectIds.push(projectId);
        await insert("project_experts", {
          project_id: projectId,
          expert_id: id,
          role,
        });
        return projectId;
      };
      const kind = async (title: string) => {
        const kindId = await insert("project_output_kinds", {
          slug: `k-4827-${randomUUID()}`,
          title,
        });
        outputKindIds.push(kindId);
        return kindId;
      };
      const several = await project("А проект", "curator");
      const [atlas, course] = [
        await kind(`Атлас ${randomUUID()}`),
        await kind(`Курс ${randomUUID()}`),
      ];
      for (const [position, output] of [course, atlas, course].entries()) {
        await insert("project_results", {
          project_id: several,
          output_kind_id: output,
          position,
          title: `Итог ${position}`,
        });
      }
      const single = await project("Б проект", "member");
      await seedProjectResult(pool, single);
      await project("В проект", "member");
      const draft = await project("Г проект", "member", "draft");
      await seedProjectResult(pool, draft);

      const res = await get(`/v1/public/experts/${slug}/projects`);
      expect(res.statusCode, res.payload).toBe(200);
      const page: PublicExpertProjectItemPage =
        PublicExpertProjectItemPageSchema.parse(JSON.parse(res.payload));
      expect(page.data.map((item) => [item.id, item.role])).toEqual([
        [several, "curator"],
        [single, "member"],
      ]);
      expect(page.data[0]!.outputs.map((title) => title.split(" ")[0])).toEqual(
        ["Курс", "Атлас"],
      );
      expect(page.data[1]!.outputs).toHaveLength(1);
    });
  },
);
