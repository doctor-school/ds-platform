import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import multipart from "@fastify/multipart";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  addDoctorEventsFeedDays,
  DoctorEventsFeedQuerySchema,
  doctorEventsFeedDayOf,
  PublicEventListingQuerySchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { EventsService } from "../../src/events/events.service.js";
import { DoctorEventsService } from "../../src/storefront/doctor-events.service.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  eventClassificationSql,
  type TestEventAudience,
} from "../setup/event-classification.js";

/**
 * 004 EARS-9 (#3639) — only `ended` / `archived` drop a card from the listing;
 * a `live` эфир stays in «Будущие» while it runs, whatever МСК day it started
 * on. The «Будущие» horizon opens at today 00:00 МСК, so an эфир that went live
 * before Moscow midnight and still runs after it must be held by every window
 * that holds today — on both storefront reads of the one horizon codec — and
 * by no window that does not (a later `from`, the «Показать ещё» reach beyond).
 *
 * 004 EARS-7 (#4557) — a `published` эфир is current inside its 6 h air window
 * too, so the same windows hold it: the upcoming count and the pages have one
 * boundary. A cancelled one is in neither after its start (004 EARS-21).
 *
 * The clock is pinned through the services' injectable `now` (an HTTP read
 * cannot pin it): one hour after today's МСК midnight, with the live seed one
 * hour before it — inside the 6 h air window (004 EARS-7), across the day edge.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "004 EARS-7/9 a current эфир stays listed across Moscow midnight (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let events: EventsService;
    let doctorEvents: DoctorEventsService;
    const fake = new FakeIdpClient();
    const eventIds: string[] = [];

    const HOUR = 60 * 60_000;
    const today = doctorEventsFeedDayOf(new Date());
    const midnight = new Date(`${today}T00:00:00+03:00`);
    const now = new Date(midnight.getTime() + HOUR);
    const beforeMidnight = new Date(midnight.getTime() - HOUR);
    // 7 h before `now`: past the air window.
    const beforeAirWindow = new Date(midnight.getTime() - 6 * HOUR);
    // The doctor feed has no overall count, so its walk reads this set by title.
    const title = `Эфир через полночь ${randomUUID().slice(0, 8)}`;

    const seed = async (
      state: "live" | "ended" | "published" | "cancelled",
      audience: TestEventAudience,
      startsAt: Date = beforeMidnight,
    ): Promise<string> => {
      const id = randomUUID();
      const cancelled = state === "cancelled";
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, cancelled_from, cancellation_reason, kind_id, audience) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${eventClassificationSql(audience)})`,
        [
          id,
          `midnight-${state}-${id.slice(0, 8)}`,
          title,
          "Школа ортобиологии",
          startsAt.toISOString(),
          240,
          state,
          cancelled ? "published" : null,
          cancelled ? "partner" : null,
        ],
      );
      eventIds.push(id);
      return id;
    };

    let academyLive = "";
    let academyEnded = "";
    let academyPublished = "";
    let academyCancelled = "";
    let academyAgedOut = "";
    let doctorLive = "";
    let doctorEnded = "";
    let doctorPublished = "";
    let doctorCancelled = "";
    let doctorAgedOut = "";

    const academy = (query: Record<string, string>) =>
      events.listPublicEvents(
        PublicEventListingQuerySchema.parse({
          timeframe: "upcoming",
          ...query,
        }),
        now,
      );

    const doctor = (query: Record<string, string>) =>
      doctorEvents.feed({
        query: DoctorEventsFeedQuerySchema.parse({
          tense: "upcoming",
          specialty: "all",
          ...query,
        }),
        specialtyReference: null,
        now,
      });

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      events = app.get(EventsService);
      doctorEvents = app.get(DoctorEventsService);

      academyLive = await seed("live", "experts");
      academyEnded = await seed("ended", "experts");
      academyPublished = await seed("published", "experts");
      academyCancelled = await seed("cancelled", "experts");
      academyAgedOut = await seed("published", "experts", beforeAirWindow);
      doctorLive = await seed("live", "doctors");
      doctorEnded = await seed("ended", "doctors");
      doctorPublished = await seed("published", "doctors");
      doctorCancelled = await seed("cancelled", "doctors");
      doctorAgedOut = await seed("published", "doctors", beforeAirWindow);
      // More later events than one screen holds, so both walks page.
      for (const audience of ["experts", "doctors"] as const) {
        for (let day = 1; day <= 14; day += 1) {
          await seed(
            "published",
            audience,
            new Date(midnight.getTime() + day * 24 * HOUR + 12 * HOUR),
          );
        }
      }
    });

    afterAll(async () => {
      for (const id of eventIds.splice(0)) await deleteEventFixture(pool, id);
      await app.close();
    });

    it("EARS-9: a live event that started before today's МСК midnight stays in the Academy «Будущие» with its live signal; an ended one from before midnight stays out", async () => {
      const page = await academy({});
      const live = page.data.filter((card) => card.id === academyLive);
      expect(live).toHaveLength(1);
      expect(live[0]?.state).toBe("live");
      expect(page.data.some((card) => card.id === academyEnded)).toBe(false);

      // A stated window holding today holds it too.
      const stated = await academy({
        from: today,
        to: addDoctorEventsFeedDays(today, 7),
      });
      expect(stated.data.some((card) => card.id === academyLive)).toBe(true);
    });

    it("EARS-9: a window that does not hold today never lists the running эфир, and «Показать ещё» never counts it again", async () => {
      const later = await academy({
        from: addDoctorEventsFeedDays(today, 1),
        to: addDoctorEventsFeedDays(today, 30),
      });
      expect(later.data.some((card) => card.id === academyLive)).toBe(false);
      expect(later.data.some((card) => card.id === academyPublished)).toBe(
        false,
      );

      // The one-event extent shows it; what lies beyond is asked from `to`
      // on, so the running эфир is not part of the remainder.
      const first = await academy({ count: "1" });
      expect([academyLive, academyPublished]).toContain(first.data[0]?.id);
      const all = await academy({ count: "1000" });
      const allLive = all.data.filter((card) => card.id === academyLive);
      expect(allLive).toHaveLength(1);
      expect(first.horizon?.remaining).toBe(
        all.data.length - first.data.length,
      );
    });

    it("EARS-9: the doctor feed «Будущие» keeps a live event that started before today's МСК midnight; an ended one stays out", async () => {
      const feed = await doctor({});
      const ids = feed.days.flatMap((day) => day.items.map((card) => card.id));
      expect(ids.filter((id) => id === doctorLive)).toHaveLength(1);
      expect(ids).not.toContain(doctorEnded);

      const later = await doctor({
        from: addDoctorEventsFeedDays(today, 1),
        to: addDoctorEventsFeedDays(today, 30),
      });
      const laterIds = later.days.flatMap((day) =>
        day.items.map((card) => card.id),
      );
      expect(laterIds).not.toContain(doctorLive);
      expect(laterIds).not.toContain(doctorPublished);
    });

    it("EARS-7: after midnight the Academy upcoming count equals what every «Показать ещё» step returns, with a published event in its air window on the first page (#4557)", async () => {
      let page = await academy({});
      expect(page.data.map((card) => card.id)).toEqual(
        expect.arrayContaining([academyLive, academyPublished]),
      );
      const { upcoming } = page.counts;
      expect(page.data.length + (page.horizon?.remaining ?? 0)).toBe(upcoming);
      let steps = 0;
      while (page.horizon?.nextCount != null) {
        const shown = page.data.length;
        const { nextCount, nextBatch } = page.horizon;
        page = await academy({ count: String(nextCount) });
        expect(page.data.length).toBe(shown + nextBatch);
        expect(page.data.length + (page.horizon?.remaining ?? 0)).toBe(
          upcoming,
        );
        steps += 1;
      }
      expect(steps).toBeGreaterThan(0);
      const ids = page.data.map((card) => card.id);
      expect(ids).toHaveLength(upcoming);
      expect(new Set(ids).size).toBe(upcoming);
      expect(ids).toEqual(
        expect.arrayContaining([academyLive, academyPublished]),
      );
      // 004 EARS-21 — a cancelled event keeps its slot only «while its start is
      // in the future»; EARS-7 — past the air window an event is not current.
      for (const out of [academyCancelled, academyAgedOut, academyEnded]) {
        expect(ids).not.toContain(out);
      }
    });

    it("EARS-7: after midnight the doctor feed's shown and remaining events equal what every «Показать ещё» step returns, by the same boundary (#4557)", async () => {
      const cards = (feed: Awaited<ReturnType<typeof doctor>>) =>
        feed.days.flatMap((day) => day.items.map((card) => card.id));
      let feed = await doctor({ q: title });
      expect(cards(feed)).toEqual(
        expect.arrayContaining([doctorLive, doctorPublished]),
      );
      // The live one, the published one in its air window and the 14 later.
      const total = 16;
      expect(feed.totalCount + feed.remaining).toBe(total);
      while (feed.nextCount !== null) {
        feed = await doctor({ q: title, count: String(feed.nextCount) });
        expect(feed.totalCount + feed.remaining).toBe(total);
      }
      const ids = cards(feed);
      expect(ids).toHaveLength(total);
      expect(new Set(ids).size).toBe(total);
      for (const out of [doctorCancelled, doctorAgedOut, doctorEnded]) {
        expect(ids).not.toContain(out);
      }
      // The facet panel beside the feed counts the same set.
      expect(
        feed.facets.kind.reduce((sum, option) => sum + option.count, 0),
      ).toBe(total);
    });
  },
);
