import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import * as Sentry from "@sentry/node";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import {
  AdminApplicationDetailSchema,
  AdminApplicationListPageSchema,
  ApplicationProblemCodes,
  ApplicationRefusalSchema,
  AUTHOR_APPLICATION_CONSENT_DOCUMENT_SLUG,
  AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
  BotProtectionErrorCodes,
  ClinicalCaseIntakeResultSchema,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { TEAM_CHANNEL } from "../../src/applications/team-channel.js";
import { resolveApplicationConsentVersion } from "../../src/applications/applications-consent.js";
import { ApplicationsPublicController } from "../../src/applications/applications.public.controller.js";
import { ApplicationsPurge } from "../../src/applications/applications.purge.js";
import { ApplicationsService } from "../../src/applications/applications.service.js";
import {
  LOGIN_HANDOFF_STORE,
  type LoginHandoffStore,
} from "../../src/auth/login-handoff/login-handoff.store.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { InMemoryRateLimitStore } from "../../src/auth/rate-limit/rate-limit.store.fake.js";
import { RATE_LIMIT_STORE } from "../../src/auth/rate-limit/rate-limit.store.js";
import {
  CLINICAL_CASE_RATE_LIMIT_SCOPE,
  DEFAULT_RATE_LIMIT_THRESHOLDS,
} from "../../src/auth/rate-limit/rate-limit.types.js";
import {
  BOT_PROTECTION,
  type BotProtection,
  type BotProtectionResult,
} from "../../src/bot-protection/index.js";
import { BOT_PROTECTED_KEY } from "../../src/bot-protection/bot-protection.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { RecordedTeamChannel } from "../setup/team-channel.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";

/**
 * 033 EARS-26…EARS-30 — the clinical-case intake (#4816): the public form that
 * files an application AND creates the account, through the real route on the
 * real module; the queue's admin, retention, erasure and audit on its rows.
 *
 * Runs against the dev-stand Postgres + the fake IdP; skips when DATABASE_URL
 * or IDP_ISSUER is absent so the shared CI unit job stays green.
 */

vi.mock("@sentry/node", async (original) => ({
  ...(await original<typeof Sentry>()),
  captureException: vi.fn(),
}));

class StubBotProtection implements BotProtection {
  static readonly GOOD = "good-captcha";
  verify(token: string): Promise<BotProtectionResult> {
    if (!token) return Promise.resolve({ ok: false, reason: "missing-token" });
    return Promise.resolve(
      token === StubBotProtection.GOOD
        ? { ok: true }
        : { ok: false, reason: "rejected" },
    );
  }
}

/** Named as the error ioredis raises for a Redis error reply. */
class ReplyError extends Error {}

const URL = "/v1/public/applications/clinical-case";
const DAY = 24 * 60 * 60 * 1000;
const HANDOFF = /^[A-Za-z0-9_-]{43}$/;
const CASE = "Пациентка 54 лет, стойкая боль после эндопротезирования";
const PHONE = "+7 (900) 123-45-67";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "033 EARS-26…EARS-30 — clinical-case intake (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let specialty: { code: string; name: string };
    let adminSid: string;
    const mailer = new FakeMailer();
    const team = new RecordedTeamChannel();
    const fake = new FakeIdpClient(mailer);
    const emails: string[] = [];
    const savedOrigin = process.env.ACADEMY_PUBLIC_ORIGIN;
    const password = "Aa1!ufficiently-long-pw";
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}@ds.test`;
      emails.push(email);
      return email;
    }

    const body = (email: string, over: Record<string, unknown> = {}) => ({
      surname: "Иванова",
      firstName: "Мария",
      email,
      contactPhone: PHONE,
      specialtyCode: specialty.code,
      caseText: CASE,
      personalDataConsent: true,
      ...over,
    });

    const submit = (
      payload: Record<string, unknown>,
      key: string | null = randomUUID(),
      token: string | null = StubBotProtection.GOOD,
      on: NestFastifyApplication = app,
    ) =>
      on.inject({
        method: "POST",
        url: URL,
        headers: {
          ...(key === null ? {} : { "idempotency-key": key }),
          ...(token === null ? {} : { "x-smartcaptcha-token": token }),
        },
        payload,
      });

    async function accepted(
      payload: Record<string, unknown>,
      key: string = randomUUID(),
    ) {
      const res = await submit(payload, key);
      expect(res.statusCode, res.payload).toBe(200);
      const { handoff } = ClinicalCaseIntakeResultSchema.parse(res.json());
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM applications
          WHERE kind = 'clinical_case' AND idempotency_key = $1`,
        [key],
      );
      expect(rows).toHaveLength(1);
      return { id: rows[0]!.id, handoff, res };
    }

    const codes = (res: { json: () => unknown }) =>
      ApplicationRefusalSchema.parse(res.json()).problems;

    async function row(id: string) {
      const { rows } = await pool.query<{
        kind: string;
        status: string;
        outcome: string | null;
        applicant_user_id: string | null;
        payload: unknown;
        contact: unknown;
        subject_line: string | null;
        consent_record_id: string | null;
        consent_purpose: string;
        consent_version_tag: string;
        team_notice: string;
        receipt_notice: string;
        pd_erased_at: Date | null;
      }>("SELECT * FROM applications WHERE id = $1", [id]);
      return rows[0]!;
    }

    async function account(email: string) {
      const { rows } = await pool.query(
        "SELECT * FROM users WHERE lower(email) = lower($1)",
        [email],
      );
      return rows as {
        id: string;
        zitadel_sub: string;
        [k: string]: unknown;
      }[];
    }

    async function settled(id: string) {
      const deadline = Date.now() + 4_000;
      for (;;) {
        const r = await row(id);
        if (r.team_notice !== "pending" && r.receipt_notice !== "pending")
          return r;
        if (Date.now() > deadline)
          throw new Error(`notices of ${id} still pending`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    async function register(email: string) {
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: { "x-smartcaptcha-token": StubBotProtection.GOOD },
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      expect(reg.statusCode, reg.payload).toBe(200);
      return (await account(email))[0]!;
    }

    /** Run one request; what it wrote to the log and gave the error tracker. */
    async function observed<T>(run: () => Promise<T>) {
      const captured = vi.mocked(Sentry.captureException);
      captured.mockClear();
      const written: string[] = [];
      const spies = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, "write").mockImplementation((chunk) => {
          written.push(String(chunk));
          return true;
        }),
      );
      let res: T;
      try {
        res = await run();
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
      const errors = captured.mock.calls.map(([error]) =>
        inspect(error, { depth: Infinity, showHidden: true }),
      );
      return { res, errors, log: written.join("") };
    }

    const receiptsTo = (email: string) =>
      mailer.applicationReceipts.filter((m) => m.to === email);

    async function boot(
      thresholds: typeof RELAXED_RATE_LIMIT,
      trustProxy: boolean,
    ): Promise<NestFastifyApplication> {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(MAILER)
          .useValue(mailer)
          .overrideProvider(TEAM_CHANNEL)
          .useValue(team.channel)
          .overrideProvider(RATE_LIMIT_STORE)
          .useValue(new InMemoryRateLimitStore())
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(thresholds)
          .overrideProvider(BOT_PROTECTION)
          .useValue(new StubBotProtection()),
      ).compile();
      const booted = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter({ trustProxy }),
      );
      booted.enableVersioning({
        type: VersioningType.URI,
        defaultVersion: "1",
      });
      await booted.init();
      await booted.getHttpAdapter().getInstance().ready();
      return booted;
    }

    beforeAll(async () => {
      process.env.ACADEMY_PUBLIC_ORIGIN = "https://academy.ds.test";
      app = await boot(RELAXED_RATE_LIMIT, false);
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      const { rows } = await pool.query<{ code: string; name: string }>(
        "SELECT code, name FROM specialties_minzdrav WHERE NOT is_other LIMIT 1",
      );
      specialty = rows[0]!;

      const adminEmail = uniqueEmail("case-admin");
      const admin = await register(adminEmail);
      await signIn(app, adminEmail, password, { device });
      await fake.grantProjectRole(admin.zitadel_sub, "platform_admin");
      adminSid = (
        await establishAdminSession(app, {
          identifier: adminEmail,
          password,
          device,
        })
      ).sid;
    }, 60_000);

    afterAll(async () => {
      if (pool)
        for (const email of emails) {
          await pool.query(
            `DELETE FROM applications WHERE consent_record_id IN
               (SELECT c.id FROM consent_records c
                  JOIN users u ON u.id = c.user_id
                 WHERE lower(u.email) = lower($1))`,
            [email],
          );
          const { rows } = await pool.query<{ email: string }>(
            "SELECT email FROM users WHERE lower(email) = lower($1)",
            [email],
          );
          for (const r of rows) await deleteUserFixture(pool, "email", r.email);
        }
      if (savedOrigin === undefined) delete process.env.ACADEMY_PUBLIC_ORIGIN;
      else process.env.ACADEMY_PUBLIC_ORIGIN = savedOrigin;
      await app?.close();
    });

    // ------------------------------------------------------------ EARS-26

    it("EARS-26, EARS-29: when a new email submits the form, system shall create one passwordless account, one clinical_case application and one consent of the server's current version, and the hand-off shall start its sign-in", async () => {
      const email = uniqueEmail("case-new");
      const { id, handoff } = await accepted(
        body(email, { surname: " иванова ", firstName: "мАРИЯ" }),
      );

      const accounts = await account(email);
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({
        role: "doctor_guest",
        display_name: "Иванова Мария",
        phone: null,
      });
      expect(fake.hasCredential(accounts[0]!.zitadel_sub)).toBe(false);

      const current = resolveApplicationConsentVersion(
        AUTHOR_APPLICATION_CONSENT_DOCUMENT_SLUG,
      );
      if (!current.ok) throw new Error("no consent document");
      const { rows: consents } = await pool.query(
        "SELECT id, purpose, version FROM consent_records WHERE user_id = $1",
        [accounts[0]!.id],
      );
      expect(consents).toEqual([
        {
          id: expect.any(String),
          purpose: AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
          version: current.version,
        },
      ]);

      expect(await row(id)).toMatchObject({
        kind: "clinical_case",
        status: "new",
        applicant_user_id: accounts[0]!.id,
        contact: null,
        payload: {
          surname: "Иванова",
          firstName: "Мария",
          email,
          contactPhone: PHONE,
          specialtyCode: specialty.code,
          caseText: CASE,
        },
        subject_line: "Иванова Мария",
        consent_record_id: (consents[0] as { id: string }).id,
        consent_version_tag: current.version,
      });

      const redeemed = await app.inject({
        method: "POST",
        url: "/v1/auth/login/otp/handoff",
        payload: { ref: handoff },
      });
      expect(redeemed.json()).toEqual({
        status: "otp_sent",
        identifier: email,
      });
    });

    it("EARS-26: «Другое» is stored as free text; two specialty forms or none are refused", async () => {
      const email = uniqueEmail("case-other");
      const { id } = await accepted(
        body(email, {
          specialtyCode: undefined,
          specialtyOther: " Нутрициология ",
        }),
      );
      const { payload } = await row(id);
      expect(payload).toMatchObject({ specialtyOther: "Нутрициология" });
      expect(payload).not.toHaveProperty("specialtyCode");

      for (const over of [
        { specialtyOther: "Нутрициология" },
        { specialtyCode: undefined },
      ]) {
        const refused = uniqueEmail("case-specialty");
        expect((await submit(body(refused, over))).statusCode).toBe(400);
        expect(await account(refused)).toEqual([]);
      }
    });

    it("EARS-26: without a bot proof, a consent, a key, valid contacts, a known specialty or a case within bounds, system shall refuse and create no account", async () => {
      const refused = async (
        status: number,
        over: Record<string, unknown> = {},
        key: string | null = randomUUID(),
        token: string | null = StubBotProtection.GOOD,
      ) => {
        const email = uniqueEmail("case-refused");
        const res = await submit(body(email, over), key, token);
        expect(res.statusCode, JSON.stringify(over)).toBe(status);
        expect(res.payload).not.toContain(CASE);
        expect(await account(email)).toEqual([]);
        expect((await fake.listUsers()).map((u) => u.email)).not.toContain(
          email,
        );
        return res;
      };

      const missing = await refused(403, {}, randomUUID(), null);
      expect(missing.json<{ code?: string }>().code).toBe(
        BotProtectionErrorCodes.required,
      );
      const forged = await refused(403, {}, randomUUID(), "forged");
      expect(forged.json<{ code?: string }>().code).toBe(
        BotProtectionErrorCodes.rejected,
      );
      expect(codes(await refused(428, {}, null))).toEqual([
        { code: ApplicationProblemCodes.idempotencyKeyRequired },
      ]);
      expect(codes(await refused(400, {}, "not-a-uuid"))).toEqual([
        { code: ApplicationProblemCodes.idempotencyKeyInvalid },
      ]);
      for (const over of [
        { personalDataConsent: false },
        { personalDataConsent: undefined },
        { consentVersion: "forged" },
        { email: "maria@" },
        { contactPhone: "12" },
        { surname: "  " },
        { caseText: "   " },
        { caseText: "с".repeat(2001) },
      ])
        await refused(400, over);
      // What the landing reads: the fields of a malformed body, by path.
      const malformed = await refused(400, { contactPhone: "12" });
      expect(malformed.json()).toMatchObject({
        statusCode: 400,
        errors: [{ path: ["contactPhone"] }],
      });
      for (const specialtyCode of ["no-such-specialty"])
        expect(codes(await refused(400, { specialtyCode }))).toEqual([
          {
            code: ApplicationProblemCodes.specialtyUnknown,
            field: "specialtyCode",
          },
        ]);
    });

    it("EARS-26: a repeated key with the same body answers accepted, creates nothing and mails nothing again; with another body it is 422", async () => {
      const email = uniqueEmail("case-replay");
      const key = randomUUID();
      const { id } = await accepted(body(email), key);
      await settled(id);
      expect(receiptsTo(email)).toHaveLength(1);

      const again = await accepted(body(email), key);
      expect(again.id).toBe(id);
      const reused = await submit(body(email, { caseText: "Другой" }), key);
      expect(reused.statusCode).toBe(422);
      expect(codes(reused)).toEqual([
        { code: ApplicationProblemCodes.idempotencyKeyReused },
      ]);
      // The same key under another address must not leave an account behind.
      const other = uniqueEmail("case-replay-other");
      expect((await submit(body(other), key)).statusCode).toBe(422);
      expect(await account(other)).toEqual([]);

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(receiptsTo(email)).toHaveLength(1);
      const { rows } = await pool.query(
        `SELECT (SELECT count(*)::int FROM applications WHERE applicant_user_id = u.id) AS a,
                (SELECT count(*)::int FROM consent_records WHERE user_id = u.id) AS c
           FROM users u WHERE email = $1`,
        [email],
      );
      expect(rows).toEqual([{ a: 1, c: 1 }]);
    });

    it("EARS-26: two simultaneous sends of one new form are both accepted and leave one account, one application and one letter", async () => {
      const email = uniqueEmail("case-double");
      const key = randomUUID();
      const answers = await Promise.all([
        submit(body(email), key),
        submit(body(email), key),
      ]);
      expect(answers.map((r) => r.statusCode)).toEqual([200, 200]);
      const accounts = await account(email);
      expect(accounts).toHaveLength(1);
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM applications WHERE applicant_user_id = $1",
        [accounts[0]!.id],
      );
      expect(rows).toHaveLength(1);
      await settled(rows[0]!.id);
      expect(receiptsTo(email)).toHaveLength(1);
    });

    it("EARS-26: text Postgres cannot store is a 400 that leaves no account", async () => {
      for (const over of [
        { surname: "Ива\0нова" },
        { firstName: "Ма\0рия" },
        { contactPhone: "+7 900\0 123-45-67" },
        { specialtyCode: "no\0such" },
        { specialtyCode: undefined, specialtyOther: "Нутри\0циология" },
        { caseText: `${CASE}\0.` },
        { caseText: `${CASE}\ud800` },
      ]) {
        const email = uniqueEmail("case-nul");
        const res = await submit(body(email, over));
        expect(res.statusCode, JSON.stringify(over)).toBe(400);
        expect(await account(email)).toEqual([]);
      }
    });

    it.each([
      ["applications", "NEW.payload->>'email'"],
      ["users", "NEW.email"],
    ])(
      "EARS-30: when Postgres fails on the %s row, neither the log nor the captured error carries a value of the form",
      async (table, typedEmail) => {
        const email = uniqueEmail("case-db-failure");
        const name = `case_failure_${table}`;
        await pool.query(`
          CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF ${typedEmail} = '${email}' THEN
              RAISE EXCEPTION 'forced on %', NEW USING DETAIL = NEW::text, ERRCODE = '23514', CONSTRAINT = 'forced_check';
            END IF;
            RETURN NEW;
          END $$;
          CREATE OR REPLACE TRIGGER ${name} BEFORE INSERT ON ${table}
            FOR EACH ROW EXECUTE FUNCTION ${name}();`);
        const { res, errors, log } = await observed(() =>
          submit(body(email)),
        ).finally(() =>
          pool.query(
            `DROP TRIGGER ${name} ON ${table}; DROP FUNCTION ${name}();`,
          ),
        );
        expect(res.statusCode).toBe(500);
        expect(errors).toHaveLength(1);
        for (const seen of [errors[0], log]) {
          expect(seen).toContain("code=23514 constraint=forced_check");
          for (const typed of [CASE, "Иванова", "Мария", PHONE, email])
            expect(seen).not.toContain(typed);
        }
      },
    );

    it("EARS-30: when the hand-off store refuses the write, neither the log nor the captured error carries a value of the form, and the retry is accepted", async () => {
      const email = uniqueEmail("case-mint-failure");
      const key = randomUUID();
      // What ioredis rejects with: the reply, and the command with its arguments.
      const mint = vi
        .spyOn(app.get<LoginHandoffStore>(LOGIN_HANDOFF_STORE), "mint")
        .mockImplementationOnce((accountId, identifier) =>
          Promise.reject(
            Object.assign(
              new ReplyError(`MISCONF cannot write ${identifier}`),
              {
                command: {
                  name: "eval",
                  args: ["script", "1", "key", accountId, identifier, "86400"],
                },
              },
            ),
          ),
        );
      const { res, errors, log } = await observed(() =>
        submit(body(email), key),
      );
      mint.mockRestore();

      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({
        statusCode: 500,
        message: "Internal server error",
      });
      expect(errors).toHaveLength(1);
      for (const seen of [errors[0], log]) {
        expect(seen).toContain("ReplyError");
        for (const typed of [CASE, "Иванова", "Мария", PHONE, email])
          expect(seen).not.toContain(typed);
      }

      const { id } = await accepted(body(email), key);
      await settled(id);
      expect(receiptsTo(email)).toHaveLength(1);
    });

    it("EARS-26: when the role grant fails after the commit, the letters go out once and the retry is accepted without a second application", async () => {
      const email = uniqueEmail("case-grant-failure");
      const key = randomUUID();
      const grant = vi
        .spyOn(fake, "grantProjectRole")
        .mockRejectedValueOnce(new Error("grant failed"));
      expect((await submit(body(email), key)).statusCode).toBe(500);
      grant.mockRestore();

      const { id } = await accepted(body(email), key);
      await settled(id);
      expect(receiptsTo(email)).toHaveLength(1);
      const [owner] = await account(email);
      expect((await row(id)).applicant_user_id).toBe(owner!.id);
    });

    // ------------------------------------------------------------ EARS-27, 28

    it("EARS-27, EARS-28: when the email already has an account, system shall attach the application to it, leave its profile unchanged and answer exactly as for a new one", async () => {
      const email = uniqueEmail("case-known");
      const before = await register(email);
      const fresh = await accepted(body(uniqueEmail("case-fresh")));
      const known = await accepted(
        body(email.toUpperCase().replace("@DS.TEST", "@ds.test"), {
          surname: "Чужая",
          firstName: "Фамилия",
        }),
      );

      expect(await account(email)).toEqual([before]);
      expect(await row(known.id)).toMatchObject({
        applicant_user_id: before.id,
        payload: { surname: "Чужая", contactPhone: PHONE },
      });

      const shape = (r: typeof known.res) => ({
        status: r.statusCode,
        keys: Object.keys(r.json<Record<string, unknown>>()),
        headers: Object.keys(r.headers).sort(),
        length: r.payload.length,
      });
      expect(shape(known.res)).toEqual(shape(fresh.res));
      expect(known.handoff).toMatch(HANDOFF);
      expect(fresh.handoff).toMatch(HANDOFF);
      expect(known.res.headers["cache-control"]).toBe("no-store");
    });

    it("EARS-26, EARS-27: a new account leaves one auth.register row, an existing account leaves none", async () => {
      const registrations = async (email: string) => {
        const [owner] = await account(email);
        const { rows } = await pool.query(
          `SELECT id FROM audit_ledger
            WHERE event_type = 'auth.register' AND subject_id = $1`,
          [owner!.zitadel_sub],
        );
        return rows;
      };

      const fresh = uniqueEmail("case-ledger-new");
      await accepted(body(fresh));
      expect(await registrations(fresh)).toHaveLength(1);

      const known = uniqueEmail("case-ledger-known");
      await register(known);
      const before = await registrations(known);
      expect(before).toHaveLength(1);
      await accepted(body(known));
      expect(await registrations(known)).toEqual(before);
    });

    it("EARS-26: the route carries its own bot action and its own per-address ceiling", async () => {
      expect(
        Reflect.getMetadata(
          BOT_PROTECTED_KEY,
          ApplicationsPublicController.prototype.submitClinicalCase,
        ),
      ).toBe("clinical-case");

      const ceiling =
        DEFAULT_RATE_LIMIT_THRESHOLDS.scopedPerIpPer15Min[
          CLINICAL_CASE_RATE_LIMIT_SCOPE
        ]!;
      const limited = await boot(
        { ...DEFAULT_RATE_LIMIT_THRESHOLDS, perUserPer15Min: 1_000_000 },
        true,
      );
      try {
        const from = async (ip: string) =>
          (
            await limited.inject({
              method: "POST",
              url: URL,
              headers: { "x-forwarded-for": ip },
              payload: {},
            })
          ).statusCode;
        for (let i = 0; i < ceiling; i++)
          expect(await from("203.0.113.10")).not.toBe(429);
        expect(await from("203.0.113.10")).toBe(429);
        expect(await from("203.0.113.11")).not.toBe(429);
      } finally {
        await limited.close();
      }
    }, 60_000);

    // ------------------------------------------------------------ EARS-30

    it("EARS-30: the notices go out for the kind and carry nothing typed in the form", async () => {
      const email = uniqueEmail("case-mail");
      const { id } = await accepted(body(email));
      expect(await settled(id)).toMatchObject({
        team_notice: "sent",
        receipt_notice: "sent",
      });
      const notices = team.textsOf(id);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain("Новая заявка: Клинический случай");
      expect(receiptsTo(email)).toHaveLength(1);
      const sent = JSON.stringify([notices, receiptsTo(email)]);
      for (const typed of [CASE, "Иванова", PHONE])
        expect(sent).not.toContain(typed);
    });

    it("EARS-30: the admin queue filters the kind and shows the case, the typed contacts and the account; status, note and erasure work", async () => {
      const email = uniqueEmail("case-queue");
      const before = await register(email);
      const { id } = await accepted(body(email));
      await settled(id);
      const headers = { ...device, ...adminHeaders(adminSid) };

      const page = AdminApplicationListPageSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: "/v1/admin/applications?kind=clinical_case",
            headers,
          })
        ).json(),
      );
      expect(page.kinds).toContainEqual({
        kind: "clinical_case",
        label: "Клинический случай",
        filterLabel: "Клинический случай",
      });
      expect(new Set(page.items.map((i) => i.kind))).toEqual(
        new Set(["clinical_case"]),
      );
      expect(page.items.find((i) => i.id === id)).toMatchObject({
        kindLabel: "Клинический случай",
        subjectLine: "Иванова Мария",
        teamNotified: true,
      });

      const detail = async () => {
        const res = await app.inject({
          method: "GET",
          url: `/v1/admin/applications/${id}`,
          headers,
        });
        return {
          etag: String(res.headers.etag),
          body: AdminApplicationDetailSchema.parse(res.json()),
        };
      };
      const shown = await detail();
      expect(shown.body.fields).toEqual([
        { key: "surname", label: "Фамилия в заявке", value: "Иванова" },
        { key: "firstName", label: "Имя в заявке", value: "Мария" },
        { key: "email", label: "Почта в заявке", value: email },
        { key: "contactPhone", label: "Телефон в заявке", value: PHONE },
        { key: "specialty", label: "Специальность", value: specialty.name },
        { key: "caseText", label: "Коротко о случае", value: CASE },
      ]);
      expect(shown.body.applicant).toMatchObject({
        type: "account",
        userId: before.id,
        email,
      });

      const command = (
        path: string,
        payload: Record<string, unknown>,
        extra: Record<string, string> = {},
      ) =>
        app.inject({
          method: "POST",
          url: `/v1/admin/applications/${id}/${path}`,
          headers: {
            ...headers,
            "content-type": "application/json",
            "idempotency-key": randomUUID(),
            ...extra,
          },
          payload,
        });
      expect(
        (
          await command(
            "status",
            { status: "in_review" },
            { "if-match": shown.etag },
          )
        ).statusCode,
      ).toBe(200);
      expect((await command("notes", { body: "Позвонить" })).statusCode).toBe(
        201,
      );
      expect((await command("erase-personal-data", {})).statusCode).toBe(200);
      const erased = await detail();
      expect(erased.body).toMatchObject({
        erased: true,
        fields: [],
        applicant: null,
        subjectLine: null,
        status: "in_review",
      });
      expect(await row(id)).toMatchObject({
        payload: { erased: true },
        applicant_user_id: null,
      });
      await pool.query(
        "DELETE FROM application_notes WHERE application_id = $1",
        [id],
      );
    });

    it("EARS-30: an untouched application expires after a year and is erased a year later", async () => {
      const { id } = await accepted(body(uniqueEmail("case-retention")));
      await settled(id);
      await pool.query(
        "UPDATE applications SET submitted_at = $2 WHERE id = $1",
        [id, new Date(Date.now() - 367 * DAY)],
      );
      await app.get(ApplicationsService).expireStale();
      expect(await row(id)).toMatchObject({
        status: "closed",
        outcome: "expired",
      });
      await pool.query("UPDATE applications SET closed_at = $2 WHERE id = $1", [
        id,
        new Date(Date.now() - 366 * DAY),
      ]);
      await app.get(ApplicationsPurge).runOnce();
      expect(await row(id)).toMatchObject({
        payload: { erased: true },
        subject_line: null,
        pd_erased_at: expect.any(Date),
      });
    });

    it("EARS-30: no audit row of the intake carries the case text or the typed contacts", async () => {
      const email = uniqueEmail("case-audit");
      const { id } = await accepted(body(email));
      const { rows } = await pool.query<{
        event_type: string;
        metadata: { diff?: Record<string, unknown> };
      }>(
        `SELECT event_type, metadata FROM audit_ledger
          WHERE created_at > now() - interval '1 minute'`,
      );
      const insert = rows.find(
        (r) =>
          r.event_type === "data.applications.insert" &&
          JSON.stringify(r.metadata).includes(id),
      );
      expect(insert!.metadata.diff!["payload"]).toEqual({ masked: true });
      expect(insert!.metadata.diff!["subject_line"]).toEqual({ masked: true });
      const ledger = JSON.stringify(rows);
      for (const typed of [CASE, PHONE, email])
        expect(ledger).not.toContain(typed);
    });
  },
);
