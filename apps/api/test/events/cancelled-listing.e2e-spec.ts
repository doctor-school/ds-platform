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
  addDoctorEventsFeedDays,
  DoctorEventsFeedSchema,
  DoctorEventsMonthGridSchema,
  doctorEventsFeedDayOf,
  doctorEventsMonthOf,
  EventsLiveReadSchema,
  MonthBroadcastListSchema,
  PublicEventListingPageSchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import {
  eventClassificationSql,
  SEED_EVENT_KINDS,
  TEST_EVENT_KIND_ID,
} from "../setup/event-classification.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

// 004 EARS-21 (#4435) — an event cancelled from `published` keeps its slot,
// state `cancelled`, on every date-ordered public read of both storefronts
// (004 requirements «Amendment — 2026-12-01» → «Surfaces», 004-design → «Reads»)
// and is counted there; it is never on «Идёт сейчас» or «Прошедшие». One
// cancelled from `draft` is on none of them. Each «counted» case reads the
// surface twice — the event cancelled from `published`, then the same row
// re-pointed to `cancelled_from = draft` — so the count moves by exactly that
// event whatever else the stand holds. The teasers (018 EARS-4, the homes) and
// the «событий за год» counter are asserted in feed-events / statistics /
// the events-storefront cap tests.
describe.skipIf(!process.env.DATABASE_URL)(
  "004 EARS-21 a cancelled event keeps its listing slot (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const eventIds: string[] = [];
    const taxonomy: { table: "projects" | "directions"; id: string }[] = [];

    const today = doctorEventsFeedDayOf(new Date());
    const day = addDoctorEventsFeedDays(today, 30);
    const month = doctorEventsMonthOf(day);
    const pastDay = addDoctorEventsFeedDays(today, -2);
    const at = (d: string, hour: number) =>
      `${d}T${String(hour).padStart(2, "0")}:00:00+03:00`;

    const TEST_KIND_SLUG = SEED_EVENT_KINDS.vstrechaKluba.slug;

    let academyCancelled = "";
    let academyPastCancelled = "";
    let doctorCancelled = "";
    let doctorPastCancelled = "";
    let projectId = "";
    let directionId = "";

    const seed = async (input: {
      audience: "doctors" | "experts";
      startsAt: string;
      title: string;
    }) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, $2, $3, 'Школа 4435', $4, 60, 'published', ${eventClassificationSql(input.audience)})`,
        [id, `cancel-4435-${id.slice(0, 8)}`, input.title, input.startsAt],
      );
      eventIds.push(id);
      return id;
    };

    const cancel = (id: string, from: "draft" | "published") =>
      pool.query(
        "UPDATE events SET state = 'cancelled', cancelled_from = $2, cancellation_reason = 'speaker' WHERE id = $1",
        [id, from],
      );

    /** Read a surface with the event cancelled from `published`, then from `draft`. */
    const bothWays = async <T>(id: string, read: () => Promise<T>) => {
      await cancel(id, "published");
      const listed = await read();
      await cancel(id, "draft");
      const unlisted = await read();
      await cancel(id, "published");
      return { listed, unlisted };
    };

    const get = async (url: string) => {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(200);
      return res.json() as unknown;
    };

    const academyPage = async (query: string) =>
      PublicEventListingPageSchema.parse(
        await get(`/v1/public/events?${query}`),
      );
    const doctorFeed = async (query: string) =>
      DoctorEventsFeedSchema.parse(
        await get(`/v1/storefront/doctor/events?specialty=all&${query}`),
      );

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      academyCancelled = await seed({
        audience: "experts",
        startsAt: at(day, 12),
        title: "Отменённый эфир Академии",
      });
      academyPastCancelled = await seed({
        audience: "experts",
        startsAt: at(pastDay, 12),
        title: "Отменённый эфир Академии в прошлом",
      });
      doctorCancelled = await seed({
        audience: "doctors",
        startsAt: at(day, 15),
        title: "Отменённое событие врачей",
      });
      doctorPastCancelled = await seed({
        audience: "doctors",
        startsAt: at(pastDay, 15),
        title: "Отменённое событие врачей в прошлом",
      });
      for (const id of eventIds) await cancel(id, "published");

      const project = await pool.query<{ id: string }>(
        "INSERT INTO projects (slug, stage, title, description, default_audience, status, first_published_at) VALUES ($1, 'running', $2, 'Отмена', 'doctors', 'published', now()) RETURNING id",
        [`p-4435-${randomUUID().slice(0, 8)}`, "Проект 4435"],
      );
      projectId = project.rows[0]!.id;
      await seedProjectResult(pool, projectId);
      taxonomy.push({ table: "projects", id: projectId });
      const direction = await pool.query<{ id: string }>(
        "INSERT INTO directions (slug, title, status, first_published_at) VALUES ($1, $2, 'published', now()) RETURNING id",
        [
          `d-4435-${randomUUID().slice(0, 8)}`,
          `Тема 4435 ${randomUUID().slice(0, 8)}`,
        ],
      );
      directionId = direction.rows[0]!.id;
      taxonomy.push({ table: "directions", id: directionId });
      await pool.query(
        "INSERT INTO event_projects (event_id, project_id, status) VALUES ($1, $2, 'active')",
        [doctorCancelled, projectId],
      );
      await pool.query(
        "INSERT INTO event_directions (event_id, direction_id, status) VALUES ($1, $2, 'active')",
        [doctorCancelled, directionId],
      );
    }, 60_000);

    afterAll(async () => {
      if (pool) {
        await pool.query(
          "DELETE FROM event_projects WHERE event_id = ANY($1::uuid[])",
          [eventIds],
        );
        await pool.query(
          "DELETE FROM event_directions WHERE event_id = ANY($1::uuid[])",
          [eventIds],
        );
        await pool.query("DELETE FROM events WHERE id = ANY($1::uuid[])", [
          eventIds,
        ]);
        await deleteProjectResults(pool, [projectId].filter(Boolean));
        for (const row of taxonomy)
          await pool.query(`DELETE FROM ${row.table} WHERE id = $1`, [row.id]);
      }
      await app?.close();
    });

    it("004 EARS-21: the Academy «Будущие» feed keeps the event cancelled from `published` in its day slot as `cancelled` and counts it; one cancelled from `draft` is absent and uncounted", async () => {
      const query = `timeframe=upcoming&from=${day}&to=${addDoctorEventsFeedDays(day, 1)}`;
      const { listed, unlisted } = await bothWays(academyCancelled, () =>
        academyPage(query),
      );
      const card = listed.data.find((c) => c.id === academyCancelled);
      expect(card?.state).toBe("cancelled");
      expect(unlisted.data.map((c) => c.id)).not.toContain(academyCancelled);
      expect(listed.counts.upcoming).toBe(unlisted.counts.upcoming + 1);
    });

    // #4636 — «Будущие» keeps the cancelled event only WHILE ITS START IS IN THE
    // FUTURE. The air-window grace (`AIR_WINDOW_MS`) is for an эфир that can be
    // live; a cancelled one never airs, so it leaves «Будущие» and every count
    // of it at its start, while a `published` twin that started at the same
    // instant stays inside the grace.
    it("004 EARS-21: a cancelled event whose start has passed leaves «Будущие» and its counts on both storefronts at once, while a `published` event started at the same instant stays", async () => {
      const startedAt = new Date(Date.now() - 60_000).toISOString();
      const startedDay = doctorEventsFeedDayOf(new Date(startedAt));
      const range = `from=${startedDay}&to=${addDoctorEventsFeedDays(startedDay, 1)}`;
      const started = async (audience: "doctors" | "experts") => ({
        cancelled: await seed({
          audience,
          startsAt: startedAt,
          title: "Отменённый эфир, начало которого прошло",
        }),
        published: await seed({
          audience,
          startsAt: startedAt,
          title: "Эфир, начало которого прошло",
        }),
      });
      const academy = await started("experts");
      const doctor = await started("doctors");

      const academyRead = await bothWays(academy.cancelled, () =>
        academyPage(`timeframe=upcoming&${range}`),
      );
      const academyIds = academyRead.listed.data.map((c) => c.id);
      expect(academyIds).toContain(academy.published);
      expect(academyIds).not.toContain(academy.cancelled);
      expect(academyRead.listed.counts.upcoming).toBe(
        academyRead.unlisted.counts.upcoming,
      );

      const doctorRead = await bothWays(doctor.cancelled, () =>
        doctorFeed(range),
      );
      const doctorIds = doctorRead.listed.days
        .flatMap((d) => d.items)
        .map((c) => c.id);
      expect(doctorIds).toContain(doctor.published);
      expect(doctorIds).not.toContain(doctor.cancelled);
      expect(doctorRead.listed.totalCount).toBe(doctorRead.unlisted.totalCount);
      const doctorKindCount = (feed: typeof doctorRead.listed) =>
        feed.facets!.kind.find((o) => o.slug === TEST_KIND_SLUG)?.count ?? 0;
      expect(doctorKindCount(doctorRead.listed)).toBe(
        doctorKindCount(doctorRead.unlisted),
      );
    });

    it("004 EARS-21: the Academy month read lists the cancelled event on its day and the per-month count includes it — past or future", async () => {
      for (const id of [academyCancelled, academyPastCancelled]) {
        const startsAt = id === academyCancelled ? day : pastDay;
        const m = doctorEventsMonthOf(startsAt);
        const year = m.slice(0, 4);
        const monthNo = Number(m.slice(5, 7));
        const { listed, unlisted } = await bothWays(id, async () => ({
          entries: MonthBroadcastListSchema.parse(
            await get(`/v1/public/events?month=${m}`),
          ),
          counts: (await get(
            `/v1/public/events/month-counts?year=${year}`,
          )) as { month: number; count: number }[],
        }));
        expect(listed.entries.find((e) => e.id === id)?.state).toBe(
          "cancelled",
        );
        expect(unlisted.entries.map((e) => e.id)).not.toContain(id);
        const countOf = (rows: { month: number; count: number }[]) =>
          rows.find((r) => r.month === monthNo)!.count;
        expect(countOf(listed.counts)).toBe(countOf(unlisted.counts) + 1);
      }
    });

    it("004 EARS-21: a cancelled event whose date has passed is not in «Прошедшие» on either storefront", async () => {
      const academy = await academyPage(
        `timeframe=past&from=${pastDay}&to=${addDoctorEventsFeedDays(pastDay, 1)}`,
      );
      expect(academy.data.map((c) => c.id)).not.toContain(academyPastCancelled);
      const doctor = await doctorFeed(
        `tense=past&from=${pastDay}&to=${addDoctorEventsFeedDays(pastDay, 1)}`,
      );
      expect(
        doctor.days.flatMap((d) => d.items).map((c) => c.id),
      ).not.toContain(doctorPastCancelled);
    });

    it("004 EARS-21: the cancelled event is never in «Идёт сейчас» on either storefront", async () => {
      for (const url of [
        "/v1/public/events/live",
        "/v1/storefront/doctor/events/live",
      ]) {
        const list = EventsLiveReadSchema.parse(await get(url));
        const ids = list.map((strip) => strip.eventId);
        for (const id of eventIds) expect(ids).not.toContain(id);
      }
    });

    it("004 EARS-21: the doctor «Будущие» feed keeps the cancelled event in its day slot as a `cancelled` card and counts it in its total and its kind facet", async () => {
      const query = `from=${day}&to=${addDoctorEventsFeedDays(day, 1)}`;
      const { listed, unlisted } = await bothWays(doctorCancelled, () =>
        doctorFeed(query),
      );
      const listedDay = listed.days.find((d) => d.day === day);
      const card = listedDay?.items.find((c) => c.id === doctorCancelled);
      expect(card?.state).toBe("cancelled");
      expect(
        unlisted.days.flatMap((d) => d.items).map((c) => c.id),
      ).not.toContain(doctorCancelled);
      expect(listed.totalCount).toBe(unlisted.totalCount + 1);
      const kindCount = (feed: typeof listed) =>
        feed.facets!.kind.find((option) => option.slug === card!.kind.slug)
          ?.count ?? 0;
      expect(card!.kind.id).toBe(TEST_EVENT_KIND_ID);
      expect(kindCount(listed)).toBe(kindCount(unlisted) + 1);
    });

    it("004 EARS-21: the doctor month grid keeps the cancelled event on its day and counts it", async () => {
      const { listed, unlisted } = await bothWays(doctorCancelled, async () =>
        DoctorEventsMonthGridSchema.parse(
          await get(
            `/v1/storefront/doctor/events/month?specialty=all&month=${month}`,
          ),
        ),
      );
      expect(listed.entries.find((e) => e.id === doctorCancelled)?.state).toBe(
        "cancelled",
      );
      expect(unlisted.entries.map((e) => e.id)).not.toContain(doctorCancelled);
      const dayCount = (grid: typeof listed) =>
        grid.days.find((d) => d.date === day)!.count;
      expect(dayCount(listed)).toBe(dayCount(unlisted) + 1);
    });

    it("004 EARS-21: the project and direction event lists keep the cancelled event in its date slot as `cancelled`; one cancelled from `draft` is on neither", async () => {
      for (const url of [
        `/v1/public/projects/${projectId}/events`,
        `/v1/public/directions/${directionId}/events`,
      ]) {
        const { listed, unlisted } = await bothWays(
          doctorCancelled,
          async () =>
            (await get(url)) as { data: { id: string; state: string }[] },
        );
        expect(listed.data.find((e) => e.id === doctorCancelled)?.state).toBe(
          "cancelled",
        );
        expect(unlisted.data.map((e) => e.id)).not.toContain(doctorCancelled);
      }
    });
  },
);
