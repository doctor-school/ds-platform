import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type pg from "pg";
import { ORGANISATION_SIMILAR_LIMIT } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
import { MediaCleanupService } from "../../src/taxonomy/media/media-cleanup.service.js";
import { UploadReconcileService } from "../../src/taxonomy/media/upload-reconcile.service.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { linkedKey, linkedKeys } from "../setup/media-files.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";
import { registerUniqueFakeUserFixture } from "../setup/fixture-registration.js";

// 012 EARS-4 (#1286) — the partner authoring vertical over the REAL stack:
// Fastify + the 011 admin session + Postgres + object storage. It is the SAME
// §5.1 contract the project and expert verticals proved, so this suite asserts
// what is genuinely partner-specific — the slug generated from the TITLE, the
// `logo` media slot, and the absolute-HTTPS website link — plus the reject
// branches whose zero-side-effect guarantee has to hold per entity, not per
// codebase.
//
// Skips when the stand is absent, exactly as the 007 admin suites do.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "012 EARS-4 partner authoring vertical (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let storage: ObjectStorage;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdPartnerIds: string[] = [];
    const usedKeys: string[] = [];
    const createdRoleIds: string[] = [];
    let adminSid: string;
    let otherAdminSid: string;

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    function key(): string {
      const k = randomUUID();
      usedKeys.push(k);
      return k;
    }

    /** Register + grant + establish an ADMIN session; returns its sid. */
    async function adminSession(): Promise<string> {
      const { email, sub } = await registerUniqueFakeUserFixture({
        app,
        pool,
        fake,
        nextEmail: () => uniqueEmail("prt-admin"),
        password,
        consent,
      });
      await fake.grantProjectRole(sub, "platform_admin");
      return (
        await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        })
      ).sid;
    }

    /** A doctor-portal (non-admin) session cookie — the 401 probe. */
    async function doctorCookie(): Promise<string> {
      const email = uniqueEmail("prt-doctor");
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      return signIn(app, email, password, { device });
    }

    function multipartBody(
      fields: Record<string, string>,
      files: {
        field: string;
        filename: string;
        contentType: string;
        body: Buffer;
      }[] = [],
    ): { body: Buffer; contentType: string } {
      const boundary = `----ds1286${Math.random().toString(16).slice(2)}`;
      const chunks: Buffer[] = [];
      for (const [k, v] of Object.entries(fields)) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
          ),
        );
      }
      for (const file of files) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
          ),
        );
        chunks.push(file.body, Buffer.from("\r\n"));
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`));
      return {
        body: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
      };
    }

    async function stillPng(width = 40, height = 30): Promise<Buffer> {
      return sharp({
        create: {
          width,
          height,
          channels: 3,
          background: { r: 20, g: 60, b: 160 },
        },
      })
        .png()
        .toBuffer();
    }

    interface JsonPost {
      payload: Record<string, unknown>;
      sid?: string;
      idempotencyKey?: string;
    }

    async function createJson({ payload, sid, idempotencyKey }: JsonPost) {
      return app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(sid ?? adminSid),
          "content-type": "application/json",
          ...(idempotencyKey === undefined
            ? { "idempotency-key": key() }
            : idempotencyKey === ""
              ? {}
              : { "idempotency-key": idempotencyKey }),
        },
        payload,
      });
    }

    function validPayload(overrides: Record<string, unknown> = {}) {
      return {
        title: `Ромашка ${Math.random().toString(36).slice(2, 8)}`,
        websiteUrl: "https://romashka.example/ru",
        ...overrides,
      };
    }

    /** Track a created partner for cleanup and return its body. */
    async function created(res: { payload: string }) {
      const body = JSON.parse(res.payload) as { id: string };
      createdPartnerIds.push(body.id);
      return body as { id: string; slug: string; version: number } & Record<
        string,
        unknown
      >;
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
      await app.register(multipart, {
        limits: { fileSize: 25 * 1024 * 1024 },
      });
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      storage = app.get<ObjectStorage>(OBJECT_STORAGE);
      adminSid = await adminSession();
      otherAdminSid = await adminSession();
    });

    afterEach(async () => {
      await dropIncident();
      for (const id of createdPartnerIds.splice(0)) {
        await pool.query(
          "DELETE FROM media_cleanup_jobs WHERE entity_id = $1",
          [id],
        );
        await pool.query(
          "DELETE FROM organisation_role_assignments WHERE organisation_id = $1",
          [id],
        );
        await pool.query("DELETE FROM organisations WHERE id = $1", [id]);
      }
      for (const id of createdRoleIds.splice(0)) {
        await pool.query(
          "DELETE FROM organisation_role_assignments WHERE role_id = $1",
          [id],
        );
        await pool.query("DELETE FROM organisation_roles WHERE id = $1", [id]);
      }
      for (const k of usedKeys.splice(0)) {
        await pool.query("DELETE FROM idempotency_keys WHERE key = $1", [k]);
      }
    });

    afterAll(async () => {
      for (const email of createdEmails.splice(0)) {
        await deleteUserFixture(pool, "email", email);
      }
      await app.close();
    });

    // ── Accept branches ────────────────────────────────────────────────────

    it("012 EARS-4: when a platform_admin creates a partner, the system shall persist one retained draft row with a slug generated from the title, version 1 and an ETag", async () => {
      const marker = randomUUID().slice(0, 8);
      const res = await createJson({
        payload: validPayload({ title: `Ромашка ${marker}` }),
      });
      expect(res.statusCode).toBe(201);
      const body = await created(res);
      expect(body).toMatchObject({
        title: `Ромашка ${marker}`,
        websiteUrl: "https://romashka.example/ru",
        status: "draft",
        version: 1,
        logoUrl: null,
        firstPublishedAt: null,
      });
      expect(body).not.toHaveProperty("slugEditable");
      // The slug is derived from the TITLE — a partner has no personal name.
      expect(body.slug).toMatch(/^romashka-/);
      expect(res.headers.etag).toBe('W/"1"');
      expect(res.headers.location).toBe(`/v1/admin/organisations/${body.id}`);

      // The SAME row is what the list and the detail render — no second copy.
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(detail.statusCode).toBe(200);
      expect(JSON.parse(detail.payload)).toMatchObject({
        id: body.id,
        slug: body.slug,
      });
      const list = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations?q=${encodeURIComponent(marker)}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      const listBody = JSON.parse(list.payload) as {
        data: { id: string; websiteUrl: string | null }[];
        total: number;
        page: number;
      };
      expect(listBody.data.map((r) => r.id)).toContain(body.id);
      expect(listBody.page).toBe(1);
    });

    it("012 EARS-4: when the create rides multipart with one logo, the system shall store only canonical WebP bytes under a server-generated key", async () => {
      const source = await stillPng();
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "logo",
          filename: "logo.png",
          contentType: "image/png",
          body: source,
        },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": key(),
        },
        payload: mp.body,
      });
      expect(res.statusCode).toBe(201);
      const body = await created(res);
      expect(body.logoUrl).toBeTypeOf("string");

      const ref = (await linkedKey(
        pool,
        "organisations.logo_file_id",
        body.id,
      ))!;
      // A server-generated key — never a client value, never the filename.
      expect(ref).toMatch(/^taxonomy\/partners\/logos\//);
      expect(ref).not.toContain("logo.png");
      const stored = await storage.getBytes(ref);
      expect(stored).not.toBeNull();
      expect((await sharp(stored!).metadata()).format).toBe("webp");
      // The ORIGINAL bytes never reached storage — the logo slot uses the same
      // #1283 decoder as the cover and photo slots, not a forked pipeline.
      expect(stored!.equals(source)).toBe(false);
    });

    it("012 EARS-4: when a partner is edited with a matching If-Match, the system shall update the same row, bump its version and clear the website on an explicit null", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { websiteUrl: "https://romashka.example/ru/partners" },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        id: body.id,
        websiteUrl: "https://romashka.example/ru/partners",
        version: 2,
      });
      expect(res.headers.etag).toBe('W/"2"');

      // An explicit null CLEARS the optional link; omission would have meant
      // "unchanged", so the two must not be the same request.
      const cleared = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"2"',
        },
        payload: { websiteUrl: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(JSON.parse(cleared.payload)).toMatchObject({
        websiteUrl: null,
        version: 3,
      });
      const { rows } = await pool.query<{ count: string; website_url: null }>(
        "SELECT count(*) FROM organisations WHERE id = $1",
        [body.id],
      );
      expect(Number(rows[0]!.count)).toBe(1);
    });

    it("012 EARS-4: when a logo is replaced or cleared, the system shall enqueue a durable cleanup job for the released key in the same transaction", async () => {
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "logo",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(40, 30),
        },
      ]);
      const createRes = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": key(),
        },
        payload: mp.body,
      });
      const body = await created(createRes);
      const firstRef = (await linkedKey(
        pool,
        "organisations.logo_file_id",
        body.id,
      ))!;

      // Replace with different bytes.
      const mp2 = multipartBody({ payload: JSON.stringify({}) }, [
        {
          field: "logo",
          filename: "b.png",
          contentType: "image/png",
          body: await stillPng(48, 36),
        },
      ]);
      const replace = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp2.contentType,
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: mp2.body,
      });
      expect(replace.statusCode).toBe(200);
      const secondRef = (await linkedKey(
        pool,
        "organisations.logo_file_id",
        body.id,
      ))!;
      // A replacement never overwrites the referenced object in place.
      expect(secondRef).not.toBe(firstRef);

      const jobs = await pool.query<{
        object_key: string;
        status: string;
        execution_state: string;
        cleanup_kind: string;
        entity_kind: string;
        slot: string;
      }>(
        "SELECT object_key, status, execution_state, cleanup_kind, entity_kind, slot FROM media_cleanup_jobs WHERE entity_id = $1",
        [body.id],
      );
      expect(jobs.rows).toHaveLength(1);
      expect(jobs.rows[0]).toMatchObject({
        object_key: firstRef,
        status: "active",
        execution_state: "pending",
        cleanup_kind: "replace",
        entity_kind: "partner",
        slot: "logo",
      });

      // Now CLEAR the current logo — a second obligation, kind `clear`.
      const clear = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"2"',
        },
        payload: { mediaAction: "clear" },
      });
      expect(clear.statusCode).toBe(200);
      expect(JSON.parse(clear.payload)).toMatchObject({ logoUrl: null });
      const kinds = (
        await pool.query<{ cleanup_kind: string }>(
          "SELECT cleanup_kind FROM media_cleanup_jobs WHERE entity_id = $1 ORDER BY created_at",
          [body.id],
        )
      ).rows.map((r) => r.cleanup_kind);
      expect(kinds).toEqual(["replace", "clear"]);
    });

    it("012 EARS-15: the list shall search titles case-insensitively and exclude retired rows by default", async () => {
      const marker = randomUUID().slice(0, 8);
      const body = await created(
        await createJson({
          payload: validPayload({ title: `Ромашка ${marker}` }),
        }),
      );
      // LD-6: ordinary case-insensitive substring search over the title.
      const found = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations?q=${encodeURIComponent(marker.toUpperCase())}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(
        (JSON.parse(found.payload) as { data: { id: string }[] }).data.map(
          (r) => r.id,
        ),
      ).toContain(body.id);

      await pool.query(
        "UPDATE organisations SET status = 'retired', deleted_at = now() WHERE id = $1",
        [body.id],
      );
      const def = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations?q=${marker}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(
        (JSON.parse(def.payload) as { data: { id: string }[] }).data.map(
          (r) => r.id,
        ),
      ).not.toContain(body.id);

      const withRetired = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations?q=${marker}&includeRetired=true`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(
        (
          JSON.parse(withRetired.payload) as { data: { id: string }[] }
        ).data.map((r) => r.id),
      ).toContain(body.id);

      // The detail route addresses a retired row directly (restore path input).
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(detail.statusCode).toBe(200);
      expect(JSON.parse(detail.payload)).toMatchObject({ status: "retired" });
    });

    // ── Reject branches ───────────────────────────────────────────────────

    it("012 EARS-16: when the caller has no admin session, the system shall refuse with a Problem Details body and no row", async () => {
      const before = await partnerCount();
      const anon = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: { ...device, "content-type": "application/json" },
        payload: validPayload(),
      });
      expect(anon.statusCode).toBe(401);

      // A DOCTOR-portal session is not an admin session (011 EARS-2).
      const doctor = await doctorCookie();
      const wrongTier = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${doctor}`,
          "idempotency-key": randomUUID(),
        },
        payload: validPayload(),
      });
      expect(wrongTier.statusCode).toBe(401);
      expect(await partnerCount()).toBe(before);
    });

    it("012 EARS-17: when the Idempotency-Key is missing or non-canonical, the system shall refuse before any row is written", async () => {
      const before = await partnerCount();
      const missing = await createJson({
        payload: validPayload(),
        idempotencyKey: "",
      });
      expect(missing.statusCode).toBe(428);
      expect(problem(missing).errorCode).toBe("IDEMPOTENCY_KEY_REQUIRED");
      expect(problem(missing).traceId).toBeTypeOf("string");
      expect(missing.headers["content-type"]).toContain(
        "application/problem+json",
      );

      const upper = await createJson({
        payload: validPayload(),
        idempotencyKey: randomUUID().toUpperCase(),
      });
      expect(upper.statusCode).toBe(400);
      expect(problem(upper).errorCode).toBe("IDEMPOTENCY_KEY_INVALID");
      expect(await partnerCount()).toBe(before);
    });

    it("012 EARS-17: when the same key is retried with identical input, the system shall replay the stored response instead of creating a second row", async () => {
      const k = key();
      const payload = validPayload();
      const first = await createJson({ payload, idempotencyKey: k });
      expect(first.statusCode).toBe(201);
      const body = await created(first);

      const replay = await createJson({ payload, idempotencyKey: k });
      expect(replay.statusCode).toBe(201);
      expect((JSON.parse(replay.payload) as { id: string }).id).toBe(body.id);
      expect(replay.headers.etag).toBe('W/"1"');
      const { rows } = await pool.query(
        "SELECT count(*) FROM organisations WHERE slug = $1",
        [body.slug],
      );
      expect(Number(rows[0]!.count)).toBe(1);
    });

    it("012 EARS-17: when the same key carries different input or a different actor, the system shall refuse with IDEMPOTENCY_KEY_REUSED", async () => {
      const k = key();
      const first = await createJson({
        payload: validPayload(),
        idempotencyKey: k,
      });
      await created(first);

      const differentInput = await createJson({
        payload: validPayload({ title: "Совсем другой партнёр" }),
        idempotencyKey: k,
      });
      expect(differentInput.statusCode).toBe(409);
      expect(problem(differentInput).errorCode).toBe("IDEMPOTENCY_KEY_REUSED");

      const differentActor = await createJson({
        payload: validPayload(),
        idempotencyKey: k,
        sid: otherAdminSid,
      });
      expect(differentActor.statusCode).toBe(409);
      expect(problem(differentActor).errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
    });

    it("EARS-20: when partner create carries a slug, the system shall reject it without mutation", async () => {
      const before = await partnerCount();
      const body = await created(await createJson({ payload: validPayload() }));
      const clash = await createJson({
        payload: validPayload({ slug: body.slug }),
      });
      expect(clash.statusCode).toBe(400);
      expect(problem(clash).errorCode).toBe("VALIDATION_FAILED");
      expect(await partnerCount()).toBe(before + 1);
    });

    it("EARS-20: same-title, retained and concurrent partner collisions shall allocate distinct stable slugs", async () => {
      const marker = randomUUID().slice(0, 8);
      const title = `Stable partner ${marker}`;
      const first = await created(
        await createJson({ payload: validPayload({ title }) }),
      );
      await pool.query(
        "UPDATE organisations SET status = 'retired', deleted_at = now() WHERE id = $1",
        [first.id],
      );
      const second = await created(
        await createJson({ payload: validPayload({ title }) }),
      );
      expect(second.slug).toBe(`stable-partner-${marker}-2`);

      const concurrentTitle = `Concurrent partner ${marker}`;
      const responses = await Promise.all([
        createJson({ payload: validPayload({ title: concurrentTitle }) }),
        createJson({ payload: validPayload({ title: concurrentTitle }) }),
      ]);
      expect(responses.map((response) => response.statusCode).sort()).toEqual([
        201, 201,
      ]);
      const bodies = responses.map(
        (response) => JSON.parse(response.payload) as { slug: string },
      );
      expect(bodies.map(({ slug }) => slug).sort()).toEqual(
        [
          `concurrent-partner-${marker}`,
          `concurrent-partner-${marker}-2`,
        ].sort(),
      );
    });

    it("EARS-20: a partner title with no transliterable base shall receive a system fallback", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ title: "🫀🧠" }) }),
      );
      expect(body.slug).toMatch(/^partner(?:-\d+)?$/);
    });

    it("EARS-20: when partner PATCH carries a slug, the system shall reject it and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { slug: "sovsem-drugoy-adres" },
      });
      expect(res.statusCode).toBe(400);
      expect(problem(res).errorCode).toBe("VALIDATION_FAILED");
      const { rows } = await pool.query<{ slug: string; version: number }>(
        "SELECT slug, version FROM organisations WHERE id = $1",
        [body.id],
      );
      expect(rows[0]).toMatchObject({ slug: body.slug, version: 1 });
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(JSON.parse(detail.payload)).not.toHaveProperty("slugEditable");

      // A normal title edit retains the system-owned address.
      const echo = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { title: "Ромашка (правка)" },
      });
      expect(echo.statusCode).toBe(200);
      expect(JSON.parse(echo.payload)).toMatchObject({
        slug: body.slug,
        title: "Ромашка (правка)",
        version: 2,
      });
    });

    it("012 EARS-17: when If-Match is absent or stale, the system shall answer 428 then 412 and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const absent = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
        },
        payload: { title: "Без предусловия" },
      });
      expect(absent.statusCode).toBe(428);
      expect(problem(absent).errorCode).toBe("PRECONDITION_REQUIRED");

      const stale = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"99"',
        },
        payload: { title: "Устаревшая версия" },
      });
      expect(stale.statusCode).toBe(412);
      expect(problem(stale).errorCode).toBe("PRECONDITION_FAILED");
      const { rows } = await pool.query<{ title: string; version: number }>(
        "SELECT title, version FROM organisations WHERE id = $1",
        [body.id],
      );
      expect(rows[0]!.version).toBe(1);
      expect(rows[0]!.title).toBe(body.title);
    });

    it("012 EARS-16: when client JSON supplies a storage reference, an unknown field or a non-HTTPS website, the system shall refuse with VALIDATION_FAILED", async () => {
      const before = await partnerCount();
      const storageRef = await createJson({
        payload: validPayload({ logoRef: "taxonomy/partners/logos/x.webp" }),
      });
      expect(storageRef.statusCode).toBe(400);
      expect(problem(storageRef).errorCode).toBe("VALIDATION_FAILED");

      // A partner link is rendered into public pages, so anything other than an
      // absolute https:// origin is refused at the contract edge — `http:` would
      // downgrade the outbound link and `javascript:` would be an injection.
      for (const bad of [
        "http://romashka.example",
        "//romashka.example",
        "/about",
        "javascript:alert(1)",
        "romashka.example",
      ]) {
        const res = await createJson({
          payload: validPayload({ websiteUrl: bad }),
        });
        expect(res.statusCode, `websiteUrl ${bad} must be refused`).toBe(400);
        expect(problem(res).errorCode).toBe("VALIDATION_FAILED");
      }
      expect(await partnerCount()).toBe(before);
    });

    it("012 EARS-16: when the multipart request carries no file, the wrong part name or two files, the system shall refuse before upload", async () => {
      const before = await partnerCount();
      const objectsBefore = await logoObjectCount();
      const payload = JSON.stringify(validPayload());

      const noFile = multipartBody({ payload });
      const noFileRes = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": noFile.contentType,
          "idempotency-key": randomUUID(),
        },
        payload: noFile.body,
      });
      expect(noFileRes.statusCode).toBe(415);
      expect(problem(noFileRes).errorCode).toBe("UNSUPPORTED_MEDIA_TYPE");

      // `photo` is the EXPERT slot and `cover` the PROJECT one — on a partner
      // both are wrong part names.
      for (const wrongField of ["photo", "cover"]) {
        const wrongName = multipartBody({ payload }, [
          {
            field: wrongField,
            filename: "c.png",
            contentType: "image/png",
            body: await stillPng(),
          },
        ]);
        const wrongNameRes = await app.inject({
          method: "POST",
          url: "/v1/admin/organisations",
          headers: {
            ...device,
            ...adminHeaders(adminSid),
            "content-type": wrongName.contentType,
            "idempotency-key": randomUUID(),
          },
          payload: wrongName.body,
        });
        expect(wrongNameRes.statusCode).toBe(400);
        expect(problem(wrongNameRes).errorCode).toBe("MEDIA_INPUT_CONFLICT");
      }

      const twoFiles = multipartBody({ payload }, [
        {
          field: "logo",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(),
        },
        {
          field: "logo",
          filename: "b.png",
          contentType: "image/png",
          body: await stillPng(44, 30),
        },
      ]);
      const twoFilesRes = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": twoFiles.contentType,
          "idempotency-key": randomUUID(),
        },
        payload: twoFiles.body,
      });
      expect(twoFilesRes.statusCode).toBe(400);
      expect(problem(twoFilesRes).errorCode).toBe("MEDIA_INPUT_CONFLICT");

      expect(await partnerCount()).toBe(before);
      expect(await logoObjectCount()).toBe(objectsBefore);
    });

    it("012 EARS-4: when a logo file rides a mediaAction clear, the system shall refuse with MEDIA_INPUT_CONFLICT and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const mp = multipartBody(
        { payload: JSON.stringify({ mediaAction: "clear" }) },
        [
          {
            field: "logo",
            filename: "a.png",
            contentType: "image/png",
            body: await stillPng(),
          },
        ],
      );
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: mp.body,
      });
      expect(res.statusCode).toBe(400);
      expect(problem(res).errorCode).toBe("MEDIA_INPUT_CONFLICT");
      const { rows } = await pool.query<{
        version: number;
        logo_file_id: null;
      }>("SELECT version, logo_file_id FROM organisations WHERE id = $1", [
        body.id,
      ]);
      expect(rows[0]).toMatchObject({ version: 1, logo_file_id: null });
    });

    it("012 EARS-4: when the logo is a GIF or an animated container, the system shall refuse with MEDIA_INVALID and write no row", async () => {
      const before = await partnerCount();
      const gif = await sharp({
        create: {
          width: 8,
          height: 8,
          channels: 3,
          background: { r: 0, g: 0, b: 0 },
        },
      })
        .gif()
        .toBuffer();
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "logo",
          filename: "a.gif",
          contentType: "image/gif",
          body: gif,
        },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": randomUUID(),
        },
        payload: mp.body,
      });
      expect(res.statusCode).toBe(400);
      expect(problem(res).errorCode).toBe("MEDIA_INVALID");
      expect(await partnerCount()).toBe(before);
    });

    it("012 EARS-4: when an unknown partner id is addressed, the system shall answer 404 RESOURCE_NOT_FOUND without disclosing anything", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${randomUUID()}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode).toBe(404);
      expect(problem(res).errorCode).toBe("RESOURCE_NOT_FOUND");
      // A slug is not an admin address — the admin surface is id-only.
      const bySlug = await app.inject({
        method: "GET",
        url: "/v1/admin/organisations/romashka",
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(bySlug.statusCode).toBe(404);
    });

    it("012 EARS-4: when a partner mutation commits, feature 010 shall hold an attributed audit row of ordinary columns", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const { rows } = await pool.query<{
        event_type: string;
        subject_id: string | null;
      }>(
        `SELECT event_type, subject_id FROM audit_ledger
          WHERE metadata->'pk'->>'id' = $1`,
        [body.id],
      );
      expect(rows.map((r) => r.event_type)).toContain(
        "data.organisations.insert",
      );
      expect(rows[0]!.subject_id).not.toBeNull();
    });

    // ── 012 EARS-5: publish completeness (#1287) ──────────────────────────
    //
    // Beside the title an organisation needs one thing: an active role (032
    // EARS-6, below). `logoUrl` / `websiteUrl` are nullable on `PublicPartner`
    // (§5.2), so a titled row with a role IS a complete public projection. These
    // cases pin that, so a later "tighten it up" cannot silently make the bare
    // organisation unpublishable.

    async function publishPartner(
      id: string,
      version: number,
      overrides: {
        ifMatch?: string | null;
        idempotencyKey?: string | null;
        sid?: string;
      } = {},
    ) {
      const ifMatch =
        overrides.ifMatch === undefined ? `W/"${version}"` : overrides.ifMatch;
      const idempotencyKey =
        overrides.idempotencyKey === undefined
          ? key()
          : overrides.idempotencyKey;
      return app.inject({
        method: "POST",
        url: `/v1/admin/organisations/${id}/publish`,
        headers: {
          ...device,
          ...adminHeaders(overrides.sid ?? adminSid),
          ...(ifMatch === null ? {} : { "if-match": ifMatch }),
          ...(idempotencyKey === null
            ? {}
            : { "idempotency-key": idempotencyKey }),
        },
      });
    }

    async function partnerRow(id: string) {
      const { rows } = await pool.query<{
        status: string;
        version: number;
        first_published_at: Date | null;
      }>(
        "SELECT status, version, first_published_at FROM organisations WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    async function auditRowCount(id: string): Promise<number> {
      const { rows } = await pool.query<{ count: string }>(
        "SELECT count(*) FROM audit_ledger WHERE metadata->'pk'->>'id' = $1",
        [id],
      );
      return Number(rows[0]!.count);
    }

    it("012 EARS-5.1: when a draft partner is published, the system shall stamp first_published_at once, bump the ETag and write the audit row in the same transaction", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      const auditBefore = await auditRowCount(body.id);

      const res = await publishPartner(body.id, 1);
      expect(res.statusCode).toBe(200);
      const published = JSON.parse(res.payload) as {
        status: string;
        version: number;
        firstPublishedAt: string | null;
      };
      expect(published).toMatchObject({ status: "published", version: 2 });
      expect(published.firstPublishedAt).toBeTypeOf("string");
      expect(res.headers.etag).toBe('W/"2"');

      const row = await partnerRow(body.id);
      expect(row.status).toBe("published");
      expect(row.first_published_at).toEqual(
        new Date(published.firstPublishedAt!),
      );
      // Feature 010 writes the ledger row inside the SAME transaction as the
      // status change: had it been an after-the-fact side effect, this read
      // could observe the published row with no ledger entry behind it.
      expect(await auditRowCount(body.id)).toBeGreaterThan(auditBefore);
    });

    it("012 EARS-5.11: when a partner carries no logo, no website and no project relation, the system shall still publish it", async () => {
      const body = await created(
        await createJson({
          payload: {
            title: `Ромашка ${randomUUID().slice(0, 8)}`,
            roleIds: [INVESTOR],
          },
        }),
      );
      expect(body).toMatchObject({ logoUrl: null, websiteUrl: null });

      const res = await publishPartner(body.id, 1);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        status: "published",
        logoUrl: null,
        websiteUrl: null,
      });
    });

    it("012 EARS-5.12: when an already-published partner is published again, the system shall answer 409 INVALID_TRANSITION and change nothing", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      expect((await publishPartner(body.id, 1)).statusCode).toBe(200);
      const stamped = (await partnerRow(body.id)).first_published_at;

      const again = await publishPartner(body.id, 2);
      expect(again.statusCode).toBe(409);
      expect(problem(again).errorCode).toBe("INVALID_TRANSITION");
      const after = await partnerRow(body.id);
      expect(after).toMatchObject({ status: "published", version: 2 });
      // Write-once: a refused second publish must not re-stamp the date that
      // pins the slug (LD-3).
      expect(after.first_published_at).toEqual(stamped);
    });

    it("012 EARS-5.13: when the publish carries no If-Match, a stale If-Match or no Idempotency-Key, the system shall answer 428/412/428 and change nothing", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );

      const absent = await publishPartner(body.id, 1, { ifMatch: null });
      expect(absent.statusCode).toBe(428);
      expect(problem(absent).errorCode).toBe("PRECONDITION_REQUIRED");

      const stale = await publishPartner(body.id, 1, { ifMatch: 'W/"99"' });
      expect(stale.statusCode).toBe(412);
      expect(problem(stale).errorCode).toBe("PRECONDITION_FAILED");

      const garbage = await publishPartner(body.id, 1, {
        ifMatch: "not-an-etag",
      });
      expect([412, 428]).toContain(garbage.statusCode);

      const noKey = await publishPartner(body.id, 1, { idempotencyKey: null });
      expect(noKey.statusCode).toBe(428);

      expect(await partnerRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
      });
    });

    it("012 EARS-17: when a publish quotes an If-Match a committed edit has already superseded, the system shall answer 412 with zero row and zero audit mutation, and a re-read shall still publish it", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );

      // Real drift rather than a fabricated validator: the edit lands, so the
      // etag the second operator is still holding describes the previous row.
      const patched = await app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { title: "Партнёр после правки" },
      });
      expect(patched.statusCode, patched.payload).toBe(200);

      const before = await auditRowCount(body.id);
      const stale = await publishPartner(body.id, 1);
      expect(stale.statusCode).toBe(412);
      expect(problem(stale).errorCode).toBe("PRECONDITION_FAILED");
      const unmoved = await partnerRow(body.id);
      expect(unmoved).toMatchObject({ status: "draft", version: 2 });
      expect(unmoved.first_published_at).toBeNull();
      expect(await auditRowCount(body.id)).toBe(before);

      // The refusal is not a dead end: the current validator still publishes.
      const fresh = await publishPartner(body.id, 2);
      expect(fresh.statusCode, fresh.payload).toBe(200);
      expect(await partnerRow(body.id)).toMatchObject({
        status: "published",
        version: 3,
      });
    });

    it("012 EARS-5.13: when the exact publish request is retried, the system shall replay the stored outcome instead of transitioning twice", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      const reused = key();

      const first = await publishPartner(body.id, 1, {
        idempotencyKey: reused,
      });
      expect(first.statusCode).toBe(200);
      const replay = await publishPartner(body.id, 1, {
        idempotencyKey: reused,
      });
      expect(replay.statusCode).toBe(200);
      // Value-identical, not byte-identical: the stored body round-trips through
      // jsonb, which does not preserve key order. What EARS-17 promises is the
      // same OUTCOME, and a deep comparison is exactly that promise.
      expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
      expect(replay.headers.etag).toBe(first.headers.etag);
      // One transition, not two: the replay must not have bumped the version.
      expect(await partnerRow(body.id)).toMatchObject({ version: 2 });
    });

    it("012 EARS-5.14: when a non-public partner is addressed on the public surface, the system shall answer exactly as it does for an unknown one", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      const draft = await app.inject({
        method: "GET",
        url: `/v1/public/partners/${body.slug}/projects`,
        headers: device,
      });
      const unknown = await app.inject({
        method: "GET",
        url: `/v1/public/partners/${randomUUID()}/projects`,
        headers: device,
      });
      expect(draft.statusCode).toBe(404);
      expect(unknown.statusCode).toBe(404);
      // Indistinguishable: same status AND same error code, so a probe cannot
      // learn that a draft partner exists behind this slug.
      expect(problem(draft).errorCode).toBe(problem(unknown).errorCode);

      // Once published, the SAME address answers — proving the 404 above was
      // the visibility allow-list and not a missing route.
      expect((await publishPartner(body.id, 1)).statusCode).toBe(200);
      const visible = await app.inject({
        method: "GET",
        url: `/v1/public/partners/${body.slug}/projects`,
        headers: device,
      });
      expect(visible.statusCode).toBe(200);
    });

    // ── helpers ───────────────────────────────────────────────────────────

    function problem(res: { payload: string }): {
      errorCode: string;
      traceId: string;
      errors?: { path: string; message: string }[];
    } {
      return JSON.parse(res.payload) as {
        errorCode: string;
        traceId: string;
        errors?: { path: string; message: string }[];
      };
    }

    async function partnerCount(): Promise<number> {
      const { rows } = await pool.query("SELECT count(*) FROM organisations");
      return Number(rows[0]!.count);
    }

    /** How many partner-logo objects the store currently holds. */
    async function logoObjectCount(): Promise<number> {
      let present = 0;
      for (const ref of await linkedKeys(pool, "organisations.logo_file_id")) {
        if (await storage.exists(ref)) present += 1;
      }
      return present;
    }

    // ── 032 EARS-1 / EARS-2 / EARS-13 — the organisation registry (#3492) ──

    const INVESTOR = "03200000-0000-4000-8000-000000000001";
    const CLINICAL_BASE = "03200000-0000-4000-8000-000000000002";

    async function patchJson(
      id: string,
      version: number,
      payload: Record<string, unknown>,
      sid = adminSid,
    ) {
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/organisations/${id}`,
        headers: {
          ...device,
          ...adminHeaders(sid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": `W/"${version}"`,
        },
        payload,
      });
    }

    /** A role row written straight to the book, optionally already retired. */
    async function fixtureRole(retired = false): Promise<string> {
      const tag = Math.random().toString(36).slice(2, 8);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO organisation_roles (slug, title, status, deleted_at)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [
          `e2e-role-${tag}`,
          `Роль ${tag}`,
          retired ? "retired" : "active",
          retired ? new Date() : null,
        ],
      );
      createdRoleIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function heldRoleIds(id: string): Promise<string[]> {
      const { rows } = await pool.query<{ role_id: string }>(
        "SELECT role_id FROM organisation_role_assignments WHERE organisation_id = $1 ORDER BY role_id",
        [id],
      );
      return rows.map((r) => r.role_id);
    }

    it("032 EARS-1: when a platform_admin creates an organisation with every field, the system shall persist one row with the description, the roles and both display rules and render it on the detail and the list", async () => {
      const title = `Организация ${Math.random().toString(36).slice(2, 8)}`;
      const res = await createJson({
        payload: {
          title: `  ${title}  `,
          websiteUrl: "https://org.example",
          description: "  Фармацевтическая компания  ",
          roleIds: [INVESTOR, CLINICAL_BASE],
          publicNameVisible: true,
          publicLogoVisible: false,
        },
      });
      expect(res.statusCode).toBe(201);
      const body = await created(res);
      expect(body).toMatchObject({
        title,
        websiteUrl: "https://org.example",
        description: "Фармацевтическая компания",
        publicNameVisible: true,
        publicLogoVisible: false,
        status: "draft",
        version: 1,
      });
      expect(
        (body.roles as { slug: string; status: string }[]).map((r) => [
          r.slug,
          r.status,
        ]),
      ).toEqual([
        ["investor", "active"],
        ["clinical-base", "active"],
      ]);
      expect(await heldRoleIds(body.id)).toEqual(
        [INVESTOR, CLINICAL_BASE].sort(),
      );

      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(JSON.parse(detail.payload)).toEqual(body);

      const list = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations?q=${encodeURIComponent(title)}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      const row = (
        JSON.parse(list.payload) as { data: { id: string; roles: unknown[] }[] }
      ).data.find((r) => r.id === body.id);
      expect(row?.roles).toHaveLength(2);
    });

    it("032 EARS-1: when the display rules are omitted, the system shall store both on and no description", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      expect(body).toMatchObject({
        description: null,
        publicNameVisible: true,
        publicLogoVisible: true,
        roles: [],
      });
    });

    it("032 EARS-1: when the description exceeds 1000 characters or the title 160, the system shall refuse with field-addressed reasons and write no row", async () => {
      const before = await partnerCount();
      const long = await createJson({
        payload: validPayload({ description: "д".repeat(1001) }),
      });
      expect(long.statusCode).toBe(400);
      expect(problem(long).errorCode).toBe("VALIDATION_FAILED");
      expect(JSON.stringify(JSON.parse(long.payload))).toContain("description");
      const longTitle = await createJson({
        payload: validPayload({ title: "т".repeat(161) }),
      });
      expect(longTitle.statusCode).toBe(400);
      expect(JSON.stringify(JSON.parse(longTitle.payload))).toContain("title");
      expect(await partnerCount()).toBe(before);
    });

    it("032 EARS-1: when an edit changes the description and the display rules, the system shall update the same row and an explicit null shall clear the description", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const edited = await patchJson(body.id, 1, {
        description: "Новое описание",
        publicNameVisible: false,
      });
      expect(edited.statusCode).toBe(200);
      expect(JSON.parse(edited.payload)).toMatchObject({
        id: body.id,
        description: "Новое описание",
        publicNameVisible: false,
        publicLogoVisible: true,
        version: 2,
      });
      const cleared = await patchJson(body.id, 2, { description: null });
      expect(JSON.parse(cleared.payload)).toMatchObject({
        description: null,
        version: 3,
      });
    });

    it("032 EARS-33: the setting that hides an organisation from the partners catalogue shall be off by default, save with one audit row and refuse a stale version", async () => {
      const title = `Организация ${randomUUID()}`;
      const body = await created(await createJson({ payload: { title } }));
      expect(body).toMatchObject({ catalogueHidden: false });
      const early = await created(
        await createJson({
          payload: {
            title: `Организация ${randomUUID()}`,
            catalogueHidden: true,
          },
        }),
      );
      expect(early).toMatchObject({ status: "draft", catalogueHidden: true });

      const before = await auditRowCount(body.id);
      const hidden = await patchJson(body.id, 1, { catalogueHidden: true });
      expect(hidden.statusCode, hidden.payload).toBe(200);
      expect(JSON.parse(hidden.payload)).toMatchObject({
        title,
        slug: body.slug,
        publicNameVisible: true,
        publicLogoVisible: true,
        catalogueHidden: true,
        version: 2,
      });
      expect(await auditRowCount(body.id)).toBe(before + 1);

      const stale = await patchJson(body.id, 1, { catalogueHidden: false });
      expect(stale.statusCode).toBe(412);
      expect(await auditRowCount(body.id)).toBe(before + 1);

      // Another field leaves the setting as it is.
      const other = await patchJson(body.id, 2, { description: "Описание" });
      expect(JSON.parse(other.payload)).toMatchObject({
        catalogueHidden: true,
        version: 3,
      });
    });

    it("032 EARS-2: when the roles are saved, the system shall store them as a set and replace it on the next save", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      expect(await heldRoleIds(body.id)).toEqual([INVESTOR]);
      const replaced = await patchJson(body.id, 1, {
        roleIds: [CLINICAL_BASE],
      });
      expect(replaced.statusCode).toBe(200);
      expect(await heldRoleIds(body.id)).toEqual([CLINICAL_BASE]);
      expect(JSON.parse(replaced.payload).version).toBe(2);
      // Omission leaves the set; an empty set is allowed on a draft.
      await patchJson(body.id, 2, { title: `${String(body.title)} 2` });
      expect(await heldRoleIds(body.id)).toEqual([CLINICAL_BASE]);
      const emptied = await patchJson(body.id, 3, { roleIds: [] });
      expect(emptied.statusCode).toBe(200);
      expect(await heldRoleIds(body.id)).toEqual([]);
    });

    it("032 EARS-2: when a role id is unknown or retired and not already held, the system shall refuse with a roleIds field error and change nothing", async () => {
      const retired = await fixtureRole(true);
      const before = await partnerCount();
      for (const roleId of [retired, "0fffffff-0000-4000-8000-000000000000"]) {
        const res = await createJson({
          payload: validPayload({ roleIds: [roleId] }),
        });
        expect(res.statusCode).toBe(400);
        expect(problem(res).errorCode).toBe("VALIDATION_FAILED");
        expect(JSON.stringify(JSON.parse(res.payload))).toContain("roleIds");
      }
      expect(await partnerCount()).toBe(before);

      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      const refused = await patchJson(body.id, 1, {
        roleIds: [INVESTOR, retired],
      });
      expect(refused.statusCode).toBe(400);
      expect(await heldRoleIds(body.id)).toEqual([INVESTOR]);
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM organisations WHERE id = $1",
        [body.id],
      );
      expect(rows[0]!.version).toBe(1);
    });

    it("032 EARS-2: when an organisation already holds a role that is later retired, the system shall keep it on the row, show it retired and accept it on the next save", async () => {
      const role = await fixtureRole(false);
      const body = await created(
        await createJson({
          payload: validPayload({ roleIds: [INVESTOR, role] }),
        }),
      );
      await pool.query(
        "UPDATE organisation_roles SET status = 'retired', deleted_at = now() WHERE id = $1",
        [role],
      );
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      const roles = (
        JSON.parse(detail.payload) as {
          roles: { id: string; status: string }[];
        }
      ).roles;
      expect(roles.find((r) => r.id === role)?.status).toBe("retired");

      const kept = await patchJson(body.id, 1, { roleIds: [INVESTOR, role] });
      expect(kept.statusCode).toBe(200);
      expect(await heldRoleIds(body.id)).toEqual([INVESTOR, role].sort());
    });

    it("032 EARS-13: when a role set changes, feature 010 shall record the assignment rows under the acting administrator", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ roleIds: [INVESTOR] }) }),
      );
      await patchJson(body.id, 1, { roleIds: [CLINICAL_BASE] });
      const { rows } = await pool.query<{
        event_type: string;
        subject_id: string | null;
      }>(
        `SELECT event_type, subject_id FROM audit_ledger
          WHERE metadata->>'table' = 'organisation_role_assignments'
            AND metadata->'pk'->>'organisation_id' = $1
          ORDER BY event_type`,
        [body.id],
      );
      expect(rows.map((r) => r.event_type)).toEqual([
        "data.organisation_role_assignments.delete",
        "data.organisation_role_assignments.insert",
        "data.organisation_role_assignments.insert",
      ]);
      expect(rows.every((r) => r.subject_id !== null)).toBe(true);
    });

    // ── 032 EARS-6 / EARS-7 / EARS-8 — the organisation lifecycle (#3493) ──

    const incident = {
      projects: [] as string[],
      events: [] as string[],
      directions: [] as string[],
      experts: [] as string[],
      schools: [] as string[],
      courses: [] as string[],
      modules: [] as string[],
      lessons: [] as string[],
      steps: [] as string[],
      materials: [] as string[],
    };

    /** Drop what the lifecycle fixtures hung on an organisation, children first. */
    async function dropIncident(): Promise<void> {
      const projects = incident.projects.splice(0);
      const materials = incident.materials.splice(0);
      await pool.query("DELETE FROM feed_entries WHERE material_id = ANY($1)", [
        materials,
      ]);
      await pool.query("DELETE FROM materials WHERE id = ANY($1)", [materials]);
      for (const list of [
        "steps",
        "lessons",
        "modules",
        "courses",
        "schools",
      ] as const) {
        await pool.query(`DELETE FROM learning_${list} WHERE id = ANY($1)`, [
          incident[list].splice(0),
        ]);
      }
      for (const id of incident.events.splice(0)) {
        await deleteEventFixture(pool, id);
      }
      await pool.query(
        "DELETE FROM project_organisations WHERE project_id = ANY($1)",
        [projects],
      );
      await deleteProjectResults(pool, projects);
      await pool.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
      await pool.query("DELETE FROM directions WHERE id = ANY($1)", [
        incident.directions.splice(0),
      ]);
      await pool.query("DELETE FROM experts WHERE id = ANY($1)", [
        incident.experts.splice(0),
      ]);
    }

    async function insertRow(
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> {
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO ${table} (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      const list = table.replace("learning_", "");
      if (list in incident) {
        incident[list as keyof typeof incident].push(rows[0]!.id);
      }
      return rows[0]!.id;
    }

    async function insertOrganisation(
      overrides: Record<string, unknown> = {},
      roleIds: string[] = [INVESTOR],
    ): Promise<{ id: string; slug: string; title: string }> {
      const slug = `o-3493-${randomUUID()}`;
      const title = `Фарма ${slug.slice(7, 13)}`;
      const id = await insertRow("organisations", {
        slug,
        title,
        status: "published",
        first_published_at: new Date("2026-01-15T00:00:00Z"),
        ...overrides,
      });
      createdPartnerIds.push(id);
      for (const roleId of roleIds) await assignRole(id, roleId);
      return { id, slug, title };
    }

    async function assignRole(id: string, roleId: string): Promise<void> {
      await pool.query(
        "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
        [id, roleId],
      );
    }

    async function insertProject(
      organisationId: string,
      opts: {
        status?: "draft" | "published";
        results?: boolean;
        link?: "active" | "retired";
      } = {},
    ): Promise<{ id: string; slug: string; title: string; linkId: string }> {
      const status = opts.status ?? "published";
      const slug = `p-3493-${randomUUID()}`;
      const title = `Проект ${slug.slice(7, 13)}`;
      const id = await insertRow("projects", {
        slug,
        stage: "running",
        default_audience: "doctors",
        title,
        description: "Описание проекта",
        status,
        first_published_at: status === "published" ? new Date() : null,
      });
      if (opts.results ?? true) await seedProjectResult(pool, id);
      const linkId = await insertRow("project_organisations", {
        project_id: id,
        organisation_id: organisationId,
        role_id: INVESTOR,
        is_primary: true,
        ...(opts.link === "retired"
          ? { status: "retired", deleted_at: new Date() }
          : {}),
      });
      return { id, slug, title, linkId };
    }

    async function insertEvent(
      organisationId: string,
      state: "draft" | "published" = "published",
    ): Promise<{ id: string; slug: string; linkId: string }> {
      const slug = `e-3493-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир 3493', 'Кардиология', now() + interval '3 days', 90, $2, ${eventClassificationSql("experts")})
         RETURNING id`,
        [slug, state],
      );
      const id = rows[0]!.id;
      incident.events.push(id);
      const linkId = await insertRow("event_organisations", {
        event_id: id,
        organisation_id: organisationId,
        role_id: INVESTOR,
        is_primary: true,
      });
      return { id, slug, linkId };
    }

    async function insertMaterial(
      organisationId: string,
      status: "draft" | "published" = "published",
    ): Promise<{ id: string; slug: string }> {
      const slug = `m-3493-${randomUUID()}`;
      const id = await insertRow("materials", {
        slug,
        kind: "news",
        title: "Новость 3493",
        partner_organisation_id: organisationId,
        status,
        first_published_at: status === "published" ? new Date() : null,
        body: JSON.stringify({
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Текст" }] },
          ],
        }),
      });
      return { id, slug };
    }

    /** A school with one course; the course names the partner when one is given. */
    async function insertCourse(
      projectId: string,
      partnerId: string | null,
      state: "draft" | "published" = "published",
    ): Promise<{
      id: string;
      slug: string;
      projectId: string;
      moduleId: string;
    }> {
      const directionId = await insertRow("directions", {
        slug: `d-3493-${randomUUID()}`,
        title: `Направление ${randomUUID().slice(0, 8)}`,
      });
      const leadExpertId = await insertRow("experts", {
        slug: `x-3493-${randomUUID()}`,
        family_name: "Петрова",
        given_name: "Анна",
        professional_role: "Кардиолог",
      });
      const schoolId = await insertRow("learning_schools", {
        direction_id: directionId,
        lead_expert_id: leadExpertId,
        project_id: projectId,
        slug: `s-3493-${randomUUID()}`,
        title: "Школа 3493",
        state: "published",
      });
      const slug = `c-3493-${randomUUID()}`;
      const id = await insertRow("learning_courses", {
        school_id: schoolId,
        project_id: projectId,
        slug,
        title: "Курс 3493",
        state,
        partner_organisation_id: partnerId,
      });
      const moduleId = await insertRow("learning_modules", {
        course_id: id,
        position: 1,
        title: "Модуль 1",
      });
      return { id, slug, projectId, moduleId };
    }

    /** A lesson whose steps are the partner's files. */
    async function insertPartnerLesson(
      course: { projectId: string; moduleId: string },
      title: string,
      partnerId: string,
      opts: {
        position?: number;
        state?: "draft" | "published";
        removed?: boolean;
        steps?: number;
      } = {},
    ): Promise<string> {
      const lessonId = await insertRow("learning_lessons", {
        module_id: course.moduleId,
        project_id: course.projectId,
        position: opts.position ?? 1,
        title,
        state: opts.state ?? "published",
      });
      for (let position = 1; position <= (opts.steps ?? 1); position += 1) {
        await insertRow("learning_steps", {
          lesson_id: lessonId,
          position,
          type: "download",
          title: "Памятка",
          duration_min: 3,
          partner_organisation_id: partnerId,
          removed_at: opts.removed ? new Date() : null,
        });
      }
      return lessonId;
    }

    async function lifecycleRow(id: string) {
      const { rows } = await pool.query<{
        slug: string;
        title: string;
        status: string;
        version: number;
        deleted_at: Date | null;
        first_published_at: Date | null;
      }>(
        "SELECT slug, title, status, version, deleted_at, first_published_at FROM organisations WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    /** Every relation of the organisation with its own state — EARS-7 changes none. */
    async function relationStates(id: string): Promise<string[]> {
      const { rows } = await pool.query<{ r: string }>(
        `SELECT 'project:' || id || ':' || status || ':' || version AS r FROM project_organisations WHERE organisation_id = $1
         UNION ALL SELECT 'event:' || id || ':' || status || ':' || version FROM event_organisations WHERE organisation_id = $1
         UNION ALL SELECT 'material:' || id || ':' || status || ':' || version FROM materials WHERE partner_organisation_id = $1
         UNION ALL SELECT 'course:' || id || ':' || state || ':' || version FROM learning_courses WHERE partner_organisation_id = $1
         UNION ALL SELECT 'step:' || id || ':' || version FROM learning_steps WHERE partner_organisation_id = $1
         UNION ALL SELECT 'role:' || role_id FROM organisation_role_assignments WHERE organisation_id = $1
         ORDER BY 1`,
        [id],
      );
      return rows.map((row) => row.r);
    }

    interface ImpactPreview {
      transition: string;
      version: number;
      affected: {
        kind: string;
        id: string;
        title: string;
        slug: string | null;
        status: string;
      }[];
      impactToken: string;
    }

    function readPreview(id: string, transition: string, sid = adminSid) {
      return app.inject({
        method: "GET",
        url: `/v1/admin/organisations/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(sid) },
      });
    }

    async function previewed(
      id: string,
      transition: "retire" | "restore",
    ): Promise<ImpactPreview> {
      const res = await readPreview(id, transition);
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload) as ImpactPreview;
    }

    function confirmMove(
      id: string,
      transition: "retire" | "restore",
      opts: {
        version: number | null;
        token: string | null;
        key?: string | null;
      },
    ) {
      const idempotencyKey = opts.key === undefined ? key() : opts.key;
      return app.inject({
        method: "POST",
        url: `/v1/admin/organisations/${id}/${transition}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          ...(opts.version === null
            ? {}
            : { "if-match": `W/"${opts.version}"` }),
          ...(opts.token === null
            ? {}
            : { "lifecycle-impact-token": opts.token }),
          ...(idempotencyKey === null
            ? {}
            : { "idempotency-key": idempotencyKey }),
        },
        payload: {},
      });
    }

    /** Preview, then confirm exactly what was previewed. */
    async function move(id: string, transition: "retire" | "restore") {
      const preview = await previewed(id, transition);
      return confirmMove(id, transition, {
        version: preview.version,
        token: preview.impactToken,
      });
    }

    /** The command is refused and the row, its relations and the ledger stay. */
    async function expectUntouched(
      id: string,
      run: () => Promise<{ statusCode: number; payload: string }>,
      status: number,
      errorCode: string,
    ) {
      const state = async () => [
        await lifecycleRow(id),
        await relationStates(id),
        await auditRowCount(id),
      ];
      const before = await state();
      const res = await run();
      expect(res.statusCode, res.payload).toBe(status);
      const refusal = problem(res);
      expect(refusal.errorCode).toBe(errorCode);
      expect(await state()).toEqual(before);
      return refusal;
    }

    async function publicJson<T>(url: string): Promise<T> {
      const res = await app.inject({ method: "GET", url, headers: device });
      expect(res.statusCode, `${url} ${res.payload}`).toBe(200);
      return JSON.parse(res.payload) as T;
    }

    async function publicStatus(url: string): Promise<number> {
      return (await app.inject({ method: "GET", url, headers: device }))
        .statusCode;
    }

    const publicCount = async () =>
      (await publicJson<{ count: number }>("/v1/public/organisations/count"))
        .count;

    it("032 EARS-6: when a draft organisation holds no role, the system shall refuse its publish with a field error on roleIds and change nothing", async () => {
      const org = await insertOrganisation(
        { status: "draft", first_published_at: null },
        [],
      );
      const refusal = await expectUntouched(
        org.id,
        () => publishPartner(org.id, 1),
        409,
        "PUBLISH_REQUIREMENTS_NOT_MET",
      );
      expect(refusal.errors?.map((e) => e.path)).toEqual(["roleIds"]);
    });

    it("032 EARS-6: when a draft organisation holds only a retired role, the system shall refuse its publish, and an active role beside it shall make it publishable", async () => {
      const retired = await fixtureRole(true);
      const org = await insertOrganisation(
        { status: "draft", first_published_at: null },
        [retired],
      );
      const refusal = await expectUntouched(
        org.id,
        () => publishPartner(org.id, 1),
        409,
        "PUBLISH_REQUIREMENTS_NOT_MET",
      );
      expect(refusal.errors?.map((e) => e.path)).toEqual(["roleIds"]);

      const edited = await patchJson(org.id, 1, {
        roleIds: [retired, INVESTOR],
      });
      expect(edited.statusCode, edited.payload).toBe(200);
      expect((await publishPartner(org.id, 2)).statusCode).toBe(200);
    });

    it("032 EARS-6: when an edit would leave a published organisation without an active role, the system shall refuse it with the same code and change nothing", async () => {
      const retired = await fixtureRole(true);
      const org = await insertOrganisation({}, [INVESTOR, retired]);
      for (const roleIds of [[], [retired]]) {
        const refusal = await expectUntouched(
          org.id,
          () => patchJson(org.id, 1, { title: "Новое имя", roleIds }),
          409,
          "PUBLISH_REQUIREMENTS_NOT_MET",
        );
        expect(refusal.errors?.map((e) => e.path)).toEqual(["roleIds"]);
      }
      // An edit that keeps an active role, and one that names no roles, are saved.
      expect(
        (await patchJson(org.id, 1, { roleIds: [CLINICAL_BASE] })).statusCode,
      ).toBe(200);
      expect(
        (await patchJson(org.id, 2, { title: `${org.title} 2` })).statusCode,
      ).toBe(200);
    });

    it("032 EARS-6: a draft organisation may be edited down to no role", async () => {
      const org = await insertOrganisation({
        status: "draft",
        first_published_at: null,
      });
      expect((await patchJson(org.id, 1, { roleIds: [] })).statusCode).toBe(
        200,
      );
      expect(await heldRoleIds(org.id)).toEqual([]);
    });

    it("032 EARS-6: when an organisation is published, retired, restored and published again, the system shall set first_published_at once", async () => {
      const org = await insertOrganisation({
        status: "draft",
        first_published_at: null,
      });
      expect((await publishPartner(org.id, 1)).statusCode).toBe(200);
      const first = (await lifecycleRow(org.id)).first_published_at;
      expect(first).not.toBeNull();
      expect((await move(org.id, "retire")).statusCode).toBe(200);
      expect((await move(org.id, "restore")).statusCode).toBe(200);
      expect((await publishPartner(org.id, 4)).statusCode).toBe(200);
      expect(await lifecycleRow(org.id)).toMatchObject({
        status: "published",
        first_published_at: first,
        slug: org.slug,
      });
    });

    it("032 EARS-7: when a platform_admin previews retiring a published organisation, the system shall list every public row that names it — its page, projects, courses, lessons, materials and events — and no hidden one", async () => {
      const org = await insertOrganisation();
      const project = await insertProject(org.id);
      await insertProject(org.id, { status: "draft" });
      await insertProject(org.id, { results: false });
      await insertProject(org.id, { link: "retired" });
      const event = await insertEvent(org.id);
      await insertEvent(org.id, "draft");
      const material = await insertMaterial(org.id);
      await insertMaterial(org.id, "draft");
      const course = await insertCourse(project.id, org.id);
      const hiddenCourse = await insertCourse(project.id, org.id, "draft");
      const lessonId = await insertPartnerLesson(course, "Урок", org.id, {
        steps: 2,
      });
      await insertPartnerLesson(course, "Черновик", org.id, {
        position: 2,
        state: "draft",
      });
      await insertPartnerLesson(course, "Снятый шаг", org.id, {
        position: 3,
        removed: true,
      });
      await insertPartnerLesson(hiddenCourse, "Закрытый курс", org.id);

      const preview = await previewed(org.id, "retire");
      expect(preview).toMatchObject({ transition: "retire", version: 1 });
      expect(preview.affected).toEqual([
        {
          kind: "partner",
          id: org.id,
          title: org.title,
          slug: org.slug,
          status: "published",
        },
        {
          kind: "project↔partner",
          id: project.linkId,
          title: `«${project.title} — ${org.title}»`,
          slug: null,
          status: "active",
        },
        {
          kind: "course",
          id: course.id,
          title: "Курс 3493",
          slug: course.slug,
          status: "published",
        },
        {
          kind: "lesson",
          id: lessonId,
          title: "Урок",
          slug: null,
          status: "published",
        },
        {
          kind: "material",
          id: material.id,
          title: "Новость 3493",
          slug: material.slug,
          status: "published",
        },
        {
          kind: "event↔partner",
          id: event.linkId,
          title: `«Эфир 3493 — ${org.title}»`,
          slug: null,
          status: "active",
        },
      ]);
    });

    it("032 EARS-7: the preview shall list only what names the organisation now — nothing for a draft or a hidden name, no page of its own when it is hidden from the catalogue", async () => {
      const draft = await insertOrganisation({
        status: "draft",
        first_published_at: null,
      });
      const nameless = await insertOrganisation({ public_name_visible: false });
      const hidden = await insertOrganisation({ catalogue_hidden: true });
      for (const org of [draft, nameless, hidden]) await insertProject(org.id);

      expect((await previewed(draft.id, "retire")).affected).toEqual([]);
      expect((await previewed(nameless.id, "retire")).affected).toEqual([]);
      expect(
        (await previewed(hidden.id, "retire")).affected.map((row) => row.kind),
      ).toEqual(["project↔partner"]);
    });

    it("032 EARS-7, EARS-12: when a previewed retire is confirmed, the system shall retire the same row, keep every relation, write one audit row and take the organisation off the public reads and the count", async () => {
      const org = await insertOrganisation();
      const project = await insertProject(org.id);
      const event = await insertEvent(org.id);
      const material = await insertMaterial(org.id);
      const course = await insertCourse(project.id, org.id);
      const relations = await relationStates(org.id);
      const audited = await auditRowCount(org.id);
      const counted = await publicCount();
      const partnersOf = async () =>
        (
          await publicJson<{ data: { id: string }[] }>(
            `/v1/public/projects/${project.slug}/partners`,
          )
        ).data.map((row) => row.id);
      const doctorEmail = uniqueEmail("org-doctor");
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email: doctorEmail, password, consent },
      });
      const cookie = await signIn(app, doctorEmail, password, { device });
      const eventPartners = async () => {
        const res = await app.inject({
          method: "GET",
          url: `/v1/events/${event.slug}/partners`,
          headers: device,
          cookies: { [SESSION_COOKIE_NAME]: cookie },
        });
        expect(res.statusCode, res.payload).toBe(200);
        return res.payload;
      };
      expect(await partnersOf()).toEqual([org.id]);
      expect(await publicStatus(`/v1/public/organisations/${org.slug}`)).toBe(
        200,
      );
      expect(await eventPartners()).toContain(org.title);

      const res = await move(org.id, "retire");
      expect(res.statusCode, res.payload).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        id: org.id,
        status: "retired",
        version: 2,
      });
      expect(res.headers.etag).toBe('W/"2"');

      const row = await lifecycleRow(org.id);
      expect(row).toMatchObject({ status: "retired", slug: org.slug });
      expect(row.deleted_at).not.toBeNull();
      expect(await relationStates(org.id)).toEqual(relations);
      expect(await auditRowCount(org.id)).toBe(audited + 1);
      const { rows } = await pool.query<{ subject_id: string | null }>(
        "SELECT subject_id FROM audit_ledger WHERE metadata->'pk'->>'id' = $1 AND event_type = 'data.organisations.update'",
        [org.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.subject_id).not.toBeNull();

      expect(await publicCount()).toBe(counted - 1);
      expect(await partnersOf()).toEqual([]);
      expect(await eventPartners()).not.toContain(org.title);
      for (const url of [
        `/v1/public/organisations/${org.slug}`,
        `/v1/public/partners/${org.slug}/projects`,
      ]) {
        expect(await publicStatus(url), url).toBe(404);
      }
      for (const url of [
        "/v1/public/organisations?limit=1000",
        `/v1/public/materials/${material.slug}`,
        `/v1/learning/courses/${course.slug}/path`,
      ]) {
        expect(JSON.stringify(await publicJson(url)), url).not.toContain(
          org.title,
        );
      }
      // The pages that named it stay public.
      expect(await publicStatus(`/v1/public/projects/${project.slug}`)).toBe(
        200,
      );
    });

    it("032 EARS-7: when the envelope is tampered with, meant for the other transition or another organisation, or the version is stale, the system shall answer 412 LIFECYCLE_IMPACT_STALE and change nothing", async () => {
      const org = await insertOrganisation();
      const other = await insertOrganisation();
      const { impactToken } = await previewed(org.id, "retire");
      const foreign = (await previewed(other.id, "retire")).impactToken;
      for (const [version, token] of [
        [1, `${impactToken}x`],
        [1, foreign],
        [99, impactToken],
      ] as const) {
        await expectUntouched(
          org.id,
          () => confirmMove(org.id, "retire", { version, token }),
          412,
          "LIFECYCLE_IMPACT_STALE",
        );
      }
      expect((await move(org.id, "retire")).statusCode).toBe(200);
      await expectUntouched(
        org.id,
        () =>
          confirmMove(org.id, "restore", { version: 2, token: impactToken }),
        412,
        "LIFECYCLE_IMPACT_STALE",
      );
    });

    it.each([
      [
        "a project link is retired",
        async (id: string) => {
          const { linkId } = await insertProject(id);
          return () =>
            pool.query(
              "UPDATE project_organisations SET status = 'retired', deleted_at = now(), version = version + 1 WHERE id = $1",
              [linkId],
            );
        },
      ],
      [
        "a hidden project gets its page",
        async (id: string) => {
          const project = await insertProject(id, { results: false });
          return () => seedProjectResult(pool, project.id);
        },
      ],
      ["an event is linked", async (id: string) => () => insertEvent(id)],
      [
        "a draft event becomes public",
        async (id: string) => {
          const event = await insertEvent(id, "draft");
          return () =>
            pool.query("UPDATE events SET state = 'published' WHERE id = $1", [
              event.id,
            ]);
        },
      ],
      ["a material names it", async (id: string) => () => insertMaterial(id)],
      [
        "a course names it",
        async (id: string) => {
          const project = await insertProject(id);
          return () => insertCourse(project.id, id);
        },
      ],
      [
        "a lesson step names it",
        async (id: string) => {
          const project = await insertProject(id);
          const course = await insertCourse(project.id, null);
          return () => insertPartnerLesson(course, "Урок", id);
        },
      ],
    ])(
      "032 EARS-7: when after the preview %s, the system shall answer 412 LIFECYCLE_IMPACT_STALE and change nothing",
      async (_what, arrange) => {
        const org = await insertOrganisation();
        const change = await arrange(org.id);
        const preview = await previewed(org.id, "retire");
        await change();
        await expectUntouched(
          org.id,
          () =>
            confirmMove(org.id, "retire", {
              version: preview.version,
              token: preview.impactToken,
            }),
          412,
          "LIFECYCLE_IMPACT_STALE",
        );
        expect((await move(org.id, "retire")).statusCode).toBe(200);
      },
    );

    it("032 EARS-13: a retire without its key, version or preview shall be refused, and an exact retry shall replay the stored outcome", async () => {
      const org = await insertOrganisation();
      const { impactToken: token } = await previewed(org.id, "retire");
      for (const [opts, errorCode] of [
        [{ version: 1, token, key: null }, "IDEMPOTENCY_KEY_REQUIRED"],
        [{ version: null, token }, "PRECONDITION_REQUIRED"],
        [{ version: 1, token: null }, "LIFECYCLE_IMPACT_REQUIRED"],
      ] as const) {
        await expectUntouched(
          org.id,
          () => confirmMove(org.id, "retire", opts),
          428,
          errorCode,
        );
      }
      const k = key();
      const first = await confirmMove(org.id, "retire", {
        version: 1,
        token,
        key: k,
      });
      const replay = await confirmMove(org.id, "retire", {
        version: 1,
        token,
        key: k,
      });
      expect(first.statusCode, first.payload).toBe(200);
      expect(replay.statusCode).toBe(200);
      expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
      expect((await lifecycleRow(org.id)).version).toBe(2);
    });

    it("032 EARS-7, EARS-8: a transition that does not apply, an unknown one and an unknown organisation shall be refused", async () => {
      const org = await insertOrganisation();
      expect(problem(await readPreview(org.id, "restore")).errorCode).toBe(
        "INVALID_TRANSITION",
      );
      expect((await readPreview(org.id, "delete")).statusCode).toBe(400);
      expect((await readPreview(randomUUID(), "retire")).statusCode).toBe(404);
      expect((await move(org.id, "retire")).statusCode).toBe(200);
      expect(problem(await readPreview(org.id, "retire")).errorCode).toBe(
        "INVALID_TRANSITION",
      );
      // A retired organisation is not published past its restore.
      await expectUntouched(
        org.id,
        () => publishPartner(org.id, 2),
        409,
        "INVALID_TRANSITION",
      );
    });

    it("032 EARS-8, EARS-12: when a retired organisation is restored, the system shall return the same row to draft with its fields, roles and links, and only a later publish shall make it public and counted", async () => {
      const org = await insertOrganisation(
        { description: "О компании", public_logo_visible: false },
        [INVESTOR, CLINICAL_BASE],
      );
      const project = await insertProject(org.id);
      const relations = await relationStates(org.id);
      expect((await move(org.id, "retire")).statusCode).toBe(200);
      const counted = await publicCount();
      const audited = await auditRowCount(org.id);

      expect((await previewed(org.id, "restore")).affected).toEqual([]);
      const res = await move(org.id, "restore");
      expect(res.statusCode, res.payload).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        id: org.id,
        slug: org.slug,
        title: org.title,
        description: "О компании",
        publicNameVisible: true,
        publicLogoVisible: false,
        status: "draft",
        version: 3,
      });
      expect(await lifecycleRow(org.id)).toMatchObject({
        status: "draft",
        deleted_at: null,
        first_published_at: new Date("2026-01-15T00:00:00Z"),
      });
      expect(await relationStates(org.id)).toEqual(relations);
      expect(await auditRowCount(org.id)).toBe(audited + 1);
      expect(await publicCount()).toBe(counted);
      expect(await publicStatus(`/v1/public/organisations/${org.slug}`)).toBe(
        404,
      );

      expect((await publishPartner(org.id, 3)).statusCode).toBe(200);
      expect(await publicCount()).toBe(counted + 1);
      expect(await publicStatus(`/v1/public/organisations/${org.slug}`)).toBe(
        200,
      );
      expect(
        (
          await publicJson<{ data: { id: string }[] }>(
            `/v1/public/projects/${project.slug}/partners`,
          )
        ).data.map((row) => row.id),
      ).toEqual([org.id]);
    });

    it("032 EARS-8: an organisation whose only role was retired meanwhile shall be restored, and published again only with an active role", async () => {
      const role = await fixtureRole();
      const org = await insertOrganisation({}, [role]);
      expect((await move(org.id, "retire")).statusCode).toBe(200);
      await pool.query(
        "UPDATE organisation_roles SET status = 'retired', deleted_at = now() WHERE id = $1",
        [role],
      );
      expect((await move(org.id, "restore")).statusCode).toBe(200);
      await expectUntouched(
        org.id,
        () => publishPartner(org.id, 3),
        409,
        "PUBLISH_REQUIREMENTS_NOT_MET",
      );
    });

    it("032 EARS-13: a caller who is not a platform_admin shall be refused on every lifecycle route and change nothing", async () => {
      const org = await insertOrganisation();
      const cookie = await doctorCookie();
      const before = await lifecycleRow(org.id);
      for (const [method, path] of [
        ["GET", "lifecycle-impact?transition=retire"],
        ["POST", "retire"],
        ["POST", "restore"],
        ["POST", "publish"],
      ] as const) {
        for (const cookies of [{}, { [SESSION_COOKIE_NAME]: cookie }]) {
          const res = await app.inject({
            method,
            url: `/v1/admin/organisations/${org.id}/${path}`,
            headers: device,
            cookies: cookies as Record<string, string>,
          });
          expect([401, 403], `${method} ${path}`).toContain(res.statusCode);
        }
      }
      expect(await lifecycleRow(org.id)).toEqual(before);
    });

    // ── 032 EARS-9 / EARS-10 — search, filters, look-alikes (#3495) ────────

    interface ReadRow {
      id: string;
      title: string;
    }

    async function readAdmin(path: string, params: Record<string, string>) {
      return app.inject({
        method: "GET",
        url: `/v1/admin/organisations${path}?${new URLSearchParams(params).toString()}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
    }

    async function listed(params: Record<string, string>) {
      const res = await readAdmin("", params);
      expect(res.statusCode, res.payload).toBe(200);
      const body = JSON.parse(res.payload) as {
        data: ReadRow[];
        total: number;
      };
      return { ids: body.data.map((row) => row.id), total: body.total };
    }

    async function similar(params: Record<string, string>): Promise<ReadRow[]> {
      const res = await readAdmin("/similar", params);
      expect(res.statusCode, res.payload).toBe(200);
      return (JSON.parse(res.payload) as { data: ReadRow[] }).data;
    }

    const RETIRED = { status: "retired", deleted_at: new Date() };
    const DRAFT = { status: "draft", first_published_at: null };

    it("032 EARS-9: when the list is filtered by a role, alone or with the search and the status, the system shall return and count only the organisations that match them all", async () => {
      const role = await fixtureRole();
      const tag = randomUUID().slice(0, 8);
      const clinic = await insertOrganisation(
        { title: `Клиника Здоровье ${tag}` },
        [role, INVESTOR],
      );
      const draft = await insertOrganisation(
        { title: `Аптека ${tag}`, ...DRAFT },
        [role],
      );
      const retired = await insertOrganisation(
        { title: `Бывшая ${tag}`, ...RETIRED },
        [role],
      );
      const other = await insertOrganisation(
        { title: `Здоровье без роли ${tag}` },
        [INVESTOR],
      );

      // The role alone: ordered by title, a retired holder only on request.
      expect(await listed({ roleId: role })).toEqual({
        ids: [draft.id, clinic.id],
        total: 2,
      });
      expect(await listed({ roleId: role, includeRetired: "true" })).toEqual({
        ids: [draft.id, retired.id, clinic.id],
        total: 3,
      });
      // With the search, whatever its case, and with the status.
      expect(await listed({ roleId: role, q: "ЗДОРОВЬЕ" })).toEqual({
        ids: [clinic.id],
        total: 1,
      });
      expect((await listed({ q: tag })).ids).toContain(other.id);
      expect(await listed({ roleId: role, status: "draft" })).toEqual({
        ids: [draft.id],
        total: 1,
      });
      expect(
        await listed({ roleId: role, status: "draft", q: "здоровье" }),
      ).toEqual({ ids: [], total: 0 });
      expect(await listed({ roleId: randomUUID() })).toEqual({
        ids: [],
        total: 0,
      });
    });

    it("032 EARS-9: when a filtered list is longer than a page, every page shall hold the next rows under the same filter and the same total", async () => {
      const role = await fixtureRole();
      const ids: string[] = [];
      for (const n of [1, 2, 3, 4, 5]) {
        ids.push((await insertOrganisation({ title: `Лист ${n}` }, [role])).id);
      }
      const page = (n: number) =>
        listed({ roleId: role, page: String(n), pageSize: "2" });
      expect(await page(1)).toEqual({ ids: ids.slice(0, 2), total: 5 });
      expect(await page(2)).toEqual({ ids: ids.slice(2, 4), total: 5 });
      expect(await page(3)).toEqual({ ids: ids.slice(4), total: 5 });
      expect(await page(4)).toEqual({ ids: [], total: 5 });
    });

    it("032 EARS-9: a role filter that is not an id shall be refused, and the other taxonomy lists shall not take one", async () => {
      const bad = await readAdmin("", { roleId: "investor" });
      expect(bad.statusCode).toBe(400);
      expect(problem(bad)).toMatchObject({
        errorCode: "VALIDATION_FAILED",
        errors: [{ path: "roleId" }],
      });
      const projects = await app.inject({
        method: "GET",
        url: `/v1/admin/projects?roleId=${INVESTOR}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(projects.statusCode).toBe(400);
    });

    it("032 EARS-10: when a title matches a draft, a published or a retired organisation in another case or with outer spaces, the similar read shall name each of them", async () => {
      const tag = randomUUID().slice(0, 8);
      const title = `Фарма Плюс ${tag}`;
      const draft = await insertOrganisation({ title, ...DRAFT });
      const published = await insertOrganisation({ title: ` ${title} ` });
      const retired = await insertOrganisation({
        title: title.toUpperCase(),
        ...RETIRED,
      });
      // Equality, not a substring.
      await insertOrganisation({ title: `${title} Юг` });

      const all = [draft.id, published.id, retired.id].sort();
      for (const asked of [title, title.toLowerCase(), `  ${title}  `]) {
        const rows = await similar({ title: asked });
        expect(rows.map((row) => row.id).sort(), asked).toEqual(all);
      }
      expect(await similar({ title: `Новая ${tag}` })).toEqual([]);
      // The organisation being edited is not its own look-alike.
      expect(
        (await similar({ title, excludeId: draft.id }))
          .map((row) => row.id)
          .sort(),
      ).toEqual([published.id, retired.id].sort());
    });

    it("032 EARS-10: when a website leads to the same host, with or without one leading www., the similar read shall name the organisation whatever its status", async () => {
      const host = `h-${randomUUID().slice(0, 8)}.example`;
      const draft = await insertOrganisation({
        website_url: `https://${host}/about`,
        ...DRAFT,
      });
      const published = await insertOrganisation({
        website_url: `https://WWW.${host.toUpperCase()}:443?from=1`,
      });
      const retired = await insertOrganisation({
        website_url: `https://www.${host}`,
        ...RETIRED,
      });
      // Another host each: a subdomain, a second www., the host in a path.
      for (const website_url of [
        `https://shop.${host}`,
        `https://www.www.${host}`,
        `https://other.example/${host}`,
      ]) {
        await insertOrganisation({ website_url });
      }

      const all = [draft.id, published.id, retired.id].sort();
      for (const websiteUrl of [
        `https://${host}`,
        `https://www.${host}/ru?x=1#y`,
        `https://${host.toUpperCase()}/`,
      ]) {
        const rows = await similar({ websiteUrl });
        expect(rows.map((row) => row.id).sort(), websiteUrl).toEqual(all);
      }
      expect(await similar({ websiteUrl: `https://none-${host}` })).toEqual([]);
    });

    it("032 EARS-10: a title and a website shall match either way, each organisation once, and the answer shall be bounded", async () => {
      const tag = randomUUID().slice(0, 8);
      const title = `Обе ${tag}`;
      const websiteUrl = `https://${tag}.example`;
      const both = await insertOrganisation({ title, website_url: websiteUrl });
      const bySite = await insertOrganisation({
        title: `Сайт ${tag}`,
        website_url: websiteUrl,
      });
      expect(await similar({ title, websiteUrl })).toEqual([
        { id: both.id, title },
        { id: bySite.id, title: `Сайт ${tag}` },
      ]);

      for (let n = 0; n < ORGANISATION_SIMILAR_LIMIT; n += 1) {
        await insertOrganisation({ title });
      }
      expect(await similar({ title })).toHaveLength(ORGANISATION_SIMILAR_LIMIT);
    });

    it("032 EARS-10: when the similar read is asked with nothing to compare or with an invalid website, the system shall refuse it", async () => {
      for (const [params, path] of [
        [{}, "title"],
        [{ title: "  " }, "title"],
        [{ websiteUrl: "pharma.example" }, "websiteUrl"],
        [{ title: "Фарма", websiteUrl: "http://a.example" }, "websiteUrl"],
        [{ title: "Фарма", excludeId: "1" }, "excludeId"],
      ] as const) {
        const res = await readAdmin("/similar", params);
        expect(res.statusCode, JSON.stringify(params)).toBe(400);
        expect(problem(res)).toMatchObject({
          errorCode: "VALIDATION_FAILED",
          errors: [{ path }],
        });
      }
    });

    it("032 EARS-10: when a look-alike exists, the create shall still succeed and leave both rows", async () => {
      const title = `Фарма Плюс ${randomUUID().slice(0, 8)}`;
      const first = await insertOrganisation({
        title,
        website_url: "https://pharma-plus.example",
      });
      const res = await createJson({
        payload: {
          title: title.toLowerCase(),
          websiteUrl: "https://www.pharma-plus.example",
        },
      });
      expect(res.statusCode, res.payload).toBe(201);
      const second = await created(res);
      expect(second).toMatchObject({
        title: title.toLowerCase(),
        status: "draft",
      });
      expect((await similar({ title })).map((row) => row.id).sort()).toEqual(
        [first.id, second.id].sort(),
      );
    });

    it("032 EARS-13: a caller who is not a platform_admin shall be refused on the similar read and on the filtered list and learn nothing", async () => {
      const org = await insertOrganisation();
      const cookie = await doctorCookie();
      const title = encodeURIComponent(org.title);
      for (const path of [`/similar?title=${title}`, `?roleId=${INVESTOR}`]) {
        for (const cookies of [{}, { [SESSION_COOKIE_NAME]: cookie }]) {
          const res = await app.inject({
            method: "GET",
            url: `/v1/admin/organisations${path}`,
            headers: device,
            cookies: cookies as Record<string, string>,
          });
          expect([401, 403], path).toContain(res.statusCode);
          expect(res.payload).not.toContain(org.id);
        }
      }
    });

    // ── #3572: both media sweeps keep a referenced organisation logo ───────

    /** Create an organisation with one logo; return its id, live key and idempotency key. */
    async function createWithLogo(): Promise<{
      id: string;
      logoKey: string;
      idempotencyKey: string;
    }> {
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "logo",
          filename: "live.png",
          contentType: "image/png",
          body: await stillPng(40, 30),
        },
      ]);
      const idempotencyKey = key();
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/organisations",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": idempotencyKey,
        },
        payload: mp.body,
      });
      expect(res.statusCode).toBe(201);
      const body = await created(res);
      const logoKey = (await linkedKey(
        pool,
        "organisations.logo_file_id",
        body.id,
      ))!;
      expect(await storage.exists(logoKey)).toBe(true);
      return { id: body.id, logoKey, idempotencyKey };
    }

    it("3572: when a cleanup job names a logo a live organisation still references, the cleanup worker shall keep the object and leave the obligation open", async () => {
      const org = await createWithLogo();
      const cleanup = app.get(MediaCleanupService);
      // A stale obligation for the LIVE key — the shape an operator re-pointing
      // the row back at a released key produces (012-design §5.1).
      const jobId = await cleanup.enqueue(app.get(DRIZZLE_DB), {
        cleanupKind: "replace",
        entityKind: "partner",
        entityId: org.id,
        slot: "logo",
        objectKey: org.logoKey,
      });

      await cleanup.runDueJobs(100);

      expect(await storage.exists(org.logoKey)).toBe(true);
      const { rows } = await pool.query<{ status: string; last_error: string }>(
        "SELECT status, last_error FROM media_cleanup_jobs WHERE id = $1",
        [jobId],
      );
      expect(rows[0]).toMatchObject({
        status: "active",
        last_error: "still_referenced",
      });
    });

    it("3572: when the upload reconciler reaches the quiescent locator of a committed logo create, it shall clear the locator and keep the live logo", async () => {
      const org = await createWithLogo();
      // Age the record past lease expiry + the in-flight/skew grace (§6).
      await pool.query(
        `UPDATE idempotency_keys
            SET created_at = now() - interval '2 days',
                lease_expires_at = CASE WHEN lease_expires_at IS NULL THEN NULL
                                        ELSE now() - interval '2 days' END
          WHERE key = $1`,
        [org.idempotencyKey],
      );

      await app.get(UploadReconcileService).reconcileDueLocators();

      expect(await storage.exists(org.logoKey)).toBe(true);
      const { rows } = await pool.query<{ cleanup_object_key: string | null }>(
        "SELECT cleanup_object_key FROM idempotency_keys WHERE key = $1",
        [org.idempotencyKey],
      );
      expect(rows[0]!.cleanup_object_key).toBeNull();
    });
  },
);
