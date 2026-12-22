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
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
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
import {
  eventClassification,
  eventClassificationSql,
} from "../setup/event-classification.js";

// 007 EARS-1 — CreateEvent (POST /v1/admin/events) + EARS-8 authz. A
// platform_admin creates an event in `draft` with the full field set; the МСК
// entry is stored as one canonical instant; the body carries NO speaker list
// since the 012 EARS-24 cutover (#1607) — the line-up is `event_experts` links,
// authored separately; the program PDF lands in object storage and the reference is
// on the aggregate; a draft event is reachable only through the platform_admin
// admin reads (an unauthenticated / doctor_guest caller is refused, never
// silently satisfied). Runs against the dev-stand Postgres + MinIO + the fake
// IdP for the session; skips when those are absent so the shared CI unit job
// stays green (requirements Verification, row 1).
describe.skipIf(
  !process.env.DATABASE_URL ||
    !process.env.IDP_ISSUER ||
    !process.env.S3_ENDPOINT,
)("007 EARS-1 create event → draft (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let storage: ObjectStorage;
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

  /** Build a multipart/form-data body from string fields + one file part. */
  function multipartBody(
    fields: Record<string, string>,
    file?: {
      field: string;
      filename: string;
      contentType: string;
      body: Buffer;
    },
  ): { body: Buffer; contentType: string } {
    const boundary = `----ds588${Math.random().toString(16).slice(2)}`;
    const chunks: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        ),
      );
    }
    if (file) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
        ),
      );
      chunks.push(file.body);
      chunks.push(Buffer.from("\r\n"));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return {
      body: Buffer.concat(chunks),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  const validPayload = {
    title: "Актуальная терапия ХСН",
    school: "Кардиология сегодня",
    startsAtMsk: "2026-07-17T19:00",
    ...eventClassification(),
    durationMin: 90,
    description: "Разбор клинических рекомендаций.",
    specialties: ["cardiology", "therapy"],
  };

  const pdfBytes = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF",
  );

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
    storage = app.get<ObjectStorage>(OBJECT_STORAGE);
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

  it("EARS-1: when a platform_admin submits the create-event form, the system creates a draft event with the full field set, the МСК entry as one canonical instant, and the program PDF in object storage", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const mp = multipartBody(
      { payload: JSON.stringify(validPayload) },
      {
        field: "programPdf",
        filename: "program.pdf",
        contentType: "application/pdf",
        body: pdfBytes,
      },
    );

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
    const body = res.json() as Record<string, unknown>;
    createdEventIds.push(body.id as string);

    // Draft entry state + full field set.
    expect(body.state).toBe("draft");
    expect(body.title).toBe(validPayload.title);
    expect(body.school).toBe(validPayload.school);
    expect(body.durationMin).toBe(90);
    expect(body.specialties).toEqual(["cardiology", "therapy"]);
    // 007 EARS-17 — a draft may also be cancelled.
    expect(body.validTransitions).toEqual(["published", "cancelled"]);

    // МСК → one canonical instant: 19:00 МСК (UTC+3) == 16:00Z.
    expect(body.startsAt).toBe("2026-07-17T16:00:00.000Z");

    // 012 EARS-24: the created aggregate carries no free-text speaker list.
    expect("speakers" in body).toBe(false);

    // The program PDF landed in object storage and the reference is on the aggregate.
    expect(typeof body.programPdfRef).toBe("string");
    expect((body.programPdfRef as string).length).toBeGreaterThan(0);
    expect(await storage.exists(body.programPdfRef as string)).toBe(true);
    const stored = await storage.getBytes(body.programPdfRef as string);
    expect(stored?.equals(pdfBytes)).toBe(true);

    // Persisted state is draft (single source of truth).
    const { rows } = await pool.query<{ state: string }>(
      "SELECT state FROM events WHERE id = $1",
      [body.id],
    );
    expect(rows[0]?.state).toBe("draft");
  });

  it("EARS-1 (#4609): a create payload that still carries `partnerRef` is accepted with the key ignored, and no admin read returns it", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const mp = multipartBody({
      payload: JSON.stringify({ ...validPayload, partnerRef: "sponsor:x" }),
    });
    const created = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: {
        ...device,
        ...authHeaders(cookie),
        "content-type": mp.contentType,
      },
      payload: mp.body,
    });
    expect(created.statusCode).toBe(201);
    const body = created.json() as Record<string, unknown>;
    createdEventIds.push(body.id as string);
    expect("partnerRef" in body).toBe(false);

    const detail = await app.inject({
      method: "GET",
      url: `/v1/admin/events/${body.id as string}`,
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(detail.statusCode).toBe(200);
    expect("partnerRef" in (detail.json() as object)).toBe(false);
  });

  it("EARS-1: a created draft event is returned by the platform_admin admin reads (list + detail)", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const mp = multipartBody(
      { payload: JSON.stringify(validPayload) },
      {
        field: "programPdf",
        filename: "program.pdf",
        contentType: "application/pdf",
        body: pdfBytes,
      },
    );
    const created = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: {
        ...device,
        ...authHeaders(cookie),
        "content-type": mp.contentType,
      },
      payload: mp.body,
    });
    const id = (created.json() as { id: string }).id;
    createdEventIds.push(id);

    const list = await app.inject({
      method: "GET",
      url: "/v1/admin/events",
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(list.statusCode).toBe(200);
    const listBody = list.json() as { data: { id: string; state: string }[] };
    expect(listBody.data.some((e) => e.id === id && e.state === "draft")).toBe(
      true,
    );

    const detail = await app.inject({
      method: "GET",
      url: `/v1/admin/events/${id}`,
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { id: string }).id).toBe(id);
  });

  it("EARS-22: the admin event picker contract searches and paginates in a stable server order", async () => {
    const cookie = await session(uniqueEmail("admin-list"), "platform_admin");
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const seeded = [
      { id: randomUUID(), title: `EARS22 ${stamp} Альфа` },
      { id: randomUUID(), title: `EARS22 ${stamp} Бета` },
      { id: randomUUID(), title: `Другая тема ${stamp}` },
    ];
    for (const [index, event] of seeded.entries()) {
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, state, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, ${eventClassificationSql()})`,
        [
          event.id,
          `ears22-list-${index}-${stamp}`,
          event.title,
          "Школа тестового поиска",
          "2026-09-01T09:00:00.000Z",
          60,
          "Проверка серверной пагинации.",
          ["therapy"],
          "draft",
        ],
      );
      createdEventIds.push(event.id);
    }

    const page = await app.inject({
      method: "GET",
      url: `/v1/admin/events?q=${encodeURIComponent(`EARS22 ${stamp}`)}&page=2&pageSize=1`,
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(page.statusCode).toBe(200);
    expect(page.json()).toMatchObject({
      data: [{ id: seeded[1]!.id, title: seeded[1]!.title }],
      total: 2,
      page: 2,
      pageSize: 1,
    });

    const invalid = await app.inject({
      method: "GET",
      url: "/v1/admin/events?page=1&pageSize=20&status=draft",
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("EARS-8: a draft event is not publicly reachable — an unauthenticated caller is refused on the admin create + reads", async () => {
    const mp = multipartBody({ payload: JSON.stringify(validPayload) });
    const create = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: { ...device, "content-type": mp.contentType },
      payload: mp.body,
    });
    expect(create.statusCode).toBe(401);

    const list = await app.inject({ method: "GET", url: "/v1/admin/events" });
    expect(list.statusCode).toBe(401);
  });

  it("EARS-8: a doctor_guest is refused (401) — not silently satisfied — on the admin create and reads", async () => {
    const cookie = await session(uniqueEmail("doc"), "doctor_guest");
    const mp = multipartBody(
      { payload: JSON.stringify(validPayload) },
      {
        field: "programPdf",
        filename: "program.pdf",
        contentType: "application/pdf",
        body: pdfBytes,
      },
    );
    const create = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: {
        ...device,
        ...authHeaders(cookie),
        "content-type": mp.contentType,
      },
      payload: mp.body,
    });
    // 011 EARS-2: refused 401, not 403 — since the admin tier, a doctor-portal cookie authenticates NO admin route, so the request never reaches the role check.
    expect(create.statusCode).toBe(401);

    const list = await app.inject({
      method: "GET",
      url: "/v1/admin/events",
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(list.statusCode).toBe(401);
  });

  it("EARS-1: an unknown provider / malformed payload is rejected (the МСК field is validated)", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const bad = multipartBody({
      payload: JSON.stringify({
        ...validPayload,
        startsAtMsk: "17.07.2026 19:00",
      }),
    });
    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: {
        ...device,
        ...authHeaders(cookie),
        "content-type": bad.contentType,
      },
      payload: bad.body,
    });
    expect(res.statusCode).toBe(400);
  });
});
