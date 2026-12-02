import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import type { EventAdminDetail } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { withSignInHost } from "../setup/storefront-harness.js";
import { authHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { futureMskStart } from "../setup/wall-clock.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassification } from "../setup/event-classification.js";

// 007 EARS-19 (#4429) — a start change committed by `UpdateEvent`
// (`PATCH /v1/admin/events/:id`) is recorded in the SAME transaction as the
// edit: on a `published` event one `event.rescheduled` `audit_ledger` row with
// the previous and the new instant; on a `live` / `ended` event one
// `event.date_corrected` row with both instants; on a `draft` nothing extra.
// An edit carrying the stored start is not a change and writes no row, so a
// retried PATCH records nothing a second time. The reschedule letter is
// EARS-20 (#4430) and is not asserted here. Runs against dev-stand Postgres +
// the fake IdP session; skips when absent.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-19 UpdateEvent start change audit (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];

    const ORIGINAL_START = futureMskStart(20, "19:00");
    const NEW_START = futureMskStart(27, "18:30");

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    /** A `platform_admin` session; returns the cookie and the actor's `sub`. */
    async function adminSession(): Promise<{ cookie: string; sub: string }> {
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
      const sub = rows[0]!.zitadel_sub;
      await fake.grantProjectRole(sub, "platform_admin");
      const admin = await establishAdminSession(app, {
        identifier: email,
        password,
        device,
      });
      return { cookie: admin.sid, sub };
    }

    function multipartBody(fields: Record<string, string>): {
      body: Buffer;
      contentType: string;
    } {
      const boundary = `----ds4429${Math.random().toString(16).slice(2)}`;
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

    /** Create an event through the EARS-1 create endpoint, then put it in `state`. */
    async function createEvent(
      cookie: string,
      state: "draft" | "published" | "live" | "ended",
    ): Promise<EventAdminDetail> {
      const mp = multipartBody({
        payload: JSON.stringify({
          title: "ХСН: разбор рекомендаций",
          school: "Кардиология сегодня",
          startsAtMsk: ORIGINAL_START,
          ...eventClassification("doctors"),
          participationFormat: "online",
          durationMin: 75,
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
      const body = res.json() as EventAdminDetail;
      createdEventIds.push(body.id);
      if (state !== "draft") {
        await pool.query("UPDATE events SET state = $2 WHERE id = $1", [
          body.id,
          state,
        ]);
      }
      return body;
    }

    async function patch(cookie: string, id: string, fields: object) {
      const mp = multipartBody({ payload: JSON.stringify(fields) });
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/events/${id}`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "content-type": mp.contentType,
        },
        payload: mp.body,
      });
    }

    async function storedStart(id: string): Promise<string> {
      const { rows } = await pool.query<{ starts_at: Date }>(
        "SELECT starts_at FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!.starts_at.toISOString();
    }

    async function auditRows(
      type: "event.rescheduled" | "event.date_corrected",
      id: string,
    ) {
      const { rows } = await pool.query<{
        subject_id: string | null;
        metadata: Record<string, unknown>;
      }>(
        `SELECT subject_id, metadata FROM audit_ledger
           WHERE event_type = $1 AND metadata->>'aggregateId' = $2`,
        [type, id],
      );
      return rows;
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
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
      await app?.close();
    });

    it("007 EARS-19: a start change on a published event writes one event.rescheduled row with the previous and the new instant, attributed to the operator", async () => {
      const { cookie, sub } = await adminSession();
      const event = await createEvent(cookie, "published");
      const before = await storedStart(event.id);

      const res = await patch(cookie, event.id, { startsAtMsk: NEW_START });
      expect(res.statusCode).toBe(200);
      const after = await storedStart(event.id);
      expect(after).not.toBe(before);

      const rows = await auditRows("event.rescheduled", event.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.subject_id).toBe(sub);
      expect(rows[0]!.metadata).toMatchObject({
        aggregateId: event.id,
        from: before,
        to: after,
      });
      expect(await auditRows("event.date_corrected", event.id)).toHaveLength(0);
      // The event keeps its slug and its published state.
      const body = res.json() as EventAdminDetail;
      expect(body.slug).toBe(event.slug);
      expect(body.state).toBe("published");
    });

    it("007 EARS-19: a start change on a draft is an ordinary edit — no event.rescheduled and no event.date_corrected row", async () => {
      const { cookie } = await adminSession();
      const event = await createEvent(cookie, "draft");

      const res = await patch(cookie, event.id, { startsAtMsk: NEW_START });
      expect(res.statusCode).toBe(200);
      expect(await auditRows("event.rescheduled", event.id)).toHaveLength(0);
      expect(await auditRows("event.date_corrected", event.id)).toHaveLength(0);
    });

    it.each(["live", "ended"] as const)(
      "007 EARS-19: a start change on a %s event is saved and writes one event.date_corrected row with both instants and no event.rescheduled row",
      async (state) => {
        const { cookie, sub } = await adminSession();
        const event = await createEvent(cookie, state);
        const before = await storedStart(event.id);

        const res = await patch(cookie, event.id, { startsAtMsk: NEW_START });
        expect(res.statusCode).toBe(200);
        const after = await storedStart(event.id);
        expect(after).not.toBe(before);

        const rows = await auditRows("event.date_corrected", event.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.subject_id).toBe(sub);
        expect(rows[0]!.metadata).toMatchObject({
          aggregateId: event.id,
          from: before,
          to: after,
        });
        expect(await auditRows("event.rescheduled", event.id)).toHaveLength(0);
      },
    );

    it("007 EARS-19: an edit carrying the stored start writes no row, and a repeated reschedule request records exactly one", async () => {
      const { cookie } = await adminSession();
      const event = await createEvent(cookie, "published");

      // The stored start, re-sent with another field changed: not a change.
      const same = await patch(cookie, event.id, {
        startsAtMsk: ORIGINAL_START,
        title: "ХСН: разбор рекомендаций — обновлено",
      });
      expect(same.statusCode).toBe(200);
      expect(await auditRows("event.rescheduled", event.id)).toHaveLength(0);

      // The same reschedule request sent twice: only the first is a change.
      const first = await patch(cookie, event.id, { startsAtMsk: NEW_START });
      const second = await patch(cookie, event.id, { startsAtMsk: NEW_START });
      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(await auditRows("event.rescheduled", event.id)).toHaveLength(1);
    });

    it("007 EARS-19: a refused edit carrying a start change writes no row and leaves the start", async () => {
      const { cookie } = await adminSession();
      const event = await createEvent(cookie, "published");
      const before = await storedStart(event.id);

      // An empty title fails the request schema — nothing is committed.
      const res = await patch(cookie, event.id, {
        startsAtMsk: NEW_START,
        title: "",
      });
      expect(res.statusCode).toBe(400);
      expect(await storedStart(event.id)).toBe(before);
      expect(await auditRows("event.rescheduled", event.id)).toHaveLength(0);
    });
  },
);
