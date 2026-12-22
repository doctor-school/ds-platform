import { createHash, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Logger, VersioningType } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { loadDocument } from "@ds/legal-content";
import {
  AuthorApplicationIntakeResultSchema,
  INVESTOR_REQUEST_CONSENT_VERSION_TAG,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import {
  type FetchLike,
  TEAM_CHANNEL,
  teamNoticeText,
} from "../../src/applications/team-channel.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import {
  BOT_PROTECTION,
  type BotProtection,
  type BotProtectionResult,
} from "../../src/bot-protection/index.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import {
  FAKE_WEBHOOK_KEY,
  RecordedTeamChannel,
} from "../setup/team-channel.js";

/**
 * 033 EARS-11, EARS-12 — the after-commit team notification (#4847) and the
 * receipt (#4029) through the REAL intake routes on the REAL module: the notice
 * is one message to the team's Mattermost channel, over a recording transport;
 * the outcome lands on the row, and no outcome — a refusing or unreachable
 * channel, no channel at all, a mailer failure — changes the intake's `201`.
 *
 * Runs against the dev-stand Postgres + the fake IdP; skips when DATABASE_URL
 * or IDP_ISSUER is absent so the shared CI unit job stays green.
 */

class StubBotProtection implements BotProtection {
  static readonly GOOD = "good-captcha";
  verify(token: string): Promise<BotProtectionResult> {
    return Promise.resolve(
      token === StubBotProtection.GOOD
        ? { ok: true }
        : { ok: false, reason: "rejected" },
    );
  }
}

const CONSENT_VERSION = (() => {
  const document = loadDocument("consent-author-application");
  if (!document)
    throw new Error("the author consent document is not published");
  const digest = createHash("sha256").update(document.body).digest("hex");
  return `${document.frontmatter.edition}.sha256-${digest}`;
})();

const ACADEMY_ORIGIN = "https://academy.ds.test";
const ADMIN_ORIGIN = "https://admin.ds.test";
const TOPIC = "Секретная тема о гонартрозе";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "033 EARS-11, EARS-12 — application notifications (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const mailer = new FakeMailer();
    const team = new RecordedTeamChannel();
    const fake = new FakeIdpClient(mailer);
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const savedOrigin = process.env.ACADEMY_PUBLIC_ORIGIN;

    type Account = {
      headers: Record<string, string>;
      userId: string;
      sub: string;
      email: string;
    };

    async function account(prefix: string): Promise<Account> {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        headers: { "x-smartcaptcha-token": StubBotProtection.GOOD },
        payload: { email, password, consent },
      });
      expect(reg.statusCode, reg.payload).toBe(200);
      const sid = await signIn(app, email, password, { device });
      const { rows } = await pool.query<{ id: string; zitadel_sub: string }>(
        "SELECT id, zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      return {
        headers: { ...device, cookie: `${SESSION_COOKIE_NAME}=${sid}` },
        userId: rows[0]!.id,
        sub: rows[0]!.zitadel_sub,
        email,
      };
    }

    const submitAuthor = (a: Account) =>
      app.inject({
        method: "POST",
        url: "/v1/me/applications/author",
        headers: {
          ...a.headers,
          "idempotency-key": randomUUID(),
          "x-smartcaptcha-token": StubBotProtection.GOOD,
        },
        payload: {
          topic: TOPIC,
          format: "course_series",
          about: "Практикующий ортопед",
          consentVersion: CONSENT_VERSION,
        },
      });

    // The queue's guest door (034 EARS-6); the 033 partnership intake is
    // retired (#4325).
    const submitInvestor = (email: string) =>
      app.inject({
        method: "POST",
        url: "/v1/public/applications/investor",
        headers: {
          "idempotency-key": randomUUID(),
          "x-smartcaptcha-token": StubBotProtection.GOOD,
        },
        payload: {
          contact: {
            organisation: "ООО «Фарма»",
            fullName: "Анна Петрова",
            role: "Директор по развитию",
            email,
            phone: "+7 900 000-00-00",
          },
          payload: { task: "Спонсорство курса" },
          consent: {
            accepted: true,
            versionTag: INVESTOR_REQUEST_CONSENT_VERSION_TAG,
          },
        },
      });

    /** The row once both after-commit sends have recorded their outcome. */
    async function settled(id: string) {
      const deadline = Date.now() + 4_000;
      for (;;) {
        const { rows } = await pool.query<{
          team_notice: string;
          receipt_notice: string;
          submitted_at: Date;
        }>(
          "SELECT team_notice, receipt_notice, submitted_at FROM applications WHERE id = $1",
          [id],
        );
        const r = rows[0]!;
        if (r.team_notice !== "pending" && r.receipt_notice !== "pending")
          return r;
        if (Date.now() > deadline)
          throw new Error(
            `notices of ${id} still pending: ${JSON.stringify(r)}`,
          );
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    beforeAll(async () => {
      process.env.ACADEMY_PUBLIC_ORIGIN = ACADEMY_ORIGIN;
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(MAILER)
          .useValue(mailer)
          .overrideProvider(TEAM_CHANNEL)
          .useValue(team.channel)
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT)
          .overrideProvider(BOT_PROTECTION)
          .useValue(new StubBotProtection()),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
    });

    afterAll(async () => {
      if (savedOrigin === undefined) delete process.env.ACADEMY_PUBLIC_ORIGIN;
      else process.env.ACADEMY_PUBLIC_ORIGIN = savedOrigin;
      if (pool)
        for (const email of createdEmails.splice(0))
          await deleteUserFixture(pool, "email", email);
      await app?.close();
    });

    it("EARS-11: when the team channel is not configured, system shall post nothing, record skipped and still answer 201", async () => {
      const a = await account("notice-skip");
      const configured = vi
        .spyOn(team.channel, "configured", "get")
        .mockReturnValue(false);
      try {
        const res = await submitAuthor(a);
        expect(res.statusCode, res.payload).toBe(201);
        const { id } = AuthorApplicationIntakeResultSchema.parse(res.json());
        expect((await settled(id)).team_notice).toBe("skipped");
        expect(team.textsOf(id)).toEqual([]);
      } finally {
        configured.mockRestore();
      }
    });

    it("EARS-11: when an application of any kind is committed, system shall post one message to the team channel carrying only kind, time and admin link, email no administrator, and record sent", async () => {
      const admin = await account("notice-admin");
      await fake.grantProjectRole(admin.sub, "platform_admin");

      const a = await account("notice-author");
      const res = await submitAuthor(a);
      expect(res.statusCode, res.payload).toBe(201);
      const { id } = AuthorApplicationIntakeResultSchema.parse(res.json());
      const r = await settled(id);
      expect(r.team_notice).toBe("sent");
      const adminUrl = `${ADMIN_ORIGIN}/applications/${id}`;
      // The whole message: anything else in it would be application content.
      expect(team.textsOf(id)).toEqual([
        teamNoticeText({
          kindLabel: "Автор",
          submittedAt: r.submitted_at,
          adminUrl,
        }),
      ]);
      // The receipt is the only queue email left.
      expect(mailer.applicationReceipts.map((m) => m.to)).not.toContain(
        admin.email.toLowerCase(),
      );

      const contact = `investor-${randomUUID()}@partner-a.test`;
      const p = await submitInvestor(contact);
      expect(p.statusCode, p.payload).toBe(201);
      const pid = (p.json() as { id: string }).id;
      const ir = await settled(pid);
      expect(ir.team_notice).toBe("sent");
      expect(team.textsOf(pid)).toEqual([
        teamNoticeText({
          kindLabel: "Инвестор",
          submittedAt: ir.submitted_at,
          adminUrl: `${ADMIN_ORIGIN}/applications/${pid}`,
        }),
      ]);
    });

    it.each<[string, FetchLike]>([
      [
        "refuses the message",
        () => Promise.resolve(new Response("no", { status: 500 })),
      ],
      [
        "is unreachable with an error that quotes the webhook URL",
        (url) =>
          Promise.reject(new TypeError(`Failed to parse URL from ${url}`)),
      ],
    ])(
      "EARS-11: when the team channel %s, system shall keep the row, record failed, still answer 201 and log no webhook URL",
      async (_case, transport) => {
        const a = await account("notice-team-fail");
        const lines: unknown[] = [];
        const spies = (["log", "warn", "error"] as const).map((level) =>
          vi
            .spyOn(Logger.prototype, level)
            .mockImplementation((...args: unknown[]) => void lines.push(args)),
        );
        try {
          team.nextPost(transport);
          const res = await submitAuthor(a);
          expect(res.statusCode, res.payload).toBe(201);
          const { id } = AuthorApplicationIntakeResultSchema.parse(res.json());
          const r = await settled(id);
          expect(r.team_notice).toBe("failed");
          // The receipt does not depend on the channel.
          expect(r.receipt_notice).toBe("sent");
          const logged = inspect(lines, { depth: null });
          expect(logged).toContain(`application ${id} team notice failed`);
          expect(logged).not.toContain(FAKE_WEBHOOK_KEY);
        } finally {
          for (const spy of spies) spy.mockRestore();
        }
      },
    );

    it("EARS-12: when an author application is committed, system shall send one receipt to the account email with the Academy projects link and record sent", async () => {
      const a = await account("notice-receipt");
      const res = await submitAuthor(a);
      expect(res.statusCode, res.payload).toBe(201);
      const { id } = AuthorApplicationIntakeResultSchema.parse(res.json());
      expect((await settled(id)).receipt_notice).toBe("sent");
      const receipts = mailer.applicationReceipts.filter(
        (m) => m.to === a.email.toLowerCase(),
      );
      expect(receipts).toEqual([
        {
          email: a.email,
          account: { userId: a.userId },
          to: a.email.toLowerCase(),
          projectsUrl: `${ACADEMY_ORIGIN}/projects`,
        },
      ]);
    });

    it("EARS-12: when the receipt fails, system shall keep the row, record failed and still answer 201", async () => {
      const a = await account("notice-receipt-fail");
      mailer.failNextApplicationReceipt(new Error("relay down"));
      const res = await submitAuthor(a);
      expect(res.statusCode, res.payload).toBe(201);
      const { id } = AuthorApplicationIntakeResultSchema.parse(res.json());
      expect((await settled(id)).receipt_notice).toBe("failed");
      const { rows } = await pool.query(
        "SELECT 1 FROM applications WHERE id = $1",
        [id],
      );
      expect(rows).toHaveLength(1);
    });
  },
);
