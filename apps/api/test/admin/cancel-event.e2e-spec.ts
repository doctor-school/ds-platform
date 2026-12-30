import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Logger, VersioningType } from "@nestjs/common";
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
import type { EventAdminDetail, EventLifecycleState } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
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

// 007 EARS-17 (#4427) — `CancelEvent` (`POST /v1/admin/events/:id/cancel`): the
// terminal `cancelled` state of a `platform` event, reached only from `draft`
// or `published`, with a required internal reason category and an optional
// public text, one `event.cancelled` ledger row, and no exit. Runs against the
// dev-stand Postgres + the fake IdP session; skips when absent so the shared CI
// unit job stays green (requirements Verification, row 17).
//
// 007 EARS-21 (#4431) — cancelling a `published` event sends, after the commit
// and off the response path, one cancellation letter to every user holding an
// active registration on it at the commit (a withdrawn one excluded), with the
// title, the start that will not take place, the public text when given and
// the cancelled page on the storefront the audience names; cancelling a
// `draft` sends nothing. Delivery rules as EARS-20: a rejected letter is logged
// by registration id, never by address, never retried, never fails the
// command. Asserted through the fake mailer.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-17 / EARS-21 CancelEvent and the cancellation letter (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const mailer = new FakeMailer();
    const DOCTOR_ORIGIN = "https://doctor.ears21.test";
    const ACADEMY_ORIGIN = "https://academy.ears21.test";
    const savedOrigins = {
      doctor: process.env.DOCTOR_PUBLIC_ORIGIN,
      academy: process.env.ACADEMY_PUBLIC_ORIGIN,
    };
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

    async function adminSession(): Promise<string> {
      const email = uniqueEmail("admin");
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
      await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
      const admin = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      return admin.sid;
    }

    async function doctorSession(): Promise<string> {
      const email = uniqueEmail("doc");
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      return signIn(app, email, password, { device });
    }

    function multipartBody(fields: Record<string, string>): {
      body: Buffer;
      contentType: string;
    } {
      const boundary = `----ds4427${Math.random().toString(16).slice(2)}`;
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

    async function createDraft(
      cookie: string,
      audience: "doctors" | "experts" = "experts",
    ): Promise<string> {
      const mp = multipartBody({
        payload: JSON.stringify({
          title: "ХСН: отмена мероприятия",
          school: "Кардиология",
          startsAtMsk: "2026-07-17T19:00",
          ...eventClassification(audience),
          durationMin: 90,
        }),
      });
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
      const id = (res.json() as { id: string }).id;
      createdEventIds.push(id);
      return id;
    }

    async function ifMatch(id: string): Promise<Record<string, string>> {
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return { "if-match": `"${rows[0]?.version ?? 1}"` };
    }

    async function cancel(
      cookie: string | null,
      id: string,
      payload: unknown,
      key: string = randomUUID(),
    ) {
      return app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers: {
          ...device,
          ...(cookie ? authHeaders(cookie) : {}),
          ...(await ifMatch(id)),
          "idempotency-key": key,
          "content-type": "application/json",
        },
        payload: payload as Record<string, unknown>,
      });
    }

    async function forceState(id: string, state: EventLifecycleState) {
      await pool.query("UPDATE events SET state = $1 WHERE id = $2", [
        state,
        id,
      ]);
    }

    async function row(id: string) {
      const { rows } = await pool.query<{
        state: string;
        cancelled_from: string | null;
        cancellation_reason: string | null;
        cancellation_public_text: string | null;
        version: number;
      }>(
        `SELECT state, cancelled_from, cancellation_reason,
                cancellation_public_text, version
           FROM events WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    }

    async function cancelledRows(id: string) {
      const { rows } = await pool.query<{
        subject_id: string | null;
        metadata: Record<string, unknown>;
      }>(
        `SELECT subject_id, metadata FROM audit_ledger
          WHERE event_type = 'event.cancelled'
            AND metadata->>'aggregateId' = $1`,
        [id],
      );
      return rows;
    }

    async function slugOf(id: string): Promise<string> {
      const { rows } = await pool.query<{ slug: string }>(
        "SELECT slug FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!.slug;
    }

    async function storedStart(id: string): Promise<string> {
      const { rows } = await pool.query<{ starts_at: Date }>(
        "SELECT starts_at FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!.starts_at.toISOString();
    }

    /** A registered account holding a registration on `eventId`. */
    async function registrant(
      eventId: string,
      status: "active" | "retired" = "active",
    ): Promise<{ email: string; registrationId: string }> {
      const email = uniqueEmail("registrant");
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO registrations (user_id, event_id, record_status, deleted_at)
           SELECT id, $2, $3::record_status,
                  CASE WHEN $3 = 'retired' THEN now() END
             FROM users WHERE email = $1
         RETURNING id`,
        [email, eventId, status],
      );
      return { email, registrationId: rows[0]!.id };
    }

    /** The cancellation letters the fake mailer accepted for one event page. */
    function lettersFor(slug: string) {
      return mailer.eventCancelledNotices.filter((n) =>
        n.eventUrl.endsWith(`/${encodeURIComponent(slug)}`),
      );
    }

    /** Let any fire-and-forget send settle before asserting an absence. */
    async function settle(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    /** Every logged line of a spy, its arguments joined. */
    function linesOf(spy: { mock: { calls: unknown[][] } }): string[] {
      return spy.mock.calls.map((c) => c.map(String).join(" "));
    }

    beforeAll(async () => {
      process.env.DOCTOR_PUBLIC_ORIGIN = DOCTOR_ORIGIN;
      process.env.ACADEMY_PUBLIC_ORIGIN = ACADEMY_ORIGIN;
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(MAILER)
          .useValue(mailer)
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
      await app?.close();
      for (const [key, value] of [
        ["DOCTOR_PUBLIC_ORIGIN", savedOrigins.doctor],
        ["ACADEMY_PUBLIC_ORIGIN", savedOrigins.academy],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it("007 EARS-17: cancelling a draft stores the left state and the category, reads the cancellation back and appends one event.cancelled row", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);

      const before = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${id}`,
        headers: { ...device, ...authHeaders(cookie) },
      });
      const draft = before.json() as EventAdminDetail;
      expect(draft.validTransitions).toContain("cancelled");
      expect(draft.cancellation).toBeNull();

      const res = await cancel(cookie, id, { reason: "partner" });
      expect(res.statusCode).toBe(200);
      const body = res.json() as EventAdminDetail;
      expect(body.state).toBe("cancelled");
      expect(body.validTransitions).toEqual([]);
      expect(body.cancellation).toEqual({
        from: "draft",
        reason: "partner",
        publicText: null,
        replacement: null,
      });

      const stored = await row(id);
      expect(stored).toMatchObject({
        state: "cancelled",
        cancelled_from: "draft",
        cancellation_reason: "partner",
        cancellation_public_text: null,
      });
      const ledger = await cancelledRows(id);
      expect(ledger).toHaveLength(1);
      expect(ledger[0]!.subject_id).not.toBeNull();
      expect(ledger[0]!.metadata).toMatchObject({
        aggregateId: id,
        from: "draft",
        to: "cancelled",
        reason: "partner",
      });
      // The public text never goes into the ledger.
      expect(ledger[0]!.metadata).not.toHaveProperty("publicText");
    });

    it("007 EARS-17: cancelling a published event stores the trimmed public text with the category", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      await forceState(id, "published");

      const res = await cancel(cookie, id, {
        reason: "speaker",
        publicText: "  Спикер заболел, эфир не состоится.  ",
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as EventAdminDetail;
      expect(body.cancellation).toEqual({
        from: "published",
        reason: "speaker",
        publicText: "Спикер заболел, эфир не состоится.",
        replacement: null,
      });
      expect(await row(id)).toMatchObject({
        state: "cancelled",
        cancelled_from: "published",
        cancellation_reason: "speaker",
        cancellation_public_text: "Спикер заболел, эфир не состоится.",
      });
      const ledger = await cancelledRows(id);
      expect(ledger).toHaveLength(1);
      expect(ledger[0]!.metadata).toMatchObject({
        from: "published",
        reason: "speaker",
      });
      expect(JSON.stringify(ledger[0]!.metadata)).not.toContain("Спикер");
    });

    it("007 EARS-17: a blank public text is stored as none", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      const res = await cancel(cookie, id, {
        reason: "other",
        publicText: "   ",
      });
      expect(res.statusCode).toBe(200);
      expect((await row(id)).cancellation_public_text).toBeNull();
    });

    it("007 EARS-17: a live, ended, hidden or cancelled event is refused 409 INVALID_TRANSITION with no mutation", async () => {
      const cookie = await adminSession();
      for (const state of ["live", "ended", "hidden"] as const) {
        const id = await createDraft(cookie);
        await forceState(id, state);
        const before = await row(id);
        const res = await cancel(cookie, id, { reason: "other" });
        expect(res.statusCode, `${state} must be refused`).toBe(409);
        expect((res.json() as { code: string }).code).toBe(
          "INVALID_TRANSITION",
        );
        expect(await row(id)).toEqual(before);
        expect(await cancelledRows(id)).toHaveLength(0);
      }

      const id = await createDraft(cookie);
      expect((await cancel(cookie, id, { reason: "moved" })).statusCode).toBe(
        200,
      );
      const before = await row(id);
      const again = await cancel(cookie, id, { reason: "other" });
      expect(again.statusCode).toBe(409);
      expect((again.json() as { code: string }).code).toBe(
        "INVALID_TRANSITION",
      );
      expect(await row(id)).toEqual(before);
      expect(await cancelledRows(id)).toHaveLength(1);
    });

    it("007 EARS-17: every legacy event is refused 409 INVALID_TRANSITION with no mutation", async () => {
      const cookie = await adminSession();
      for (const state of ["hidden", "in_archive"] as const) {
        const id = await createDraft(cookie);
        await pool.query(
          "UPDATE events SET origin = 'legacy', state = $1 WHERE id = $2",
          [state, id],
        );
        const before = await row(id);
        const res = await cancel(cookie, id, { reason: "other" });
        expect(res.statusCode, `legacy ${state} must be refused`).toBe(409);
        expect((res.json() as { code: string }).code).toBe(
          "INVALID_TRANSITION",
        );
        expect(await row(id)).toEqual(before);
        expect(await cancelledRows(id)).toHaveLength(0);
      }
    });

    it("007 EARS-17: a missing or unknown category or a 1001-character text is a 400 with no mutation", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      for (const payload of [
        {},
        { reason: "weather" },
        { reason: "other", publicText: "я".repeat(1001) },
        { reason: "other", to: "draft" },
      ]) {
        const res = await cancel(cookie, id, payload);
        expect(res.statusCode, JSON.stringify(payload).slice(0, 60)).toBe(400);
      }
      expect((await row(id)).state).toBe("draft");
      expect(await cancelledRows(id)).toHaveLength(0);
    });

    it("007 EARS-17: a stale If-Match is a 412 and a replayed Idempotency-Key returns the stored response without a second row", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);

      const stale = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "if-match": `"${(await row(id)).version + 7}"`,
          "idempotency-key": randomUUID(),
          "content-type": "application/json",
        },
        payload: { reason: "other" },
      });
      expect(stale.statusCode).toBe(412);
      expect((await row(id)).state).toBe("draft");

      const key = randomUUID();
      const headers = {
        ...device,
        ...authHeaders(cookie),
        ...(await ifMatch(id)),
        "idempotency-key": key,
        "content-type": "application/json",
      };
      const first = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers,
        payload: { reason: "moved" },
      });
      expect(first.statusCode).toBe(200);
      const replay = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers,
        payload: { reason: "moved" },
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual(first.json());
      expect(await cancelledRows(id)).toHaveLength(1);
    });

    it("007 EARS-17: every command on a cancelled event is refused and the event stays cancelled", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      expect((await cancel(cookie, id, { reason: "speaker" })).statusCode).toBe(
        200,
      );
      const before = await row(id);
      const admin = { ...device, ...authHeaders(cookie) };

      // UpdateEvent — refused as on `hidden`.
      const edit = multipartBody({
        payload: JSON.stringify({ title: "Новое название" }),
      });
      const patch = await app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...admin,
          ...(await ifMatch(id)),
          "content-type": edit.contentType,
        },
        payload: edit.body,
      });
      expect(patch.statusCode).toBe(409);
      // 007 EARS-18 (#4428) — the refusal names the state the event is in.
      expect(patch.json<{ message: string; state: string }>()).toMatchObject({
        message: "event is cancelled — editing is refused",
        state: "cancelled",
      });

      // ConfigureStream.
      const stream = await app.inject({
        method: "PUT",
        url: `/v1/admin/events/${id}/stream`,
        headers: {
          ...admin,
          ...(await ifMatch(id)),
          "content-type": "application/json",
        },
        payload: { provider: "youtube", embedRef: "dQw4w9WgXcQ" },
      });
      expect(stream.statusCode).toBe(409);

      // Every named transition command.
      for (const command of ["publish", "open", "close", "hide"]) {
        const res = await app.inject({
          method: "POST",
          url: `/v1/admin/events/${id}/${command}`,
          headers: { ...admin, ...(await ifMatch(id)) },
        });
        expect(res.statusCode, `${command} must be refused`).toBe(409);
      }

      // The generic transition route, to every target it accepts.
      for (const to of [
        "draft",
        "published",
        "live",
        "ended",
        "hidden",
        "in_archive",
      ]) {
        const res = await app.inject({
          method: "POST",
          url: `/v1/admin/events/${id}/transition`,
          headers: {
            ...admin,
            ...(await ifMatch(id)),
            "content-type": "application/json",
          },
          payload: { to },
        });
        expect(res.statusCode, `cancelled→${to} must be refused`).toBe(409);
      }

      expect(await row(id)).toEqual(before);
    });

    it("007 EARS-17: the generic transition body refuses `cancelled` as a target (400) — the category cannot ride it", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/transition`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          ...(await ifMatch(id)),
          "content-type": "application/json",
        },
        payload: { to: "cancelled" },
      });
      expect(res.statusCode).toBe(400);
      expect((await row(id)).state).toBe("draft");
    });

    it("007 EARS-17: no public read carries the category — cancelled from published the page is public and category-free, cancelled from draft it is 404 (004 EARS-20)", async () => {
      const cookie = await adminSession();
      const slugOf = async (id: string) =>
        (
          await pool.query<{ slug: string }>(
            "SELECT slug FROM events WHERE id = $1",
            [id],
          )
        ).rows[0]!.slug;

      // Cancelled from `published`: 004 EARS-20 keeps the public page, marked
      // cancelled, carrying only the public text — never the category.
      const published = await createDraft(cookie);
      await forceState(published, "published");
      expect(
        (await cancel(cookie, published, { reason: "partner" })).statusCode,
      ).toBe(200);
      const page = await app.inject({
        method: "GET",
        url: `/v1/public/events/${await slugOf(published)}`,
        headers: device,
      });
      expect(page.statusCode).toBe(200);
      const body = page.json() as Record<string, unknown>;
      expect(body.state).toBe("cancelled");
      expect(body.cancellation).toEqual({
        publicText: null,
        replacement: null,
      });
      expect(page.body).not.toContain('"partner"');
      expect(page.body).not.toMatch(
        /"reason"|cancellationReason|cancelledFrom/,
      );

      // Cancelled from `draft`: never public — a plain 404 naming nothing.
      const draft = await createDraft(cookie);
      expect(
        (await cancel(cookie, draft, { reason: "partner" })).statusCode,
      ).toBe(200);
      const gone = await app.inject({
        method: "GET",
        url: `/v1/public/events/${await slugOf(draft)}`,
        headers: device,
      });
      expect(gone.statusCode).toBe(404);
      expect(gone.body).not.toContain('"partner"');
    });

    it("007 EARS-17: an unauthenticated caller and a doctor session are refused 401 (EARS-8)", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie);
      expect((await cancel(null, id, { reason: "other" })).statusCode).toBe(
        401,
      );
      const doc = await doctorSession();
      expect((await cancel(doc, id, { reason: "other" })).statusCode).toBe(401);
      expect((await row(id)).state).toBe("draft");
    });

    it("007 EARS-17: cancelling a non-existent event is a 404", async () => {
      const cookie = await adminSession();
      const res = await cancel(cookie, "00000000-0000-0000-0000-000000000000", {
        reason: "other",
      });
      expect(res.statusCode).toBe(404);
    });

    it("007 EARS-21: each active registrant of a cancelled published event gets one letter with the title, the start, the public text and the doctor-storefront page; a withdrawn registrant gets none", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie, "doctors");
      await forceState(id, "published");
      const slug = await slugOf(id);
      const a = await registrant(id);
      const b = await registrant(id);
      const withdrawn = await registrant(id, "retired");
      const start = await storedStart(id);

      const res = await cancel(cookie, id, {
        reason: "speaker",
        publicText: "  Спикер заболел, эфир не состоится.  ",
      });
      expect(res.statusCode).toBe(200);

      await expect.poll(() => lettersFor(slug).length).toBe(2);
      await settle();
      const letters = lettersFor(slug);
      expect(letters.map((l) => l.to).sort()).toEqual(
        [a.email, b.email].sort(),
      );
      expect(letters.map((l) => l.to)).not.toContain(withdrawn.email);
      for (const letter of letters) {
        expect(letter.eventTitle).toBe("ХСН: отмена мероприятия");
        expect(letter.start.startsAt.toISOString()).toBe(start);
        expect(letter.publicText).toBe("Спикер заболел, эфир не состоится.");
        expect(letter.eventUrl).toBe(
          `${DOCTOR_ORIGIN}/events/${encodeURIComponent(slug)}`,
        );
        // The internal category never reaches the letter.
        expect(JSON.stringify(letter)).not.toContain("speaker");
      }
    });

    it("007 EARS-21: an experts event's letter links its cancelled page on the Academy and carries no public text when none was given", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie, "experts");
      await forceState(id, "published");
      const slug = await slugOf(id);
      const r = await registrant(id);

      const res = await cancel(cookie, id, { reason: "partner" });
      expect(res.statusCode).toBe(200);

      await expect.poll(() => lettersFor(slug).length).toBe(1);
      const [letter] = lettersFor(slug);
      expect(letter!.to).toBe(r.email);
      expect(letter!.publicText).toBeNull();
      expect(letter!.eventUrl).toBe(
        `${ACADEMY_ORIGIN}/webinars/${encodeURIComponent(slug)}`,
      );
    });

    it("007 EARS-21: cancelling a draft sends no letter", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie, "doctors");
      const slug = await slugOf(id);
      await registrant(id);

      const res = await cancel(cookie, id, { reason: "other" });
      expect(res.statusCode).toBe(200);
      await settle();
      expect(lettersFor(slug)).toHaveLength(0);
    });

    it("007 EARS-21: a replayed Idempotency-Key and a second cancel send no second letter", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie, "doctors");
      await forceState(id, "published");
      const slug = await slugOf(id);
      await registrant(id);

      const key = randomUUID();
      const headers = {
        ...device,
        ...authHeaders(cookie),
        ...(await ifMatch(id)),
        "idempotency-key": key,
        "content-type": "application/json",
      };
      const first = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers,
        payload: { reason: "moved" },
      });
      expect(first.statusCode).toBe(200);
      const replay = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/cancel`,
        headers,
        payload: { reason: "moved" },
      });
      expect(replay.statusCode).toBe(200);
      const again = await cancel(cookie, id, { reason: "moved" });
      expect(again.statusCode).toBe(409);

      await expect.poll(() => lettersFor(slug).length).toBe(1);
      await settle();
      expect(lettersFor(slug)).toHaveLength(1);
    });

    it("007 EARS-21: a rejected letter leaves the cancel 200, the other registrant still gets one, and the rejection is logged once by registration id without the address", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn");
      const error = vi.spyOn(Logger.prototype, "error");
      try {
        const cookie = await adminSession();
        const id = await createDraft(cookie, "doctors");
        await forceState(id, "published");
        const slug = await slugOf(id);
        const a = await registrant(id);
        const b = await registrant(id);
        mailer.failNextEventCancelledNotice(new Error("relay down"));

        const res = await cancel(cookie, id, { reason: "other" });
        expect(res.statusCode).toBe(200);

        await expect.poll(() => lettersFor(slug).length).toBe(1);
        await settle();
        // Never retried: the rejected letter is not sent a second time.
        expect(lettersFor(slug)).toHaveLength(1);
        const lines = [...linesOf(warn), ...linesOf(error)];
        const rejection = lines.filter((l) => l.includes("event-cancelled"));
        expect(rejection).toHaveLength(1);
        expect(
          [a.registrationId, b.registrationId].some((rid) =>
            rejection[0]!.includes(rid),
          ),
        ).toBe(true);
        for (const line of lines) {
          expect(line).not.toContain(a.email);
          expect(line).not.toContain(b.email);
        }
      } finally {
        warn.mockRestore();
        error.mockRestore();
      }
    });

    it("007 EARS-21: a send that fails before any letter (no storefront origin) leaves the cancel 200 and is logged by count", async () => {
      const error = vi.spyOn(Logger.prototype, "error");
      delete process.env.DOCTOR_PUBLIC_ORIGIN;
      try {
        const cookie = await adminSession();
        const id = await createDraft(cookie, "doctors");
        await forceState(id, "published");
        const slug = await slugOf(id);
        const r = await registrant(id);

        const res = await cancel(cookie, id, { reason: "other" });
        expect(res.statusCode).toBe(200);
        await expect
          .poll(
            () =>
              linesOf(error).filter((l) => l.includes("event-cancelled"))
                .length,
          )
          .toBe(1);
        const line = linesOf(error).find((l) => l.includes("event-cancelled"))!;
        expect(line).toContain("(1)");
        expect(line).not.toContain(r.email);
        expect(lettersFor(slug)).toHaveLength(0);
      } finally {
        process.env.DOCTOR_PUBLIC_ORIGIN = DOCTOR_ORIGIN;
        error.mockRestore();
      }
    });

    it("007 EARS-21: the cancel response never waits on the letters", async () => {
      const cookie = await adminSession();
      const id = await createDraft(cookie, "doctors");
      await forceState(id, "published");
      const slug = await slugOf(id);
      await registrant(id);
      const release = mailer.holdEventCancelledNotices();
      try {
        // The relay is held: a cancel that awaited it would never answer.
        const res = await cancel(cookie, id, { reason: "other" });
        expect(res.statusCode).toBe(200);
        expect(lettersFor(slug)).toHaveLength(0);
      } finally {
        release();
      }
      await expect.poll(() => lettersFor(slug).length).toBe(1);
    });
  },
);
