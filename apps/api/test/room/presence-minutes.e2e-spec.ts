import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { EventPresenceSchema, type EventLifecycleState } from "@ds/schemas";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import type { DrizzleHandle } from "@ds/db";
import { AppModule } from "../../src/app.module.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import { EventsService } from "../../src/events/events.service.js";
import { RuleBookService } from "../../src/points/rule-book.service.js";
import { ParticipationOutcomesService } from "../../src/room/participation-outcomes.service.js";
import { PresenceExportService } from "../../src/room/presence-export.service.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 006 EARS-5 — per-doctor presence minutes, from the beats of the room to the
// sponsor export of the ended event. The minutes are the distinct N-second
// buckets with a beat × N / 60: another N changes config, not code, and two tabs
// never count twice. Beats are seeded with controlled `beat_at` instants; one
// test drives the REAL EARS-4 heartbeat command. The rest of the outcome is the
// subject of `computed-outcomes.e2e-spec.ts`. Runs against dev-stand Postgres;
// skips when DATABASE_URL / IDP_ISSUER is absent.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "006 EARS-5 per-doctor presence minutes in the sponsor export (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let exports: PresenceExportService;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];

    // Bucket boundaries align to the largest N under test (120 s) so seeded
    // offsets land in deterministic buckets regardless of the wall clock.
    const base = new Date(Math.floor(Date.now() / 120_000) * 120_000);
    const at = (offsetSeconds: number): string =>
      new Date(base.getTime() + offsetSeconds * 1000).toISOString();

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    /** Seed one event directly in `state` — the 006↔007 fixture seam. */
    async function seedEvent(
      state: EventLifecycleState,
    ): Promise<{ id: string; slug: string }> {
      const id = randomUUID();
      const slug = `room5-${id.slice(0, 8)}`;
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, program_pdf_ref, state, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, ${eventClassificationSql()})`,
        [
          id,
          slug,
          "Актуальная терапия ХСН",
          "Кардиология сегодня",
          "2026-07-17T16:00:00.000Z",
          90,
          "Разбор клинических рекомендаций.",
          ["cardiology"],
          null,
          state,
        ],
      );
      createdEventIds.push(id);
      return { id, slug };
    }

    /** Simulate a 007 director transition on a seeded event (scoped UPDATE). */
    async function setState(
      id: string,
      state: EventLifecycleState,
    ): Promise<void> {
      await pool.query("UPDATE events SET state = $2 WHERE id = $1", [
        id,
        state,
      ]);
    }

    /** Register + login a doctor_guest; return the session cookie value. */
    async function doctorSession(email: string): Promise<string> {
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      return signIn(app, email, password, { device });
    }

    function cookieHeader(cookie: string): Record<string, string> {
      return { ...device, cookie: `${SESSION_COOKIE_NAME}=${cookie}` };
    }

    /** Register the authenticated doctor for the event via the real 005 command. */
    async function register(slug: string, cookie: string): Promise<void> {
      const res = await app.inject({
        method: "POST",
        url: `/v1/events/${slug}/registration`,
        headers: cookieHeader(cookie),
      });
      expect(res.statusCode).toBe(200);
    }

    /** Resolve the domain `users.id` the beat rows attribute to a seeded doctor. */
    async function userIdForEmail(email: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM users WHERE email = $1",
        [email],
      );
      expect(rows).toHaveLength(1);
      return rows[0].id;
    }

    /**
     * Seed one raw append-only beat with an explicit `beat_at` — the durable
     * record EARS-4 writes, here with a controlled instant so the bucket math is
     * deterministic. Two beats at the SAME instant model two concurrent tabs.
     */
    async function seedBeat(
      userId: string,
      eventId: string,
      beatAtIso: string,
    ): Promise<void> {
      await pool.query(
        "INSERT INTO presence_beats (user_id, event_id, beat_at) VALUES ($1,$2,$3)",
        [userId, eventId, beatAtIso],
      );
    }

    function postHeartbeat(
      slug: string,
      headers: Record<string, string>,
    ): ReturnType<NestFastifyApplication["inject"]> {
      return app.inject({
        method: "POST",
        url: `/v1/events/${slug}/heartbeat`,
        headers,
      });
    }

    /** Seed a live event with a registered doctor; return ids + the doctor id. */
    async function liveRoomWithDoctor(prefix: string): Promise<{
      eventId: string;
      slug: string;
      cookie: string;
      userId: string;
    }> {
      const { id: eventId, slug } = await seedEvent("published");
      const email = uniqueEmail(prefix);
      const cookie = await doctorSession(email);
      await register(slug, cookie);
      await setState(eventId, "live");
      const userId = await userIdForEmail(email);
      return { eventId, slug, cookie, userId };
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({
          imports: [AppModule],
        })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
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
      exports = app.get(PresenceExportService);
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0)) {
        await pool.query("DELETE FROM presence_beats WHERE event_id = $1", [
          id,
        ]);
        await deleteEventFixture(pool, id);
      }
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
    });

    afterAll(async () => {
      await app.close();
    });

    /** The director ends the event; the export of it. */
    async function endAndExport(eventId: string) {
      await app.get(EventsService).closeRoom(eventId, null);
      return EventPresenceSchema.parse(await exports.exportEvent(eventId));
    }

    it("EARS-5: the minutes are parameterized over N — the same beats give different minutes as N changes, with no code change", async () => {
      const { eventId, userId } = await liveRoomWithDoctor("doc-param");
      // Offsets 0 s, 60 s, 120 s: three 60-second buckets, two of 120 seconds,
      // and at N = 30 three of half a minute, rounded down to whole minutes.
      for (const offset of [0, 60, 120])
        await seedBeat(userId, eventId, at(offset));
      await setState(eventId, "ended");

      const db = app.get<DrizzleHandle["db"]>(DRIZZLE_DB);
      const minutesAt = async (n: number) => {
        const outcomes = new ParticipationOutcomesService(
          db,
          app.get(RuleBookService),
          n,
        );
        let minutes: number | undefined;
        const undo = new Error("undo");
        await db
          .transaction(async (tx) => {
            await outcomes.writeAtEnd(tx, { id: eventId, endedAt: new Date() });
            [{ minutes }] = (await outcomes.attendanceAtEnd(tx, eventId)) as [
              { minutes: number },
            ];
            throw undo;
          })
          .catch((err: unknown) => {
            if (err !== undo) throw err;
          });
        return minutes;
      };
      expect(await minutesAt(60)).toBe(3);
      expect(await minutesAt(120)).toBe(4);
      expect(await minutesAt(30)).toBe(1);
    });

    it("EARS-5: concurrent tabs for the same doctor do not inflate minutes — parallel-session beats coalesce into one presence timeline", async () => {
      const {
        eventId,
        slug,
        userId: single,
      } = await liveRoomWithDoctor("doc-single");
      const twoTabEmail = uniqueEmail("doc-twotab");
      await register(slug, await doctorSession(twoTabEmail));
      const twoTab = await userIdForEmail(twoTabEmail);
      for (const offset of [0, 60, 120]) {
        await seedBeat(single, eventId, at(offset));
        await seedBeat(twoTab, eventId, at(offset));
        await seedBeat(twoTab, eventId, at(offset));
      }
      const { doctors } = await endAndExport(eventId);
      expect(doctors.map((d) => [d.userId, d.minutes]).sort()).toEqual(
        [
          [single, 3],
          [twoTab, 3],
        ].sort(),
      );
    });

    it("EARS-5: the export reads what the REAL EARS-4 heartbeat captured, at the server-config N", async () => {
      const { eventId, slug, cookie, userId } =
        await liveRoomWithDoctor("doc-real");
      for (let i = 0; i < 3; i++) {
        const res = await postHeartbeat(slug, cookieHeader(cookie));
        expect(res.statusCode).toBe(200);
      }
      const { rows } = await pool.query<{ minutes: number }>(
        `SELECT count(DISTINCT floor(extract(epoch FROM beat_at) / 60))::int AS minutes
           FROM presence_beats WHERE event_id = $1`,
        [eventId],
      );
      expect(await endAndExport(eventId)).toEqual({
        eventId,
        doctors: [
          {
            userId,
            eventId,
            // One, or two when the three beats cross a minute.
            minutes: rows[0]!.minutes,
            attended: true,
            completed: false,
            basis: "computed",
          },
        ],
      });
    });

    it("006 EARS-26: reading the room again, for a new player or to ask whether it is still open, adds no beat and no minute", async () => {
      const { eventId, slug, cookie, userId } =
        await liveRoomWithDoctor("doc-kinescope");
      await pool.query(
        "INSERT INTO stream_config (event_id, provider, embed_ref) VALUES ($1,'kinescope',$2)",
        [eventId, randomUUID()],
      );
      for (let i = 0; i < 3; i++) await seedBeat(userId, eventId, at(i * 60));

      for (let i = 0; i < 3; i++) {
        const res = await app.inject({
          method: "GET",
          url: `/v1/events/${slug}/room`,
          headers: cookieHeader(cookie),
        });
        expect(res.statusCode).toBe(200);
      }
      const { rows } = await pool.query(
        "SELECT 1 FROM presence_beats WHERE event_id = $1",
        [eventId],
      );
      expect(rows).toHaveLength(3);

      const { doctors } = await endAndExport(eventId);
      expect(doctors.map((d) => [d.userId, d.minutes])).toEqual([[userId, 3]]);
    });

    it("EARS-5: an event with no captured beats exports nobody", async () => {
      const { eventId } = await liveRoomWithDoctor("doc-empty");
      expect((await endAndExport(eventId)).doctors).toEqual([]);
    });

    it("EARS-5/8: the export is never exposed on a public surface — no presence/minutes endpoint answers, and no registrant PII leaves it", async () => {
      const { eventId, slug, cookie, userId } =
        await liveRoomWithDoctor("doc-boundary");
      for (const path of [
        `/v1/events/${slug}/presence`,
        `/v1/events/${slug}/minutes`,
        `/v1/events/${slug}/room/presence`,
      ]) {
        const res = await app.inject({
          method: "GET",
          url: path,
          headers: cookieHeader(cookie),
        });
        expect(res.statusCode).toBe(404);
      }
      await seedBeat(userId, eventId, at(0));
      const presence = await endAndExport(eventId);
      expect(JSON.stringify(presence)).not.toContain("@ds.test");
      expect(presence.doctors.map((d) => Object.keys(d).sort())).toEqual([
        ["attended", "basis", "completed", "eventId", "minutes", "userId"],
      ]);
    });
  },
);
