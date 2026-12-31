import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type pg from "pg";
import { type EventAdminDetail, EventTimeZonesSchema } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { formatEventChangeStart } from "../../src/mailer/notice-emails.js";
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

// 007 EARS-26, EARS-28, EARS-14, EARS-22 (#2547) — the city and the zone of an
// in-person event through the real admin API: where the zone comes from, what is
// refused with nothing written, that the reference book never moves a stored
// event, and what a new zone does to the start, the audit row and the letter.
//
// The settlements are rows of this suite in two real regions of the zone table.
// Runs against dev-stand Postgres + the fake IdP session; skips when absent.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-26 / EARS-28 the city and the zone of an event (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let cookie: string;
    const fake = new FakeIdpClient();
    const mailer = new FakeMailer();
    const DOCTOR_ORIGIN = "https://doctor.ears26.test";
    const ACADEMY_ORIGIN = "https://academy.ears26.test";
    const savedOrigins = {
      doctor: process.env.DOCTOR_PUBLIC_ORIGIN,
      academy: process.env.ACADEMY_PUBLIC_ORIGIN,
    };
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];
    const settlementIds: string[] = [];
    const regionIds: string[] = [];
    let vladivostok = "";
    let yakutsk = "";

    /** 10:00 on 23 April 2032, on whichever wall. */
    const TEN = "2032-04-23T10:00";
    const TEN_IN_MOSCOW = "2032-04-23T07:00:00.000Z";
    const TEN_IN_VLADIVOSTOK = "2032-04-23T00:00:00.000Z";
    const MOSCOW = { venueCity: "Москва", venueTimeZone: "Europe/Moscow" };

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    /** A `platform_admin` session; returns the cookie and the actor's `sub`. */
    async function adminSession(): Promise<{ cookie: string; sub: string }> {
      const email = uniqueEmail("admin");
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
      const sub = rows[0]!.zitadel_sub;
      await fake.grantProjectRole(sub, "platform_admin");
      const admin = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      return { cookie: admin.sid, sub };
    }

    function multipartBody(fields: Record<string, string>): {
      body: Buffer;
      contentType: string;
    } {
      const boundary = `----ds4429${Math.random().toString(16).slice(2)}`;
      const chunks: Buffer[] = [];
      for (const [k, v] of Object.entries(fields)) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
          ),
        );
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`));
      return {
        body: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
      };
    }

    /** The end of an event of 90 minutes, or the 90 minutes themselves (EARS-27). */
    function lengthOf(startsAtLocal: string | undefined) {
      if (!startsAtLocal) return { durationMin: 90 };
      const end = new Date(Date.parse(`${startsAtLocal}Z`) + 90 * 60_000);
      return { endsAtLocal: end.toISOString().slice(0, 16) };
    }

    async function create(fields: { startsAtLocal?: string | undefined }) {
      const mp = multipartBody({
        payload: JSON.stringify({
          title: "Шов мениска",
          school: "Школа артроскопии",
          ...eventClassification("experts"),
          ...lengthOf(fields.startsAtLocal),
          ...fields,
        }),
      });
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/events",
        headers: {
          ...device,
          ...authHeaders(cookie),
          "content-type": mp.contentType,
        },
        payload: mp.body,
      });
      if (res.statusCode === 201) {
        createdEventIds.push((res.json() as EventAdminDetail).id);
      }
      return res;
    }

    /** An in-person event at {@link TEN} of its city, in `state`. */
    async function inPerson(
      city: object,
      state: "draft" | "published" = "draft",
    ): Promise<EventAdminDetail> {
      const res = await create({
        participationFormat: "offline",
        startsAtLocal: TEN,
        ...city,
      });
      expect(res.statusCode, res.body).toBe(201);
      const event = res.json() as EventAdminDetail;
      await pool.query("UPDATE events SET state = $2 WHERE id = $1", [
        event.id,
        state,
      ]);
      return event;
    }

    /** An in-person event of before the city was stored. */
    async function withoutCity(state: "draft" | "published" = "published") {
      const event = await inPerson(MOSCOW, state);
      await pool.query(
        "UPDATE events SET venue_city = NULL, venue_time_zone = NULL WHERE id = $1",
        [event.id],
      );
      return event;
    }

    /** The event's current `If-Match` (007 EARS-25). */
    async function ifMatch(id: string): Promise<Record<string, string>> {
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return { "if-match": `W/"${rows[0]?.version ?? 1}"` };
    }

    async function patch(cookie: string, id: string, fields: object) {
      const mp = multipartBody({ payload: JSON.stringify(fields) });
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          ...(await ifMatch(id)),
          "content-type": mp.contentType,
        },
        payload: mp.body,
      });
    }

    /** `field: reason` of each issue of a 400. */
    function refusals(res: { statusCode: number; json: () => unknown }) {
      expect(res.statusCode).toBe(400);
      const { issues } = res.json() as {
        issues: { path: string[]; params?: { reason?: string } }[];
      };
      return issues.map((i) => `${i.path.join(".")}: ${i.params?.reason}`);
    }

    async function storedCity(id: string) {
      const { rows } = await pool.query<{
        settlement_id: string | null;
        venue_city: string | null;
        venue_time_zone: string | null;
      }>(
        "SELECT settlement_id, venue_city, venue_time_zone FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    async function storedStart(id: string): Promise<string> {
      const { rows } = await pool.query<{ starts_at: Date }>(
        "SELECT starts_at FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!.starts_at.toISOString();
    }

    async function auditRows(
      type: "event.rescheduled" | "event.date_corrected",
      id: string,
    ) {
      const { rows } = await pool.query<{
        subject_id: string | null;
        metadata: Record<string, unknown>;
      }>(
        `SELECT subject_id, metadata FROM audit_ledger
           WHERE event_type = $1 AND metadata->>'aggregateId' = $2`,
        [type, id],
      );
      return rows;
    }

    /** A registered account holding a registration on `eventId`. */
    async function registrant(
      eventId: string,
      status: "active" | "retired" = "active",
    ): Promise<{ email: string; registrationId: string }> {
      const email = uniqueEmail("registrant");
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO registrations (user_id, event_id, record_status, deleted_at)
           SELECT id, $2, $3::record_status,
                  CASE WHEN $3 = 'retired' THEN now() END
             FROM users WHERE email = $1
         RETURNING id`,
        [email, eventId, status],
      );
      return { email, registrationId: rows[0]!.id };
    }

    /** The reschedule letters the fake mailer accepted for one event page. */
    function lettersFor(slug: string) {
      return mailer.eventRescheduledNotices.filter((n) =>
        n.eventUrl.endsWith(`/${encodeURIComponent(slug)}`),
      );
    }

    /** Let any fire-and-forget send settle before asserting an absence. */
    async function settle(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    beforeAll(async () => {
      process.env.DOCTOR_PUBLIC_ORIGIN = DOCTOR_ORIGIN;
      process.env.ACADEMY_PUBLIC_ORIGIN = ACADEMY_ORIGIN;
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(MAILER)
          .useValue(mailer)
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
      const settlement = async (
        title: string,
        region: string,
        regionFiasId: string,
      ) => {
        const added = await pool.query<{ id: string }>(
          "INSERT INTO regions (fias_id, title) VALUES ($1, $2) ON CONFLICT (fias_id) DO NOTHING RETURNING id",
          [regionFiasId, region],
        );
        regionIds.push(...added.rows.map((row) => row.id));
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO settlements (fias_id, title, kind, region_id)
             SELECT $1, $2, 'г', id FROM regions WHERE fias_id = $3
           RETURNING id`,
          [randomUUID(), title, regionFiasId],
        );
        settlementIds.push(rows[0]!.id);
        return rows[0]!.id;
      };
      vladivostok = await settlement(
        "Владивосток",
        "Приморский край",
        "43909681-d6e1-432d-b61f-ddac393cb5da",
      );
      yakutsk = await settlement(
        "Якутск",
        "Республика Саха (Якутия)",
        "c225d3db-1db6-4063-ace0-b3fe9ea3805f",
      );
    });

    beforeEach(async () => {
      ({ cookie } = await adminSession());
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
    });

    afterAll(async () => {
      await pool?.query("DELETE FROM settlements WHERE id = ANY($1::uuid[])", [
        settlementIds,
      ]);
      await pool?.query("DELETE FROM regions WHERE id = ANY($1::uuid[])", [
        regionIds,
      ]);
      await app?.close();
      for (const [key, value] of [
        ["DOCTOR_PUBLIC_ORIGIN", savedOrigins.doctor],
        ["ACADEMY_PUBLIC_ORIGIN", savedOrigins.academy],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it("007 EARS-26: a settlement gives the event its name and zone, and the start is the local time of the city", async () => {
      const event = await inPerson({
        settlementId: vladivostok,
        venueCity: "Не из книги",
      });
      expect(event).toMatchObject({
        startsAt: TEN_IN_VLADIVOSTOK,
        venueCity: "Владивосток",
        venueTimeZone: "Asia/Vladivostok",
        settlement: {
          id: vladivostok,
          region: "Приморский край",
          zones: ["Asia/Vladivostok"],
        },
      });
    });

    it("007 EARS-26: a city abroad takes the chosen zone and stores no settlement", async () => {
      const event = await inPerson({
        venueCity: "Берлин",
        venueTimeZone: "Europe/Berlin",
      });
      expect(event).toMatchObject({
        startsAt: "2032-04-23T08:00:00.000Z",
        venueCity: "Берлин",
        venueTimeZone: "Europe/Berlin",
        settlement: null,
      });
    });

    it("007 EARS-26: a settlement of Yakutia takes the main zone or one of its three; a zone outside is refused with nothing written", async () => {
      const event = await inPerson({ settlementId: yakutsk });
      expect(event.venueTimeZone).toBe("Asia/Yakutsk");
      expect(event.settlement!.zones).toEqual([
        "Asia/Yakutsk",
        "Asia/Vladivostok",
        "Asia/Srednekolymsk",
      ]);
      const other = await patch(cookie, event.id, {
        settlementId: yakutsk,
        venueTimeZone: "Asia/Srednekolymsk",
      });
      expect(other.statusCode).toBe(200);
      const outside = await patch(cookie, event.id, {
        settlementId: yakutsk,
        venueTimeZone: "Europe/Moscow",
      });
      expect(refusals(outside)).toEqual(["venueTimeZone: region"]);
      expect((await storedCity(event.id)).venue_time_zone).toBe(
        "Asia/Srednekolymsk",
      );
    });

    it("007 EARS-26: a new in-person event with an incomplete city is refused at the field with nothing written", async () => {
      const title = `Без города ${randomUUID()}`;
      const attempt = async (fields: object) =>
        refusals(
          await create({
            title,
            participationFormat: "offline",
            startsAtLocal: TEN,
            ...fields,
          }),
        );
      expect(await attempt({})).toEqual(["venueCity: required"]);
      expect(await attempt({ venueCity: "Берлин" })).toEqual([
        "venueTimeZone: required",
      ]);
      for (const zone of ["Mars/Olympus", "+05:00"]) {
        expect(
          await attempt({ venueCity: "Берлин", venueTimeZone: zone }),
        ).toEqual(["venueTimeZone: unknown"]);
      }
      expect(await attempt({ settlementId: randomUUID() })).toEqual([
        "settlementId: unknown",
      ]);
      expect(
        await attempt({
          ...MOSCOW,
          startsAtMsk: TEN,
          startsAtLocal: undefined,
        }),
      ).toEqual([
        "startsAtLocal: required",
        "endsAtLocal: required",
        "startsAtMsk: format",
        "durationMin: format",
      ]);
      const { rows } = await pool.query(
        "SELECT 1 FROM events WHERE title = $1",
        [title],
      );
      expect(rows).toHaveLength(0);
    });

    it("007 EARS-26: a switch to in person without a city, and the removal of a city, are refused", async () => {
      const online = await create({
        participationFormat: "online",
        startsAtMsk: TEN,
      });
      expect(online.statusCode).toBe(201);
      const { id } = online.json() as EventAdminDetail;
      expect(
        refusals(await patch(cookie, id, { participationFormat: "offline" })),
      ).toEqual(["venueCity: required"]);

      const event = await inPerson(MOSCOW);
      expect(
        refusals(
          await patch(cookie, event.id, {
            settlementId: null,
            venueCity: null,
            venueTimeZone: null,
          }),
        ),
      ).toEqual(["venueCity: required"]);
      expect((await storedCity(event.id)).venue_city).toBe("Москва");
    });

    it("007 EARS-26: an event stored without a city saves, moves and copies in МСК", async () => {
      const event = await withoutCity();
      const saved = await patch(cookie, event.id, {
        description: "Новое описание",
        settlementId: null,
        venueCity: null,
        venueTimeZone: null,
        startsAtLocal: TEN,
      });
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json()).toMatchObject({
        startsAt: TEN_IN_MOSCOW,
        venueCity: null,
      });
      const moved = await patch(cookie, event.id, {
        startsAtLocal: "2032-04-24T12:00",
      });
      expect((moved.json() as EventAdminDetail).startsAt).toBe(
        "2032-04-24T09:00:00.000Z",
      );
      const copy = await copyOf(event.id, { startsAtLocal: TEN });
      expect(copy.statusCode).toBe(201);
      expect(copy.json()).toMatchObject({
        startsAt: TEN_IN_MOSCOW,
        venueCity: null,
        venueTimeZone: null,
      });
    });

    it("007 EARS-26: a renamed or retired settlement does not move a stored event, and cannot be chosen anew", async () => {
      const event = await inPerson({ settlementId: vladivostok }, "published");
      const before = await storedCity(event.id);
      await pool.query(
        "UPDATE settlements SET title = 'Новое имя', retired_at = now() WHERE id = $1",
        [vladivostok],
      );
      try {
        const res = await patch(cookie, event.id, {
          settlementId: vladivostok,
          startsAtLocal: TEN,
          description: "Правка после обновления книги",
        });
        expect(res.statusCode, res.body).toBe(200);
        expect(await storedCity(event.id)).toEqual(before);
        expect(await storedStart(event.id)).toBe(TEN_IN_VLADIVOSTOK);
        expect(
          refusals(
            await create({
              participationFormat: "offline",
              startsAtLocal: TEN,
              settlementId: vladivostok,
            }),
          ),
        ).toEqual(["settlementId: retired"]);
      } finally {
        await pool.query(
          "UPDATE settlements SET title = 'Владивосток', retired_at = NULL WHERE id = $1",
          [vladivostok],
        );
      }
    });

    it("007 EARS-26: an online event stores no city; a hybrid one may, and its start stays in МСК", async () => {
      expect(
        refusals(
          await create({
            participationFormat: "online",
            startsAtMsk: TEN,
            ...MOSCOW,
          }),
        ),
      ).toEqual(["venueCity: format"]);
      const hybrid = await create({
        participationFormat: "hybrid",
        startsAtMsk: TEN,
        settlementId: vladivostok,
      });
      expect(hybrid.json()).toMatchObject({
        startsAt: TEN_IN_MOSCOW,
        venueCity: "Владивосток",
      });
      const { id } = hybrid.json() as EventAdminDetail;
      const online = await patch(cookie, id, { participationFormat: "online" });
      expect(online.statusCode).toBe(200);
      expect(await storedCity(id)).toEqual({
        settlement_id: null,
        venue_city: null,
        venue_time_zone: null,
      });
    });

    it("007 EARS-26: the server answers the list of zones", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/v1/admin/events/time-zones",
        headers: { ...device, ...authHeaders(cookie) },
      });
      expect(res.statusCode).toBe(200);
      expect(EventTimeZonesSchema.parse(res.json()).items).toEqual(
        expect.arrayContaining([
          {
            timeZone: "Asia/Vladivostok",
            place: "Владивосток",
            searchWords: expect.arrayContaining(["Россия", "Хабаровск"]),
          },
          {
            timeZone: "Asia/Dubai",
            place: "ОАЭ",
            searchWords: expect.arrayContaining(["ОАЭ", "Дубай"]),
          },
        ]),
      );
    });

    it("007 EARS-14: the list shows the city, and the period takes the date the list shows", async () => {
      // 08:00 on 23 April in Владивосток is 01:00 on the 23rd in Moscow; 05:00
      // there is still the 22nd in Moscow.
      const title = `Период ${randomUUID()}`;
      const event = await inPerson({
        title,
        settlementId: vladivostok,
        startsAtLocal: "2032-04-23T05:00",
      });
      const of = async (day: string) => {
        const res = await app.inject({
          method: "GET",
          url: `/v1/admin/events?q=${encodeURIComponent(title)}&startsFrom=${day}&startsTo=${day}`,
          headers: { ...device, ...authHeaders(cookie) },
        });
        expect(res.statusCode).toBe(200);
        return (res.json() as { data: EventAdminDetail[] }).data;
      };
      expect(await of("2032-04-22")).toEqual([]);
      expect(await of("2032-04-23")).toMatchObject([
        {
          id: event.id,
          venueCity: "Владивосток",
          venueTimeZone: "Asia/Vladivostok",
        },
      ]);
    });

    async function copyOf(id: string, body: object) {
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/copy`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "idempotency-key": randomUUID(),
        },
        payload: body,
      });
      if (res.statusCode === 201) {
        createdEventIds.push((res.json() as EventAdminDetail).id);
      }
      return res;
    }

    it("007 EARS-22: a copy carries the settlement, the city and the zone, and its start is typed in that zone", async () => {
      const event = await inPerson({ settlementId: vladivostok });
      const copy = await copyOf(event.id, {
        startsAtLocal: "2032-05-10T11:30",
      });
      expect(copy.statusCode, copy.body).toBe(201);
      const { id, startsAt } = copy.json() as EventAdminDetail;
      expect(startsAt).toBe("2032-05-10T01:30:00.000Z");
      expect(await storedCity(id)).toEqual(await storedCity(event.id));
      expect(
        refusals(await copyOf(event.id, { startsAt: TEN_IN_MOSCOW })),
      ).toEqual(["startsAtLocal: format"]);
      const online = await patch(cookie, event.id, {
        participationFormat: "online",
      });
      expect(online.statusCode).toBe(200);
      expect(refusals(await copyOf(event.id, { startsAtLocal: TEN }))).toEqual([
        "startsAt: format",
      ]);
    });

    it("007 EARS-28: a city in another zone keeps the hours, moves the instant, writes one row and sends one letter with two zones", async () => {
      const event = await inPerson(MOSCOW, "published");
      const a = await registrant(event.id);
      const b = await registrant(event.id);
      // The form names the start it shows; the same request without it gives
      // the same answer (below).
      const res = await patch(cookie, event.id, {
        settlementId: vladivostok,
        startsAtLocal: TEN,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(await storedStart(event.id)).toBe(TEN_IN_VLADIVOSTOK);
      const rows = await auditRows("event.rescheduled", event.id);
      expect(rows.map((row) => row.metadata)).toEqual([
        {
          aggregateId: event.id,
          from: TEN_IN_MOSCOW,
          to: TEN_IN_VLADIVOSTOK,
          fromZone: "Europe/Moscow",
          toZone: "Asia/Vladivostok",
        },
      ]);
      await expect.poll(() => lettersFor(event.slug).length).toBe(2);
      await settle();
      const letters = lettersFor(event.slug);
      expect(letters.map((letter) => letter.to).sort()).toEqual(
        [a.email, b.email].sort(),
      );
      expect(letters.map(formatEventChangeStartOf)).toEqual(
        letters.map(() => [
          "23 апреля 2032, пятница, 10:00 МСК",
          "23 апреля 2032, пятница, 10:00 МСК+7",
        ]),
      );
      expect(
        letters.map((letter) => [
          letter.previousStart.venueCity,
          letter.start.venueCity,
        ]),
      ).toEqual(letters.map(() => ["Москва", "Владивосток"]));
    });

    function formatEventChangeStartOf(
      letter: (typeof mailer.eventRescheduledNotices)[number],
    ) {
      return [
        formatEventChangeStart(letter.previousStart),
        formatEventChangeStart(letter.start),
      ];
    }

    it("007 EARS-28: the rule does not depend on the form — a new city with no start in the request moves the instant too", async () => {
      const event = await inPerson(MOSCOW, "draft");
      const res = await patch(cookie, event.id, { settlementId: vladivostok });
      expect(res.statusCode).toBe(200);
      expect(await storedStart(event.id)).toBe(TEN_IN_VLADIVOSTOK);
    });

    it.each([
      [
        "a city of the same zone",
        { venueCity: "Казань", venueTimeZone: "Europe/Moscow" },
      ],
      [
        "a city with the hours corrected to the same moment",
        {
          venueCity: "Самара",
          venueTimeZone: "Europe/Samara",
          startsAtLocal: "2032-04-23T11:00",
        },
      ],
      ["another end on the next day", { endsAtLocal: "2032-04-24T10:00" }],
    ])(
      "007 EARS-28: %s keeps the instant, writes no row and sends nothing",
      async (_name, fields) => {
        const event = await withoutCity();
        await registrant(event.id);
        const res = await patch(cookie, event.id, {
          startsAtLocal: TEN,
          ...fields,
        });
        expect(res.statusCode, res.body).toBe(200);
        expect(await storedStart(event.id)).toBe(TEN_IN_MOSCOW);
        expect(await auditRows("event.rescheduled", event.id)).toEqual([]);
        await settle();
        expect(lettersFor(event.slug)).toEqual([]);
      },
    );

    it("007 EARS-28: a switch between in person and online keeps the hours; another city of a hybrid event moves nothing", async () => {
      const event = await inPerson({ settlementId: vladivostok });
      const online = await patch(cookie, event.id, {
        participationFormat: "online",
      });
      expect(online.statusCode).toBe(200);
      expect(await storedStart(event.id)).toBe(TEN_IN_MOSCOW);
      const hybrid = await patch(cookie, event.id, {
        participationFormat: "hybrid",
        settlementId: vladivostok,
      });
      expect(hybrid.statusCode).toBe(200);
      expect(await storedStart(event.id)).toBe(TEN_IN_MOSCOW);
    });

    it("007 EARS-28: a start the clocks of the city skip is refused at the field", async () => {
      // Berlin's clocks go forward at 02:00 on 28 March 2032.
      expect(
        refusals(
          await create({
            participationFormat: "offline",
            venueCity: "Берлин",
            venueTimeZone: "Europe/Berlin",
            startsAtLocal: "2032-03-28T02:30",
          }),
        ),
      ).toEqual(["startsAtLocal: skipped"]);
    });
  },
);
