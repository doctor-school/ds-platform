import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  CongressAttendanceResponseSchema,
  CongressDeskRegistrationResponseSchema,
  CongressParticipantCardSchema,
  CongressRosterListSchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { establishAdminSession } from "../setup/admin-session.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

/**
 * 044 EARS-34 / EARS-38 — V-25: the registrar marks attendance per congress
 * day, `PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day`,
 * and filters the roster by it.
 *
 * Driven through the REAL route on the REAL module. The assertions read the
 * `registration_attendance` row the route wrote and the 010 ledger rows the
 * capture trigger appended for it — the table has no author/time columns, so
 * the ledger is the ONLY answer to «who marked it, and when».
 *
 * The configured days are the runner's `CONGRESS_SIGNUP_EVENT_DAYS`
 * (`2027-04-23,2027-04-24`, `test/setup/test-env.ts`), pinned here too so the
 * suite does not depend on the order files run in.
 *
 * Runs against the dev-stand Postgres + the fake IdP; skips when DATABASE_URL or
 * IDP_ISSUER is absent so the shared CI unit job stays green.
 */

const DAY_1 = "2027-04-23";
const DAY_2 = "2027-04-24";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "044 EARS-34 — attendance per congress day (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const mailer = new FakeMailer();
    const fake = new FakeIdpClient(mailer);
    const eventA = randomUUID();
    const eventB = randomUUID();
    const slugA = `congress-att-a-${eventA.slice(0, 8)}`;
    const slugB = `congress-att-b-${eventB.slice(0, 8)}`;
    /** Ordinary events: one runs over Moscow midnight, one ends exactly at it. */
    const eventNight = randomUUID();
    const eventMidnight = randomUUID();
    const slugNight = `att-night-${eventNight.slice(0, 8)}`;
    const slugMidnight = `att-midnight-${eventMidnight.slice(0, 8)}`;
    /** An ordinary two-day event that is moved after its marks were made. */
    const eventMoved = randomUUID();
    const slugMoved = `att-moved-${eventMoved.slice(0, 8)}`;
    const createdEmails: string[] = [];
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    let daysBefore: string | undefined;
    let registrarA: { headers: Record<string, string>; sub: string };
    let registrarB: { headers: Record<string, string>; sub: string };
    let admin: { headers: Record<string, string>; sub: string };
    /** Two registrations of event A and one of event B, entered at the desk. */
    let ivanova: string;
    let petrov: string;
    let otherEvent: string;

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    async function adminPrincipal(
      prefix: string,
      role: "platform_admin" | "event-registrar",
      boundTo?: string,
    ): Promise<{ headers: Record<string, string>; sub: string }> {
      const email = uniqueEmail(prefix);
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
      await fake.grantProjectRole(sub, role);
      if (boundTo) {
        await pool.query(
          `INSERT INTO event_role_grants (user_id, role, event_id)
           SELECT id, 'event-registrar', $2 FROM users WHERE zitadel_sub = $1`,
          [sub, boundTo],
        );
      }
      const session = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      return { headers: session.headers, sub };
    }

    async function deskEntry(
      headers: Record<string, string>,
      event: string,
      surname: string,
    ): Promise<string> {
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${event}/registrations`,
        headers,
        payload: {
          surname,
          firstName: "Анна",
          email: uniqueEmail("att-participant"),
          specialtyId: randomUUID(),
          workplace: "ГКБ №1",
          city: "Москва",
          region: "Москва",
          contactPhone: "+7 (900) 765-43-21",
          paperConsent: true,
        },
      });
      expect(res.statusCode, res.body).toBe(200);
      return CongressDeskRegistrationResponseSchema.parse(res.json())
        .registrationId;
    }

    async function mark(
      headers: Record<string, string>,
      event: string,
      registrationId: string,
      day: string,
      present: unknown,
    ) {
      return app.inject({
        method: "PUT",
        url: `/v1/admin/events/${event}/registrations/${registrationId}/attendance/${day}`,
        headers,
        payload: { present },
      });
    }

    async function attendanceRows(registrationId: string) {
      const { rows } = await pool.query<{ day: string; present: boolean }>(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, present
           FROM registration_attendance
          WHERE registration_id = $1 ORDER BY day`,
        [registrationId],
      );
      return rows;
    }

    async function ledgerRows(registrationId: string) {
      const { rows } = await pool.query<{
        event_type: string;
        subject_id: string | null;
        source: string;
        day: string;
      }>(
        `SELECT event_type, subject_id, metadata ->> 'source' AS source,
                metadata -> 'pk' ->> 'day' AS day
           FROM audit_ledger
          WHERE metadata ->> 'table' = 'registration_attendance'
            AND metadata -> 'pk' ->> 'registration_id' = $1
          ORDER BY created_at`,
        [registrationId],
      );
      return rows;
    }

    async function roster(
      headers: Record<string, string>,
      query: string,
      event: string = slugA,
    ) {
      return app.inject({
        method: "GET",
        url: `/v1/admin/events/${event}/roster?${query}`,
        headers,
      });
    }

    async function insertEvent(
      id: string,
      slug: string,
      title: string,
      startsAt = "2027-04-23T09:00:00.000Z",
      durationMin = 480,
    ) {
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, partner_ref, program_pdf_ref, state, venue,
            participation_format, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, 'Москва, тестовая площадка','offline', ${eventClassificationSql()})`,
        [
          id,
          slug,
          title,
          "Конгресс",
          startsAt,
          durationMin,
          "Ежегодный конгресс.",
          ["cardiology"],
          "sponsor:congress",
          null,
          "published",
        ],
      );
    }

    beforeAll(async () => {
      daysBefore = process.env.CONGRESS_SIGNUP_EVENT_DAYS;
      process.env.CONGRESS_SIGNUP_EVENT_DAYS = `${DAY_1},${DAY_2}`;
      // The desk entries below run the congress intake use-case, which reads
      // the whole configuration; the days are what this suite is about.
      process.env.CONGRESS_SIGNUP_EVENT_ID = eventA;
      process.env.CONGRESS_SIGNUP_CONSENT_VERSION = `2026-10-01.sha256-${"d".repeat(64)}`;

      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .overrideProvider(MAILER)
        .useValue(mailer)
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
      await insertEvent(eventA, slugA, "Конгресс А");
      await insertEvent(eventB, slugB, "Конгресс Б");
      // 23:00 to 01:00 and 21:00 to 00:00, Moscow time.
      await insertEvent(
        eventNight,
        slugNight,
        "Ночной эфир",
        "2027-05-10T20:00:00.000Z",
        120,
      );
      await insertEvent(
        eventMidnight,
        slugMidnight,
        "Вечерний семинар",
        "2027-05-12T18:00:00.000Z",
        180,
      );
      await insertEvent(
        eventMoved,
        slugMoved,
        "Перенесённый семинар",
        "2027-06-01T09:00:00.000Z",
        1440,
      );

      registrarA = await adminPrincipal(
        "att-registrar-a",
        "event-registrar",
        eventA,
      );
      registrarB = await adminPrincipal(
        "att-registrar-b",
        "event-registrar",
        eventB,
      );
      admin = await adminPrincipal("att-admin", "platform_admin");

      ivanova = await deskEntry(registrarA.headers, slugA, "Иванова");
      petrov = await deskEntry(registrarA.headers, slugA, "Петров");
      otherEvent = await deskEntry(registrarB.headers, slugB, "Сидоров");
    });

    afterAll(async () => {
      if (pool) {
        for (const email of createdEmails.splice(0))
          await deleteUserFixture(pool, "email", email);
        await deleteEventFixture(pool, eventA);
        await deleteEventFixture(pool, eventB);
        await deleteEventFixture(pool, eventNight);
        await deleteEventFixture(pool, eventMidnight);
        await deleteEventFixture(pool, eventMoved);
      }
      if (app) await app.close();
      if (daysBefore === undefined)
        delete process.env.CONGRESS_SIGNUP_EVENT_DAYS;
      else process.env.CONGRESS_SIGNUP_EVENT_DAYS = daysBefore;
    });

    it("044 EARS-34.1: a registrar bound to the event marks 23 April — the row is present, 24 April is untouched, and the ledger names the registrar with source admin-ui", async () => {
      const res = await mark(registrarA.headers, slugA, ivanova, DAY_1, true);

      expect(res.statusCode, res.body).toBe(200);
      expect(CongressAttendanceResponseSchema.parse(res.json())).toEqual({
        registrationId: ivanova,
        day: DAY_1,
        present: true,
      });
      expect(await attendanceRows(ivanova)).toEqual([
        { day: DAY_1, present: true },
      ]);
      expect(await ledgerRows(ivanova)).toEqual([
        {
          event_type: "data.registration_attendance.insert",
          subject_id: registrarA.sub,
          source: "admin-ui",
          day: DAY_1,
        },
      ]);
    });

    it("044 EARS-34.2: the registrar clears 23 April — the row reads present=false and a second ledger row records the change", async () => {
      const res = await mark(registrarA.headers, slugA, ivanova, DAY_1, false);

      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({
        registrationId: ivanova,
        day: DAY_1,
        present: false,
      });
      expect(await attendanceRows(ivanova)).toEqual([
        { day: DAY_1, present: false },
      ]);
      const ledger = await ledgerRows(ivanova);
      expect(ledger).toHaveLength(2);
      expect(ledger[1]).toEqual({
        event_type: "data.registration_attendance.update",
        subject_id: registrarA.sub,
        source: "admin-ui",
        day: DAY_1,
      });
    });

    it("044 EARS-34.3: writing the value a day already holds answers 200 and appends NO ledger row", async () => {
      const before = await ledgerRows(ivanova);

      const cleared = await mark(
        registrarA.headers,
        slugA,
        ivanova,
        DAY_1,
        false,
      );
      expect(cleared.statusCode, cleared.body).toBe(200);
      // A never-marked day cleared is a no-op too: no row, no ledger entry.
      const neverMarked = await mark(
        registrarA.headers,
        slugA,
        ivanova,
        DAY_2,
        false,
      );
      expect(neverMarked.statusCode, neverMarked.body).toBe(200);
      expect(neverMarked.json()).toEqual({
        registrationId: ivanova,
        day: DAY_2,
        present: false,
      });

      expect(await ledgerRows(ivanova)).toEqual(before);
      expect(await attendanceRows(ivanova)).toEqual([
        { day: DAY_1, present: false },
      ]);

      // Marked twice: the second write changes nothing and records nothing.
      await mark(registrarA.headers, slugA, ivanova, DAY_2, true);
      const afterMark = await ledgerRows(ivanova);
      const again = await mark(registrarA.headers, slugA, ivanova, DAY_2, true);
      expect(again.statusCode, again.body).toBe(200);
      expect(await ledgerRows(ivanova)).toEqual(afterMark);
      expect(afterMark).toHaveLength(before.length + 1);
    });

    it("044 EARS-34.4: a day outside the configured congress days is refused with 422 CONGRESS_DAY_UNKNOWN, a non-date with 400, and nothing is written", async () => {
      const before = await attendanceRows(petrov);

      const offCalendar = await mark(
        registrarA.headers,
        slugA,
        petrov,
        "2027-05-01",
        true,
      );
      expect(offCalendar.statusCode, offCalendar.body).toBe(422);
      expect(offCalendar.json()).toMatchObject({
        code: "CONGRESS_DAY_UNKNOWN",
      });

      const notADate = await mark(
        registrarA.headers,
        slugA,
        petrov,
        "23-04-2027",
        true,
      );
      expect(notADate.statusCode, notADate.body).toBe(400);

      const badBody = await mark(
        registrarA.headers,
        slugA,
        petrov,
        DAY_1,
        "yes",
      );
      expect(badBody.statusCode, badBody.body).toBe(400);

      expect(await attendanceRows(petrov)).toEqual(before);
    });

    it("044 EARS-34.5: a registration of another event addressed through this event's URL is a 404, and nothing is written", async () => {
      const res = await mark(
        registrarA.headers,
        slugA,
        otherEvent,
        DAY_1,
        true,
      );
      expect(res.statusCode, res.body).toBe(404);

      const unknown = await mark(
        registrarA.headers,
        slugA,
        randomUUID(),
        DAY_1,
        true,
      );
      expect(unknown.statusCode, unknown.body).toBe(404);

      expect(await attendanceRows(otherEvent)).toEqual([]);
    });

    it("044 EARS-38: a registrar bound to event B is refused event A's attendance (403); the platform administrator marks any event (200)", async () => {
      const refused = await mark(
        registrarB.headers,
        slugA,
        petrov,
        DAY_1,
        true,
      );
      expect(refused.statusCode, refused.body).toBe(403);
      expect(await attendanceRows(petrov)).toEqual([]);

      const byAdmin = await mark(admin.headers, eventA, petrov, DAY_2, true);
      expect(byAdmin.statusCode, byAdmin.body).toBe(200);
      expect(await attendanceRows(petrov)).toEqual([
        { day: DAY_2, present: true },
      ]);
      expect((await ledgerRows(petrov)).at(-1)).toMatchObject({
        subject_id: admin.sub,
        source: "admin-ui",
      });
    });

    it("044 EARS-34.6: the roster filter attendanceDay + present answers marked / unmarked for that day and composes with q", async () => {
      // State now: Иванова — 23 cleared, 24 present; Петров — 24 present.
      await mark(registrarA.headers, slugA, petrov, DAY_1, true);

      const markedDay1 = await roster(
        registrarA.headers,
        `attendanceDay=${DAY_1}&present=marked`,
      );
      expect(markedDay1.statusCode, markedDay1.body).toBe(200);
      const m1 = CongressRosterListSchema.parse(markedDay1.json());
      expect(m1.items.map((r) => r.registrationId)).toEqual([petrov]);
      expect(m1.total).toBe(1);

      const unmarkedDay1 = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_1}&present=unmarked`,
          )
        ).json(),
      );
      expect(unmarkedDay1.items.map((r) => r.registrationId)).toEqual([
        ivanova,
      ]);

      const markedDay2 = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_2}&present=marked`,
          )
        ).json(),
      );
      expect(markedDay2.items.map((r) => r.registrationId).sort()).toEqual(
        [ivanova, petrov].sort(),
      );

      const composed = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_2}&present=marked&q=${encodeURIComponent("Петров")}`,
          )
        ).json(),
      );
      expect(composed.items.map((r) => r.registrationId)).toEqual([petrov]);
      expect(composed.total).toBe(1);
    });

    it("044 EARS-34.7: present without attendanceDay is a 400; an attendanceDay outside the congress days is a 422", async () => {
      const noDay = await roster(registrarA.headers, "present=marked");
      expect(noDay.statusCode, noDay.body).toBe(400);

      const unknownDay = await roster(
        registrarA.headers,
        "attendanceDay=2027-05-01&present=marked",
      );
      expect(unknownDay.statusCode, unknownDay.body).toBe(422);
      expect(unknownDay.json()).toMatchObject({ code: "CONGRESS_DAY_UNKNOWN" });
    });

    it("044 EARS-34.8: every roster row carries its attendance for each configured day (a missing row reads present=false) and the page carries congressDays", async () => {
      const res = await roster(registrarA.headers, "");
      expect(res.statusCode, res.body).toBe(200);
      const page = CongressRosterListSchema.parse(res.json());

      expect(page.congressDays).toEqual([DAY_1, DAY_2]);
      const byId = new Map(page.items.map((r) => [r.registrationId, r]));
      expect(byId.get(ivanova)?.attendance).toEqual([
        { day: DAY_1, present: false },
        { day: DAY_2, present: true },
      ]);
      expect(byId.get(petrov)?.attendance).toEqual([
        { day: DAY_1, present: true },
        { day: DAY_2, present: true },
      ]);
    });

    it("044 EARS-34.9: the presence filter pages — a second page under attendanceDay + present carries the remaining marked row and the filtered total", async () => {
      // State: both Иванова and Петров are marked on 24 April.
      const first = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_2}&present=marked&page=1&pageSize=1`,
          )
        ).json(),
      );
      const second = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_2}&present=marked&page=2&pageSize=1`,
          )
        ).json(),
      );

      expect(first.total).toBe(2);
      expect(second.total).toBe(2);
      expect(first.items).toHaveLength(1);
      expect(second.items).toHaveLength(1);
      expect(second.page).toBe(2);
      expect(
        [
          first.items[0]!.registrationId,
          second.items[0]!.registrationId,
        ].sort(),
      ).toEqual([ivanova, petrov].sort());

      const beyond = CongressRosterListSchema.parse(
        (
          await roster(
            registrarA.headers,
            `attendanceDay=${DAY_2}&present=marked&page=3&pageSize=1`,
          )
        ).json(),
      );
      expect(beyond.items).toEqual([]);
      expect(beyond.total).toBe(2);
    });

    it("044 EARS-34.10: with CONGRESS_SIGNUP_EVENT_DAYS unset the roster and the attendance mark both answer 503 CONGRESS_DAYS_UNCONFIGURED, and nothing is written", async () => {
      const configured = process.env.CONGRESS_SIGNUP_EVENT_DAYS;
      const before = await attendanceRows(petrov);
      const ledgerBefore = await ledgerRows(petrov);
      delete process.env.CONGRESS_SIGNUP_EVENT_DAYS;
      try {
        const rosterRes = await roster(registrarA.headers, "");
        expect(rosterRes.statusCode, rosterRes.body).toBe(503);
        expect(rosterRes.json()).toMatchObject({
          code: "CONGRESS_DAYS_UNCONFIGURED",
        });

        const markRes = await mark(
          registrarA.headers,
          slugA,
          petrov,
          DAY_1,
          false,
        );
        expect(markRes.statusCode, markRes.body).toBe(503);
        expect(markRes.json()).toMatchObject({
          code: "CONGRESS_DAYS_UNCONFIGURED",
        });
      } finally {
        process.env.CONGRESS_SIGNUP_EVENT_DAYS = configured;
      }

      expect(await attendanceRows(petrov)).toEqual(before);
      expect(await ledgerRows(petrov)).toEqual(ledgerBefore);
    });

    // #4921 — an event that is not the configured congress has its own days.
    async function card(
      headers: Record<string, string>,
      event: string,
      registrationId: string,
    ) {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${event}/registrations/${registrationId}`,
        headers,
      });
      expect(res.statusCode, res.body).toBe(200);
      return CongressParticipantCardSchema.parse(res.json());
    }

    it("044 EARS-34.12: a registrar bound to an ordinary event marks, filters and clears on its one own day", async () => {
      const orlova = await deskEntry(registrarB.headers, slugB, "Орлова");

      const list = CongressRosterListSchema.parse(
        (await roster(registrarB.headers, "", slugB)).json(),
      );
      expect(list.congressDays).toEqual([DAY_1]);
      expect(
        list.items.find((r) => r.registrationId === orlova)?.attendance,
      ).toEqual([{ day: DAY_1, present: false }]);

      const set = await mark(registrarB.headers, slugB, orlova, DAY_1, true);
      expect(set.statusCode, set.body).toBe(200);
      const marked = CongressRosterListSchema.parse(
        (
          await roster(
            registrarB.headers,
            `attendanceDay=${DAY_1}&present=marked`,
            slugB,
          )
        ).json(),
      );
      expect(marked.items.map((r) => r.registrationId)).toEqual([orlova]);
      const opened = await card(registrarB.headers, slugB, orlova);
      expect(opened.attendance).toMatchObject([{ day: DAY_1, present: true }]);

      const clear = await mark(registrarB.headers, slugB, orlova, DAY_1, false);
      expect(clear.statusCode, clear.body).toBe(200);
      expect(await attendanceRows(orlova)).toEqual([
        { day: DAY_1, present: false },
      ]);
    });

    it("044 EARS-34.13: a congress day that is not a day of the ordinary event is refused with 422 by the mark and the filter, and nothing is stored", async () => {
      const refused = await mark(
        registrarB.headers,
        slugB,
        otherEvent,
        DAY_2,
        true,
      );
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json()).toMatchObject({ code: "CONGRESS_DAY_UNKNOWN" });
      expect(await attendanceRows(otherEvent)).toEqual([]);

      const filtered = await roster(
        registrarB.headers,
        `attendanceDay=${DAY_2}&present=marked`,
        slugB,
      );
      expect(filtered.statusCode, filtered.body).toBe(422);
      expect(filtered.json()).toMatchObject({ code: "CONGRESS_DAY_UNKNOWN" });
    });

    it("044 EARS-34.14: an event over Moscow midnight has both days; one that ends exactly at midnight has one", async () => {
      const night = await deskEntry(admin.headers, slugNight, "Ночная");
      const evening = await deskEntry(admin.headers, slugMidnight, "Вечерняя");

      const nightList = CongressRosterListSchema.parse(
        (await roster(admin.headers, "", slugNight)).json(),
      );
      expect(nightList.congressDays).toEqual(["2027-05-10", "2027-05-11"]);
      const second = await mark(
        admin.headers,
        slugNight,
        night,
        "2027-05-11",
        true,
      );
      expect(second.statusCode, second.body).toBe(200);
      const opened = await card(admin.headers, slugNight, night);
      expect(opened.attendance).toMatchObject([
        { day: "2027-05-10", present: null },
        { day: "2027-05-11", present: true },
      ]);

      const midnightList = CongressRosterListSchema.parse(
        (await roster(admin.headers, "", slugMidnight)).json(),
      );
      expect(midnightList.congressDays).toEqual(["2027-05-12"]);
      const nextDay = await mark(
        admin.headers,
        slugMidnight,
        evening,
        "2027-05-13",
        true,
      );
      expect(nextDay.statusCode, nextDay.body).toBe(422);
      expect(await attendanceRows(evening)).toEqual([]);
    });

    it("044 EARS-34.15: without any congress configuration an ordinary event's list, card and mark still work", async () => {
      const guest = await deskEntry(registrarB.headers, slugB, "Гостева");
      const configured = {
        CONGRESS_SIGNUP_EVENT_ID: process.env.CONGRESS_SIGNUP_EVENT_ID,
        CONGRESS_SIGNUP_EVENT_DAYS: process.env.CONGRESS_SIGNUP_EVENT_DAYS,
      };
      delete process.env.CONGRESS_SIGNUP_EVENT_ID;
      delete process.env.CONGRESS_SIGNUP_EVENT_DAYS;
      try {
        const list = await roster(registrarB.headers, "", slugB);
        expect(list.statusCode, list.body).toBe(200);
        expect(
          CongressRosterListSchema.parse(list.json()).congressDays,
        ).toEqual([DAY_1]);
        const set = await mark(registrarB.headers, slugB, guest, DAY_1, true);
        expect(set.statusCode, set.body).toBe(200);
        const opened = await card(registrarB.headers, slugB, guest);
        expect(opened.attendance).toMatchObject([
          { day: DAY_1, present: true },
        ]);
      } finally {
        Object.assign(process.env, configured);
      }
    });

    it("044 EARS-34.16: an unknown event is the administrator's 404 on the list and the mark; a registrar bound elsewhere gets the 403 before any day check", async () => {
      const unknown = randomUUID();
      const list = await roster(
        admin.headers,
        "attendanceDay=2027-05-01&present=marked",
        unknown,
      );
      expect(list.statusCode, list.body).toBe(404);
      const byAdmin = await mark(
        admin.headers,
        unknown,
        otherEvent,
        "2027-05-01",
        true,
      );
      expect(byAdmin.statusCode, byAdmin.body).toBe(404);

      const elsewhere = await mark(
        registrarA.headers,
        slugB,
        otherEvent,
        "2027-05-01",
        true,
      );
      expect(elsewhere.statusCode, elsewhere.body).toBe(403);
    });

    // #4880 — a mark outlives the day it was made for when the event is moved.
    const JUNE_1 = "2027-06-01";
    const JUNE_2 = "2027-06-02";
    const JUNE_9 = "2027-06-09";
    let moved: string;

    /** The registrant's `event-attended` facts of the moved event, by kind. */
    async function attendedFacts(registrationId: string) {
      const { rows } = await pool.query<{ kind: string }>(
        `SELECT f.kind FROM learning_facts f
           JOIN registrations r ON r.user_id = f.person_id
          WHERE r.id = $1 AND f.item_ref = $2
          ORDER BY f.kind`,
        [registrationId, eventMoved],
      );
      return rows.map((r) => r.kind);
    }

    async function movedRow(registrationId: string) {
      const page = CongressRosterListSchema.parse(
        (await roster(admin.headers, "", slugMoved)).json(),
      );
      return {
        days: page.congressDays,
        attendance: page.items.find((r) => r.registrationId === registrationId)
          ?.attendance,
      };
    }

    it("044 EARS-34.17: after the event is moved the list and the card show the marks on its former days, flagged, and an unmarked registrant's row has only the event's days", async () => {
      moved = await deskEntry(admin.headers, slugMoved, "Перенесённая");
      const plain = await deskEntry(admin.headers, slugMoved, "Обычная");
      for (const day of [JUNE_2, JUNE_1]) {
        const set = await mark(admin.headers, slugMoved, moved, day, true);
        expect(set.statusCode, set.body).toBe(200);
      }
      await pool.query(
        "UPDATE events SET starts_at = '2027-06-09T09:00:00.000Z', duration_min = 60 WHERE id = $1",
        [eventMoved],
      );

      expect(await movedRow(moved)).toEqual({
        days: [JUNE_9],
        attendance: [
          { day: JUNE_9, present: false },
          { day: JUNE_1, present: true, former: true },
          { day: JUNE_2, present: true, former: true },
        ],
      });
      expect((await movedRow(plain)).attendance).toEqual([
        { day: JUNE_9, present: false },
      ]);
      const opened = await card(admin.headers, slugMoved, moved);
      expect(opened.attendance).toMatchObject([
        { day: JUNE_9, present: null, history: [] },
        { day: JUNE_1, present: true, former: true },
        { day: JUNE_2, present: true, former: true },
      ]);
      expect(opened.attendance[1]!.history).toHaveLength(1);
    });

    it("044 EARS-34.18: a former day is never set, marked or not, and a clear of a former day that has no mark is refused as well", async () => {
      const before = await attendanceRows(moved);
      const ledger = await ledgerRows(moved);
      for (const [day, present] of [
        [JUNE_1, true],
        ["2027-06-03", true],
        ["2027-06-03", false],
      ] as const) {
        const refused = await mark(
          admin.headers,
          slugMoved,
          moved,
          day,
          present,
        );
        expect(refused.statusCode, refused.body).toBe(422);
        expect(refused.json()).toMatchObject({ code: "CONGRESS_DAY_UNKNOWN" });
      }
      // The mark of ANOTHER event's registration is not this event's to clear.
      const foreign = await mark(
        admin.headers,
        slugMidnight,
        moved,
        JUNE_1,
        false,
      );
      expect(foreign.statusCode, foreign.body).toBe(422);
      const unbound = await mark(
        registrarA.headers,
        slugMoved,
        moved,
        JUNE_1,
        false,
      );
      expect(unbound.statusCode, unbound.body).toBe(403);

      expect(await attendanceRows(moved)).toEqual(before);
      expect(await ledgerRows(moved)).toEqual(ledger);
    });

    it("044 EARS-34.19: clearing one former day keeps the attendance fact while another mark stands; clearing the last withdraws it; the card keeps the history of both; a repeated clear changes nothing", async () => {
      expect(await attendedFacts(moved)).toEqual(["event-attended"]);

      const first = await mark(admin.headers, slugMoved, moved, JUNE_1, false);
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json()).toEqual({
        registrationId: moved,
        day: JUNE_1,
        present: false,
      });
      expect(await attendedFacts(moved)).toEqual(["event-attended"]);
      expect((await movedRow(moved)).attendance).toEqual([
        { day: JUNE_9, present: false },
        { day: JUNE_2, present: true, former: true },
      ]);

      const last = await mark(admin.headers, slugMoved, moved, JUNE_2, false);
      expect(last.statusCode, last.body).toBe(200);
      const withdrawn = ["event-attended", "event-attended-withdrawn"];
      expect(await attendedFacts(moved)).toEqual(withdrawn);
      expect((await movedRow(moved)).attendance).toEqual([
        { day: JUNE_9, present: false },
      ]);
      // EARS-36 — who cleared a former mark, and when, stays readable.
      const opened = await card(admin.headers, slugMoved, moved);
      expect(
        opened.attendance.map(({ history, ...day }) => ({
          ...day,
          history: history.map((entry) => entry.present),
        })),
      ).toEqual([
        { day: JUNE_9, present: null, history: [] },
        { day: JUNE_1, present: false, former: true, history: [true, false] },
        { day: JUNE_2, present: false, former: true, history: [true, false] },
      ]);
      const { rows: actors } = await pool.query<{ name: string }>(
        "SELECT coalesce(nullif(trim(display_name), ''), email::text) AS name FROM users WHERE zitadel_sub = $1",
        [admin.sub],
      );
      expect(opened.attendance[2]!.history[1]).toMatchObject({
        actor: actors[0]!.name,
        source: "admin-ui",
      });
      const ledger = await ledgerRows(moved);
      expect(ledger.at(-1)).toEqual({
        event_type: "data.registration_attendance.update",
        subject_id: admin.sub,
        source: "admin-ui",
        day: JUNE_2,
      });

      const again = await mark(admin.headers, slugMoved, moved, JUNE_2, false);
      expect(again.statusCode, again.body).toBe(200);
      expect(await ledgerRows(moved)).toEqual(ledger);
      expect(await attendedFacts(moved)).toEqual(withdrawn);
    });

    // #2466 — a retired event is absent from every write path, the registrar's
    // desk included: neither its attendance nor a new desk registration can be
    // written to it (ADR-0003 design §3.6 rule 3). These two run LAST — each
    // retires event B (idempotently) for the rest of the file.
    const retireEventB = () =>
      pool.query(
        `UPDATE events SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [eventB],
      );

    it("044 EARS-34.11: a retired event's attendance mark is the 404, and nothing is written", async () => {
      await retireEventB();

      const markRes = await mark(admin.headers, slugB, otherEvent, DAY_1, true);
      expect(markRes.statusCode, markRes.body).toBe(404);
      expect(await attendanceRows(otherEvent)).toEqual([]);
    });

    it("044 EARS-35.7: a desk registration for a retired event is the 404, and no registration is written", async () => {
      await retireEventB();

      const { rows: before } = await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM registrations WHERE event_id = $1",
        [eventB],
      );
      const desk = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${slugB}/registrations`,
        headers: admin.headers,
        payload: {
          surname: "Кузнецова",
          firstName: "Анна",
          email: uniqueEmail("att-retired"),
          specialtyId: randomUUID(),
          workplace: "ГКБ №1",
          city: "Москва",
          region: "Москва",
          contactPhone: "+7 (900) 765-43-21",
          paperConsent: true,
        },
      });
      expect(desk.statusCode, desk.body).toBe(404);
      const { rows: after } = await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM registrations WHERE event_id = $1",
        [eventB],
      );
      expect(after[0]?.n).toBe(before[0]?.n);
    });
  },
);
