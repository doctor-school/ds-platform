import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import type { EventAdminDetail } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { withSignInHost } from "../setup/storefront-harness.js";
import { authHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassification } from "../setup/event-classification.js";

// 007 EARS-27 (#5207) — the start and the end of an in-person event through the
// real admin API: the end is typed by the clock of the city and stored as a length
// in minutes, a wrong one is refused at its field with nothing written, and the
// other formats keep the start in МСК with minutes.
//
// Runs against dev-stand Postgres + the fake IdP session; skips when absent.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-27 the start and the end of an in-person event (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let cookie: string;
    const fake = new FakeIdpClient();
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const email = `admin-days-${randomUUID()}@ds.test`;
    const createdEventIds: string[] = [];

    const VLADIVOSTOK = {
      venueCity: "Владивосток",
      venueTimeZone: "Asia/Vladivostok",
    };
    const BERLIN = { venueCity: "Берлин", venueTimeZone: "Europe/Berlin" };
    /** 10:00 on 23 April to 18:00 on 24 April 2032, on whichever wall. */
    const TWO_DAYS = {
      startsAtLocal: "2032-04-23T10:00",
      endsAtLocal: "2032-04-24T18:00",
    };

    async function send(
      method: "POST" | "PATCH",
      url: string,
      fields: object,
      headers: Record<string, string> = {},
    ) {
      const boundary = `----ds5207${randomUUID()}`;
      const res = await app.inject({
        method,
        url,
        headers: {
          ...device,
          ...authHeaders(cookie),
          ...headers,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(fields)}\r\n--${boundary}--\r\n`,
      });
      return track(res);
    }

    function track<T extends { statusCode: number; json: () => unknown }>(
      res: T,
    ): T {
      if (res.statusCode === 201)
        createdEventIds.push((res.json() as EventAdminDetail).id);
      return res;
    }

    const create = (fields: object) =>
      send("POST", "/v1/admin/events", {
        title: "Два дня артроскопии",
        school: "Школа артроскопии",
        ...eventClassification("experts"),
        ...fields,
      });

    async function created(fields: object): Promise<EventAdminDetail> {
      const res = await create(fields);
      expect(res.statusCode, res.body).toBe(201);
      return res.json() as EventAdminDetail;
    }

    const inPerson = (fields: object = VLADIVOSTOK) =>
      created({ participationFormat: "offline", ...TWO_DAYS, ...fields });

    /** A save of the version the event has now (EARS-25). */
    async function patch(id: string, fields: object) {
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return send("PATCH", `/v1/admin/events/${id}`, fields, {
        "if-match": `W/"${rows[0]!.version}"`,
      });
    }

    async function saved(id: string, fields: object) {
      const res = await patch(id, fields);
      expect(res.statusCode, res.body).toBe(200);
      return time(id);
    }

    function copyOf(id: string, start: object) {
      return app
        .inject({
          method: "POST",
          url: `/v1/admin/events/${id}/copy`,
          headers: {
            ...device,
            ...authHeaders(cookie),
            "idempotency-key": randomUUID(),
          },
          payload: start,
        })
        .then(track);
    }

    /** What the event stores of its time. */
    async function time(id: string): Promise<[string, number]> {
      const { rows } = await pool.query<{
        starts_at: Date;
        duration_min: number;
      }>("SELECT starts_at, duration_min FROM events WHERE id = $1", [id]);
      return [rows[0]!.starts_at.toISOString(), rows[0]!.duration_min];
    }

    /** `field: reason` of each issue of a 400. */
    function refusals(res: { statusCode: number; json: () => unknown }) {
      expect(res.statusCode).toBe(400);
      const { issues } = res.json() as {
        issues: { path: string[]; params?: { reason?: string } }[];
      };
      return issues.map((i) => `${i.path.join(".")}: ${i.params?.reason}`);
    }

    beforeAll(async () => {
      const moduleRef = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(MAILER)
          .useValue(new FakeMailer())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      const password = "Aa1!ufficiently-long-pw";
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
      const session = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      cookie = session.sid;
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
    });

    afterAll(async () => {
      if (pool) await deleteUserFixture(pool, "email", email);
      await app?.close();
    });

    it("007 EARS-27: a local start and end in Владивосток are stored as the instant and the minutes, and the same save changes nothing", async () => {
      const event = await inPerson();
      const stored = ["2032-04-23T00:00:00.000Z", 1920];
      expect([event.startsAt, event.durationMin]).toEqual(stored);
      expect(await saved(event.id, TWO_DAYS)).toEqual(stored);
      // A field that has nothing to do with the time leaves it alone too.
      expect(await saved(event.id, { description: "Новое" })).toEqual(stored);
    });

    it("007 EARS-27: a save that does not touch the time keeps the seconds of the start and an end in the second of two repeated hours", async () => {
      // Berlin's clocks go back at 03:00 on 31 October 2032: 02:30 occurs twice.
      const event = await inPerson(BERLIN);
      await pool.query(
        "UPDATE events SET starts_at = '2032-10-30T08:00:20Z', duration_min = 1050 WHERE id = $1",
        [event.id],
      );
      expect(
        await saved(event.id, {
          ...BERLIN,
          startsAtLocal: "2032-10-30T10:00",
          endsAtLocal: "2032-10-31T02:30",
        }),
      ).toEqual(["2032-10-30T08:00:20.000Z", 1050]);
    });

    it("007 EARS-27: an end not later than the start, 14 days and a minute, and a time the clocks skip are refused at their fields with nothing written", async () => {
      const event = await inPerson(BERLIN);
      const before = await time(event.id);
      const start = "2032-04-23T10:00";
      for (const [startsAtLocal, endsAtLocal, refusal] of [
        [start, "2032-04-23T10:00", "endsAtLocal: order"],
        [start, "2032-04-22T18:00", "endsAtLocal: order"],
        [start, "2032-05-07T10:01", "endsAtLocal: tooLong"],
        // Berlin's clocks go forward at 02:00 on 28 March 2032.
        ["2032-03-28T02:30", "2032-03-28T12:00", "startsAtLocal: skipped"],
        ["2032-03-27T10:00", "2032-03-28T02:30", "endsAtLocal: skipped"],
      ] as const) {
        const typed = { startsAtLocal, endsAtLocal };
        expect(refusals(await patch(event.id, typed))).toEqual([refusal]);
        const title = `Отказ ${randomUUID()}`;
        expect(
          refusals(
            await create({
              participationFormat: "offline",
              title,
              ...BERLIN,
              ...typed,
            }),
          ),
        ).toEqual([refusal]);
        const { rowCount } = await pool.query(
          "SELECT 1 FROM events WHERE title = $1",
          [title],
        );
        expect(rowCount).toBe(0);
      }
      expect(await time(event.id)).toEqual(before);
      expect(
        await saved(event.id, { endsAtLocal: "2032-05-07T10:00" }),
      ).toEqual([before[0], 20_160]);
    });

    it("007 EARS-27: moving the start, or choosing a city in another zone, keeps the length through a change of the clocks", async () => {
      const event = await inPerson(BERLIN);
      expect(
        await saved(event.id, { startsAtLocal: "2032-10-30T10:00" }),
      ).toEqual(["2032-10-30T08:00:00.000Z", 1920]);
      expect(await saved(event.id, VLADIVOSTOK)).toEqual([
        "2032-10-30T00:00:00.000Z",
        1920,
      ]);
    });

    it("007 EARS-27: an event of 2880 minutes without a city is saved unchanged and takes a new end in МСК", async () => {
      const event = await inPerson();
      await pool.query(
        `UPDATE events SET venue_city = NULL, venue_time_zone = NULL,
                starts_at = '2032-04-23T07:00:00Z', duration_min = 2880
          WHERE id = $1`,
        [event.id],
      );
      const noCity = {
        settlementId: null,
        venueCity: null,
        venueTimeZone: null,
        startsAtLocal: "2032-04-23T10:00",
      };
      expect(
        await saved(event.id, { ...noCity, endsAtLocal: "2032-04-25T10:00" }),
      ).toEqual(["2032-04-23T07:00:00.000Z", 2880]);
      expect(
        await saved(event.id, { ...noCity, endsAtLocal: "2032-04-24T18:00" }),
      ).toEqual(["2032-04-23T07:00:00.000Z", 1920]);
    });

    it("007 EARS-27: online and hybrid take МСК and at most 24 hours, and refuse an end", async () => {
      for (const participationFormat of ["online", "hybrid"]) {
        const event = { participationFormat, startsAtMsk: "2032-04-23T10:00" };
        expect(
          refusals(await create({ ...event, durationMin: 25 * 60 })),
        ).toEqual([expect.stringMatching(/^durationMin: /u)]);
        expect(
          refusals(
            await create({
              ...event,
              durationMin: 60,
              endsAtLocal: "2032-04-23T11:00",
            }),
          ),
        ).toEqual(["endsAtLocal: format"]);
        const { id } = await created({ ...event, durationMin: 60 });
        expect(refusals(await patch(id, { durationMin: 25 * 60 }))).toEqual([
          "durationMin: tooLong",
        ]);
        expect(
          refusals(await patch(id, { endsAtLocal: "2032-04-23T12:00" })),
        ).toEqual(["endsAtLocal: format"]);
        expect(await saved(id, { durationMin: 24 * 60 })).toEqual([
          "2032-04-23T07:00:00.000Z",
          1440,
        ]);
      }
    });

    it("007 EARS-27: an event of 32 hours does not become online or hybrid, with the length in the request or without it", async () => {
      const event = await inPerson();
      const before = await time(event.id);
      for (const participationFormat of ["online", "hybrid"]) {
        for (const length of [{}, { durationMin: 1920 }]) {
          expect(
            refusals(await patch(event.id, { participationFormat, ...length })),
          ).toEqual(["durationMin: tooLong"]);
        }
      }
      expect(await time(event.id)).toEqual(before);
      expect((await patch(event.id, { durationMin: 60 })).statusCode).toBe(400);
      expect(
        await saved(event.id, {
          participationFormat: "online",
          durationMin: 90,
        }),
      ).toEqual(["2032-04-23T07:00:00.000Z", 90]);
    });

    it("007 EARS-22: a copy of an event over several days carries its length", async () => {
      const event = await inPerson();
      const copy = await copyOf(event.id, {
        startsAtLocal: "2032-05-14T10:00",
      });
      expect(copy.statusCode, copy.body).toBe(201);
      expect(await time((copy.json() as EventAdminDetail).id)).toEqual([
        "2032-05-14T00:00:00.000Z",
        1920,
      ]);
    });

    it("007 EARS-22: a copy of an online or hybrid event stored with more than 24 hours is refused with nothing written", async () => {
      for (const participationFormat of ["online", "hybrid"]) {
        const title = `Дольше суток ${randomUUID()}`;
        const { id } = await created({
          participationFormat,
          title,
          startsAtMsk: "2032-04-23T10:00",
          durationMin: 60,
        });
        await pool.query(
          "UPDATE events SET duration_min = 1500 WHERE id = $1",
          [id],
        );
        const copy = await copyOf(id, { startsAt: "2032-05-14T07:00:00Z" });
        expect(copy.statusCode, copy.body).toBe(400);
        expect(copy.body).toContain("durationMin");
        const { rowCount } = await pool.query(
          "SELECT 1 FROM events WHERE title = $1",
          [title],
        );
        expect(rowCount).toBe(1);
      }
    });

    it("014 EARS-24: an архивный эфир held in person keeps the start in МСК and the minutes on create and on edit", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/legacy-broadcasts",
        headers: {
          ...device,
          ...authHeaders(cookie),
          "idempotency-key": randomUUID(),
        },
        payload: {
          title: "Архивный эфир из зала",
          heldAtMsk: "2024-04-23T10:00",
          durationMin: 90,
          participationFormat: "offline",
          ...eventClassification("experts"),
          recording: {
            kind: "edited",
            provider: "youtube",
            embedRef: "dQw4w9WgXcQ",
          },
        },
      });
      expect(track(res).statusCode, res.body).toBe(201);
      const { id } = res.json() as EventAdminDetail;
      // A city, as a later edit may give it, does not change how it is typed.
      expect(
        await saved(id, {
          participationFormat: "offline",
          startsAtMsk: "2024-04-23T10:00",
          durationMin: 90,
          ...VLADIVOSTOK,
        }),
      ).toEqual(["2024-04-23T07:00:00.000Z", 90]);
      expect(
        await saved(id, { startsAtMsk: "2024-04-23T11:00", durationMin: 120 }),
      ).toEqual(["2024-04-23T08:00:00.000Z", 120]);
      expect(refusals(await patch(id, TWO_DAYS))).toEqual([
        "startsAtLocal: format",
      ]);
      // In person it may last several days, online it may not.
      expect(await saved(id, { durationMin: 1920 })).toEqual([
        "2024-04-23T08:00:00.000Z",
        1920,
      ]);
      expect(
        refusals(await patch(id, { participationFormat: "online" })),
      ).toEqual(["durationMin: tooLong"]);
      expect(await time(id)).toEqual(["2024-04-23T08:00:00.000Z", 1920]);
    });
  },
);
