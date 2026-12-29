import { randomUUID } from "node:crypto";
import multipart from "@fastify/multipart";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { EventAdminDetail, EventPageView } from "@ds/schemas";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { authHeaders, establishAdminSession } from "../setup/admin-session.js";
import { eventClassification } from "../setup/event-classification.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { bookSpecialty } from "../setup/specialty-fixtures.js";
import { withSignInHost } from "../setup/storefront-harness.js";

// ADR-0016 design §2.17 (#2612) — an event for `doctors` names its specialties
// by an ordered link to the Минздрав book, one of them primary; an event for
// `experts` keeps its text labels. Both through the ordinary event commands.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "#2612 the specialties of an event in the admin commands (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let cookie: string;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const email = `specialties-${randomUUID().slice(0, 8)}@ds.test`;
    const createdEventIds: string[] = [];
    let therapy: string;
    let surgery: string;
    let neurology: string;
    let other: string;

    type Links = { specialtyId: string; isPrimary: boolean }[];
    const primaryFirst = (...ids: string[]): Links =>
      ids.map((specialtyId, index) => ({
        specialtyId,
        isPrimary: index === 0,
      }));

    const basePayload = {
      title: "Эфир со специальностями",
      school: "Школа",
      startsAtMsk: "2031-07-17T19:00",
      durationMin: 60,
      ...eventClassification("doctors"),
    };

    function form(payload: unknown) {
      const boundary = `----ds2612${randomUUID().slice(0, 8)}`;
      return {
        payload: `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n--${boundary}--\r\n`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
      };
    }

    async function postEvent(overrides: Record<string, unknown>) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/events",
        ...form({ ...basePayload, ...overrides }),
      });
      if (res.statusCode === 201) createdEventIds.push(res.json().id);
      return res;
    }

    async function createEvent(
      overrides: Record<string, unknown> = {},
    ): Promise<EventAdminDetail> {
      const res = await postEvent(overrides);
      expect(res.statusCode, res.body).toBe(201);
      return res.json();
    }

    /** `UpdateEvent` at `version`, or at the event's current one (EARS-25). */
    async function patchEvent(id: string, payload: unknown, version?: number) {
      const { headers, ...body } = form(payload);
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...headers,
          "if-match": `W/"${version ?? (await detail(id)).version}"`,
        },
        ...body,
      });
    }

    async function detail(id: string): Promise<EventAdminDetail> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${id}`,
        headers: { ...device, ...authHeaders(cookie) },
      });
      expect(res.statusCode).toBe(200);
      return res.json();
    }

    const json = (extra: Record<string, string> = {}) => ({
      ...device,
      ...authHeaders(cookie),
      "content-type": "application/json",
      ...extra,
    });

    async function publicNames(key: string): Promise<string[]> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/events/${key}`,
      });
      expect(res.statusCode).toBe(200);
      return res.json<EventPageView>().specialties;
    }

    async function publish(id: string, version: number) {
      return app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/publish`,
        headers: json({ "if-match": `"${version}"` }),
        payload: "{}",
      });
    }

    async function rows(eventId: string) {
      const result = await pool.query<{
        specialty_id: string;
        is_primary: boolean;
        position: number;
        status: string;
        version: number;
        id: string;
      }>(
        "SELECT id, specialty_id, is_primary, position, status::text, version FROM event_specialties WHERE event_id = $1",
        [eventId],
      );
      return new Map(result.rows.map((row) => [row.specialty_id, row]));
    }

    const shape = (event: EventAdminDetail) =>
      event.specialtyLinks.map((l) => [l.name, l.isPrimary]);

    function refusal(res: { statusCode: number; json: () => unknown }) {
      expect(res.statusCode).toBe(400);
      const { issues } = res.json() as {
        issues: { path: unknown[]; params?: { reason?: string } }[];
      };
      return issues.map((i) => [i.path[0], i.params?.reason]);
    }

    beforeAll(async () => {
      const moduleRef = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await app.register(multipart);
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      const registered = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      expect(registered.statusCode).toBe(200);
      const { rows: users } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      await fake.grantProjectRole(users[0]!.zitadel_sub, "platform_admin");
      cookie = (
        await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        })
      ).sid;
      therapy = (await bookSpecialty(pool, "Терапия")).id;
      surgery = (await bookSpecialty(pool, "Хирургия")).id;
      neurology = (await bookSpecialty(pool, "Неврология")).id;
      other = (await bookSpecialty(pool, "Другое")).id;
    }, 60_000);

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
    });

    afterAll(async () => {
      await deleteUserFixture(pool, "email", email);
      await app?.close();
    });

    it("007 EARS-1: a created event carries its specialties in the entered order with the primary mark; the public page puts the primary first", async () => {
      const event = await createEvent({
        specialtyLinks: [
          { specialtyId: surgery, isPrimary: false },
          { specialtyId: therapy.toUpperCase(), isPrimary: true },
          { specialtyId: neurology, isPrimary: false },
        ],
      });
      const expected = [
        ["Хирургия", false],
        ["Терапия", true],
        ["Неврология", false],
      ];
      expect(shape(event)).toEqual(expected);
      expect(shape(await detail(event.id))).toEqual(expected);
      expect(event.specialties).toEqual([]);

      expect((await publish(event.id, event.version)).statusCode).toBe(200);
      expect(await publicNames(event.slug)).toEqual([
        "Терапия",
        "Хирургия",
        "Неврология",
      ]);
    });

    it("007 EARS-2: a save reorders, moves the primary, retires a specialty taken out and restores the same row when it returns; an omitted key and an unchanged row are left alone", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(therapy, surgery, neurology),
      });
      const before = await rows(event.id);

      // Swap the first two and give the primary mark to the new first.
      const swapped = await patchEvent(event.id, {
        specialtyLinks: primaryFirst(surgery, therapy, neurology),
      });
      expect(swapped.statusCode, swapped.body).toBe(200);
      expect(shape(swapped.json())).toEqual([
        ["Хирургия", true],
        ["Терапия", false],
        ["Неврология", false],
      ]);
      expect(swapped.json<EventAdminDetail>().version).toBe(event.version + 1);
      let now = await rows(event.id);
      expect(now.get(neurology)).toEqual(before.get(neurology));
      expect(now.get(therapy)?.version).toBe(2);

      // An edit of another field does not touch them.
      const renamed = await patchEvent(event.id, { title: "Другое имя" });
      expect(shape(renamed.json())).toEqual(shape(swapped.json()));

      await patchEvent(event.id, { specialtyLinks: primaryFirst(therapy) });
      now = await rows(event.id);
      expect(now.get(surgery)?.status).toBe("retired");
      expect(now.get(neurology)?.status).toBe("retired");
      expect(now.get(therapy)).toMatchObject({ is_primary: true, position: 0 });

      const returned = await patchEvent(event.id, {
        specialtyLinks: primaryFirst(neurology, therapy),
      });
      expect(shape(returned.json())).toEqual([
        ["Неврология", true],
        ["Терапия", false],
      ]);
      now = await rows(event.id);
      expect(now.get(neurology)).toMatchObject({
        id: before.get(neurology)?.id,
        status: "active",
      });

      const cleared = await patchEvent(event.id, { specialtyLinks: [] });
      expect(shape(cleared.json())).toEqual([]);
    });

    it("007 EARS-1/2: a duplicate, no or two primary marks, an unknown id and «Другое» are refused at the field and change nothing", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(therapy),
      });
      const before = await rows(event.id);
      const cases: [Links, string][] = [
        [
          [
            { specialtyId: surgery, isPrimary: true },
            { specialtyId: surgery.toUpperCase(), isPrimary: false },
          ],
          "duplicate",
        ],
        [[{ specialtyId: surgery, isPrimary: false }], "primary"],
        [
          [
            { specialtyId: surgery, isPrimary: true },
            { specialtyId: therapy, isPrimary: true },
          ],
          "primary",
        ],
        [primaryFirst(surgery, randomUUID()), "unknown"],
        [primaryFirst(surgery, other), "other"],
      ];
      for (const [specialtyLinks, reason] of cases) {
        const edited = await patchEvent(event.id, {
          title: "Не сохранится",
          specialtyLinks,
        });
        expect(refusal(edited), reason).toEqual([["specialtyLinks", reason]]);
        const created = await postEvent({ specialtyLinks });
        expect(refusal(created), reason).toEqual([["specialtyLinks", reason]]);
      }
      expect(await rows(event.id)).toEqual(before);
      expect((await detail(event.id)).title).toBe(basePayload.title);
    });

    it("007 EARS-1/2: an event for doctors refuses the text field and an event for experts refuses specialties, on create and on edit", async () => {
      expect(refusal(await postEvent({ specialties: ["Терапия"] }))).toEqual([
        ["specialties", "audience"],
      ]);
      expect(
        refusal(
          await postEvent({
            audience: "experts",
            specialtyLinks: primaryFirst(therapy),
          }),
        ),
      ).toEqual([["specialtyLinks", "audience"]]);

      const doctors = await createEvent();
      expect(
        refusal(await patchEvent(doctors.id, { specialties: ["Терапия"] })),
      ).toEqual([["specialties", "audience"]]);
      const experts = await createEvent({
        audience: "experts",
        specialties: ["Эксперты в медицине", "Подкастер"],
      });
      expect(
        refusal(
          await patchEvent(experts.id, {
            specialtyLinks: primaryFirst(therapy),
          }),
        ),
      ).toEqual([["specialtyLinks", "audience"]]);

      // The Academy event keeps its text and its chips.
      expect((await publish(experts.id, experts.version)).statusCode).toBe(200);
      expect(await publicNames(experts.slug)).toEqual([
        "Эксперты в медицине",
        "Подкастер",
      ]);
    });

    it("012 EARS-29: a change of the audience to experts retires the specialties in the same save; the way back starts with none", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(therapy, surgery),
      });
      const moved = await patchEvent(event.id, {
        audience: "experts",
        specialties: ["Подкастер"],
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(moved.json<EventAdminDetail>()).toMatchObject({
        audience: "experts",
        specialties: ["Подкастер"],
        specialtyLinks: [],
      });
      const stored = await rows(event.id);
      expect([...stored.values()].map((row) => row.status)).toEqual([
        "retired",
        "retired",
      ]);

      const back = await patchEvent(event.id, {
        audience: "doctors",
        specialtyLinks: primaryFirst(surgery),
      });
      expect(back.statusCode, back.body).toBe(200);
      expect(shape(back.json())).toEqual([["Хирургия", true]]);
    });

    it("#2612: a text left on an event for doctors survives a save and is shown to nobody", async () => {
      const event = await createEvent();
      await pool.query("UPDATE events SET specialties = $2 WHERE id = $1", [
        event.id,
        ["cardiology"],
      ]);
      const saved = await patchEvent(event.id, {
        title: "Правка",
        specialties: [],
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json<EventAdminDetail>().specialties).toEqual([
        "cardiology",
      ]);
      await publish(event.id, saved.json<EventAdminDetail>().version);
      expect(await publicNames(event.slug)).toEqual([]);
    });

    it("007 EARS-22: a copy carries the ordered specialties and the primary, not the retired ones nor a text left on the source", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(neurology, therapy, surgery),
      });
      await patchEvent(event.id, {
        specialtyLinks: [
          { specialtyId: surgery, isPrimary: false },
          { specialtyId: therapy, isPrimary: true },
        ],
      });
      await pool.query("UPDATE events SET specialties = $2 WHERE id = $1", [
        event.id,
        ["cardiology"],
      ]);
      const key = randomUUID();
      const copy = () =>
        app.inject({
          method: "POST",
          url: `/v1/admin/events/${event.id}/copy`,
          headers: json({ "idempotency-key": key }),
          payload: JSON.stringify({ startsAt: "2031-09-01T16:00:00.000Z" }),
        });
      const res = await copy();
      expect(res.statusCode, res.body).toBe(201);
      const copied = res.json<EventAdminDetail>();
      createdEventIds.push(copied.id);
      expect(shape(copied)).toEqual([
        ["Хирургия", false],
        ["Терапия", true],
      ]);
      expect(shape(await detail(copied.id))).toEqual(shape(copied));
      expect(copied.specialties).toEqual([]);
      expect((await rows(copied.id)).size).toBe(2);
      // The stored answer of a retry names them too.
      expect(shape((await copy()).json())).toEqual(shape(copied));
    });

    it("007 EARS-7: a save of the specialties alone makes an older validator stale", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(therapy),
      });
      await patchEvent(event.id, { specialtyLinks: primaryFirst(surgery) });
      expect((await publish(event.id, event.version)).statusCode).toBe(412);
      expect((await detail(event.id)).state).toBe("draft");
      expect((await publish(event.id, event.version + 1)).statusCode).toBe(200);
    });

    it("007 EARS-25: of two saves at once one is applied, with its whole set of specialties", async () => {
      const event = await createEvent();
      const sets = [
        primaryFirst(therapy, surgery),
        primaryFirst(surgery, neurology),
      ];
      const answers = await Promise.all(
        sets.map((specialtyLinks) =>
          patchEvent(event.id, { specialtyLinks }, event.version),
        ),
      );
      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 412]);
      const applied = answers.find((a) => a.statusCode === 200)!;
      const now = await detail(event.id);
      expect(now.version).toBe(event.version + 1);
      expect(shape(now)).toEqual(shape(applied.json()));
      expect(shape(now)).toHaveLength(2);
    });

    it("007 EARS-25: a refused save writes no specialty, a change of the audience included", async () => {
      const event = await createEvent({
        specialtyLinks: primaryFirst(therapy, surgery),
      });
      expect(
        (await patchEvent(event.id, { title: "Чужая правка" })).statusCode,
      ).toBe(200);
      const before = await rows(event.id);

      for (const payload of [
        { specialtyLinks: primaryFirst(neurology) },
        { specialtyLinks: [] },
        { audience: "experts", specialties: ["Подкастеры"] },
      ]) {
        const res = await patchEvent(event.id, payload, event.version);
        expect(res.statusCode, res.body).toBe(412);
      }
      expect(await rows(event.id)).toEqual(before);
      expect(await detail(event.id)).toMatchObject({
        version: event.version + 1,
        audience: "doctors",
        title: "Чужая правка",
      });
    });

    it("014 EARS-24: an archived эфир for doctors is created with its specialties", async () => {
      const body = {
        title: "Архивный эфир",
        heldAtMsk: "2024-05-12T19:00",
        durationMin: 60,
        ...eventClassification("doctors"),
        recording: {
          kind: "edited",
          provider: "rutube",
          embedRef: "0123456789abcdef0123456789abcdef",
        },
      };
      const post = (payload: unknown) =>
        app.inject({
          method: "POST",
          url: "/v1/admin/legacy-broadcasts",
          headers: json({ "idempotency-key": randomUUID() }),
          payload: JSON.stringify(payload),
        });
      const res = await post({
        ...body,
        specialtyLinks: primaryFirst(therapy, neurology),
      });
      expect(res.statusCode, res.body).toBe(201);
      createdEventIds.push(res.json().id);
      expect(shape(res.json())).toEqual([
        ["Терапия", true],
        ["Неврология", false],
      ]);
      expect(
        refusal(await post({ ...body, specialties: ["Терапия"] })),
      ).toEqual([["specialties", "audience"]]);
    });
  },
);
