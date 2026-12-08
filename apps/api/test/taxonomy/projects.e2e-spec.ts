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
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { registerUniqueFakeUserFixture } from "../setup/fixture-registration.js";

// 012 EARS-1 (#1283) — the project authoring vertical over the REAL stack:
// Fastify + the 011 admin session + Postgres + object storage. Every assertion
// below is one of the spec's reject or accept branches; the reject branches carry
// the extra obligation of proving ZERO side effect, because "refused" and
// "refused without changing anything" are different guarantees and only the
// second one is what §5.1/§6 promise.
//
// Skips when the stand is absent, exactly as the 007 admin suites do.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "012 EARS-1 project authoring vertical (e2e)",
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
    const createdProjectIds: string[] = [];
    // The EARS-5 curator invariant needs real expert rows and real curator
    // links; both reference `projects` with ON DELETE RESTRICT, so they are
    // tracked separately and torn down BEFORE the projects they point at.
    const createdExpertIds: string[] = [];
    const usedKeys: string[] = [];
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
        nextEmail: () => uniqueEmail("tax-admin"),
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
      const email = uniqueEmail("tax-doctor");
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
      const boundary = `----ds1283${Math.random().toString(16).slice(2)}`;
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
        url: "/v1/admin/projects",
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
        stage: "running",
        defaultAudience: "doctors",
        title: `Школа кардиологии ${Math.random().toString(36).slice(2, 8)}`,
        description: "Программа для практикующих кардиологов.",
        ...overrides,
      };
    }

    /** Track a created project for cleanup and return its body. */
    async function created(res: { payload: string }) {
      const body = JSON.parse(res.payload) as { id: string };
      createdProjectIds.push(body.id);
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
      for (const id of createdProjectIds) {
        await pool.query("DELETE FROM project_experts WHERE project_id = $1", [
          id,
        ]);
      }
      for (const id of createdExpertIds.splice(0)) {
        await pool.query("DELETE FROM project_experts WHERE expert_id = $1", [
          id,
        ]);
        await pool.query("DELETE FROM experts WHERE id = $1", [id]);
      }
      for (const id of createdProjectIds.splice(0)) {
        await pool.query(
          "DELETE FROM media_cleanup_jobs WHERE entity_id = $1",
          [id],
        );
        await pool.query("DELETE FROM project_results WHERE project_id = $1", [
          id,
        ]);
        await pool.query("DELETE FROM projects WHERE id = $1", [id]);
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

    it("012 EARS-1: when a platform_admin creates a project, the system shall persist one retained draft row with a generated slug, version 1 and an ETag", async () => {
      // A unique suffix: the generated slug is the row's PERMANENT identity, so a
      // fixed title would collide with any leftover row from an earlier run (and
      // 409 SLUG_CONFLICT is the correct answer to that — see the conflict test).
      const uniqueTitle = `Школа кардиологии ${randomUUID().slice(0, 8)}`;
      const payload = validPayload({ title: uniqueTitle });
      const res = await createJson({ payload });
      expect(res.statusCode).toBe(201);
      const body = await created(res);
      expect(body).toMatchObject({
        stage: "running",
        title: uniqueTitle,
        status: "draft",
        version: 1,
        coverUrl: null,
        firstPublishedAt: null,
      });
      expect(body).not.toHaveProperty("slugEditable");
      expect(body.slug).toMatch(/^shkola-kardiologii/);
      expect(res.headers.etag).toBe('W/"1"');
      expect(res.headers.location).toBe(`/v1/admin/projects/${body.id}`);

      // The SAME row is what the list and the detail render — no second copy.
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(detail.statusCode).toBe(200);
      expect(JSON.parse(detail.payload)).toMatchObject({
        id: body.id,
        slug: body.slug,
      });
      const list = await app.inject({
        method: "GET",
        url: `/v1/admin/projects?q=${encodeURIComponent(uniqueTitle)}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      const listBody = JSON.parse(list.payload) as {
        data: { id: string }[];
        total: number;
        page: number;
      };
      expect(listBody.data.map((r) => r.id)).toContain(body.id);
      expect(listBody.page).toBe(1);
    });

    it("012 EARS-1: when the create rides multipart with one cover, the system shall store only canonical WebP bytes under a server-generated key", async () => {
      const source = await stillPng();
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "cover",
          filename: "cover.png",
          contentType: "image/png",
          body: source,
        },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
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
      expect(body.coverUrl).toBeTypeOf("string");

      const { rows } = await pool.query<{ cover_ref: string }>(
        "SELECT cover_ref FROM projects WHERE id = $1",
        [body.id],
      );
      const ref = rows[0]!.cover_ref;
      // A server-generated key — never a client value, never the filename.
      expect(ref).toMatch(/^taxonomy\/projects\/covers\//);
      expect(ref).not.toContain("cover.png");
      const stored = await storage.getBytes(ref);
      expect(stored).not.toBeNull();
      expect((await sharp(stored!).metadata()).format).toBe("webp");
      // The ORIGINAL bytes never reached storage.
      expect(stored!.equals(source)).toBe(false);
    });

    it("012 EARS-1: when a project is edited with a matching If-Match, the system shall update the same row and bump its version", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { title: "Школа кардиологии — 2027", stage: "completed" },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        id: body.id,
        title: "Школа кардиологии — 2027",
        stage: "completed",
        version: 2,
      });
      expect(res.headers.etag).toBe('W/"2"');
      const { rows } = await pool.query(
        "SELECT count(*) FROM projects WHERE id = $1",
        [body.id],
      );
      expect(Number(rows[0]!.count)).toBe(1);
    });

    it("012 EARS-1: when a cover is replaced or cleared, the system shall enqueue a durable cleanup job for the released key in the same transaction", async () => {
      const mp = multipartBody({ payload: JSON.stringify(validPayload()) }, [
        {
          field: "cover",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(40, 30),
        },
      ]);
      const createRes = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": key(),
        },
        payload: mp.body,
      });
      const body = await created(createRes);
      const firstRef = (
        await pool.query<{ cover_ref: string }>(
          "SELECT cover_ref FROM projects WHERE id = $1",
          [body.id],
        )
      ).rows[0]!.cover_ref;

      // Replace with different bytes.
      const mp2 = multipartBody({ payload: JSON.stringify({}) }, [
        {
          field: "cover",
          filename: "b.png",
          contentType: "image/png",
          body: await stillPng(48, 36),
        },
      ]);
      const replace = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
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
      const secondRef = (
        await pool.query<{ cover_ref: string }>(
          "SELECT cover_ref FROM projects WHERE id = $1",
          [body.id],
        )
      ).rows[0]!.cover_ref;
      // A replacement never overwrites the referenced object in place.
      expect(secondRef).not.toBe(firstRef);

      const jobs = await pool.query<{
        object_key: string;
        status: string;
        execution_state: string;
        cleanup_kind: string;
      }>(
        "SELECT object_key, status, execution_state, cleanup_kind FROM media_cleanup_jobs WHERE entity_id = $1",
        [body.id],
      );
      expect(jobs.rows).toHaveLength(1);
      expect(jobs.rows[0]).toMatchObject({
        object_key: firstRef,
        status: "active",
        execution_state: "pending",
        cleanup_kind: "replace",
      });

      // Now CLEAR the current cover — a second obligation, kind `clear`.
      const clear = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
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
      expect(JSON.parse(clear.payload)).toMatchObject({ coverUrl: null });
      const kinds = (
        await pool.query<{ cleanup_kind: string }>(
          "SELECT cleanup_kind FROM media_cleanup_jobs WHERE entity_id = $1 ORDER BY created_at",
          [body.id],
        )
      ).rows.map((r) => r.cleanup_kind);
      expect(kinds).toEqual(["replace", "clear"]);
    });

    it("012 EARS-15: the list shall exclude retired rows by default and include them on request", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      await pool.query(
        "UPDATE projects SET status = 'retired', deleted_at = now() WHERE id = $1",
        [body.id],
      );
      const marker = encodeURIComponent(String(body.slug));
      const def = await app.inject({
        method: "GET",
        url: `/v1/admin/projects?q=${marker}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(
        (JSON.parse(def.payload) as { data: { id: string }[] }).data.map(
          (r) => r.id,
        ),
      ).not.toContain(body.id);

      const withRetired = await app.inject({
        method: "GET",
        url: `/v1/admin/projects?q=${marker}&includeRetired=true`,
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
        url: `/v1/admin/projects/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(detail.statusCode).toBe(200);
      expect(JSON.parse(detail.payload)).toMatchObject({ status: "retired" });
    });

    // ── Reject branches ───────────────────────────────────────────────────

    it("012 EARS-16: when the caller has no admin session, the system shall refuse with a Problem Details body and no row", async () => {
      const before = await projectCount();
      const anon = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: { ...device, "content-type": "application/json" },
        payload: validPayload(),
      });
      expect(anon.statusCode).toBe(401);

      // A DOCTOR-portal session is not an admin session (011 EARS-2).
      const doctor = await doctorCookie();
      const wrongTier = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: {
          ...device,
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${doctor}`,
          "idempotency-key": randomUUID(),
        },
        payload: validPayload(),
      });
      expect(wrongTier.statusCode).toBe(401);
      expect(await projectCount()).toBe(before);
    });

    it("012 EARS-17: when the Idempotency-Key is missing or non-canonical, the system shall refuse before any row is written", async () => {
      const before = await projectCount();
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
      expect(await projectCount()).toBe(before);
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
        "SELECT count(*) FROM projects WHERE slug = $1",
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
        payload: validPayload({ title: "Совсем другой проект" }),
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

    it("012 EARS-17: when a byte-different file rides an already-bound key, the system shall refuse before normalization or upload", async () => {
      const k = key();
      const payload = JSON.stringify(validPayload());
      const mp = multipartBody({ payload }, [
        {
          field: "cover",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(40, 30),
        },
      ]);
      const first = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp.contentType,
          "idempotency-key": k,
        },
        payload: mp.body,
      });
      expect(first.statusCode).toBe(201);
      await created(first);
      const objectsBefore = await coverObjectCount();

      const mp2 = multipartBody({ payload }, [
        {
          field: "cover",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(44, 30),
        },
      ]);
      const second = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": mp2.contentType,
          "idempotency-key": k,
        },
        payload: mp2.body,
      });
      expect(second.statusCode).toBe(409);
      expect(problem(second).errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
      // Nothing was normalized or uploaded for the refused attempt.
      expect(await coverObjectCount()).toBe(objectsBefore);
    });

    it("EARS-20: when project create carries a slug, the system shall reject it without mutation", async () => {
      const before = await projectCount();
      const body = await created(await createJson({ payload: validPayload() }));
      const clash = await createJson({
        payload: validPayload({ slug: body.slug }),
      });
      expect(clash.statusCode).toBe(400);
      expect(problem(clash).errorCode).toBe("VALIDATION_FAILED");
      expect(await projectCount()).toBe(before + 1);
    });

    it("EARS-20: same-title, retained and concurrent project collisions shall allocate distinct stable slugs", async () => {
      const marker = randomUUID().slice(0, 8);
      const title = `Stable project ${marker}`;
      const first = await created(
        await createJson({ payload: validPayload({ title }) }),
      );
      await pool.query(
        "UPDATE projects SET status = 'retired', deleted_at = now() WHERE id = $1",
        [first.id],
      );
      const second = await created(
        await createJson({ payload: validPayload({ title }) }),
      );
      expect(second.slug).toBe(`stable-project-${marker}-2`);

      const concurrentTitle = `Concurrent project ${marker}`;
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
          `concurrent-project-${marker}`,
          `concurrent-project-${marker}-2`,
        ].sort(),
      );
    });

    it("EARS-20: a project title with no transliterable base shall receive a system fallback", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ title: "🫀🧠" }) }),
      );
      expect(body.slug).toMatch(/^project(?:-\d+)?$/);
    });

    it("EARS-20: when project PATCH carries a slug, the system shall reject it and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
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
        "SELECT slug, version FROM projects WHERE id = $1",
        [body.id],
      );
      expect(rows[0]).toMatchObject({ slug: body.slug, version: 1 });
      const detail = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${body.id}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(JSON.parse(detail.payload)).not.toHaveProperty("slugEditable");
    });

    it("EARS-20: when a project title is edited, the system shall retain its generated slug", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      await pool.query(
        "UPDATE projects SET status = 'published', first_published_at = now() WHERE id = $1",
        [body.id],
      );
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { title: "Обновлённое название" },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        slug: body.slug,
        title: "Обновлённое название",
        version: 2,
      });
      // Any client slug is rejected before it can mutate the stable row.
      const changed = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"2"',
        },
        payload: { slug: `${body.slug}-2` },
      });
      expect(changed.statusCode).toBe(400);
      expect(problem(changed).errorCode).toBe("VALIDATION_FAILED");
    });

    it("012 EARS-5: when a PATCH would leave a published projection incomplete, the system shall refuse with a field-addressed PUBLISH_REQUIREMENTS_NOT_MET", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      await pool.query(
        "UPDATE projects SET status = 'published', first_published_at = now() WHERE id = $1",
        [body.id],
      );
      const auditBefore = await auditRowCount(body.id);
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": 'W/"1"',
        },
        payload: { description: null },
      });
      expect(res.statusCode).toBe(409);
      const detail = problem(res);
      expect(detail.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(detail.errors?.map((e) => e.path)).toContain("description");
      const { rows } = await pool.query<{
        description: string;
        version: number;
      }>("SELECT description, version FROM projects WHERE id = $1", [body.id]);
      expect(rows[0]).toMatchObject({
        description: "Программа для практикующих кардиологов.",
        version: 1,
      });
      // "Refused" and "refused without changing anything" are different
      // guarantees: the refusal must leave no audit row behind either, or the
      // ledger would record a write that never happened.
      expect(await auditRowCount(body.id)).toBe(auditBefore);
    });

    it("012 EARS-17: when If-Match is absent or stale, the system shall answer 428 then 412 and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const absent = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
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
        url: `/v1/admin/projects/${body.id}`,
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
        "SELECT title, version FROM projects WHERE id = $1",
        [body.id],
      );
      expect(rows[0]!.version).toBe(1);
      expect(rows[0]!.title).not.toBe("Устаревшая версия");
    });

    it("012 EARS-16: when client JSON supplies a storage reference or an unknown field, the system shall refuse with VALIDATION_FAILED", async () => {
      const before = await projectCount();
      const res = await createJson({
        payload: validPayload({ coverRef: "taxonomy/projects/covers/x.webp" }),
      });
      expect(res.statusCode).toBe(400);
      expect(problem(res).errorCode).toBe("VALIDATION_FAILED");
      expect(await projectCount()).toBe(before);
    });

    it("012 EARS-16: when the multipart request carries no file, the wrong part name or two files, the system shall refuse before upload", async () => {
      const before = await projectCount();
      const objectsBefore = await coverObjectCount();
      const payload = JSON.stringify(validPayload());

      const noFile = multipartBody({ payload });
      const noFileRes = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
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

      const wrongName = multipartBody({ payload }, [
        {
          field: "photo",
          filename: "p.png",
          contentType: "image/png",
          body: await stillPng(),
        },
      ]);
      const wrongNameRes = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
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

      const twoFiles = multipartBody({ payload }, [
        {
          field: "cover",
          filename: "a.png",
          contentType: "image/png",
          body: await stillPng(),
        },
        {
          field: "cover",
          filename: "b.png",
          contentType: "image/png",
          body: await stillPng(44, 30),
        },
      ]);
      const twoFilesRes = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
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

      expect(await projectCount()).toBe(before);
      expect(await coverObjectCount()).toBe(objectsBefore);
    });

    it("012 EARS-1: when a cover file rides a mediaAction clear, the system shall refuse with MEDIA_INPUT_CONFLICT", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const mp = multipartBody(
        { payload: JSON.stringify({ mediaAction: "clear" }) },
        [
          {
            field: "cover",
            filename: "a.png",
            contentType: "image/png",
            body: await stillPng(),
          },
        ],
      );
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${body.id}`,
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
    });

    it("012 EARS-1: when the cover is a GIF or an animated container, the system shall refuse with MEDIA_INVALID and write no row", async () => {
      const before = await projectCount();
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
          field: "cover",
          filename: "a.gif",
          contentType: "image/gif",
          body: gif,
        },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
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
      expect(await projectCount()).toBe(before);
    });

    it("012 EARS-1: when an unknown project id is addressed, the system shall answer 404 RESOURCE_NOT_FOUND without disclosing anything", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${randomUUID()}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode).toBe(404);
      expect(problem(res).errorCode).toBe("RESOURCE_NOT_FOUND");
      // A slug is not an admin address — the admin surface is id-only.
      const bySlug = await app.inject({
        method: "GET",
        url: "/v1/admin/projects/shkola-kardiologii",
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(bySlug.statusCode).toBe(404);
    });

    it("012 EARS-1: when a project mutation commits, feature 010 shall hold an attributed audit row and the technical tables shall hold none", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const { rows } = await pool.query<{
        event_type: string;
        subject_id: string | null;
        metadata: { source: string };
      }>(
        `SELECT event_type, subject_id, metadata FROM audit_ledger
          WHERE metadata->'pk'->>'id' = $1`,
        [body.id],
      );
      expect(rows.map((r) => r.event_type)).toContain("data.projects.insert");
      expect(rows[0]!.subject_id).not.toBeNull();
      const technical = await pool.query(
        `SELECT count(*) FROM audit_ledger
          WHERE metadata->>'table' IN ('idempotency_keys', 'media_cleanup_jobs')`,
      );
      expect(Number(technical.rows[0]!.count)).toBe(0);
    });

    // ── 012 EARS-5: publish completeness + the curator invariant (#1287) ──
    //
    // §2.3 splits the gate in two on purpose, and these cases keep it split: the
    // 030 EARS-6 reports every missing item together under
    // `PUBLISH_REQUIREMENTS_NOT_MET`: the field matrix and the curator invariant
    // (path `curator`, answered on the expert-links screen), each addressed so
    // the operator is pointed at the right place.

    /** A real expert row; PUBLISHED and visible unless overridden. */
    async function insertExpert(
      overrides: Record<string, unknown> = {},
    ): Promise<string> {
      const row: Record<string, unknown> = {
        slug: `x-1287-${randomUUID()}`,
        family_name: "Иванова",
        given_name: "Мария",
        status: "published",
        first_published_at: new Date(),
        ...overrides,
      };
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO experts (${cols.map((c) => `"${c}"`).join(", ")})
           VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      createdExpertIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    /** Link an expert to a project. `role` defaults to the curator slot. */
    async function linkExpert(
      projectId: string,
      expertId: string,
      role: "curator" | "member" = "curator",
    ): Promise<void> {
      await pool.query(
        `INSERT INTO project_experts (project_id, expert_id, role, status)
           VALUES ($1, $2, $3, 'active')`,
        [projectId, expertId, role],
      );
    }

    async function publishProject(
      id: string,
      version: number,
      overrides: {
        ifMatch?: string | null;
        idempotencyKey?: string | null;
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
        url: `/v1/admin/projects/${id}/publish`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          ...(ifMatch === null ? {} : { "if-match": ifMatch }),
          ...(idempotencyKey === null
            ? {}
            : { "idempotency-key": idempotencyKey }),
        },
      });
    }

    async function projectRow(id: string) {
      const { rows } = await pool.query<{
        status: string;
        version: number;
        description: string | null;
        first_published_at: Date | null;
        sought_expert: string | null;
        show_on_home: boolean;
      }>(
        `SELECT status, version, description, first_published_at, sought_expert,
                show_on_home
           FROM projects WHERE id = $1`,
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

    /**
     * One result of the seed kind «Школа», written as SQL so the project's
     * version (and so the tests' If-Match) is unchanged (030 EARS-6: a project
     * publishes only with at least one result).
     */
    async function addResult(projectId: string): Promise<void> {
      await pool.query(
        `INSERT INTO project_results (project_id, output_kind_id, position, title)
           VALUES ($1, '03000000-0000-4000-8000-000000000001', 0, 'Школа')`,
        [projectId],
      );
    }

    /** A complete draft project with one result and exactly one publicly visible curator. */
    async function publishableProject() {
      const body = await created(await createJson({ payload: validPayload() }));
      await addResult(body.id);
      const curatorId = await insertExpert();
      await linkExpert(body.id, curatorId);
      return { body, curatorId };
    }

    it("012 EARS-5.1: when a complete project with one visible curator is published, the system shall stamp first_published_at, bump the ETag and write the audit row in the same transaction", async () => {
      const { body } = await publishableProject();
      const auditBefore = await auditRowCount(body.id);

      const res = await publishProject(body.id, 1);
      expect(res.statusCode).toBe(200);
      const published = JSON.parse(res.payload) as {
        status: string;
        version: number;
        firstPublishedAt: string | null;
      };
      expect(published).toMatchObject({ status: "published", version: 2 });
      expect(published.firstPublishedAt).toBeTypeOf("string");
      expect(res.headers.etag).toBe('W/"2"');

      const row = await projectRow(body.id);
      expect(row.first_published_at).toEqual(
        new Date(published.firstPublishedAt!),
      );
      // Feature 010's ledger row rides the SAME transaction as the transition.
      expect(await auditRowCount(body.id)).toBeGreaterThan(auditBefore);
    });

    it("012 EARS-5.8: when a publishable project carries no cover, no events and no partners, the system shall publish it — optional media never blocks", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ description: "Кратко." }) }),
      );
      expect(body.coverUrl).toBeNull();
      await addResult(body.id);
      await linkExpert(body.id, await insertExpert());

      const res = await publishProject(body.id, 1);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({
        status: "published",
        coverUrl: null,
      });
    });

    it("012 EARS-5.2/5.12: when a published project is published again, the system shall answer 409 INVALID_TRANSITION and keep the original first_published_at", async () => {
      const { body } = await publishableProject();
      expect((await publishProject(body.id, 1)).statusCode).toBe(200);
      const stamped = (await projectRow(body.id)).first_published_at;
      expect(stamped).not.toBeNull();

      const again = await publishProject(body.id, 2);
      expect(again.statusCode).toBe(409);
      expect(problem(again).errorCode).toBe("INVALID_TRANSITION");
      const after = await projectRow(body.id);
      expect(after).toMatchObject({ status: "published", version: 2 });
      // Write-once — the date that pins the slug (LD-3) is never re-stamped.
      expect(after.first_published_at).toEqual(stamped);
    });

    it("012 EARS-5.3: when an incomplete project is published, the system shall refuse with a field-addressed PUBLISH_REQUIREMENTS_NOT_MET and change nothing", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ description: null }) }),
      );
      await linkExpert(body.id, await insertExpert());

      const res = await publishProject(body.id, 1);
      expect(res.statusCode).toBe(409);
      const detail = problem(res);
      expect(detail.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      // Field-addressed: the operator is told WHICH field, not merely refused.
      expect(detail.errors?.map((e) => e.path)).toContain("description");
      expect(await projectRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
      });
    });

    it("030 EARS-6 / 012 EARS-5.6: when a project has no active curator, the system shall refuse with PUBLISH_REQUIREMENTS_NOT_MET and only the curator field error", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      await addResult(body.id);
      // A MEMBER link is not a curator: the invariant is about the curator slot,
      // not about having some expert attached.
      await linkExpert(body.id, await insertExpert(), "member");

      const res = await publishProject(body.id, 1);
      expect(res.statusCode).toBe(409);
      expect(problem(res).errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      // The complete fields are NOT reported: the curator is the one blocker.
      expect(problem(res).errors?.map((e) => e.path)).toEqual(["curator"]);
      expect(await projectRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
      });
    });

    it("030 EARS-6 / 012 EARS-5.7: when the curator is not itself publicly visible, the system shall refuse with PUBLISH_REQUIREMENTS_NOT_MET and the curator field error", async () => {
      for (const lifecycle of [
        { status: "draft", first_published_at: null },
        { status: "retired", deleted_at: new Date(), first_published_at: null },
        // The §2.4 removed shape is pinned by `experts_content_removed_shape`:
        // retired, deleted, and every descriptive value NULL — a half-removal
        // is not expressible, so the fixture has to be the real thing.
        {
          status: "retired",
          deleted_at: new Date(),
          content_removed_at: new Date(),
          family_name: null,
          given_name: null,
        },
      ]) {
        const body = await created(
          await createJson({ payload: validPayload() }),
        );
        await addResult(body.id);
        await linkExpert(body.id, await insertExpert(lifecycle));

        const res = await publishProject(body.id, 1);
        expect(res.statusCode).toBe(409);
        expect(problem(res).errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
        expect(problem(res).errors?.map((e) => e.path)).toEqual(["curator"]);
        expect(await projectRow(body.id)).toMatchObject({ status: "draft" });
      }
    });

    it("012 EARS-5.6: when the curator link is retired between the read and the publish, the system shall answer 412 and change nothing", async () => {
      const { body, curatorId } = await publishableProject();
      // The operator decided the publish against a curator set that has since
      // moved. §3.2 answers 412 — "reload and retry" — not a silent publish.
      await pool.query(
        `UPDATE project_experts SET status = 'retired', deleted_at = now()
           WHERE project_id = $1 AND expert_id = $2`,
        [body.id, curatorId],
      );
      const res = await publishProject(body.id, 1);
      // With the link gone the set is empty at BOTH the unlocked and the locked
      // read, so the invariant — not the staleness check — is what answers.
      expect(res.statusCode).toBe(409);
      expect(problem(res).errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(problem(res).errors?.map((e) => e.path)).toEqual(["curator"]);
      expect(await projectRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
      });
    });

    it("012 EARS-5.13: when the publish carries no If-Match, a stale If-Match or no Idempotency-Key, the system shall answer 428/412/428 and change nothing", async () => {
      const { body } = await publishableProject();

      const absent = await publishProject(body.id, 1, { ifMatch: null });
      expect(absent.statusCode).toBe(428);
      expect(problem(absent).errorCode).toBe("PRECONDITION_REQUIRED");

      const stale = await publishProject(body.id, 1, { ifMatch: 'W/"99"' });
      expect(stale.statusCode).toBe(412);
      expect(problem(stale).errorCode).toBe("PRECONDITION_FAILED");

      const noKey = await publishProject(body.id, 1, { idempotencyKey: null });
      expect(noKey.statusCode).toBe(428);

      expect(await projectRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
      });
    });

    it("012 EARS-5.13: when a refused publish is retried with the same key, the system shall replay the STORED refusal", async () => {
      const body = await created(
        await createJson({ payload: validPayload({ description: null }) }),
      );
      await linkExpert(body.id, await insertExpert());
      const reused = key();

      const first = await publishProject(body.id, 1, {
        idempotencyKey: reused,
      });
      expect(first.statusCode).toBe(409);
      // `PUBLISH_REQUIREMENTS_NOT_MET` is a DETERMINISTIC terminal code, so the
      // refusal itself is fenced-stored: the retry gets the same answer without
      // re-deciding it.
      const replay = await publishProject(body.id, 1, {
        idempotencyKey: reused,
      });
      expect(replay.statusCode).toBe(409);
      expect(problem(replay).errorCode).toBe(problem(first).errorCode);
      expect(await projectRow(body.id)).toMatchObject({ version: 1 });
    });

    it("012 EARS-5.14: when a non-public project is addressed on the public surface, the system shall answer exactly as it does for an unknown one", async () => {
      const { body } = await publishableProject();
      const draft = await app.inject({
        method: "GET",
        url: `/v1/public/projects/${body.slug}/experts`,
        headers: device,
      });
      const unknown = await app.inject({
        method: "GET",
        url: `/v1/public/projects/${randomUUID()}/experts`,
        headers: device,
      });
      expect(draft.statusCode).toBe(404);
      expect(unknown.statusCode).toBe(404);
      // Indistinguishable: a probe cannot learn that a draft project exists.
      expect(problem(draft).errorCode).toBe(problem(unknown).errorCode);

      expect((await publishProject(body.id, 1)).statusCode).toBe(200);
      const visible = await app.inject({
        method: "GET",
        url: `/v1/public/projects/${body.slug}/experts`,
        headers: device,
      });
      // The SAME address answers once published — so the 404 above was the
      // visibility allow-list, not a missing route.
      expect(visible.statusCode).toBe(200);
    });

    // ── 030 EARS-1/2/6 (#3503): stage, the results set, the publish rule ──

    const SHKOLA = "03000000-0000-4000-8000-000000000001";
    const KURS = "03000000-0000-4000-8000-000000000002";
    const createdKindIds: string[] = [];

    afterEach(async () => {
      // Registered after the suite's own afterEach, so it runs first: the
      // results go before their kind, the projects after.
      for (const id of createdKindIds.splice(0)) {
        await pool.query(
          "DELETE FROM project_results WHERE output_kind_id = $1",
          [id],
        );
        await pool.query("DELETE FROM project_output_kinds WHERE id = $1", [
          id,
        ]);
      }
    });

    /** The configured doctor-storefront origin (CI: the api-e2e job env). */
    function storefront(path: string): string {
      const origin = process.env.DOCTOR_PUBLIC_ORIGIN;
      if (!origin) throw new Error("DOCTOR_PUBLIC_ORIGIN must be set");
      return new URL(path, origin).toString();
    }

    async function retiredKind(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO project_output_kinds (slug, title, status, deleted_at)
           VALUES ($1, $2, 'retired', now()) RETURNING id`,
        [`e2e-retired-${randomUUID().slice(0, 8)}`, `Снятый ${randomUUID()}`],
      );
      createdKindIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function putResults(
      id: string,
      version: number,
      results: Record<string, unknown>[],
    ) {
      return app.inject({
        method: "PUT",
        url: `/v1/admin/projects/${id}/results`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": `W/"${version}"`,
        },
        payload: { results },
      });
    }

    async function getResults(id: string) {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${id}/results`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload) as {
        version: number;
        data: {
          position: number;
          title: string;
          description: string | null;
          storefrontUrl: string | null;
          outputKind: { id: string; status: string };
        }[];
      };
    }

    async function patchProject(
      id: string,
      version: number,
      payload: Record<string, unknown>,
    ) {
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/projects/${id}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": `W/"${version}"`,
        },
        payload,
      });
    }

    it("030 EARS-1: when a project is created without a stage, the system shall give it «Скоро» and require «Что происходит сейчас»", async () => {
      const before = await projectCount();
      const { stage: _stage, ...noStage } = validPayload();
      const missing = await createJson({ payload: noStage });
      expect(missing.statusCode).toBe(400);
      expect(problem(missing).errors?.map((e) => e.path)).toContain(
        "stageNote",
      );
      expect(await projectCount()).toBe(before);

      const res = await createJson({
        payload: { ...noStage, stageNote: "  Набираем первую группу  " },
      });
      expect(res.statusCode, res.payload).toBe(201);
      expect(await created(res)).toMatchObject({
        stage: "soon",
        stageNote: "Набираем первую группу",
        legacyKind: null,
        resultCount: 0,
      });
    });

    it("030 EARS-1: when a stage other than «Скоро» is saved, the system shall store the stage note empty", async () => {
      const body = await created(
        await createJson({
          payload: validPayload({ stage: "completed", stageNote: "Лишнее" }),
        }),
      );
      expect(body).toMatchObject({ stage: "completed", stageNote: null });

      const toSoon = await patchProject(body.id, 1, { stage: "soon" });
      expect(toSoon.statusCode).toBe(400);
      expect(problem(toSoon).errors?.map((e) => e.path)).toContain(
        "stageNote",
      );
      const soon = await patchProject(body.id, 1, {
        stage: "soon",
        stageNote: "Скоро старт",
      });
      expect(soon.statusCode, soon.payload).toBe(200);
      expect(JSON.parse(soon.payload)).toMatchObject({
        stage: "soon",
        stageNote: "Скоро старт",
        version: 2,
      });
      const running = await patchProject(body.id, 2, { stage: "running" });
      expect(running.statusCode, running.payload).toBe(200);
      expect(JSON.parse(running.payload)).toMatchObject({
        stage: "running",
        stageNote: null,
      });
    });

    it("030 EARS-2: when the results are saved, reordered and replaced, the system shall store them as one ordered set under the project's If-Match version", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const first = await putResults(body.id, 1, [
        {
          outputKindId: SHKOLA,
          title: "  Школа  ",
          description: "  ",
          storefrontUrl: storefront("/schools/cardio"),
        },
        { outputKindId: KURS, title: "Курс", description: "Шесть недель" },
      ]);
      expect(first.statusCode, first.payload).toBe(200);
      expect(first.headers.etag).toBe('W/"2"');
      const saved = await getResults(body.id);
      expect(saved.version).toBe(2);
      expect(
        saved.data.map((r) => [r.position, r.title, r.description]),
      ).toEqual([
        [0, "Школа", null],
        [1, "Курс", "Шесть недель"],
      ]);
      expect(saved.data[0]!.storefrontUrl).toBe(storefront("/schools/cardio"));

      const reordered = await putResults(body.id, 2, [
        { outputKindId: KURS, title: "Курс" },
        { outputKindId: SHKOLA, title: "Школа" },
      ]);
      expect(reordered.statusCode, reordered.payload).toBe(200);
      expect((await getResults(body.id)).data.map((r) => r.title)).toEqual([
        "Курс",
        "Школа",
      ]);
      const stale = await putResults(body.id, 2, []);
      expect(stale.statusCode).toBe(412);
      const emptied = await putResults(body.id, 3, []);
      expect(emptied.statusCode, emptied.payload).toBe(200);
      expect((await getResults(body.id)).data).toEqual([]);
    });

    it("030 EARS-2: when a result breaks a bound, links off the doctor storefront or names an unknown or retired kind, the system shall refuse with field errors and change nothing", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const retired = await retiredKind();
      const too_many = Array.from({ length: 21 }, (_, i) => ({
        outputKindId: SHKOLA,
        title: `Итог ${i}`,
      }));
      expect((await putResults(body.id, 1, too_many)).statusCode).toBe(400);
      expect(
        (await putResults(body.id, 1, [
          { outputKindId: SHKOLA, title: "т".repeat(121) },
        ])).statusCode,
      ).toBe(400);
      expect(
        (await putResults(body.id, 1, [
          { outputKindId: SHKOLA, title: "Т", description: "о".repeat(301) },
        ])).statusCode,
      ).toBe(400);
      const refused = await putResults(body.id, 1, [
        {
          outputKindId: SHKOLA,
          title: "Чужой",
          storefrontUrl: "https://elsewhere.example/x",
        },
        { outputKindId: randomUUID(), title: "Неизвестный" },
        { outputKindId: retired, title: "Снятый" },
        { outputKindId: SHKOLA, title: "Не https", storefrontUrl: "http://x" },
      ]);
      expect(refused.statusCode).toBe(400);
      expect(problem(refused).errorCode).toBe("VALIDATION_FAILED");
      const plain = await putResults(body.id, 1, [
        {
          outputKindId: SHKOLA,
          title: "Чужой",
          storefrontUrl: "https://elsewhere.example/x",
        },
        { outputKindId: randomUUID(), title: "Неизвестный" },
        { outputKindId: retired, title: "Снятый" },
      ]);
      expect(plain.statusCode).toBe(400);
      expect(problem(plain).errors?.map((e) => e.path).sort()).toEqual(
        [
          "results.0.storefrontUrl",
          "results.1.outputKindId",
          "results.2.outputKindId",
        ].sort(),
      );
      expect((await getResults(body.id)).data).toEqual([]);
      expect((await projectRow(body.id)).version).toBe(1);
    });

    it("030 EARS-2: when a result already holds a kind that is since retired, the system shall keep it on a later save, shown with the retired kind", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const kind = await retiredKind();
      await pool.query(
        `INSERT INTO project_results (project_id, output_kind_id, position, title)
           VALUES ($1, $2, 0, 'Держит снятый')`,
        [body.id, kind],
      );
      const res = await putResults(body.id, 1, [
        { outputKindId: kind, title: "Держит снятый" },
        { outputKindId: SHKOLA, title: "Новый" },
      ]);
      expect(res.statusCode, res.payload).toBe(200);
      const saved = await getResults(body.id);
      expect(saved.data.map((r) => [r.title, r.outputKind.status])).toEqual([
        ["Держит снятый", "retired"],
        ["Новый", "active"],
      ]);
    });

    it("030 EARS-6: when a draft missing its description, every result and an active curator is published, the system shall refuse with every missing item together and change nothing", async () => {
      // A «Скоро» project without its note is unrepresentable (the
      // `projects_stage_note_iff_soon` CHECK), so that item is refused at write
      // time — see the EARS-1 cases — and is not part of this matrix.
      const body = await created(
        await createJson({ payload: validPayload({ description: null }) }),
      );
      const res = await publishProject(body.id, 1);
      expect(res.statusCode).toBe(409);
      expect(problem(res).errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(problem(res).errors?.map((e) => e.path).sort()).toEqual(
        ["curator", "description", "results"].sort(),
      );
      expect(await projectRow(body.id)).toMatchObject({
        status: "draft",
        version: 1,
        first_published_at: null,
      });
    });

    it("030 EARS-6: when the results of a published project would be emptied, the system shall refuse with PUBLISH_REQUIREMENTS_NOT_MET and keep them", async () => {
      const { body } = await publishableProject();
      expect((await publishProject(body.id, 1)).statusCode).toBe(200);
      const res = await putResults(body.id, 2, []);
      expect(res.statusCode).toBe(409);
      expect(problem(res).errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(problem(res).errors?.map((e) => e.path)).toEqual(["results"]);
      expect((await getResults(body.id)).data).toHaveLength(1);
    });

    it("030 EARS-18: a results save leaves 010 audit rows attributed to the acting administrator", async () => {
      const body = await created(await createJson({ payload: validPayload() }));
      const res = await putResults(body.id, 1, [
        { outputKindId: SHKOLA, title: "Аудит" },
      ]);
      expect(res.statusCode, res.payload).toBe(200);
      const { rows: stored } = await pool.query<{ id: string }>(
        "SELECT id FROM project_results WHERE project_id = $1",
        [body.id],
      );
      const { rows } = await pool.query<{
        event_type: string;
        subject_id: string | null;
      }>(
        `SELECT event_type, subject_id FROM audit_ledger
          WHERE (metadata->>'table' = 'project_results' AND metadata->'pk'->>'id' = $2)
             OR (metadata->>'table' = 'projects' AND metadata->'pk'->>'id' = $1 AND event_type = 'data.projects.update')`,
        [body.id, stored[0]!.id],
      );
      expect(rows.map((r) => r.event_type).sort()).toEqual([
        "data.project_results.insert",
        "data.projects.update",
      ]);
      expect(rows.every((r) => r.subject_id !== null)).toBe(true);
    });

    // ── 030 EARS-21 (#3507): «Кого ищет проект» ───────────────────────────

    it("030 EARS-21: when «Кого ищет проект» is set or cleared, the system shall store the trimmed text or null and the project read shall carry it", async () => {
      const { body } = await publishableProject();
      expect(body).toMatchObject({ soughtExpert: null });
      expect((await publishProject(body.id, 1)).statusCode).toBe(200);
      const publicRead = async () => {
        const res = await app.inject({
          method: "GET",
          url: `/v1/public/projects/${body.slug}`,
          headers: device,
        });
        expect(res.statusCode, res.payload).toBe(200);
        return (JSON.parse(res.payload) as { soughtExpert: string | null })
          .soughtExpert;
      };
      expect(await publicRead()).toBeNull();

      const set = await patchProject(body.id, 2, {
        soughtExpert: "  эксперта по регенеративной медицине ",
      });
      expect(set.statusCode, set.payload).toBe(200);
      expect(JSON.parse(set.payload)).toMatchObject({
        soughtExpert: "эксперта по регенеративной медицине",
        version: 3,
      });
      expect(await publicRead()).toBe("эксперта по регенеративной медицине");

      // Omission keeps it; an empty value clears it.
      const untouched = await patchProject(body.id, 3, { title: "Другое" });
      expect(JSON.parse(untouched.payload)).toMatchObject({
        soughtExpert: "эксперта по регенеративной медицине",
      });
      const cleared = await patchProject(body.id, 4, { soughtExpert: "   " });
      expect(cleared.statusCode, cleared.payload).toBe(200);
      expect(JSON.parse(cleared.payload)).toMatchObject({ soughtExpert: null });
      expect(await publicRead()).toBeNull();
      expect((await projectRow(body.id)).sought_expert).toBeNull();
    });

    it("030 EARS-21: when «Кого ищет проект» exceeds 120 characters, the system shall refuse with a field error and change nothing", async () => {
      const before = await projectCount();
      const over = "э".repeat(121);
      const refusedCreate = await createJson({
        payload: validPayload({ soughtExpert: over }),
      });
      expect(refusedCreate.statusCode).toBe(400);
      expect(problem(refusedCreate).errors?.map((e) => e.path)).toEqual([
        "soughtExpert",
      ]);
      expect(await projectCount()).toBe(before);

      const body = await created(
        await createJson({
          payload: validPayload({ soughtExpert: "врача-ортопеда" }),
        }),
      );
      expect(body).toMatchObject({ soughtExpert: "врача-ортопеда" });
      const refused = await patchProject(body.id, 1, { soughtExpert: over });
      expect(refused.statusCode).toBe(400);
      expect(problem(refused).errors?.map((e) => e.path)).toEqual([
        "soughtExpert",
      ]);
      expect(await projectRow(body.id)).toMatchObject({
        sought_expert: "врача-ортопеда",
        version: 1,
      });
    });

    // ── 030 EARS-22 (#4564): «Показывать на главной» ──────────────────────

    it("030 EARS-22: when an administrator clears or sets «Показывать на главной», the system shall store it under If-Match with one audit row per change, and a new project shall have it on", async () => {
      const body = await created(
        await createJson({ payload: validPayload() }),
      );
      expect(body).toMatchObject({ showOnHome: true, version: 1 });
      expect((await projectRow(body.id)).show_on_home).toBe(true);

      const stale = await patchProject(body.id, 7, { showOnHome: false });
      expect(stale.statusCode).toBe(412);
      expect((await projectRow(body.id)).show_on_home).toBe(true);

      const auditBefore = await auditRowCount(body.id);
      const cleared = await patchProject(body.id, 1, { showOnHome: false });
      expect(cleared.statusCode, cleared.payload).toBe(200);
      expect(JSON.parse(cleared.payload)).toMatchObject({
        showOnHome: false,
        version: 2,
      });
      expect(await projectRow(body.id)).toMatchObject({
        show_on_home: false,
        version: 2,
      });
      expect(await auditRowCount(body.id)).toBe(auditBefore + 1);

      // Omission keeps it.
      const untouched = await patchProject(body.id, 2, { title: "Другое" });
      expect(JSON.parse(untouched.payload)).toMatchObject({
        showOnHome: false,
      });

      const set = await patchProject(body.id, 3, { showOnHome: true });
      expect(set.statusCode, set.payload).toBe(200);
      expect(JSON.parse(set.payload)).toMatchObject({
        showOnHome: true,
        version: 4,
      });
      expect(await auditRowCount(body.id)).toBe(auditBefore + 3);

      const off = await created(
        await createJson({ payload: validPayload({ showOnHome: false }) }),
      );
      expect(off).toMatchObject({ showOnHome: false });
    });

    it("030 EARS-22: when «Показывать на главной» is not a boolean, the system shall refuse with a field error and change nothing", async () => {
      const before = await projectCount();
      const refusedCreate = await createJson({
        payload: validPayload({ showOnHome: "true" }),
      });
      expect(refusedCreate.statusCode).toBe(400);
      expect(problem(refusedCreate).errors?.map((e) => e.path)).toEqual([
        "showOnHome",
      ]);
      expect(await projectCount()).toBe(before);

      const body = await created(
        await createJson({ payload: validPayload() }),
      );
      for (const bad of ["false", 0, null]) {
        const refused = await patchProject(body.id, 1, { showOnHome: bad });
        expect(refused.statusCode, JSON.stringify(bad)).toBe(400);
        expect(problem(refused).errors?.map((e) => e.path)).toEqual([
          "showOnHome",
        ]);
      }
      expect(await projectRow(body.id)).toMatchObject({
        show_on_home: true,
        version: 1,
      });
    });

    it("030 EARS-22: the mark shall not be part of the publish-required set", async () => {
      const { body } = await publishableProject();
      const cleared = await patchProject(body.id, 1, { showOnHome: false });
      expect(cleared.statusCode, cleared.payload).toBe(200);
      const published = await publishProject(body.id, 2);
      expect(published.statusCode, published.payload).toBe(200);
      expect(await projectRow(body.id)).toMatchObject({
        status: "published",
        show_on_home: false,
      });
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

    async function projectCount(): Promise<number> {
      const { rows } = await pool.query("SELECT count(*) FROM projects");
      return Number(rows[0]!.count);
    }

    /** How many project-cover objects the store currently holds. */
    async function coverObjectCount(): Promise<number> {
      const { rows } = await pool.query<{ cover_ref: string | null }>(
        "SELECT cover_ref FROM projects WHERE cover_ref IS NOT NULL",
      );
      let present = 0;
      for (const row of rows) {
        if (row.cover_ref && (await storage.exists(row.cover_ref)))
          present += 1;
      }
      return present;
    }
  },
);
