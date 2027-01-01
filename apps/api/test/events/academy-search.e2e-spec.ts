import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  EventsLiveReadSchema,
  MonthBroadcastListSchema,
  MonthlyEventCountsSchema,
  PublicEventListingPageSchema,
  addDoctorEventsFeedDays,
  doctorEventsFeedDayOf,
  doctorEventsMonthOf,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

/**
 * 050 EARS-5, EARS-10, EARS-23 — the search by title and the ignored unknown
 * facet value on the Academy reads: the feed (`?timeframe=`), the month
 * (`?month=`), the month counts and «Идёт сейчас». The titles carry a tag of
 * this suite, so every set is asserted exactly.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "050 EARS-23 Academy events search by title (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const eventIds: string[] = [];
    const tag = randomUUID().slice(0, 8);
    const projectSlug = `search-project-${tag}`;
    const draftSlug = `search-draft-${tag}`;
    /** Published, carried by no event, last in the alphabet. */
    const lastSlug = `search-last-${tag}`;
    const projectIds: string[] = [];
    let day = "";
    let month = "";

    /** Name → id, so an expectation reads as names. */
    const ids: Record<string, string> = {};
    const named = (list: string[]) =>
      list.map(
        (id) => Object.keys(ids).find((name) => ids[name] === id) ?? "other",
      );

    const makeEvent = async (
      name: string,
      title: string,
      input: { hour?: number; live?: boolean; doctors?: boolean } = {},
    ) => {
      const id = randomUUID();
      const startsAt = input.live
        ? new Date(Date.now() - (input.hour ?? 1) * 60_000)
        : new Date(
            `${day}T${String(input.hour ?? 10).padStart(2, "0")}:00:00+03:00`,
          );
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, $2, $3, $4, $5, 60, $6, ${eventClassificationSql(input.doctors ? "doctors" : "experts")})`,
        [
          id,
          `search-${id}`,
          title,
          `Школа поиска ${tag}`,
          startsAt.toISOString(),
          input.live ? "live" : "published",
        ],
      );
      eventIds.push(id);
      ids[name] = id;
    };

    const get = (path: string, query: Record<string, string>) =>
      app.inject({
        method: "GET",
        url: `/v1/public/events${path}?${new URLSearchParams(query)}`,
      });
    const ok = async (path: string, query: Record<string, string>) => {
      const response = await get(path, query);
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as unknown;
    };
    const feed = async (query: Record<string, string>) =>
      PublicEventListingPageSchema.parse(
        await ok("", {
          timeframe: "upcoming",
          from: day,
          to: addDoctorEventsFeedDays(day, 1),
          ...query,
        }),
      );
    const feedOf = async (q: string) =>
      named((await feed({ q })).data.map((card) => card.id));
    const monthOf = async (q: string) =>
      named(
        MonthBroadcastListSchema.parse(await ok("", { month, q })).map(
          (entry) => entry.id,
        ),
      );
    const countOf = async (q: string) =>
      MonthlyEventCountsSchema.parse(
        await ok("/month-counts", { year: month.slice(0, 4), q }),
      ).find((row) => row.month === Number(month.slice(5)))!.count;
    const liveOf = async (query: Record<string, string>) =>
      named(
        EventsLiveReadSchema.parse(await ok("/live", query)).map(
          (strip) => strip.eventId,
        ),
      );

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

      day = addDoctorEventsFeedDays(doctorEventsFeedDayOf(new Date()), 3);
      month = doctorEventsMonthOf(day);

      await makeEvent("yo", `Учёба ${tag}: программа продюсера`, { hour: 9 });
      await makeEvent("plain", `Программа ${tag} без скидок`, { hour: 10 });
      await makeEvent("percent", `Скидка ${tag} 100% и a_b \\ косая`, {
        hour: 11,
      });
      await makeEvent("noise", `Скидка ${tag} 1000 и aXb`, { hour: 12 });
      await makeEvent("doctors", `Учёба ${tag}: программа врача`, {
        hour: 13,
        doctors: true,
      });
      await makeEvent("liveYo", `Прямой ёж ${tag}`, { live: true, hour: 5 });
      await makeEvent("liveOther", `Прямой эфир ${tag}`, {
        live: true,
        hour: 3,
      });

      for (const [slug, status, title] of [
        [projectSlug, "published", `Проект ${projectSlug}`],
        [draftSlug, "draft", `Проект ${draftSlug}`],
        [lastSlug, "published", `Яблоко ${tag}`],
      ] as const) {
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO projects (slug, stage, title, description, default_audience, status, first_published_at)
           VALUES ($1, 'running', $2, 'Поиск', 'experts', $3, ${status === "published" ? "now()" : "NULL"}) RETURNING id`,
          [slug, title, status],
        );
        projectIds.push(rows[0]!.id);
        await seedProjectResult(pool, rows[0]!.id);
      }
      await pool.query(
        "INSERT INTO event_projects (id, event_id, project_id, status) VALUES ($1, $2, $3, 'active'), ($4, $5, $3, 'active'), ($6, $7, $8, 'active')",
        [
          randomUUID(),
          ids.yo,
          projectIds[0],
          randomUUID(),
          ids.liveYo,
          randomUUID(),
          ids.plain,
          projectIds[1],
        ],
      );
    }, 60_000);

    afterAll(async () => {
      if (pool) {
        await pool.query(
          "DELETE FROM event_projects WHERE project_id = ANY($1)",
          [projectIds],
        );
        for (const id of eventIds) await deleteEventFixture(pool, id);
        await deleteProjectResults(pool, projectIds);
        await pool.query("DELETE FROM projects WHERE id = ANY($1)", [
          projectIds,
        ]);
      }
      await app?.close();
    });

    it("050 EARS-5, EARS-23: the feed, the month, the month counts and «Идёт сейчас» find an event by the words of its title in any order and case, «ё» as «е»", async () => {
      for (const q of [
        `программа учёба ${tag}`,
        `УЧЕБА   ${tag}  Прод`,
        `${tag} учеба продюсер`,
      ]) {
        expect(await feedOf(q), q).toEqual(["yo"]);
        expect(await monthOf(q), q).toEqual(["yo"]);
        expect(await countOf(q), q).toBe(1);
      }
      expect(await liveOf({ q: `ЕЖ ${tag} прям` })).toEqual(["liveYo"]);
      expect(await liveOf({ q: tag })).toEqual(["liveYo", "liveOther"]);
    });

    it("050 EARS-5: %, _ and \\ are ordinary characters in all four reads", async () => {
      for (const q of [`${tag} 100%`, `${tag} a_b`, `${tag} \\`]) {
        expect(await feedOf(q), q).toEqual(["percent"]);
        expect(await monthOf(q), q).toEqual(["percent"]);
        expect(await countOf(q), q).toBe(1);
        expect(await liveOf({ q }), q).toEqual([]);
      }
    });

    it("050 EARS-5, EARS-23: only the title is searched, never the school, and a doctors event is not found", async () => {
      expect(await feedOf(`школа поиска ${tag}`)).toEqual([]);
      expect(await feedOf(`${tag} врача`)).toEqual([]);
    });

    it("050 EARS-19: spaces alone are no search; a text over 160 characters is refused by every read", async () => {
      const whole = await feed({});
      expect((await feed({ q: "   " })).total).toBe(whole.total);
      const q = "я".repeat(161);
      for (const [path, query] of [
        ["", { timeframe: "upcoming", q }],
        ["", { month, q }],
        ["/month-counts", { year: month.slice(0, 4), q }],
        ["/live", { q }],
      ] as const) {
        expect((await get(path, query)).statusCode).toBe(400);
      }
      // The legacy array takes no filter, so it never drops one silently.
      expect((await get("", { q: tag })).statusCode).toBe(400);
    });

    it("050 EARS-19: the answer states all matches in `total`, and each option by `value` and `label` beside `slug` and `title`, counted under the search", async () => {
      const page = await feed({ q: `${tag} программа` });
      expect(page.data).toHaveLength(2);
      expect(page.total).toBe(2);
      const more = PublicEventListingPageSchema.parse(
        await ok("", { timeframe: "upcoming", from: day, count: "1", q: tag }),
      );
      expect(more.data).toHaveLength(1);
      expect(more.total).toBe(4);

      expect(page.facets!.project.find((o) => o.slug === projectSlug)).toEqual({
        slug: projectSlug,
        title: `Проект ${projectSlug}`,
        value: projectSlug,
        label: `Проект ${projectSlug}`,
        count: 1,
      });
      const other = await feed({ q: `${tag} скидка` });
      expect(
        other.facets!.project.find((o) => o.slug === projectSlug)?.count,
      ).toBe(0);
    });

    it("050 EARS-10, EARS-19: a facet value that names no public record is ignored alone — a draft and one that never existed alike", async () => {
      for (const wrong of [draftSlug, `never-${tag}`]) {
        const both = `${wrong},${projectSlug}`;
        const narrowed = await feed({ project: both, q: tag });
        expect(named(narrowed.data.map((card) => card.id))).toEqual(["yo"]);
        const alone = await feed({ project: wrong, q: `${tag} программа` });
        expect(named(alone.data.map((card) => card.id))).toEqual([
          "yo",
          "plain",
        ]);
        expect(alone.facets!.project.map((o) => o.slug)).not.toContain(wrong);
        expect(await liveOf({ project: wrong, q: `${tag} ёж` })).toEqual([
          "liveYo",
        ]);
        expect(
          MonthBroadcastListSchema.parse(
            await ok("", { month, project: wrong, q: tag }),
          ).filter((entry) => eventIds.includes(entry.id)).length,
        ).toBeGreaterThanOrEqual(4);
      }
    });

    it("050 EARS-4: a picked public record stays an option of a reading none of whose events carries it", async () => {
      const past = PublicEventListingPageSchema.parse(
        await ok("", { timeframe: "past", project: projectSlug }),
      );
      expect(past.data).toEqual([]);
      expect(past.facets!.project.find((o) => o.value === projectSlug)).toEqual(
        expect.objectContaining({ label: `Проект ${projectSlug}`, count: 0 }),
      );
    });

    it("050 EARS-4: a picked record the reading lacks takes its alphabetical place among the options", async () => {
      const { facets } = await feed({ project: lastSlug });
      expect(
        facets!.project
          .map((option) => option.value)
          .filter((value) => [projectSlug, lastSlug].includes(value)),
      ).toEqual([projectSlug, lastSlug]);
    });
  },
);
