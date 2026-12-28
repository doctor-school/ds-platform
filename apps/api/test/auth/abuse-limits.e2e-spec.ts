import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient, FAKE_VALID_CODE } from "../../src/auth/idp/idp.fake.js";
import {
  DEFAULT_RATE_LIMIT_THRESHOLDS,
  RATE_LIMIT_CLOCK,
  RateLimitService,
} from "../../src/auth/rate-limit/index.js";
import {
  hashIdentifier,
  TEST_FALLBACK_PEPPER,
} from "../../src/auth/session/auth-audit.ledger.js";
import { PARTNER_DATA_SHARING_PURPOSE } from "@ds/schemas";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { LOGIN_CHALLENGE_CONFIG } from "../../src/auth/login-challenge/login-challenge.types.js";
import { BOT_PROTECTION } from "../../src/bot-protection/index.js";
import type {
  BotProtection,
  BotProtectionResult,
} from "../../src/bot-protection/index.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
// A fresh in-memory window store per app: these boundary suites count from
// zero, whatever store REDIS_URL would bind (#3539).
import { InMemoryRateLimitStore } from "../../src/auth/rate-limit/rate-limit.store.fake.js";
import { RATE_LIMIT_STORE } from "../../src/auth/rate-limit/rate-limit.store.js";
import {
  Jar,
  confirmEmail,
  lastHostSession,
  openHostForm,
  postHostForm,
  storefrontSession,
  withSignInHost,
  type Storefront,
} from "../setup/storefront-harness.js";

const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };

/** Build + init an app with the given overrides applied to a fresh AppModule. */
async function bootApp(
  overrides: (b: ReturnType<typeof Test.createTestingModule>) => void,
): Promise<NestFastifyApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDP_CLIENT)
    .useValue(new FakeIdpClient());
  overrides(builder);
  const moduleRef: TestingModule = await withSignInHost(builder).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

/**
 * One credential or code step on the sign-in host (`step` under
 * `/v1/sign-in-host/`) on a fresh form `client` opened: the host commands
 * carry the storefront routes' rate-limit, timing and challenge guards.
 */
async function hostPost(
  app: NestFastifyApplication,
  step: string,
  payload: Record<string, unknown>,
  headers: Record<string, string> = device,
  client: Storefront = "academy",
) {
  const jar = new Jar();
  const form = await openHostForm(app, jar, { device, client });
  return postHostForm(app, jar, step, { ...payload, ...form }, headers);
}

/**
 * Delete the registered test users (by email) before closing the app — the
 * `users.zitadel_sub` unique constraint plus the fake's deterministic
 * `fake-sub-N` numbering means a row left behind collides with the next e2e
 * file's first registration (the suite is serial — vitest `fileParallelism:false`).
 */
async function cleanup(
  app: NestFastifyApplication,
  emails: string[],
): Promise<void> {
  const pool = app.get<pg.Pool>(DRIZZLE_POOL);
  for (const email of emails) await deleteUserFixture(pool, "email", email);
  await app.close();
}

// EARS-13 (rate-limit) + EARS-16 (timing equalization) + EARS-17 (conditional
// login challenge) over HTTP — the cross-cutting abuse defenses of 003 F6
// (ADR-0001 §7). Each block boots its own app because each tunes a different
// guard's thresholds.
describe.skipIf(!process.env.DATABASE_URL)("Auth abuse limits (e2e)", () => {
  // ── EARS-13: rate limiting ────────────────────────────────────────────────
  describe("EARS-13: rate limiting", () => {
    let app: NestFastifyApplication;
    beforeAll(async () => {
      app = await bootApp((b) =>
        b
          // Tight per-user window so the boundary is reached in a few requests.
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue({
            perUserPer15Min: 3,
            perIpPer15Min: 1000,
            perAsnPerHour: 1000,
            // No scoped entry (#2294): the auth routes here are unscoped.
            scopedPerIpPer15Min: {},
          }),
      );
    });
    afterAll(async () => {
      await app.close();
    });

    it("EARS-13: when an identifier exceeds its window, the system shall return a generic 429 without revealing account existence", async () => {
      const identifier = "ratelimited@ds.test"; // unknown account on purpose
      const attempt = () =>
        hostPost(
          app,
          "login",
          { identifier, password: "whatever-long-pw" },
          device,
        );

      // 3 allowed (each a generic 401 — unknown account), the 4th is throttled.
      for (let i = 0; i < 3; i++)
        expect((await attempt()).statusCode).toBe(401);
      const throttled = await attempt();
      expect(throttled.statusCode).toBe(429);
      // Generic body: no threshold, no account-existence signal.
      expect(JSON.stringify(throttled.json())).not.toContain(identifier);
    });
  });

  // ── #222 (EARS-13): forgive-on-success ───────────────────────────────────────
  // A successful login (and a successful password-reset-complete) clears the
  // per-user window for that identifier, so a legitimate forgot-password → login
  // recovery flow is never throttled mid-journey. Only the per-user window is
  // forgiven — the per-IP / per-ASN windows are untouched.
  describe("#222 EARS-13: a success forgives the per-user window", () => {
    let app: NestFastifyApplication;
    const email = "forgive@ds.test";
    const password = "Aa1!ufficiently-long-pw";
    beforeAll(async () => {
      app = await bootApp((b) =>
        b
          // Per-user ceiling of 3 (per-IP wide open) so the boundary is quick.
          // The `register` below consumes ONE per-user slot for `email` (the body
          // field the guard keys on), so the in-test budget is the remaining two.
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue({
            perUserPer15Min: 3,
            perIpPer15Min: 1000,
            perAsnPerHour: 1000,
            // No scoped entry (#2294): the auth routes here are unscoped.
            scopedPerIpPer15Min: {},
          }),
      );
      // Register the recovering user so the success path can actually log in.
      // (This is the 1st per-user attempt for `email`.)
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: device,
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      await confirmEmail(app, email);
    });
    afterAll(() =>
      cleanup(app, [
        email,
        "forgive-otp@ds.test",
        "forgive-verify@ds.test",
        "forgive-doctor@ds.test",
      ]),
    );

    it("EARS-13: when a login succeeds, the system shall clear the per-user window so the next attempt is not throttled", async () => {
      const wrong = () =>
        hostPost(
          app,
          "login",
          { identifier: email, password: "wrong-pw-here" },
          device,
        );
      // register already spent slot 1; spend slot 2 on a typo (generic 401).
      expect((await wrong()).statusCode).toBe(401);
      // The correct login is the 3rd (last in-budget) attempt — it SUCCEEDS and
      // forgives the per-user window.
      const ok = await hostPost(
        app,
        "login",
        { identifier: email, password },
        device,
      );
      expect(ok.statusCode).toBe(200);
      // Without forgive-on-success the window would now hold 3/3 and any further
      // attempt would 429; because the success cleared it, three more attempts are
      // admitted (a generic 401, NOT a throttle) before the ceiling is hit again.
      expect((await wrong()).statusCode).toBe(401);
      expect((await wrong()).statusCode).toBe(401);
      expect((await wrong()).statusCode).toBe(401);
      // The 4th post-success attempt finally re-hits the ceiling → 429.
      expect((await wrong()).statusCode).toBe(429);
    });

    // #2614: a code sign-in IS a successful login (003 EARS-6/41) — each door that
    // establishes a session from a code forgives the per-user window exactly as
    // the password login does.
    it("EARS-13: when a login by code succeeds, the system shall clear the per-user window so the next attempt is not throttled", async () => {
      const otpEmail = "forgive-otp@ds.test";
      // A verified account to sign in by code (register + verify).
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: device,
        payload: {
          email: otpEmail,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      const verified = await hostPost(
        app,
        "verify",
        { email: otpEmail, code: FAKE_VALID_CODE },
        device,
      );
      expect(verified.statusCode).toBe(200);
      // Arrange an empty per-user window for the code sign-in under test: the
      // setup above spent slots on the same identifier.
      await app.get(RateLimitService).reset({ ip: "", identifier: otpEmail });

      // Slot 1: request the code; slot 2: the code sign-in SUCCEEDS and forgives.
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/v1/auth/login/otp/request",
            headers: device,
            payload: { identifier: otpEmail, channel: "email" },
          })
        ).statusCode,
      ).toBe(200);
      const ok = await hostPost(
        app,
        "login/otp",
        {
          identifier: otpEmail,
          code: FAKE_VALID_CODE,
          channel: "email",
        },
        device,
      );
      expect(ok.statusCode).toBe(200);

      const wrong = () =>
        hostPost(
          app,
          "login/otp",
          { identifier: otpEmail, code: "000000", channel: "email" },
          device,
        );
      // Forgiven: three more attempts are admitted (generic 401), the 4th is 429.
      expect((await wrong()).statusCode).toBe(401);
      expect((await wrong()).statusCode).toBe(401);
      expect((await wrong()).statusCode).toBe(401);
      expect((await wrong()).statusCode).toBe(429);
    });

    it("EARS-13: when a registration code submission signs the user in, the system shall clear the per-user window so the next attempt is not throttled", async () => {
      const verifyEmail = "forgive-verify@ds.test";
      // Slot 1: register.
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: device,
        payload: {
          email: verifyEmail,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      // Slot 2: the code step SUCCEEDS (session from the code) and forgives.
      const ok = await hostPost(
        app,
        "verify",
        { email: verifyEmail, code: FAKE_VALID_CODE },
        device,
      );
      expect(ok.statusCode).toBe(200);

      const wrong = () =>
        hostPost(app, "verify", { email: verifyEmail, code: "000000" }, device);
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(429);
    });

    it("EARS-13: when the doctor storefront code step signs the user in, the system shall clear the per-user window so the next attempt is not throttled", async () => {
      const doctorEmail = "forgive-doctor@ds.test";
      // Slot 1: the doctor storefront registration.
      const registered = await app.inject({
        method: "POST",
        url: "/v1/storefront/doctor/register",
        headers: device,
        payload: {
          email: doctorEmail,
          password,
          medicalWorkerDeclaration: true,
          consent: [{ purpose: PARTNER_DATA_SHARING_PURPOSE, version: "x" }],
        },
      });
      expect(registered.statusCode).toBe(200);
      // Slot 2: the doctor code step SUCCEEDS (session from the code) and forgives.
      const ok = await hostPost(
        app,
        "storefront/doctor/verify",
        { email: doctorEmail, code: FAKE_VALID_CODE },
        device,
        "doctor",
      );
      expect(ok.statusCode).toBe(200);

      const wrong = () =>
        hostPost(
          app,
          "storefront/doctor/verify",
          { email: doctorEmail, code: "000000" },
          device,
          "doctor",
        );
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(400);
      expect((await wrong()).statusCode).toBe(429);
    });
  });

  // ── #2684 (EARS-13): the per-IP window splits by door ─────────────────────
  // One shared public address (a hospital, a congress hall) signs many doctors
  // in by code. A verification door that SUCCEEDS gives back its own per-IP
  // unit, so the 20/15 min window counts failed verifications; the sending
  // doors (code request, register, resend, reset request, hand-off) consume
  // their own 60/15 min window. Production ceilings, per-user wide open so only
  // the per-IP windows can trip; every request comes from the one loopback IP.
  describe("#2684 EARS-13: per-IP counts failed verifications; sending doors own a 60 window", () => {
    let app: NestFastifyApplication;
    const password = "Aa1!ufficiently-long-pw";
    const doctor = "shared-ip-doctor@ds.test";

    const requestCode = (identifier: string) =>
      app.inject({
        method: "POST",
        url: "/v1/auth/login/otp/request",
        headers: device,
        payload: { identifier, channel: "email" },
      });
    const signInByCode = (identifier: string, code: string) =>
      hostPost(
        app,
        "login/otp",
        { identifier, code, channel: "email" },
        device,
      );

    /** A fresh app (fresh limiter) with one verified account to sign in. */
    async function bootWithDoctor(): Promise<void> {
      app = await bootApp((b) =>
        b
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue({
            ...DEFAULT_RATE_LIMIT_THRESHOLDS,
            perUserPer15Min: 1_000_000,
            perAsnPerHour: 1_000_000,
          }),
      );
      // A fresh app has a fresh fake IdP: the row an earlier boot left holds the
      // address of a subject this IdP does not know (003 EARS-41 refuses it).
      await deleteUserFixture(app.get<pg.Pool>(DRIZZLE_POOL), "email", doctor);
      // Sending window: 1 (register). Verification window: the successful
      // verify gives its unit back, so it stays at 0.
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: device,
        payload: {
          email: doctor,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      const verified = await hostPost(
        app,
        "verify",
        { email: doctor, code: FAKE_VALID_CODE },
        device,
      );
      expect(verified.statusCode).toBe(200);
    }
    afterAll(() => cleanup(app, [doctor]));

    it("EARS-13: when many code sign-ins succeed from one address, the system shall admit them up to the 60 sending ceiling and refuse the 61st sending request", async () => {
      await bootWithDoctor();
      // 25 complete code sign-ins (request + verify) — more than the 20
      // verification ceiling and than the ~10 the shared window used to allow.
      for (let i = 0; i < 25; i++) {
        expect((await requestCode(doctor)).statusCode).toBe(200);
        expect((await signInByCode(doctor, FAKE_VALID_CODE)).statusCode).toBe(
          200,
        );
      }
      // Sending window now holds 1 (register) + 25 = 26; 34 more fill it to 60.
      for (let i = 0; i < 34; i++) {
        expect((await requestCode(doctor)).statusCode).toBe(200);
      }
      expect((await requestCode(doctor)).statusCode).toBe(429);
      // The sending ceiling does not touch the verification window.
      expect((await signInByCode(doctor, FAKE_VALID_CODE)).statusCode).toBe(
        200,
      );
      await app.close();
      // About 85 full sign-in pipeline requests plus an app boot; Vitest's
      // default 5 s limit timed this out on a loaded CI runner (#3824).
    }, 60_000);

    it("EARS-13: when 20 verifications from one address fail, the system shall refuse the 21st, and a success interleaved shall not reset that count", async () => {
      await bootWithDoctor();
      // 19 failed verifications.
      for (let i = 0; i < 19; i++) {
        expect((await signInByCode(doctor, "000000")).statusCode).toBe(401);
      }
      // An interleaved success refunds ONLY its own unit — the 19 stay.
      expect((await requestCode(doctor)).statusCode).toBe(200);
      expect((await signInByCode(doctor, FAKE_VALID_CODE)).statusCode).toBe(
        200,
      );
      // The 20th failure is admitted; the 21st verification is throttled.
      expect((await signInByCode(doctor, "000000")).statusCode).toBe(401);
      expect((await signInByCode(doctor, "000000")).statusCode).toBe(429);
      expect((await signInByCode(doctor, FAKE_VALID_CODE)).statusCode).toBe(
        429,
      );
      // A password-login failure from the same address meets the same ceiling.
      const login = await hostPost(
        app,
        "login",
        { identifier: doctor, password: "wrong-pw-here" },
        device,
      );
      expect(login.statusCode).toBe(429);
    });
  });

  // ── EARS-16: timing equalization ──────────────────────────────────────────
  describe("EARS-15: password guessing is throttled, never locked", () => {
    let app: NestFastifyApplication;
    let now = 1_700_000_000_000;
    const email = `ears15-${Date.now()}@ds.test`;
    const password = "Aa1!ufficiently-long-pw";
    beforeAll(async () => {
      app = await bootApp((b) =>
        b
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue({
            perUserPer15Min: DEFAULT_RATE_LIMIT_THRESHOLDS.perUserPer15Min,
            perIpPer15Min: 1000,
            perAsnPerHour: 1000,
            scopedPerIpPer15Min: {},
          })
          .overrideProvider(RATE_LIMIT_CLOCK)
          .useValue(() => now),
      );
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: device,
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      // The register spent a per-user unit; start the guessing on a fresh window.
      now += 15 * 60 * 1000;
    });
    afterAll(() => cleanup(app, [email]));

    it("EARS-15: a throttled password login appends auth.login.failure reason throttled and no lockout, and the correct password signs in after the window resets", async () => {
      const pool = app.get<pg.Pool>(DRIZZLE_POOL);
      const since = (await pool.query<{ now: string }>("SELECT now() AS now"))
        .rows[0]!.now;
      const login = (pw: string) =>
        hostPost(app, "login", { identifier: email, password: pw }, device);
      const limit = DEFAULT_RATE_LIMIT_THRESHOLDS.perUserPer15Min;
      for (let i = 0; i < limit; i++)
        expect((await login("wrong-password-here")).statusCode).toBe(401);
      const throttled = await login(password);
      expect(throttled.statusCode).toBe(429);

      const { rows } = await pool.query<{
        event_type: string;
        reason: string | null;
      }>(
        `SELECT event_type, reason FROM audit_ledger
         WHERE created_at >= $1 AND metadata->>'identifier_hash' = $2`,
        [
          since,
          hashIdentifier(
            email,
            process.env.AUDIT_IDENTIFIER_PEPPER ?? TEST_FALLBACK_PEPPER,
          ),
        ],
      );
      expect(rows.filter((r) => r.reason === "throttled")).toEqual([
        { event_type: "auth.login.failure", reason: "throttled" },
      ]);
      const sub = (
        await pool.query<{ zitadel_sub: string }>(
          "SELECT zitadel_sub FROM users WHERE email = $1",
          [email],
        )
      ).rows[0]!.zitadel_sub;
      const lockouts = await pool.query(
        `SELECT 1 FROM audit_ledger WHERE created_at >= $1 AND subject_id = $2
         AND event_type = 'auth.lockout.triggered'`,
        [since, sub],
      );
      expect(lockouts.rowCount).toBe(0);

      now += 15 * 60 * 1000;
      expect((await login(password)).statusCode).toBe(200);
    });
  });

  describe("EARS-16: timing equalization", () => {
    let app: NestFastifyApplication;
    beforeAll(async () => {
      app = await bootApp((b) =>
        b
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      );
    });
    afterAll(() => cleanup(app, ["timing-known@ds.test"]));

    async function timeReset(identifier: string): Promise<number> {
      const start = Date.now();
      await app.inject({
        method: "POST",
        url: "/v1/auth/password/reset",
        payload: { identifier },
      });
      return Date.now() - start;
    }

    it("EARS-16: the existing-account and unknown-account reset paths resolve within the ≤50 ms timing budget", async () => {
      // Seed one existing identifier; compare its reset latency to an unknown one.
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: {
          email: "timing-known@ds.test",
          password: "Aa1!ufficiently-long-pw",
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });

      // Median of a few samples each, to damp single-request scheduling jitter.
      const known = median([
        await timeReset("timing-known@ds.test"),
        await timeReset("timing-known@ds.test"),
        await timeReset("timing-known@ds.test"),
      ]);
      const unknown = median([
        await timeReset("timing-unknown@ds.test"),
        await timeReset("timing-unknown@ds.test"),
        await timeReset("timing-unknown@ds.test"),
      ]);
      // Both floored to the equalization target, so the delta is within budget.
      expect(Math.abs(known - unknown)).toBeLessThanOrEqual(50);
    });
  });

  // ── EARS-17: conditional login challenge ──────────────────────────────────
  describe("EARS-17: login challenge after N failures", () => {
    let app: NestFastifyApplication;
    const GOOD_TOKEN = "good-captcha";

    /** An ENABLED bot-protection provider so the challenge actually gates. */
    class StubBotProtection implements BotProtection {
      verify(token: string): Promise<BotProtectionResult> {
        return Promise.resolve({ ok: token === GOOD_TOKEN });
      }
    }

    beforeAll(async () => {
      app = await bootApp((b) =>
        b
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT)
          .overrideProvider(BOT_PROTECTION)
          .useValue(new StubBotProtection())
          // Challenge after just 2 failures so the boundary is quick to reach.
          .overrideProvider(LOGIN_CHALLENGE_CONFIG)
          .useValue({ threshold: 2, windowMs: 15 * 60 * 1000 }),
      );
    });
    afterAll(() => cleanup(app, ["challenge-clear@ds.test"]));

    const badLogin = (extraHeaders: Record<string, string> = {}) =>
      hostPost(
        app,
        "login",
        { identifier: "challenge@ds.test", password: "wrong-pw-here" },
        { ...device, ...extraHeaders },
      );

    it("EARS-17: a first login is not challenged, but after N failures a token is required", async () => {
      // The first two failures are unchallenged generic 401s (not 403).
      expect((await badLogin()).statusCode).toBe(401);
      expect((await badLogin()).statusCode).toBe(401);

      // Now over the threshold: the next attempt WITHOUT a captcha token is
      // refused by the challenge guard (generic 403), before the credentials run.
      const challenged = await badLogin();
      expect(challenged.statusCode).toBe(403);

      // The same attempt WITH a valid token passes the guard and reaches the
      // (still-wrong) credential check — a 401, not the 403 challenge.
      const withToken = await badLogin({ "x-smartcaptcha-token": GOOD_TOKEN });
      expect(withToken.statusCode).toBe(401);
    });

    it("EARS-17: a successful login clears the challenge for that origin", async () => {
      const email = "challenge-clear@ds.test";
      const password = "Aa1!ufficiently-long-pw";
      // Register is @BotProtected, and this block binds an ENABLED stub provider,
      // so the registration must carry the captcha token too.
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: { "x-smartcaptcha-token": GOOD_TOKEN },
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });

      await confirmEmail(app, email);

      // Two failures arm the challenge…
      for (let i = 0; i < 2; i++)
        await hostPost(
          app,
          "login",
          { identifier: email, password: "wrong-pw-here" },
          device,
        );
      // …a token-bearing correct login succeeds and clears the window…
      const ok = await hostPost(
        app,
        "login",
        { identifier: email, password },
        { ...device, "x-smartcaptcha-token": GOOD_TOKEN },
      );
      expect(ok.statusCode).toBe(200);
      // The accepted step's record redeems a storefront session.
      expect(
        await storefrontSession(app, lastHostSession(app), "academy", device),
      ).toBeTruthy();

      // …so the next login no longer needs a captcha token.
      const after = await hostPost(
        app,
        "login",
        { identifier: email, password },
        device,
      );
      expect(after.statusCode).toBe(200);
    });
  });
});

/** Median of a small sample (odd length), robust to a single jittery request. */
function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}
