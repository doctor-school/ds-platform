import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  type EventLifecycleState,
  type StreamConfig,
  STREAM_PROVIDERS,
  TYPED_STREAM_PROVIDERS,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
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

// 007 EARS-3 — ConfigureStream (PUT /v1/admin/events/:id/stream). The stream
// config is recorded from an EXPLICIT provider in the closed enum
// `rutube | youtube` plus an embed reference (the provider-scoped stream id,
// never a URL to be sniffed). An unknown provider is rejected at config time
// (400) with no config recorded; the config is correctable while `published` and `live` (EARS-32)
// (an idempotent upsert, no state reversal); the persisted config is exactly
// what the 006 room read consumes and the provider is never derived from the
// URL. `platform_admin`-only (EARS-8): a doctor_guest / public caller never
// reaches the command. Runs against dev-stand Postgres + the fake IdP session;
// skips when absent so the shared CI unit job stays green (requirements
// Verification, row 3).
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-3 stream config (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    /** Register + login; return the session cookie value. `role` is granted before login. */
    async function session(
      email: string,
      role: "doctor_guest" | "platform_admin",
    ): Promise<string> {
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);

      if (role === "platform_admin") {
        const { rows } = await pool.query<{ zitadel_sub: string }>(
          "SELECT zitadel_sub FROM users WHERE email = $1",
          [email],
        );
        expect(rows[0]).toBeDefined();
        await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
      }

      // 011 EARS-2: an admin route authenticates ONLY through
      // __Host-ds_admin_session, so a platform_admin principal holds an ADMIN
      // session here, not the doctor-portal one it borrowed in wave 1.
      if (role === "platform_admin") {
        const admin = await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        });
        return admin.sid;
      }

      return signIn(app, email, password, { device });
    }

    /** Build a multipart/form-data body from string fields. */
    function multipartBody(fields: Record<string, string>): {
      body: Buffer;
      contentType: string;
    } {
      const boundary = `----ds590${Math.random().toString(16).slice(2)}`;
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

    const validPayload = {
      title: "ХСН: stream config",
      school: "Кардиология",
      startsAtMsk: "2026-07-17T19:00",
      ...eventClassification(),
      durationMin: 90,
      specialties: ["cardiology"],
    };

    /**
     * Realistic provider-scoped embed refs per the `@ds/schemas`
     * `EMBED_REF_SHAPES` SSOT (#665, #1134): YouTube = the 11-char video id,
     * Rutube = the 32-char lowercase-hex video id, VK = the `oid_id_hash` triple,
     * CDNVideo = the host-allowlisted Aloha-player URL. The accept-loop below
     * inserts each into the real `stream_config` row, exercising the additive DB
     * `stream_provider` enum values end-to-end.
     */
    const VALID_EMBED_REFS: Record<(typeof STREAM_PROVIDERS)[number], string> =
      {
        rutube: "caafe83ff1c6ed38d394635b83ece578",
        youtube: "dQw4w9WgXcQ",
        vk: "-9944999_456239622_5ee41bc00ebc765a",
        cdnvideo:
          "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=kcta544ubo&plid=c263cdf6-253e-400b-a008-d1775d3ee190",
        kinescope: "5b2f8a3c-1d4e-4f60-9a7b-8c9d0e1f2a3b",
      };

    /** Create a fresh draft event through the EARS-1 create endpoint; return its id + slug. */
    async function createDraft(
      cookie: string,
    ): Promise<{ id: string; slug: string }> {
      const mp = multipartBody({ payload: JSON.stringify(validPayload) });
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
      expect(res.statusCode).toBe(201);
      const body = res.json() as { id: string; slug: string };
      createdEventIds.push(body.id);
      return { id: body.id, slug: body.slug };
    }

    /** The event's current `If-Match` (007 EARS-25). */
    async function ifMatch(id: string): Promise<Record<string, string>> {
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return { "if-match": `W/"${rows[0]?.version ?? 1}"` };
    }

    /** PUT the ConfigureStream command. */
    async function configureStream(
      cookie: string | undefined,
      id: string,
      payload: unknown,
      version?: Record<string, string>,
    ) {
      return app.inject({
        method: "PUT",
        url: `/v1/admin/events/${id}/stream`,
        headers: {
          ...device,
          "content-type": "application/json",
          ...(version ?? (await ifMatch(id))),
          ...(cookie ? { ...authHeaders(cookie) } : {}),
        },
        payload: payload as Record<string, unknown>,
      });
    }

    /** Read the persisted stream_config row directly — the exact shape 006 consumes. */
    async function persistedConfig(
      id: string,
    ): Promise<{ provider: string; embed_ref: string } | undefined> {
      const { rows } = await pool.query<{
        provider: string;
        embed_ref: string;
      }>("SELECT provider, embed_ref FROM stream_config WHERE event_id = $1", [
        id,
      ]);
      return rows[0];
    }

    /** Force a persisted lifecycle state (arrange a non-configurable fixture directly). */
    async function forceState(id: string, state: EventLifecycleState) {
      await pool.query("UPDATE events SET state = $1 WHERE id = $2", [
        state,
        id,
      ]);
    }

    /** A closed state of either machine, with what its CHECKs ask for. */
    async function arrange(
      id: string,
      state: EventLifecycleState,
      origin: "platform" | "legacy",
    ) {
      await pool.query(
        `UPDATE events SET state = $1, origin = $2,
           cancelled_from = $3, cancellation_reason = $4
         WHERE id = $5`,
        [
          state,
          origin,
          ...(state === "cancelled" ? ["published", "other"] : [null, null]),
          id,
        ],
      );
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
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
    });

    afterAll(async () => {
      await app.close();
    });

    it("EARS-3: records a config for each provider in the closed enum, and the persisted row is exactly what the 006 room consumes", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");

      for (const provider of TYPED_STREAM_PROVIDERS) {
        const { id } = await createDraft(cookie);
        const embedRef = VALID_EMBED_REFS[provider];

        const res = await configureStream(cookie, id, { provider, embedRef });
        expect(res.statusCode).toBe(200);

        // The detail read surfaces the config the 006 room reads.
        const body = res.json() as { streamConfig: StreamConfig | null };
        expect(body.streamConfig).toEqual({ provider, embedRef });

        // The provider is stored as the explicit enum member — never derived
        // from a URL string. The persisted row is byte-for-byte the 006 read.
        expect(await persistedConfig(id)).toEqual({
          provider,
          embed_ref: embedRef,
        });
      }
    });

    it("EARS-3: an unknown provider is rejected at config time (400) with no config recorded", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);

      const res = await configureStream(cookie, id, {
        provider: "vimeo",
        embedRef: "should-not-persist",
      });
      expect(res.statusCode).toBe(400);
      // No config recorded for the unknown provider (fail before the handler).
      expect(await persistedConfig(id)).toBeUndefined();
    });

    it("EARS-3: a garbage embed id matching no provider shape is rejected (400) with no config recorded (Stage-B «ччсапп», #665)", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);

      // The owner's Stage-B repro: a keyboard-mash token previously persisted
      // with a success banner. The per-provider `EMBED_REF_SHAPES` SSOT now
      // refuses it at the DTO boundary for every provider in the enum.
      for (const provider of TYPED_STREAM_PROVIDERS) {
        const res = await configureStream(cookie, id, {
          provider,
          embedRef: "ччсапп",
        });
        expect(res.statusCode, `garbage id must 400 for ${provider}`).toBe(400);
      }
      expect(await persistedConfig(id)).toBeUndefined();
    });

    it("EARS-3: the config is correctable while published, replacing the reference with no state reversal", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);

      // Author an initial (wrong-for-the-event but well-formed) config while draft.
      expect(
        (
          await configureStream(cookie, id, {
            provider: "rutube",
            embedRef: "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
          })
        ).statusCode,
      ).toBe(200);

      // Publish (draft → published) so the correction happens on a live event.
      // `publish` is conditional (#1593): the arrangement echoes the validator
      // the stream upsert above already bumped.
      const { rows: versionRows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      const pub = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/publish`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "if-match": `"${versionRows[0]?.version ?? 1}"`,
        },
      });
      expect(pub.statusCode).toBe(200);

      // Correct the embed reference while `published` — a plain upsert, not an
      // unpublish. The provider may switch too (still explicit, still enum).
      const fix = await configureStream(cookie, id, {
        provider: "youtube",
        embedRef: "c0rrectedYt",
      });
      expect(fix.statusCode).toBe(200);
      const body = fix.json() as {
        state: EventLifecycleState;
        streamConfig: StreamConfig | null;
      };
      // No state reversal — the event stays `published` (US-3).
      expect(body.state).toBe("published");
      expect(body.streamConfig).toEqual({
        provider: "youtube",
        embedRef: "c0rrectedYt",
      });
      // Exactly one row per event — the correction replaced, not appended.
      expect(await persistedConfig(id)).toEqual({
        provider: "youtube",
        embed_ref: "c0rrectedYt",
      });
    });

    /** The broadcast the platform created for the event (`kinescope-broadcast.e2e-spec.ts`). */
    const broadcast = (id: string, state: "ready" | "creating") =>
      pool.query(
        `INSERT INTO event_kinescope_broadcasts
           (event_id, state, kinescope_event_id, stream_version_seen)
         VALUES ($1, $2, $3, 0)`,
        [id, state, state === "ready" ? VALID_EMBED_REFS.kinescope : null],
      );

    it("007 EARS-32: on a live event every provider gives way to every other one", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);
      await forceState(id, "live");
      await pool.query(
        "DELETE FROM event_kinescope_broadcasts WHERE kinescope_event_id = $1",
        [VALID_EMBED_REFS.kinescope],
      );
      await broadcast(id, "ready");
      // Kinescope and CDNvideo first: the pair the broadcasts run on.
      const providers = [
        "kinescope",
        "cdnvideo",
        ...STREAM_PROVIDERS.filter(
          (p) => p !== "kinescope" && p !== "cdnvideo",
        ),
      ] as const;
      for (const from of providers)
        for (const to of providers) {
          if (from === to) continue;
          for (const provider of [from, to]) {
            const embedRef = VALID_EMBED_REFS[provider];
            const res = await configureStream(
              cookie,
              id,
              provider === "kinescope" ? { provider } : { provider, embedRef },
            );
            expect(res.statusCode, `${from} → ${to}: ${res.body}`).toBe(200);
            expect(res.json()).toMatchObject({
              state: "live",
              streamConfig: { provider, embedRef },
            });
          }
          expect(await persistedConfig(id)).toEqual({
            provider: to,
            embed_ref: VALID_EMBED_REFS[to],
          });
        }
    });

    it("007 EARS-32: Kinescope with no ready broadcast is refused (409) and the stream stays", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);
      const stream = {
        provider: "cdnvideo",
        embedRef: VALID_EMBED_REFS.cdnvideo,
      };
      await configureStream(cookie, id, stream);
      await forceState(id, "live");
      for (const arrangeRecord of [
        () => Promise.resolve(),
        () => broadcast(id, "creating"),
      ]) {
        await arrangeRecord();
        const res = await configureStream(cookie, id, {
          provider: "kinescope",
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({
          code: "KINESCOPE_BROADCAST_NOT_READY",
        });
        expect(await persistedConfig(id)).toEqual({
          provider: stream.provider,
          embed_ref: stream.embedRef,
        });
      }
    });

    it("007 EARS-32: a save read before the room was opened is refused (412) and changes nothing", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);
      const stream = { provider: "rutube", embedRef: VALID_EMBED_REFS.rutube };
      expect((await configureStream(cookie, id, stream)).statusCode).toBe(200);
      for (const command of ["publish", "open"]) {
        const readBefore = await ifMatch(id);
        const done = await app.inject({
          method: "POST",
          url: `/v1/admin/events/${id}/${command}`,
          headers: { ...device, ...authHeaders(cookie), ...readBefore },
        });
        expect(done.statusCode, done.body).toBe(200);
        if (command === "publish") continue;
        const res = await configureStream(
          cookie,
          id,
          { provider: "youtube", embedRef: VALID_EMBED_REFS.youtube },
          readBefore,
        );
        expect(res.statusCode, res.body).toBe(412);
      }
      expect(await persistedConfig(id)).toEqual({
        provider: "rutube",
        embed_ref: VALID_EMBED_REFS.rutube,
      });
    });

    it("007 EARS-32: a stream change is refused (409) in ended, hidden and cancelled and on a legacy event", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(cookie);

      for (const [state, origin] of [
        ["ended", "platform"],
        ["hidden", "platform"],
        ["cancelled", "platform"],
        ["hidden", "legacy"],
        ["in_archive", "legacy"],
      ] as const) {
        await arrange(id, state, origin);
        const res = await configureStream(cookie, id, {
          provider: "rutube",
          embedRef: VALID_EMBED_REFS.rutube,
        });
        expect(res.statusCode, `configure must be refused from ${state}`).toBe(
          409,
        );
        expect(await persistedConfig(id)).toBeUndefined();
      }
    });

    it("EARS-3: configuring a non-existent event is a 404", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const res = await configureStream(
        cookie,
        "00000000-0000-0000-0000-000000000000",
        { provider: "rutube", embedRef: VALID_EMBED_REFS.rutube },
      );
      expect(res.statusCode).toBe(404);
    });

    it("EARS-8: a doctor_guest is refused (401) — the command is never reached, no config recorded", async () => {
      const admin = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(admin);
      const doc = await session(uniqueEmail("doc"), "doctor_guest");
      const res = await configureStream(doc, id, {
        provider: "rutube",
        embedRef: VALID_EMBED_REFS.rutube,
      });
      // 011 EARS-2: refused 401, not 403 — since the admin tier, a doctor-portal cookie authenticates NO admin route, so the request never reaches the role check.
      expect(res.statusCode).toBe(401);
      expect(await persistedConfig(id)).toBeUndefined();
    });

    it("EARS-8: an unauthenticated caller is refused (401) on the stream-config command", async () => {
      const admin = await session(uniqueEmail("admin"), "platform_admin");
      const { id } = await createDraft(admin);
      const res = await configureStream(undefined, id, {
        provider: "rutube",
        embedRef: VALID_EMBED_REFS.rutube,
      });
      expect(res.statusCode).toBe(401);
      expect(await persistedConfig(id)).toBeUndefined();
    });
  },
);
