import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  DoctorEventsFeedSchema,
  DoctorEventsMonthGridSchema,
  MonthBroadcastListSchema,
  PublicEventListingPageSchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";

// 004 EARS-12 «Amendment — 2026-12-29» (#2547) — an in-person event stands under
// the day and the month of its CITY in every read of both storefronts, and
// inside a day the order is live first, then the time shown. The rows are seeded
// directly in April and May 2031, far from every other suite's.
describe.skipIf(!process.env.DATABASE_URL)(
  "004 EARS-12 the day, the month and the order by the time shown (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const ids: string[] = [];

    async function seed(input: {
      startsAt: string;
      audience: "doctors" | "experts";
      zone?: string | null;
      city?: string;
      format?: "online" | "offline" | "hybrid";
      state?: "published" | "live" | "cancelled";
    }): Promise<string> {
      const id = randomUUID();
      const zone = input.zone ?? null;
      const cancelled = input.state === "cancelled";
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, state,
            participation_format, venue_city, venue_time_zone,
            cancelled_from, cancellation_reason, kind_id, audience)
         VALUES ($1,$2,'Время города','Школа 2547',$3,90,$4,$5,$6,$7,$8,$9,
            ${eventClassificationSql(input.audience)})`,
        [
          id,
          `shown-${id}`,
          input.startsAt,
          input.state ?? "published",
          input.format ?? "offline",
          zone === null ? null : (input.city ?? "Город"),
          zone,
          cancelled ? "published" : null,
          cancelled ? "other" : null,
        ],
      );
      ids.push(id);
      return id;
    }

    async function get(url: string): Promise<unknown> {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    }

    const own = (rows: readonly { id: string }[]) =>
      rows.map((row) => row.id).filter((id) => ids.includes(id));

    /** Our events of a month on one host, in the order of the read. */
    async function month(
      host: "doctors" | "experts",
      value: string,
    ): Promise<string[]> {
      return host === "experts"
        ? own(
            MonthBroadcastListSchema.parse(
              await get(`/v1/public/events?month=${value}`),
            ),
          )
        : own(
            DoctorEventsMonthGridSchema.parse(
              await get(
                `/v1/storefront/doctor/events/month?month=${value}&specialty=all`,
              ),
            ).entries,
          );
    }

    async function monthCount(
      host: "doctors" | "experts",
      index: number,
    ): Promise<number> {
      const rows = (await get(
        host === "experts"
          ? "/v1/public/events/month-counts?year=2031"
          : "/v1/storefront/doctor/events/month-counts?year=2031&specialty=all",
      )) as { month: number; count: number }[];
      return rows.find((row) => row.month === index)!.count;
    }

    /** Our events of the feed window `[from, to)` on one host, in the order of the read. */
    async function feed(
      host: "doctors" | "experts",
      from: string,
      to: string,
    ): Promise<string[]> {
      if (host === "experts") {
        return own(
          PublicEventListingPageSchema.parse(
            await get(
              `/v1/public/events?timeframe=upcoming&from=${from}&to=${to}`,
            ),
          ).data,
        );
      }
      const read = DoctorEventsFeedSchema.parse(
        await get(
          `/v1/storefront/doctor/events?tense=upcoming&from=${from}&to=${to}&specialty=all`,
        ),
      );
      return own(read.days.flatMap((day) => day.items));
    }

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
    });

    afterEach(async () => {
      for (const id of ids.splice(0)) await deleteEventFixture(pool, id);
    });

    afterAll(async () => {
      await app.close();
    });

    // 08:00 on 1 May in Петропавловск-Камчатский, 23:00 on 30 April in Moscow.
    const KAMCHATKA_MORNING = "2031-04-30T20:00:00Z";

    it.each(["experts", "doctors"] as const)(
      "004 EARS-12: an in-person event stands under the date of its city — audience %s",
      async (host) => {
        const [aprilBefore, mayBefore] = [
          await monthCount(host, 4),
          await monthCount(host, 5),
        ];
        const event = await seed({
          startsAt: KAMCHATKA_MORNING,
          audience: host,
          zone: "Asia/Kamchatka",
        });
        const withoutCity = await seed({
          startsAt: KAMCHATKA_MORNING,
          audience: host,
        });
        const online = await seed({
          startsAt: KAMCHATKA_MORNING,
          audience: host,
          format: "online",
        });
        // The city of a hybrid event is not the zone it is shown in.
        const hybrid = await seed({
          startsAt: KAMCHATKA_MORNING,
          audience: host,
          format: "hybrid",
          zone: "Asia/Kamchatka",
        });
        expect(await month(host, "2031-05")).toEqual([event]);
        expect((await month(host, "2031-04")).sort()).toEqual(
          [withoutCity, online, hybrid].sort(),
        );
        expect(await monthCount(host, 4)).toBe(aprilBefore + 3);
        expect(await monthCount(host, 5)).toBe(mayBefore + 1);
        expect(await feed(host, "2031-05-01", "2031-05-02")).toEqual([event]);
        expect(await feed(host, "2031-04-30", "2031-05-01")).not.toContain(
          event,
        );
      },
    );

    it.each(["experts", "doctors"] as const)(
      "004 EARS-12: inside a day live events come first, then the order is the time shown — audience %s",
      async (host) => {
        // 12:30 in Новосибирск is an earlier instant than 10:00 in Moscow.
        const novosibirsk = await seed({
          startsAt: "2031-04-24T05:30:00Z",
          audience: host,
          zone: "Asia/Novosibirsk",
        });
        const moscow = await seed({
          startsAt: "2031-04-24T07:00:00Z",
          audience: host,
          zone: "Europe/Moscow",
        });
        const live = await seed({
          startsAt: "2031-04-24T15:00:00Z",
          audience: host,
          format: "online",
          state: "live",
        });
        const order = [live, moscow, novosibirsk];
        expect(await month(host, "2031-04")).toEqual(order);
        expect(await feed(host, "2031-04-24", "2031-04-25")).toEqual(order);
      },
    );

    it("004 EARS-12: the card, the month entry and the page carry the city and its zone", async () => {
      const id = await seed({
        startsAt: "2031-04-23T00:00:00Z",
        audience: "experts",
        zone: "Asia/Vladivostok",
        city: "Владивосток",
      });
      const venue = {
        venueCity: "Владивосток",
        venueTimeZone: "Asia/Vladivostok",
      };
      const page = PublicEventListingPageSchema.parse(
        await get(
          "/v1/public/events?timeframe=upcoming&from=2031-04-23&to=2031-04-24",
        ),
      );
      expect(page.data.find((card) => card.id === id)).toMatchObject(venue);
      expect(
        MonthBroadcastListSchema.parse(
          await get("/v1/public/events?month=2031-04"),
        ).find((entry) => entry.id === id),
      ).toMatchObject(venue);
      expect(await get(`/v1/public/events/shown-${id}`)).toMatchObject(venue);
    });

    it("019 EARS-2: the doctor card carries the city, and a city in the query is ignored while no read offers one (050 EARS-10)", async () => {
      const id = await seed({
        startsAt: "2031-04-23T00:00:00Z",
        audience: "doctors",
        zone: "Asia/Vladivostok",
        city: "Владивосток",
      });
      const url =
        "/v1/storefront/doctor/events?tense=upcoming&from=2031-04-23&to=2031-04-24&specialty=all";
      const plain = DoctorEventsFeedSchema.parse(await get(url));
      const card = plain.days
        .flatMap((day) => day.items)
        .find((item) => item.id === id);
      expect(card).toMatchObject({
        city: "Владивосток",
        venueTimeZone: "Asia/Vladivostok",
      });
      const filtered = DoctorEventsFeedSchema.parse(
        await get(`${url}&city=${encodeURIComponent("Владивосток")}`),
      );
      expect(filtered.days).toEqual(plain.days);
      expect(filtered.remaining).toBe(plain.remaining);
    });
  },
);
