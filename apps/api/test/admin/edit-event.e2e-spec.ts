import { createHash, randomUUID } from "node:crypto";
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
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
import { MediaCleanupService } from "../../src/taxonomy/media/media-cleanup.service.js";
import { mediaFile, sweepUntilGone } from "../setup/media-files.js";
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

// 007 EARS-2 — UpdateEvent (PATCH /v1/admin/events/:id) + replaceable program
// PDF. A platform_admin edits an event's fields at any pre-hide state and the
// public event page (004) reflects the edit; replacing the program PDF after
// publish supersedes the stored object reference so the 004 page serves the
// CURRENT file and the superseded file is no longer served; the operator never
// unpublishes to correct a detail (there is no unpublish — an edit is not a state
// reversal). platform_admin-only (EARS-8) — a doctor_guest / public caller is
// refused. Runs against the dev-stand Postgres + MinIO + the fake IdP for the
// session; skips when those are absent so the shared CI unit job stays green
// (requirements Verification, row 2).
describe.skipIf(
  !process.env.DATABASE_URL ||
    !process.env.IDP_ISSUER ||
    !process.env.S3_ENDPOINT,
)("007 EARS-2 edit event + replaceable program PDF (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let storage: ObjectStorage;
  let cleanup: MediaCleanupService;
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

  /** Build a multipart/form-data body from string fields + one optional file part. */
  function multipartBody(
    fields: Record<string, string>,
    file?: {
      field: string;
      filename: string;
      contentType: string;
      body: Buffer;
    },
  ): { body: Buffer; contentType: string } {
    const boundary = `----ds589${Math.random().toString(16).slice(2)}`;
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
    // 012 EARS-24 (#1607): the event write body carries no speaker list — the
    // line-up is edited as `event_experts` links and covered by the taxonomy
    // suites, so an edit cannot replace it and this payload cannot seed it.
    specialties: ["cardiology", "therapy"],
  };

  const pdfV1 = Buffer.from("%PDF-1.4\nV1 program\n%%EOF");
  const pdfV2 = Buffer.from(
    "%PDF-1.4\nV2 revised program — often changes\n%%EOF",
  );

  function admHeaders(cookie: string, contentType: string) {
    return {
      ...device,
      ...authHeaders(cookie),
      "content-type": contentType,
    };
  }

  /** Create an event (with the V1 PDF) and return its `EventAdminDetail`. */
  async function createEvent(
    cookie: string,
    overrides: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const mp = multipartBody(
      { payload: JSON.stringify({ ...validPayload, ...overrides }) },
      {
        field: "programPdf",
        filename: "program.pdf",
        contentType: "application/pdf",
        body: pdfV1,
      },
    );
    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/events",
      headers: admHeaders(cookie, mp.contentType),
      payload: mp.body,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Record<string, unknown>;
    createdEventIds.push(body.id as string);
    return body;
  }

  /**
   * The current `If-Match` validator (#1593) — the transition command is
   * conditional. Staleness itself is owned by
   * `test/admin/optimistic-concurrency.e2e-spec.ts`.
   */
  async function ifMatch(id: string): Promise<Record<string, string>> {
    const { rows } = await pool.query<{ version: number }>(
      "SELECT version FROM events WHERE id = $1",
      [id],
    );
    return { "if-match": `"${rows[0]?.version ?? 1}"` };
  }

  /** Move an event through a lifecycle transition via the generic guard endpoint. */
  async function transition(
    cookie: string,
    id: string,
    to: string,
  ): Promise<void> {
    const res = await app.inject({
      method: "POST",
      url: `/v1/admin/events/${id}/transition`,
      headers: {
        ...admHeaders(cookie, "application/json"),
        ...(await ifMatch(id)),
      },
      payload: { to },
    });
    expect(res.statusCode).toBe(200);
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
    storage = app.get<ObjectStorage>(OBJECT_STORAGE);
    cleanup = app.get(MediaCleanupService);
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

  it("EARS-2: editing a published event persists the change and surfaces it on the 004 public event page — with no unpublish (state stays published)", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    const slug = created.slug as string;
    await transition(cookie, id, "published");

    const edit = multipartBody({
      payload: JSON.stringify({
        title: "Актуальная терапия ХСН — обновлено",
        description: "Уточнённая программа.",
        startsAtMsk: "2026-07-17T20:30",
        durationMin: 120,
      }),
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, edit.contentType),
        ...(await ifMatch(id)),
      },
      payload: edit.body,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;

    // The edit persisted onto the aggregate…
    expect(body.title).toBe("Актуальная терапия ХСН — обновлено");
    expect(body.description).toBe("Уточнённая программа.");
    expect(body.durationMin).toBe(120);
    // …МСК re-entry folded into one canonical instant (20:30 МСК == 17:30Z).
    expect(body.startsAt).toBe("2026-07-17T17:30:00.000Z");
    // …the read DTO carries no speaker list at all (012 EARS-24).
    expect("speakers" in body).toBe(false);
    // …an omitted field is untouched.
    expect(body.school).toBe(validPayload.school);
    expect(body.specialties).toEqual(["cardiology", "therapy"]);
    // …no unpublish: the state stays published (an edit is not a state reversal).
    expect(body.state).toBe("published");
    // The edited instant (2026-07-17T17:30Z + 120 min) is deliberately pinned —
    // this case is about the МСК→UTC fold above — so the event's scheduled end
    // is permanently past and its room was never opened. That changes NOTHING
    // about the edges offered: since #1741 the platform machine has a single
    // edge out of `published` (`live`, 007 EARS-5 `OpenRoom`) whatever the
    // clock says. An эфир held off the platform is a `legacy` event on its own
    // machine, reached through `POST /v1/admin/legacy-broadcasts`, never by
    // shortcutting a published platform event to `ended`. The edit still does
    // not unpublish. 007 EARS-17 adds the cancel edge beside it.
    expect(body.validTransitions).toEqual(["live", "cancelled"]);

    // The 004 public event page reflects the edit.
    const pub = await app.inject({
      method: "GET",
      url: `/v1/public/events/${slug}`,
    });
    expect(pub.statusCode).toBe(200);
    const page = pub.json() as Record<string, unknown>;
    expect(page.title).toBe("Актуальная терапия ХСН — обновлено");
    expect(page.startsAt).toBe("2026-07-17T17:30:00.000Z");
  });

  it("EARS-2 (#4609): an edit payload that still carries `partnerRef` applies its known fields and ignores the key", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const edit = multipartBody({
      payload: JSON.stringify({
        title: "Обновлённое название",
        partnerRef: "sponsor:x",
      }),
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${created.id as string}`,
      headers: {
        ...admHeaders(cookie, edit.contentType),
        ...(await ifMatch(created.id as string)),
      },
      payload: edit.body,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.title).toBe("Обновлённое название");
    expect("partnerRef" in body).toBe(false);
  });

  it("EARS-2: replacing the program PDF supersedes the stored reference — the 004 page serves the current file, the superseded file is no longer served", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    const slug = created.slug as string;
    const oldRef = created.programPdfRef as string;
    expect(await storage.getBytes(oldRef)).toEqual(pdfV1);
    await transition(cookie, id, "published");

    const replace = multipartBody(
      { payload: JSON.stringify({}) },
      {
        field: "programPdf",
        filename: "program-v2.pdf",
        contentType: "application/pdf",
        body: pdfV2,
      },
    );
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, replace.contentType),
        ...(await ifMatch(id)),
      },
      payload: replace.body,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;

    // The stored reference is superseded (a new key, not the old one).
    const newRef = body.programPdfRef as string;
    expect(typeof newRef).toBe("string");
    expect(newRef).not.toBe(oldRef);
    // The current object holds the replacement bytes.
    expect(await storage.getBytes(newRef)).toEqual(pdfV2);

    // The 004 public page serves the CURRENT file (the new reference), never the
    // superseded one — no unpublish was needed to correct the detail.
    const pub = await app.inject({
      method: "GET",
      url: `/v1/public/events/${slug}`,
    });
    expect(pub.statusCode).toBe(200);
    // Signed URLs are freshly issued per read (#842) — assert on the object
    // key they address, not byte-equality of a time-varying signature.
    const page = pub.json() as Record<string, unknown>;
    expect(page.programPdfUrl).toContain(newRef);
    expect(page.programPdfUrl).not.toContain(oldRef);
  });

  it("EARS-2: a successful supersede garbage-collects the superseded object — the old key no longer exists in storage while the new file is served (#627)", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    const slug = created.slug as string;
    const oldRef = created.programPdfRef as string;
    expect(await storage.exists(oldRef)).toBe(true);
    await transition(cookie, id, "published");

    const replace = multipartBody(
      { payload: JSON.stringify({}) },
      {
        field: "programPdf",
        filename: "program-v2.pdf",
        contentType: "application/pdf",
        body: pdfV2,
      },
    );
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, replace.contentType),
        ...(await ifMatch(id)),
      },
      payload: replace.body,
    });
    expect(res.statusCode).toBe(200);
    const newRef = (res.json() as Record<string, unknown>)
      .programPdfRef as string;

    // GC-on-supersede (#627): the swap's transaction leaves a cleanup job, and
    // its worker deletes the superseded object from the real bucket.
    await sweepUntilGone(cleanup, storage, oldRef);
    expect(await storage.exists(oldRef)).toBe(false);
    expect(await storage.getBytes(oldRef)).toBeNull();
    // The current object is intact and is what the 004 page serves.
    expect(await storage.getBytes(newRef)).toEqual(pdfV2);
    const pub = await app.inject({
      method: "GET",
      url: `/v1/public/events/${slug}`,
    });
    expect(pub.statusCode).toBe(200);
    expect((pub.json() as Record<string, unknown>).programPdfUrl).toContain(
      newRef,
    );
  });

  it("007 EARS-2: a refused delete of the superseded object never fails the edit, and a later run of the cleanup worker deletes it", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const oldRef = created.programPdfRef as string;
    const refusal = vi
      .spyOn(storage, "delete")
      .mockRejectedValue(new Error("object storage refuses"));
    try {
      const replace = multipartBody(
        { payload: JSON.stringify({}) },
        {
          field: "programPdf",
          filename: "program-v2.pdf",
          contentType: "application/pdf",
          body: pdfV2,
        },
      );
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${created.id as string}`,
        headers: {
          ...admHeaders(cookie, replace.contentType),
          ...(await ifMatch(created.id as string)),
        },
        payload: replace.body,
      });
      expect(res.statusCode).toBe(200);
      await cleanup.runDueJobs(100);
      expect(refusal).toHaveBeenCalledWith(oldRef);
      expect(await storage.exists(oldRef)).toBe(true);
    } finally {
      refusal.mockRestore();
    }
    await sweepUntilGone(cleanup, storage, oldRef);
  });

  it("4610: an event with two programme files answers the first; a replacement takes the first file's place, its row and object go, the second stays", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    const firstRef = created.programPdfRef as string;
    const describe = (bytes: Buffer) => ({
      kind: "programme_file",
      mimeType: "application/pdf",
      sizeBytes: String(bytes.length),
      checksum: createHash("sha256").update(bytes).digest("hex"),
    });
    const filesOfEvent = async () =>
      (
        await pool.query(
          `SELECT f.storage_key AS key, l.title, l.position, f.kind::text,
                  f.mime_type AS "mimeType", f.size_bytes AS "sizeBytes", f.checksum
             FROM event_programme_files l JOIN files f ON f.id = l.file_id
            WHERE l.event_id = $1 ORDER BY l.position`,
          [id],
        )
      ).rows;
    expect(await filesOfEvent()).toEqual([
      { key: firstRef, title: null, position: 1, ...describe(pdfV1) },
    ]);

    const secondKey = `events/programs/m-4610-${randomUUID()}.pdf`;
    await storage.put({
      key: secondKey,
      body: pdfV1,
      contentType: "application/pdf",
    });
    await pool.query(
      `INSERT INTO event_programme_files (event_id, file_id, title, position)
       VALUES ($1, $2, 'Программа второго дня', 2)`,
      [id, await mediaFile(pool, "programme_file", secondKey)],
    );
    const second = (await filesOfEvent())[1];
    const read = await app.inject({
      method: "GET",
      url: `/v1/admin/events/${id}`,
      headers: { ...device, ...authHeaders(cookie) },
    });
    expect(read.json()).toMatchObject({ programPdfRef: firstRef });

    const replace = multipartBody(
      { payload: JSON.stringify({}) },
      {
        field: "programPdf",
        filename: "program-v2.pdf",
        contentType: "application/pdf",
        body: pdfV2,
      },
    );
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, replace.contentType),
        ...(await ifMatch(id)),
      },
      payload: replace.body,
    });
    expect(res.statusCode).toBe(200);
    const newRef = (res.json() as { programPdfRef: string }).programPdfRef;
    expect(newRef).not.toBe(firstRef);
    expect(await filesOfEvent()).toEqual([
      { key: newRef, title: null, position: 1, ...describe(pdfV2) },
      second,
    ]);
    // The previous release reads the key after a rollback.
    const { rows: events } = await pool.query(
      "SELECT program_pdf_ref AS key FROM events WHERE id = $1",
      [id],
    );
    expect(events).toEqual([{ key: newRef }]);

    await sweepUntilGone(cleanup, storage, firstRef);
    const { rows: left } = await pool.query(
      "SELECT 1 FROM files WHERE storage_key = $1",
      [firstRef],
    );
    expect(left).toEqual([]);
    expect(await storage.getBytes(secondKey)).toEqual(pdfV1);
    expect(await storage.getBytes(newRef)).toEqual(pdfV2);
  });

  it("007 EARS-12: «Скрыть число записавшихся» defaults ON on create (#3479), is set by create and update, survives an edit that omits it, and the detail read returns its state — never a registrant count", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const detail = async (id: string) => {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${id}`,
        headers: { ...device, ...authHeaders(cookie) },
      });
      expect(res.statusCode).toBe(200);
      return res.json() as Record<string, unknown>;
    };
    const patch = async (id: string, payload: Record<string, unknown>) => {
      const edit = multipartBody({ payload: JSON.stringify(payload) });
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...admHeaders(cookie, edit.contentType),
          ...(await ifMatch(id)),
        },
        payload: edit.body,
      });
      expect(res.statusCode).toBe(200);
      return res.json() as Record<string, unknown>;
    };

    // Default on — the owner's decision (#3479): hidden unless turned off.
    const plain = await createEvent(cookie);
    expect(plain.hideSignUpCount).toBe(true);
    expect((await detail(plain.id as string)).hideSignUpCount).toBe(true);

    // Set off on create.
    const shown = await createEvent(cookie, { hideSignUpCount: false });
    expect(shown.hideSignUpCount).toBe(false);
    expect((await detail(shown.id as string)).hideSignUpCount).toBe(false);

    const hidden = plain;
    const id = hidden.id as string;
    const read = await detail(id);
    expect(read.hideSignUpCount).toBe(true);
    // The admin read carries the option's own state only (007 design).
    expect("signUpCount" in read).toBe(false);

    // An edit that omits the key leaves it; an explicit value moves it.
    expect((await patch(id, { title: "Без счётчика" })).hideSignUpCount).toBe(
      true,
    );
    expect((await patch(id, { hideSignUpCount: false })).hideSignUpCount).toBe(
      false,
    );
    expect((await detail(id)).hideSignUpCount).toBe(false);
    expect((await patch(id, { hideSignUpCount: true })).hideSignUpCount).toBe(
      true,
    );
    const { rows } = await pool.query<{ hide_sign_up_count: boolean }>(
      "SELECT hide_sign_up_count FROM events WHERE id = $1",
      [id],
    );
    expect(rows[0]?.hide_sign_up_count).toBe(true);
  });

  it("044 EARS-13: «Место проведения» is optional on create, set trimmed by create and update, survives an edit that omits it, and is cleared by null or a blank value (#2517)", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const detail = async (id: string) => {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${id}`,
        headers: { ...device, ...authHeaders(cookie) },
      });
      expect(res.statusCode).toBe(200);
      return res.json() as Record<string, unknown>;
    };
    const patch = async (id: string, payload: Record<string, unknown>) => {
      const edit = multipartBody({ payload: JSON.stringify(payload) });
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...admHeaders(cookie, edit.contentType),
          ...(await ifMatch(id)),
        },
        payload: edit.body,
      });
      expect(res.statusCode).toBe(200);
      return res.json() as Record<string, unknown>;
    };
    const stored = async (id: string) =>
      (
        await pool.query<{ venue: string | null }>(
          "SELECT venue FROM events WHERE id = $1",
          [id],
        )
      ).rows[0]?.venue;

    // Optional: an event created without one has none.
    const plain = await createEvent(cookie);
    expect(plain.venue).toBeNull();
    expect((await detail(plain.id as string)).venue).toBeNull();

    // Set on create, trimmed.
    const placed = await createEvent(cookie, {
      venue: "  Москва, ГК «Милан», ул. Шипиловская, д. 28А  ",
    });
    const id = placed.id as string;
    expect(placed.venue).toBe("Москва, ГК «Милан», ул. Шипиловская, д. 28А");
    expect((await detail(id)).venue).toBe(
      "Москва, ГК «Милан», ул. Шипиловская, д. 28А",
    );

    // An edit that omits the key leaves it; an explicit value moves it.
    expect((await patch(id, { title: "Конгресс с местом" })).venue).toBe(
      "Москва, ГК «Милан», ул. Шипиловская, д. 28А",
    );
    expect((await patch(id, { venue: "Казань, Казань Экспо" })).venue).toBe(
      "Казань, Казань Экспо",
    );
    expect(await stored(id)).toBe("Казань, Казань Экспо");

    // A blank value and an explicit null both clear it — stored as null, never "".
    expect((await patch(id, { venue: "   " })).venue).toBeNull();
    expect(await stored(id)).toBeNull();
    await patch(id, { venue: "Казань, Казань Экспо" });
    expect((await patch(id, { venue: null })).venue).toBeNull();
    expect(await stored(id)).toBeNull();
  });

  it("EARS-2: an edit to a hidden event is refused (409) — editing is a pre-hide action", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    for (const to of ["published", "live", "ended", "hidden"])
      await transition(cookie, id, to);

    const edit = multipartBody({
      payload: JSON.stringify({ title: "слишком поздно" }),
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, edit.contentType),
        ...(await ifMatch(id)),
      },
      payload: edit.body,
    });
    expect(res.statusCode).toBe(409);

    // The aggregate is untouched.
    const { rows } = await pool.query<{ title: string; state: string }>(
      "SELECT title, state FROM events WHERE id = $1",
      [id],
    );
    expect(rows[0]?.title).toBe(validPayload.title);
    expect(rows[0]?.state).toBe("hidden");
  });

  it("EARS-2: editing an unknown event id is a 404", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const edit = multipartBody({ payload: JSON.stringify({ title: "x" }) });
    const res = await app.inject({
      method: "PATCH",
      url: "/v1/admin/events/00000000-0000-4000-8000-000000000000",
      headers: {
        ...admHeaders(cookie, edit.contentType),
        ...(await ifMatch("00000000-0000-4000-8000-000000000000")),
      },
      payload: edit.body,
    });
    expect(res.statusCode).toBe(404);
  });

  it("EARS-2: a malformed edit payload is rejected (400) with no mutation", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;
    const bad = multipartBody({
      payload: JSON.stringify({ startsAtMsk: "17.07.2026 20:00" }),
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, bad.contentType),
        ...(await ifMatch(id)),
      },
      payload: bad.body,
    });
    expect(res.statusCode).toBe(400);
    const { rows } = await pool.query<{ starts_at: Date }>(
      "SELECT starts_at FROM events WHERE id = $1",
      [id],
    );
    // 19:00 МСК == 16:00Z — untouched by the rejected edit.
    expect(rows[0]?.starts_at.toISOString()).toBe("2026-07-17T16:00:00.000Z");
  });

  it("014 EARS-1: a readiness date that is not on the calendar is refused (400), never forwarded to the date column", async () => {
    const cookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(cookie);
    const id = created.id as string;

    // A real promise lands first, so the refusal below is provably a refusal and
    // not just "nothing was written anyway".
    const good = multipartBody({
      payload: JSON.stringify({ recordingExpectedBy: "2026-09-01" }),
    });
    const accepted = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...admHeaders(cookie, good.contentType),
        ...(await ifMatch(id)),
      },
      payload: good.body,
    });
    expect(accepted.statusCode).toBe(200);

    // `2026-13-45` matches the `YYYY-MM-DD` SHAPE but names no day that exists.
    // Unwired, it reaches Postgres as an out-of-range `date` and the API answers
    // with a 5xx it authored itself — banned by 014-design §11 / ADR-0002 §9.
    for (const impossible of ["2026-13-45", "2026-02-31"]) {
      const bad = multipartBody({
        payload: JSON.stringify({ recordingExpectedBy: impossible }),
      });
      const res = await app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...admHeaders(cookie, bad.contentType),
          ...(await ifMatch(id)),
        },
        payload: bad.body,
      });
      expect(res.statusCode).toBe(400);
    }

    // `::text` so the assertion reads the stored CALENDAR DAY, not the driver's
    // local-timezone rendering of a `date`.
    const { rows } = await pool.query<{ expected_by: string | null }>(
      "SELECT recording_expected_by::text AS expected_by FROM events WHERE id = $1",
      [id],
    );
    expect(rows[0]?.expected_by).toBe("2026-09-01");
  });

  it("EARS-8: a doctor_guest is refused (401) — not silently satisfied — on the edit command", async () => {
    const adminCookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(adminCookie);
    const id = created.id as string;

    const guestCookie = await session(uniqueEmail("doc"), "doctor_guest");
    const edit = multipartBody({ payload: JSON.stringify({ title: "nope" }) });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: admHeaders(guestCookie, edit.contentType),
      payload: edit.body,
    });
    // 011 EARS-2: refused 401, not 403 — since the admin tier, a doctor-portal cookie authenticates NO admin route, so the request never reaches the role check.
    expect(res.statusCode).toBe(401);
  });

  it("EARS-8: an unauthenticated caller is refused (401) on the edit command", async () => {
    const adminCookie = await session(uniqueEmail("admin"), "platform_admin");
    const created = await createEvent(adminCookie);
    const id = created.id as string;

    const edit = multipartBody({ payload: JSON.stringify({ title: "nope" }) });
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: { ...device, "content-type": edit.contentType },
      payload: edit.body,
    });
    expect(res.statusCode).toBe(401);
  });
});
