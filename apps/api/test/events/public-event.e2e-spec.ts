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
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
import { FakeObjectStorage } from "../../src/storage/storage.fake.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  deleteExpertFixtures,
  seedEventSpeakers,
} from "../setup/speaker-fixtures.js";
import {
  deletePartnerFixtures,
  seedEventPartner,
} from "../setup/partner-fixtures.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 004 EARS-1 + EARS-10 — the public event-page read endpoint
// (GET /v1/public/events/:idOrSlug → PublicEventPage). A visitor opens a
// sponsor-distributed link and the full publish-safe projection is returned
// server-side WITHOUT authentication; a guest and a logged-in principal receive
// byte-for-byte the same body (no per-session variation). The projection is an
// ALLOW-LIST: no operator/commercial field (raw partner ref, program storage
// key, timestamps) and no registrant PII ever leaks. A draft event is not
// publicly reachable (not-found, indistinguishable from an unknown id); an
// hidden event resolves to a 200 body labeled `hidden` (never presented as
// an active event). Event authoring / lifecycle transitions are owned by feature
// 007 (seam → parent #549), so this spec SEEDS events directly in each target
// lifecycle state via fixtures. Runs against the dev-stand Postgres; skips when
// DATABASE_URL is absent so the shared CI unit job stays green (requirements
// Verification, rows 1 + 10).
describe.skipIf(!process.env.DATABASE_URL)(
  "004 EARS-1 public event page (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const createdEventIds: string[] = [];
    const createdExpertIds: string[] = [];
    const createdPartnerIds: string[] = [];

    type SeedState = "draft" | "published" | "live" | "ended" | "hidden";

    interface SeedOptions {
      state: SeedState;
      withPdf?: boolean;
      /** Explicit storage key for the program PDF (overrides `withPdf`'s fixed seed key). */
      pdfRef?: string;
    }

    /**
     * Seed one event row (+ two ordered speakers) directly in the target
     * lifecycle state — the 004↔007 fixture seam: lifecycle transitions do not
     * exist yet (feature 007), so a public-read test seeds the state it needs.
     */
    async function seedEvent(
      opts: SeedOptions,
    ): Promise<{ id: string; slug: string }> {
      const id = randomUUID();
      const slug = `pub-${opts.state}-${id.slice(0, 8)}`;
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, program_pdf_ref, state, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, ${eventClassificationSql()})`,
        [
          id,
          slug,
          "Пластика ахиллова сухожилия",
          "Школа травматологии",
          "2026-07-16T16:00:00.000Z",
          90,
          "Разбор клинических случаев.",
          ["traumatology", "orthopedics"],
          opts.pdfRef ??
            (opts.withPdf ? "events/programs/seed/program.pdf" : null),
          opts.state,
        ],
      );
      createdExpertIds.push(
        ...(await seedEventSpeakers(pool, id, [
          {
            familyName: "Соколова",
            givenName: "Анна",
            credentials: "Травматолог-ортопед, к.м.н.",
          },
          {
            familyName: "Верещагин",
            givenName: "Михаил",
            credentials: "Хирург, профессор",
          },
        ])),
      );
      createdPartnerIds.push(await seedEventPartner(pool, id, "Фарм-партнёр"));
      createdEventIds.push(id);
      return { id, slug };
    }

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
      await deletePartnerFixtures(pool, createdPartnerIds.splice(0));
    });

    afterAll(async () => {
      await app.close();
    });

    it.each(["published", "live", "ended"] as const)(
      "EARS-1: when a visitor requests a %s event by its public URL, the system returns the full PublicEventPage projection server-side with no authentication",
      async (state) => {
        const { id, slug } = await seedEvent({ state, withPdf: true });

        const res = await app.inject({
          method: "GET",
          url: `/v1/public/events/${slug}`,
        });

        expect(res.statusCode).toBe(200);
        const body = res.json() as Record<string, unknown>;
        expect(body.id).toBe(id);
        expect(body.slug).toBe(slug);
        expect(body.title).toBe("Пластика ахиллова сухожилия");
        expect(body.school).toBe("Школа травматологии");
        expect(body.state).toBe(state);
        expect(body.durationMin).toBe(90);
        // МСК stored as one canonical instant, surfaced as ISO UTC.
        expect(body.startsAt).toBe("2026-07-16T16:00:00.000Z");
        expect(body.specialties).toEqual(["traumatology", "orthopedics"]);
        // Publish-safe speakers: name + credentials, no contact PII. Since 012
        // EARS-24 the ONE speaker source is the eligible `event_experts` link,
        // so every item is tagged `source: "expert"` and carries the expert's
        // identity — the free-text `legacy` variant no longer exists (#1607).
        expect(
          body.speakers.map((s) => ({
            source: s.source,
            name: s.name,
            credentials: s.credentials,
            photoUrl: s.photoUrl,
            role: s.role,
          })),
        ).toEqual([
          {
            source: "expert",
            name: "Соколова Анна",
            credentials: "Травматолог-ортопед, к.м.н.",
            photoUrl: null,
            role: "Спикер",
          },
          {
            source: "expert",
            name: "Верещагин Михаил",
            credentials: "Хирург, профессор",
            photoUrl: null,
            role: "Спикер",
          },
        ]);
        // …and nothing beyond the publish-safe item keys.
        for (const speaker of body.speakers)
          expect(Object.keys(speaker).sort()).toEqual(
            [
              "credentials",
              "expertId",
              "expertSlug",
              "name",
              "photoUrl",
              "role",
              "source",
            ].sort(),
          );
        // #4985 — the seeded event HAS a partner, and the public read names
        // nobody: no such key, and no name anywhere in the body.
        expect(body).not.toHaveProperty("partners");
        expect(res.payload).not.toContain("Фарм-партнёр");
        expect(typeof body.programPdfUrl).toBe("string");
      },
    );

    it("EARS-1: resolves by id as well as by slug", async () => {
      const { id } = await seedEvent({ state: "published" });
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/events/${id}`,
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { id: string }).id).toBe(id);
    });

    it("EARS-1: a guest and a logged-in principal receive byte-for-byte identical public bodies (no per-session variation)", async () => {
      const { slug } = await seedEvent({ state: "published", withPdf: true });

      const guest = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
      });
      // The public route never reads the request subject, so a request that
      // carries a session cookie (a logged-in principal) yields the identical
      // body — proving the response does not vary by authentication state.
      const principal = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=any-session-value` },
      });

      expect(guest.statusCode).toBe(200);
      expect(principal.statusCode).toBe(200);
      expect(principal.payload).toBe(guest.payload);
      // #4985 — identical, and naming no partner to either of them.
      expect(guest.payload).not.toContain("Фарм-партнёр");
    });

    it("EARS-2: an event with no program PDF omits programPdfUrl (never a broken/null link)", async () => {
      const { slug } = await seedEvent({ state: "published", withPdf: false });
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as Record<string, unknown>;
      expect("programPdfUrl" in body).toBe(false);
    });

    it("EARS-2: programPdfUrl is actually FETCHABLE (2xx) through the storage seam — not merely a non-empty string (#842: prod served an unsigned URL the private bucket denied)", async () => {
      // Put real bytes into the app's bound storage under an event-scoped key,
      // then point the seeded event at that key — so the projection's URL must
      // dereference to those bytes, not just look like a URL.
      const storage = app.get<ObjectStorage>(OBJECT_STORAGE);
      const pdfRef = `events/programs/e2e/fetchable-${randomUUID().slice(0, 8)}.pdf`;
      const bytes = Buffer.from("%PDF-1.4 public-page fixture");
      await storage.put({
        key: pdfRef,
        body: bytes,
        contentType: "application/pdf",
      });
      const { slug } = await seedEvent({ state: "published", pdfRef });

      try {
        const res = await app.inject({
          method: "GET",
          url: `/v1/public/events/${slug}`,
        });
        expect(res.statusCode).toBe(200);
        const url = (res.json() as { programPdfUrl: string }).programPdfUrl;
        expect(typeof url).toBe("string");

        // Dereference the URL the way a browser would: over HTTP for a real
        // store; via the fake's fetch seam (same signed-GET semantics — an
        // unsigned URL is 403, #842) when the in-memory fake is bound.
        const fetched =
          storage instanceof FakeObjectStorage
            ? await storage.fetchUrl(url)
            : await (async () => {
                const r = await fetch(url);
                return {
                  status: r.status,
                  body: Buffer.from(await r.arrayBuffer()),
                };
              })();
        expect(fetched.status).toBeGreaterThanOrEqual(200);
        expect(fetched.status).toBeLessThan(300);
        expect(fetched.body).toEqual(bytes);
      } finally {
        await storage.delete(pdfRef);
      }
    });

    it("EARS-10: the projection is an allow-list — no operator/commercial field or registrant PII is exposed", async () => {
      const { slug } = await seedEvent({ state: "published", withPdf: true });
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
      });
      const body = res.json() as Record<string, unknown>;
      // Operator/commercial + storage-internal fields are never on the public body.
      for (const forbidden of [
        "partnerRef",
        "programPdfRef",
        "createdAt",
        "updatedAt",
        "validTransitions",
      ]) {
        expect(forbidden in body).toBe(false);
      }
      // The exposed key set is exactly the publish-safe allow-list.
      expect(Object.keys(body).sort()).toEqual(
        [
          // 004 EARS-20 (#4434): `null` unless the event is cancelled; when it
          // is, only the public text and the public replacement — never the
          // reason category, the left state or an operator field.
          "cancellation",
          "description",
          "durationMin",
          // 020 EARS-1 (#1764): the participation format and the remaining
          // seats. Both are publish-safe facts ABOUT the event that every
          // visitor may read — «онлайн или очно» and «сколько мест осталось» are
          // the page's own copy, not operator data — and neither varies by
          // viewer, so the guest/principal byte-identity below is untouched. The
          // per-viewer half of participation is the sibling
          // `…/:idOrSlug/participation` read, deliberately not on this body.
          "format",
          "id",
          // 020 EARS-2 (#1765): the AroundEvent `links` object. It carries only
          // hrefs the SERVING HOST already publishes — never a viewer fact and
          // never an operator field — so it is publish-safe and leaves the
          // guest/principal byte-identity below intact.
          "links",
          // 020 EARS-4 (#1766): whether the event credits НМО and what it costs
          // in Pul attention points. Both are publish-safe facts ABOUT the
          // event — the sign-up card's conditions line is public copy — and
          // neither varies by viewer, so the guest/principal byte-identity
          // below is untouched. Never a rouble price: 020's invariants forbid
          // commerce and any financing statement on this page.
          "nmo",
          "pulCost",
          "programPdfUrl",
          // 014 EARS-4 (#1341): the source-free recording projection. It joins
          // the allow-list rather than a sibling endpoint because the post-live
          // page is one read; it carries state/kind/poster/expectedBy and NO
          // provider or embed ref, so widening the allow-list here does not
          // widen what a guest can play.
          "recording",
          "school",
          "seatsLeft",
          // 020 EARS-3 (#1767): the social proof — aggregate counts only, never
          // a registrant identity, and the same for every viewer, so the
          // guest/principal byte-identity below is untouched.
          "signUps",
          "slug",
          "specialties",
          "speakers",
          "startsAt",
          "state",
          "title",
          // Wave-3 gate H2 (row 43): «Смотрели N коллег» — one aggregate
          // integer over the durable room presence, never the roster.
          "viewers",
          // 007 EARS-26 (#2547) — the city and its zone: publish-safe facts.
          "venueCity",
          "venueTimeZone",
        ].sort(),
      );
    });

    it("EARS-10: a draft event is not publicly reachable — not-found, indistinguishable from an unknown id", async () => {
      const { slug } = await seedEvent({ state: "draft" });
      const draft = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
      });
      expect(draft.statusCode).toBe(404);

      const unknown = await app.inject({
        method: "GET",
        url: `/v1/public/events/${randomUUID()}`,
      });
      expect(unknown.statusCode).toBe(404);
      // Same status + shape → a draft leaks no "exists but hidden" oracle.
      expect(draft.statusCode).toBe(unknown.statusCode);
    });

    it("EARS-10: a hidden event resolves to a 200 body labeled hidden, never presented as an active event", async () => {
      const { slug } = await seedEvent({ state: "hidden" });
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/events/${slug}`,
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { state: string }).state).toBe("hidden");
    });
  },
);
