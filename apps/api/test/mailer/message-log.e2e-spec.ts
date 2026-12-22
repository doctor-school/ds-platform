import { randomUUID } from "node:crypto";

import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { DrizzleHandle } from "@ds/db";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { MAILER, type Mailer } from "../../src/mailer/mailer.types.js";
import {
  DrizzleMessageLog,
  eraseMessageLogOfAccount,
  MESSAGE_LOG,
  type MessageLog,
} from "../../src/mailer/message-log.js";
import {
  SMS_BUDGET_THRESHOLDS,
  type SmsBudgetThresholds,
} from "../../src/auth/sms-budget/sms-budget.types.js";
import { ChannelRejection } from "../../src/mailer/relay-channel.js";
import { SmtpMailer } from "../../src/mailer/smtp-mailer.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";

import { medianSpread, sampleInterleaved } from "../support/timing-oracle.js";

/**
 * #4613 — ADR-0016 design §2.22 on a real Postgres: the rows the platform's own
 * sends leave, what a row must never hold, and the account-erasure step. Every
 * value is synthetic; the transport is scripted, so nothing is sent.
 */
describe.skipIf(!process.env.DATABASE_URL)("#4613 message log (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let db: DrizzleHandle["db"];
  let log: DrizzleMessageLog;
  let idp: FakeIdpClient;
  const emails: string[] = [];
  /** What the scripted relay was handed, and what it answers. */
  const relayed: { to: string; subject: string; text: string }[] = [];
  let refuse = false;

  const quiet = {
    attempt: () => undefined,
    chain: () => undefined,
    configurationError: () => undefined,
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useFactory({
        inject: [MESSAGE_LOG],
        factory: (messageLog: MessageLog) =>
          new SmtpMailer({
            intercept: { host: "mailpit.local", from: "sender@ds.test" },
            isEnabled: () => false,
            messageLog,
            observability: quiet,
            transportFactory: () => ({
              sendMail: async (message) => {
                relayed.push(message);
                if (refuse) throw new ChannelRejection("451", "refused");
                return { response: "250 OK", messageId: "<m-1@ds.test>" };
              },
            }),
          }),
      })
      .overrideProvider(IDP_CLIENT)
      .useFactory({
        inject: [MAILER, MESSAGE_LOG],
        factory: (mailer: Mailer, messageLog: MessageLog) =>
          new FakeIdpClient(mailer, messageLog),
      })
      .overrideProvider(RATE_LIMIT_THRESHOLDS)
      .useValue(RELAXED_RATE_LIMIT)
      .overrideProvider(SMS_BUDGET_THRESHOLDS)
      .useValue({
        perPhonePerHour: 1_000,
        perIpPerHour: 1_000,
        perAsnPerHour: 1_000,
        globalPerDay: 100_000,
      } satisfies SmsBudgetThresholds)
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = app.get<pg.Pool>(DRIZZLE_POOL);
    db = app.get<DrizzleHandle["db"]>(DRIZZLE_DB);
    log = app.get<DrizzleMessageLog>(MESSAGE_LOG);
    idp = app.get<FakeIdpClient>(IDP_CLIENT);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    refuse = false;
    relayed.length = 0;
    await log.flush();
    const ids = emails.length
      ? (
          await pool.query<{ id: string }>(
            "SELECT id FROM users WHERE email = ANY($1)",
            [emails],
          )
        ).rows.map((r) => r.id)
      : [];
    await pool.query(
      "DELETE FROM merge_log WHERE survivor_id = ANY($1::uuid[])",
      [ids],
    );
    for (const email of emails.splice(0))
      await deleteUserFixture(pool, "email", email);
  });
  afterAll(async () => {
    await app?.close();
  });

  function address(): string {
    const email = `msglog-${randomUUID()}@ds.test`;
    emails.push(email);
    return email;
  }
  const post = (url: string, payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url, payload });
  async function register(): Promise<string> {
    const email = address();
    const res = await post("/v1/auth/register", {
      email,
      password: "Aa1!ufficiently-long-pw",
      consent: [{ purpose: "tos", version: "2026-01" }],
    });
    expect(res.statusCode).toBe(200);
    return email;
  }
  /** An account with no send of its own. */
  async function account(): Promise<{ id: string; sub: string }> {
    const id = randomUUID();
    const sub = `msglog-${id}`;
    await pool.query(
      "INSERT INTO users (id, zitadel_sub, email) VALUES ($1, $2, $3)",
      [id, sub, address()],
    );
    return { id, sub };
  }
  async function rowsOf(email: string) {
    await log.flush();
    const { rows } = await pool.query(
      `SELECT m.* FROM message_log m JOIN users u ON u.id = m.person_id
        WHERE u.email = $1 ORDER BY m.sent_at, m.template`,
      [email],
    );
    return rows;
  }
  /** The code mail leaves after the response; wait until the relay has had it. */
  const delivered = (n: number) =>
    vi.waitFor(() => expect(relayed).toHaveLength(n), { timeout: 5000 });

  it("#4613: a registration's code mail leaves one `sent` row with its provider and id, and nothing of the address, the subject, the body or the code", async () => {
    const email = await register();
    await delivered(1);
    const rows = await rowsOf(email);
    expect(rows).toEqual([
      {
        id: expect.any(String),
        person_id: expect.any(String),
        channel: "email",
        template: "verification-code.v1",
        sent_at: expect.any(Date),
        delivery_status: "sent",
        status_at: rows[0].sent_at,
        provider: "mailpit",
        failure_class: null,
        provider_message_id: "m-1@ds.test",
        source: "ds",
      },
    ]);
    const mail = relayed[0]!;
    expect(mail.to).toBe(email);
    const code = /\b(?:\d{6}|[A-Z0-9]{6,8})\b/.exec(mail.text)![0];
    const row = JSON.stringify(rows);
    for (const secret of [email, mail.subject, mail.text, code])
      expect(row).not.toContain(secret);
  });

  it("#4613: a refused message leaves one `failed` row with the class and the last provider, and the answer does not change", async () => {
    refuse = true;
    const email = await register();
    await delivered(1);
    expect(await rowsOf(email)).toMatchObject([
      {
        template: "verification-code.v1",
        delivery_status: "failed",
        provider: "mailpit",
        failure_class: "exhausted",
        provider_message_id: null,
      },
    ]);
  });

  it("#4613: when the row cannot be written the message is still sent, once, and the answer is the same", async () => {
    const write = vi
      .spyOn(
        DrizzleMessageLog.prototype as unknown as {
          write: () => Promise<boolean>;
        },
        "write",
      )
      .mockRejectedValue(new Error("no database"));
    const email = await register();
    await delivered(1);
    await log.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(relayed).toHaveLength(1);
    write.mockRestore();
    expect(await rowsOf(email)).toEqual([]);
  });

  it("#4613: an SMS code request leaves one `queued` row with no provider; an unknown phone gets the same answer and no row", async () => {
    const email = await register();
    await delivered(1);
    const { rows } = await pool.query<{ zitadel_sub: string }>(
      "SELECT zitadel_sub FROM users WHERE email = $1",
      [email],
    );
    const phone = `+7${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`;
    idp.attachPhone(rows[0]!.zitadel_sub, phone);
    const request = (identifier: string) =>
      post("/v1/auth/login/otp/request", { identifier, channel: "sms" });
    const known = await request(phone);
    const sms = async () =>
      (await rowsOf(email)).filter((r) => r.channel === "sms");
    await vi.waitFor(async () => expect(await sms()).toHaveLength(1));
    const written = await sms();
    expect(written).toMatchObject([
      {
        template: "login-code-sms.v1",
        delivery_status: "queued",
        provider: null,
        failure_class: null,
        provider_message_id: null,
        source: "ds",
      },
    ]);
    expect(JSON.stringify(written)).not.toContain(phone.slice(1));

    const record = vi.spyOn(log, "record");
    const unknown = await request("+79990000000");
    expect([unknown.statusCode, unknown.json()]).toEqual([
      known.statusCode,
      known.json(),
    ]);
    await log.flush();
    expect(record).not.toHaveBeenCalled();
  });

  it("#4613 (003 EARS-16): while the log's insert stalls, a known and an unknown phone are answered alike within 50 ms", async () => {
    const email = await register();
    await delivered(1);
    await log.flush();
    const { rows } = await pool.query<{ zitadel_sub: string }>(
      "SELECT zitadel_sub FROM users WHERE email = $1",
      [email],
    );
    const phone = `+7${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`;
    idp.attachPhone(rows[0]!.zitadel_sub, phone);
    const write = vi
      .spyOn(
        DrizzleMessageLog.prototype as unknown as {
          write: () => Promise<boolean>;
        },
        "write",
      )
      .mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(true), 200)),
      );
    const timing = await sampleInterleaved(
      [phone, "+79990000000"].map(
        (identifier) => () =>
          post("/v1/auth/login/otp/request", { identifier, channel: "sms" }),
      ),
    );
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    expect(
      new Set(timing.flatMap((c) => c.results).map((r) => r.body)),
    ).toEqual(new Set(['{"status":"otp_sent"}']));
    expect(medianSpread(timing)).toBeLessThanOrEqual(50);
  });

  it("#4613: an invalid configuration leaves a `failed` row with no provider", async () => {
    const { id, sub } = await account();
    const mailer = new SmtpMailer({
      intercept: {},
      real: { provider: "unconfigured" },
      isEnabled: () => true,
      messageLog: log,
      observability: quiet,
    });
    await expect(
      mailer.sendAdminLockoutNotice({
        email: "x@ds.test",
        account: { idpSubject: sub },
      }),
    ).rejects.toThrow("configuration");
    await log.flush();
    const { rows } = await pool.query(
      "SELECT delivery_status, failure_class, provider FROM message_log WHERE person_id = $1",
      [id],
    );
    expect(rows).toEqual([
      {
        delivery_status: "failed",
        failure_class: "configuration",
        provider: null,
      },
    ]);
  });

  it("#4613: an account with no mirror row gets no row and breaks nothing", async () => {
    const warn = vi.fn();
    const own = new DrizzleMessageLog(db, warn);
    own.record({
      account: { idpSubject: `absent-${randomUUID()}` },
      channel: "sms",
      template: "login-code-sms.v1",
      status: "queued",
    });
    await own.flush();
    expect(warn).not.toHaveBeenCalled();
  });

  it("#4613: a row lands in the partition of its month, an older one in the default partition", async () => {
    const { id } = await account();
    const insert = (at: string) =>
      pool.query(
        `INSERT INTO message_log (person_id, channel, template, sent_at, delivery_status, status_at, source)
         VALUES ($1, 'email', 'legacy:other', $2, 'sent', $2, 'migration')`,
        [id, at],
      );
    await insert("2021-05-01T00:00:00Z");
    await insert("2026-12-31T23:59:59Z");
    const { rows } = await pool.query(
      `SELECT tableoid::regclass::text AS part FROM message_log
        WHERE person_id = $1 ORDER BY sent_at`,
      [id],
    );
    expect(rows.map((r) => r.part)).toEqual([
      "message_log_default",
      "message_log_y2026_m12",
    ]);
  });

  it("#4613: account erasure nulls the provider message id of the account and of every account merged into it, keeps the rows, in the caller's transaction, and no other", async () => {
    const [survivor, merged, mergedDeep, undone, other] = await Promise.all([
      account(),
      account(),
      account(),
      account(),
      account(),
    ]);
    const all = [survivor!, merged!, mergedDeep!, undone!, other!];
    for (const a of all)
      log.record({
        account: { userId: a.id },
        channel: "email",
        template: "login-code.v1",
        status: "sent",
        provider: "resend",
        providerMessageId: `re_${a.id}`,
      });
    await log.flush();
    const merge = (into: string, from: string, undoneAt: Date | null) =>
      pool.query(
        `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run, undone_at, undone_by_run)
         VALUES ('person', $1, $2, 'same-email', 1, 'msglog', $3, $4)`,
        [into, from, undoneAt, undoneAt && "msglog"],
      );
    await merge(survivor!.id, merged!.id, null);
    await merge(merged!.id, mergedDeep!.id, null);
    await merge(survivor!.id, undone!.id, new Date());
    const left = async () =>
      (
        await pool.query<{ person_id: string }>(
          "SELECT person_id FROM message_log WHERE person_id = ANY($1::uuid[]) AND provider_message_id IS NOT NULL",
          [all.map((a) => a.id)],
        )
      ).rows
        .map((r) => r.person_id)
        .sort();

    await expect(
      db.transaction(async (tx) => {
        expect(await eraseMessageLogOfAccount(survivor!.id, tx)).toBe(3);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await left()).toHaveLength(5);

    const erase = () =>
      db.transaction((tx) => eraseMessageLogOfAccount(survivor!.id, tx));
    expect(await erase()).toBe(3);
    expect(await left()).toEqual([undone!.id, other!.id].sort());
    expect(await erase()).toBe(0);
    const { rows } = await pool.query(
      "SELECT 1 FROM message_log WHERE person_id = ANY($1::uuid[])",
      [all.map((a) => a.id)],
    );
    expect(rows).toHaveLength(5);
  });
});
