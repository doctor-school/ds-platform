import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { EVENT_LIFECYCLE_STATES, type EventLifecycleState } from "@ds/schemas";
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

// 007 EARS-7 — the single closed-set lifecycle state machine, server-enforced.
// The transition guard permits ONLY draft→published→live→ended→hidden; every
// invalid jump (skip-forward, backward, reopen hidden, the published→draft
// unpublish the PRD names none) is refused directly against the API with a 4xx,
// not merely hidden in the admin UI. The read models carry `validTransitions`
// derived from the current state so the UI offers only the currently-valid move.
// Runs against dev-stand Postgres + the fake IdP session; skips when absent so
// the shared CI unit job stays green (requirements Verification, row 7).
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-7 lifecycle transition guard (e2e)",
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
      const boundary = `----ds594${Math.random().toString(16).slice(2)}`;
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
      title: "ХСН: closed-set lifecycle",
      school: "Кардиология",
      startsAtMsk: "2026-07-17T19:00",
      ...eventClassification(),
      durationMin: 90,
      specialties: ["cardiology"],
    };

    /** Create a fresh draft event through the EARS-1 create endpoint; return its id. */
    async function createDraft(cookie: string): Promise<string> {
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
      const id = (res.json() as { id: string }).id;
      createdEventIds.push(id);
      return id;
    }

    /**
     * The current `If-Match` validator (#1593) — the transition command is
     * conditional. A row that does not exist still gets a syntactically valid
     * validator, so an absent event answers 404 (the case below) rather than
     * a precondition refusal. Staleness itself is owned by
     * `test/admin/optimistic-concurrency.e2e-spec.ts`.
     */
    async function ifMatch(id: string): Promise<Record<string, string>> {
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return { "if-match": `"${rows[0]?.version ?? 1}"` };
    }

    /** POST a transition command against the guard. */
    async function transition(
      cookie: string,
      id: string,
      to: EventLifecycleState,
    ) {
      return app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/transition`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          ...(await ifMatch(id)),
          "content-type": "application/json",
        },
        payload: { to },
      });
    }

    /** Force a persisted lifecycle state (arrange a mid-lifecycle fixture without the sibling commands). */
    async function forceState(id: string, state: EventLifecycleState) {
      await pool.query("UPDATE events SET state = $1 WHERE id = $2", [
        state,
        id,
      ]);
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

    it("EARS-7.1: the guard permits the four legal forward moves in order (draft→published→live→ended→hidden)", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(cookie);

      const order: EventLifecycleState[] = [
        "published",
        "live",
        "ended",
        "hidden",
      ];
      let previous: EventLifecycleState = "draft";
      for (const to of order) {
        const res = await transition(cookie, id, to);
        expect(res.statusCode, `${previous}→${to} should be permitted`).toBe(
          200,
        );
        const body = res.json() as {
          state: EventLifecycleState;
          validTransitions: EventLifecycleState[];
        };
        expect(body.state).toBe(to);
        // The read model offers only the next currently-valid move.
        const expectedNext =
          to === "published"
            ? // 014 EARS-23 — `published` has ONE forward move again: the
              // off-platform эфир moved onto its own `legacy` machine, so the
              // MarkEventEnded edge is gone from this one.
              // 007 EARS-17 adds `published → cancelled` (CancelEvent).
              ["live", "cancelled"]
            : to === "live"
              ? ["ended"]
              : to === "ended"
                ? ["hidden"]
                : [];
        expect(body.validTransitions).toEqual(expectedNext);

        const { rows } = await pool.query<{ state: string }>(
          "SELECT state FROM events WHERE id = $1",
          [id],
        );
        expect(rows[0]?.state).toBe(to);
        previous = to;
      }
    });

    it("EARS-7.2: every skip-forward jump is refused server-side with a 4xx and the state is unchanged", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(cookie);

      // From draft, only `published` is legal — a skip to live/ended/hidden is refused.
      for (const to of ["live", "ended", "hidden"] as EventLifecycleState[]) {
        const res = await transition(cookie, id, to);
        expect(res.statusCode, `draft→${to} must be refused`).toBe(409);
        const { rows } = await pool.query<{ state: string }>(
          "SELECT state FROM events WHERE id = $1",
          [id],
        );
        expect(rows[0]?.state).toBe("draft"); // unchanged
      }

      // From published, a skip to `ended` or `hidden` is refused. `published →
      // ended` is a skip-forward move again since 014 EARS-23 (#1741): the
      // MarkEventEnded fork left this machine, and an эфир the platform never
      // hosted is now a `legacy` event on its own machine
      // (`test/events/legacy-lifecycle.e2e-spec.ts`). CloseRoom from `live` is
      // the only command that lands on `ended`.
      await forceState(id, "published");
      for (const to of ["ended", "hidden"] as EventLifecycleState[]) {
        const res = await transition(cookie, id, to);
        expect(res.statusCode, `published→${to} must be refused`).toBe(409);
        const { rows } = await pool.query<{ state: string }>(
          "SELECT state FROM events WHERE id = $1",
          [id],
        );
        expect(rows[0]?.state).toBe("published"); // unchanged
      }
    });

    it("EARS-7.3: every backward move is refused (no published→draft unpublish, no hidden reopen)", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(cookie);

      // No unpublish: published→draft is refused.
      await forceState(id, "published");
      const unpublish = await transition(cookie, id, "draft");
      expect(unpublish.statusCode).toBe(409);
      expect(
        (
          await pool.query<{ state: string }>(
            "SELECT state FROM events WHERE id = $1",
            [id],
          )
        ).rows[0]?.state,
      ).toBe("published");

      // No reopen: hidden→published / hidden→ended are refused.
      await forceState(id, "hidden");
      for (const to of [
        "ended",
        "published",
        "draft",
      ] as EventLifecycleState[]) {
        const res = await transition(cookie, id, to);
        expect(res.statusCode, `hidden→${to} must be refused`).toBe(409);
      }
    });

    it("EARS-7.4: a self-transition is refused from every state", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(cookie);
      // `cancelled` is not a target the generic body accepts (a 400, covered by
      // the case below and `cancel-event.e2e-spec.ts`), and its row needs the
      // cancellation columns the table CHECKs tie to it.
      for (const s of EVENT_LIFECYCLE_STATES.filter((x) => x !== "cancelled")) {
        await forceState(id, s);
        const res = await transition(cookie, id, s);
        expect(res.statusCode, `${s}→${s} must be refused`).toBe(409);
      }
    });

    it("EARS-7: a target outside the closed state enum is a 400 (validation), not a 409", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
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
    });

    it("EARS-7: a transition against a non-existent event is a 404", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const res = await transition(
        cookie,
        "00000000-0000-0000-0000-000000000000",
        "published",
      );
      expect(res.statusCode).toBe(404);
    });

    it("EARS-8: a doctor_guest is refused (401) on the transition command — the guard is never reachable without an admin session", async () => {
      const admin = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(admin);
      const doc = await session(uniqueEmail("doc"), "doctor_guest");
      const res = await transition(doc, id, "published");
      // 011 EARS-2: refused 401, not 403 — since the admin tier, a doctor-portal cookie authenticates NO admin route, so the request never reaches the role check.
      expect(res.statusCode).toBe(401);
      expect(
        (
          await pool.query<{ state: string }>(
            "SELECT state FROM events WHERE id = $1",
            [id],
          )
        ).rows[0]?.state,
      ).toBe("draft");
    });

    it("EARS-8: an unauthenticated caller is refused (401) on the transition command", async () => {
      const admin = await session(uniqueEmail("admin"), "platform_admin");
      const id = await createDraft(admin);
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${id}/transition`,
        headers: { ...device, "content-type": "application/json" },
        payload: { to: "published" },
      });
      expect(res.statusCode).toBe(401);
    });
  },
);
