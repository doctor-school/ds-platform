import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import type { EventLifecycleState } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  deleteExpertFixtures,
  seedEventSpeakers,
} from "../setup/speaker-fixtures.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 004 EARS-20 (#4434) — the public page of a `cancelled` event answers by the
// state the event left (007 EARS-17; 004 «Amendment — 2026-12-01»):
//
//   • cancelled from `draft` — not-found on both hosts, indistinguishable from
//     a non-existent event (as EARS-6), and its page sub-reads (speakers,
//     projects, directions) are not-found too;
//   • cancelled from `published` — a 200 body on both hosts with
//     `state: "cancelled"` and `cancellation: { publicText, replacement }` —
//     never the reason category, the left state or an operator field (EARS-10);
//     the body is the same for a guest and a signed-in principal (EARS-1), and
//     the page sub-reads answer.
//
// The cancelled state is written by 007's CancelEvent; this read-side spec
// seeds the row in the state it reads (the 004↔007 fixture seam the sibling
// visibility spec uses).
describe.skipIf(!process.env.DATABASE_URL)(
  "004 EARS-20 public visibility of a cancelled event (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const createdEventIds: string[] = [];
    const createdExpertIds: string[] = [];

    interface SeedOptions {
      state: EventLifecycleState;
      cancelledFrom?: "draft" | "published";
      publicText?: string | null;
      replacementId?: string | null;
      startsAtOffsetMs?: number;
    }

    async function seedEvent(
      opts: SeedOptions,
    ): Promise<{ id: string; slug: string; startsAt: string; title: string }> {
      const id = randomUUID();
      const slug = `cxl-${opts.state}-${id.slice(0, 8)}`;
      const title = `Отменяемый эфир ${id.slice(0, 4)}`;
      const startsAt = new Date(
        Date.now() + (opts.startsAtOffsetMs ?? 3 * 24 * 60 * 60 * 1000),
      );
      startsAt.setUTCMilliseconds(0);
      const cancelled = opts.state === "cancelled";
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, program_pdf_ref, state,
            cancelled_from, cancellation_reason, cancellation_public_text,
            replacement_event_id, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
                 ${eventClassificationSql()})`,
        [
          id,
          slug,
          title,
          "Школа травматологии",
          startsAt.toISOString(),
          90,
          "Разбор клинических случаев.",
          ["traumatology"],
          null,
          opts.state,
          cancelled ? (opts.cancelledFrom ?? "published") : null,
          cancelled ? "partner" : null,
          cancelled ? (opts.publicText ?? null) : null,
          cancelled ? (opts.replacementId ?? null) : null,
        ],
      );
      createdExpertIds.push(
        ...(await seedEventSpeakers(pool, id, [
          {
            familyName: "Соколова",
            givenName: "Анна",
            credentials: "Травматолог-ортопед, к.м.н.",
          },
        ])),
      );
      // Delete the cancelled source before its replacement (FK).
      createdEventIds.unshift(id);
      return { id, slug, startsAt: startsAt.toISOString(), title };
    }

    /**
     * A not-found body minus its per-request fields (the doctor host's problem
     * document carries `traceId` and the requested path as `instance`), so two
     * 404s compare on everything that could tell «exists» from «does not».
     */
    const problem = (payload: string) => {
      const {
        traceId: _t,
        instance: _i,
        ...rest
      } = JSON.parse(payload) as Record<string, unknown>;
      return rest;
    };

    const academy = (key: string) => `/v1/public/events/${key}`;
    const doctor = (key: string) => `/v1/storefront/doctor/events/${key}`;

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
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
      await deleteExpertFixtures(pool, createdExpertIds.splice(0));
    });

    afterAll(async () => {
      await app.close();
    });

    it("004 EARS-20: an event cancelled from draft is not-found on both hosts, by slug and by id, byte-for-byte as a non-existent event", async () => {
      const { id, slug, startsAt } = await seedEvent({
        state: "cancelled",
        cancelledFrom: "draft",
        publicText: "Текст, который никто не увидит.",
      });
      const unknownSlug = `no-such-event-${randomUUID().slice(0, 8)}`;
      const unknownId = randomUUID();

      for (const route of [academy, doctor]) {
        const bySlug = await app.inject({ method: "GET", url: route(slug) });
        const byId = await app.inject({ method: "GET", url: route(id) });
        const noSlug = await app.inject({
          method: "GET",
          url: route(unknownSlug),
        });
        const noId = await app.inject({ method: "GET", url: route(unknownId) });
        expect(bySlug.statusCode).toBe(404);
        expect(byId.statusCode).toBe(404);
        expect(problem(bySlug.payload)).toEqual(problem(noSlug.payload));
        expect(problem(byId.payload)).toEqual(problem(noId.payload));
      }

      // The page's sub-reads take the page's visibility: none answers.
      for (const sub of ["speakers", "projects", "directions"]) {
        const res = await app.inject({
          method: "GET",
          url: `/v1/public/events/${slug}/${sub}`,
        });
        expect(res.statusCode, sub).toBe(404);
      }

      // …and it is on no public read: the upcoming listing, the month of its
      // start and «Идёт сейчас» never carry it.
      const month = new Date(startsAt).toISOString().slice(0, 7);
      for (const url of [
        "/v1/public/events?upcoming",
        `/v1/public/events?month=${month}`,
        "/v1/public/events/live",
      ]) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode, url).toBe(200);
        expect(res.payload, url).not.toContain(id);
      }
    });

    it("004 EARS-20: an event cancelled from published renders its public page on both hosts with state «cancelled» and the category-free cancellation", async () => {
      const { id, slug, startsAt, title } = await seedEvent({
        state: "cancelled",
        cancelledFrom: "published",
        publicText: "Лектор заболел. Эфир проведём в другой день.",
      });

      const res = await app.inject({ method: "GET", url: academy(slug) });
      expect(res.statusCode).toBe(200);
      const body = res.json() as Record<string, unknown>;
      expect(body.id).toBe(id);
      expect(body.title).toBe(title);
      expect(body.state).toBe("cancelled");
      // The start that will not take place stays on the page.
      expect(body.startsAt).toBe(startsAt);
      expect(body.cancellation).toEqual({
        publicText: "Лектор заболел. Эфир проведём в другой день.",
        replacement: null,
      });
      // EARS-10 — no internal cancellation datum crosses onto the public body.
      const text = res.payload;
      expect(text).not.toMatch(/"reason"|"from"|cancelledFrom|cancelled_from/);
      expect(text).not.toMatch(/cancellationReason|cancellation_reason/);

      // The doctor host answers with the same event facts (020 EARS-1).
      const onDoctor = await app.inject({ method: "GET", url: doctor(id) });
      expect(onDoctor.statusCode).toBe(200);
      const doctorBody = onDoctor.json() as Record<string, unknown>;
      expect(doctorBody.state).toBe("cancelled");
      expect(doctorBody.cancellation).toEqual(body.cancellation);

      // The page's sub-reads answer for the page they serve.
      for (const sub of ["speakers", "projects", "directions"]) {
        const subRes = await app.inject({
          method: "GET",
          url: `/v1/public/events/${slug}/${sub}`,
        });
        expect(subRes.statusCode, sub).toBe(200);
      }
    });

    it("004 EARS-20: the cancelled page body is byte-for-byte the same for a guest and a signed-in principal", async () => {
      const { slug } = await seedEvent({
        state: "cancelled",
        cancelledFrom: "published",
        publicText: null,
      });
      const guest = await app.inject({ method: "GET", url: academy(slug) });
      const signedIn = await app.inject({
        method: "GET",
        url: academy(slug),
        headers: { cookie: `${SESSION_COOKIE_NAME}=any-session-value` },
      });
      expect(guest.statusCode).toBe(200);
      expect(signedIn.statusCode).toBe(200);
      expect(signedIn.payload).toBe(guest.payload);
      expect((guest.json() as { cancellation: unknown }).cancellation).toEqual({
        publicText: null,
        replacement: null,
      });
    });

    it.each(["published", "live", "ended"] as const)(
      "004 EARS-20: the cancellation names a replacement that is %s by slug, title, start and format",
      async (replacementState) => {
        const replacement = await seedEvent({ state: replacementState });
        // The replacement's own format, not the cancelled event's (#4560).
        const replacementFormat = "offline";
        await pool.query(
          `UPDATE events SET participation_format = $2 WHERE id = $1`,
          [replacement.id, replacementFormat],
        );
        const { slug } = await seedEvent({
          state: "cancelled",
          cancelledFrom: "published",
          publicText: "Переносим.",
          replacementId: replacement.id,
        });
        const res = await app.inject({ method: "GET", url: academy(slug) });
        expect(res.statusCode).toBe(200);
        expect((res.json() as { cancellation: unknown }).cancellation).toEqual({
          publicText: "Переносим.",
          replacement: {
            slug: replacement.slug,
            title: replacement.title,
            startsAt: replacement.startsAt,
            format: replacementFormat,
            venueTimeZone: null,
          },
        });
      },
    );

    // 007 EARS-23: the replacement shows only while it is published, live or
    // ended — a draft copy, a hidden event and a cancelled one are never named.
    it.each([
      { label: "draft", seed: { state: "draft" } },
      { label: "hidden", seed: { state: "hidden" } },
      { label: "in_archive", seed: { state: "in_archive" } },
      {
        label: "cancelled from published",
        seed: { state: "cancelled", cancelledFrom: "published" },
      },
      {
        label: "cancelled from draft",
        seed: { state: "cancelled", cancelledFrom: "draft" },
      },
    ] as const)(
      "004 EARS-20: the cancellation never names a replacement that is $label",
      async ({ seed }) => {
        const replacement = await seedEvent(seed);
        const { slug } = await seedEvent({
          state: "cancelled",
          cancelledFrom: "published",
          replacementId: replacement.id,
        });
        const res = await app.inject({ method: "GET", url: academy(slug) });
        expect(res.statusCode).toBe(200);
        expect(res.payload).not.toContain(replacement.slug);
        expect((res.json() as { cancellation: unknown }).cancellation).toEqual({
          publicText: null,
          replacement: null,
        });
      },
    );

    it("004 EARS-20: a page that is not cancelled carries no cancellation", async () => {
      const { slug } = await seedEvent({ state: "published" });
      const res = await app.inject({ method: "GET", url: academy(slug) });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { cancellation: unknown }).cancellation).toBeNull();
    });
  },
);
