import { register } from "prom-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DrizzleHandle } from "@ds/db";
import { mailTo } from "./mailer.fake.js";
import {
  DrizzleMessageLog,
  MESSAGE_LOG_MAX_WAITING,
  MESSAGE_LOG_ROWS_METRIC,
  type MessageLog,
  type MessageLogEntry,
} from "./message-log.js";
import { ChannelRejection } from "./relay-channel.js";
import { SmtpMailer, type SmtpMailerConfig } from "./smtp-mailer.js";
import { SyntheticSuppression } from "./synthetic-suppression.js";

/**
 * #4613 — ADR-0016 design §2.22: the log takes one entry per finished send and
 * can neither change, delay, repeat nor fail it. The rows themselves are proved
 * on a real database in `test/mailer/message-log.e2e-spec.ts`.
 */

const ADDRESS = "doc.logged@ds.test";
const CODE = "482916";
const ACCOUNT = { idpSubject: "sub-1" };
const RECIPIENT = { email: ADDRESS, account: ACCOUNT };
const INTERCEPT = { host: "mailpit.local", port: 1025, from: "a@ds.test" };
const POSTBOX = {
  provider: "postbox",
  host: "postbox.cloud.yandex.net",
  port: 465,
  user: "u",
  password: "p",
  from: "a@ds.test",
};

/** A database whose insert is `insert`; the query builder around it is inert. */
function dbWith(
  insert: () => Promise<{ rowCount: number }>,
): DrizzleHandle["db"] {
  return {
    select: () => ({ from: () => ({ where: () => ({}) }) }),
    insert: () => ({ select: insert }),
  } as unknown as DrizzleHandle["db"];
}
const never = () => new Promise<never>(() => undefined);
const tick = () => new Promise((resolve) => setImmediate(resolve));

function mailer(
  messageLog: MessageLog,
  sendMail: () => Promise<unknown>,
  over: Partial<SmtpMailerConfig> = {},
): SmtpMailer {
  return new SmtpMailer({
    intercept: INTERCEPT,
    isEnabled: () => false,
    messageLog,
    transportFactory: () => ({ sendMail }),
    observability: {
      attempt: () => undefined,
      chain: () => undefined,
      configurationError: () => undefined,
    },
    ...over,
  });
}
const accepted = async () => ({ response: "250 2.0.0 OK" });
const refused = async () => {
  throw new ChannelRejection("451", "refused");
};

/** Settles within the bound or fails: a send that waits for the log would not. */
async function promptly<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("the send waited for the log")), 500),
    ),
  ]);
}

/** Every label value of the metric, so an extra label shows. */
async function rows(): Promise<Record<string, number>> {
  const metric = await register.getSingleMetric(MESSAGE_LOG_ROWS_METRIC)?.get();
  return Object.fromEntries(
    (metric?.values ?? []).map((v) => [
      Object.values(v.labels).join(":"),
      v.value,
    ]),
  );
}
const queued = (): MessageLogEntry => ({
  account: ACCOUNT,
  channel: "sms",
  template: "login-code-sms.v1",
  status: "queued",
});
const sentWithId = (
  providerMessageId: Promise<string | undefined>,
): MessageLogEntry => ({
  account: ACCOUNT,
  channel: "email",
  template: "login-code.v1",
  status: "sent",
  provider: "resend",
  providerMessageId,
});

beforeEach(() => register.removeSingleMetric(MESSAGE_LOG_ROWS_METRIC));

describe("#4613 the message log never touches a send", () => {
  const logs: [string, () => MessageLog][] = [
    ["stalled", () => new DrizzleMessageLog(dbWith(never), () => undefined)],
    [
      "failing",
      () =>
        new DrizzleMessageLog(
          dbWith(() => Promise.reject(new Error("db down"))),
          () => undefined,
        ),
    ],
    [
      "throwing",
      () => ({
        record: () => {
          throw new Error("log broken");
        },
      }),
    ],
  ];
  it.each(logs)(
    "#4613: with a %s log an accepted message resolves at once and is sent once",
    async (_name, log) => {
      const sendMail = vi.fn(accepted);
      await promptly(
        mailer(log(), sendMail).sendVerificationCodeEmail(RECIPIENT, CODE),
      );
      await tick();
      expect(sendMail).toHaveBeenCalledTimes(1);
    },
  );
  it.each(logs)(
    "#4613: with a %s log a refused message fails with the mailer's own error, after one attempt",
    async (_name, log) => {
      const sendMail = vi.fn(refused);
      await expect(
        promptly(
          mailer(log(), sendMail).sendVerificationCodeEmail(RECIPIENT, CODE),
        ),
      ).rejects.toThrow("verification-code email send failed (exhausted)");
      expect(sendMail).toHaveBeenCalledTimes(1);
    },
  );
});

describe("#4613 one entry per finished e-mail", () => {
  function recording() {
    const entries: MessageLogEntry[] = [];
    return {
      entries,
      log: { record: (e: MessageLogEntry) => entries.push(e) },
    };
  }
  const real = { real: POSTBOX, isEnabled: () => true };
  const rejection =
    (outcome: "recipient-permanent" | "ambiguous" | "provider-failure") =>
    async () => {
      throw new ChannelRejection("550", "x", outcome);
    };

  it("#4613: an accepted message is `sent` with its provider and the accepted Message-ID", async () => {
    const { entries, log } = recording();
    await mailer(
      log,
      async () => ({ response: "250 OK", messageId: "<m-1@ds.test>" }),
      real,
    ).sendLoginCodeEmail(RECIPIENT, CODE);
    expect(entries).toEqual([
      {
        account: ACCOUNT,
        channel: "email",
        template: "login-code.v1",
        status: "sent",
        provider: "postbox",
        providerMessageId: "m-1@ds.test",
      },
    ]);
  });

  it.each([
    ["recipient-permanent", "recipient-permanent"],
    ["ambiguous", "ambiguous"],
    ["provider-failure", "exhausted"],
  ] as const)(
    "#4613: a chain that ends %s is `failed` with the class %s and the last provider",
    async (outcome, failureClass) => {
      const { entries, log } = recording();
      await expect(
        mailer(log, rejection(outcome), real).sendLoginCodeEmail(
          RECIPIENT,
          CODE,
        ),
      ).rejects.toThrow();
      expect(entries).toEqual([
        {
          account: ACCOUNT,
          channel: "email",
          template: "login-code.v1",
          status: "failed",
          provider: "postbox",
          failureClass,
        },
      ]);
    },
  );

  it("#4613: a chain out of time is `failed` with the class budget", async () => {
    const { entries, log } = recording();
    let clock = 0;
    await expect(
      mailer(
        log,
        async () => {
          clock = 50_000;
          throw new ChannelRejection("451", "slow");
        },
        { ...real, now: () => clock },
      ).sendLoginCodeEmail(RECIPIENT, CODE),
    ).rejects.toThrow();
    expect(entries).toMatchObject([{ failureClass: "budget" }]);
  });

  it("#4613: an invalid configuration is `failed` with no provider, whatever its name says", async () => {
    const { entries, log } = recording();
    await expect(
      mailer(log, accepted, {
        real: { ...POSTBOX, provider: "unconfigured" },
        isEnabled: () => true,
      }).sendLoginCodeEmail(RECIPIENT, CODE),
    ).rejects.toThrow("configuration");
    expect(entries).toMatchObject([
      { status: "failed", failureClass: "configuration" },
    ]);
    expect(entries[0]).toHaveProperty("provider", undefined);
  });

  it("#4613: a suppressed synthetic message was not sent and leaves no entry", async () => {
    const { entries, log } = recording();
    await mailer(log, accepted, {
      synthetic: new SyntheticSuppression({
        enabled: () => true,
        tags: { domain: "load.test", msisdnPrefix: "+7000" },
      }),
    }).sendLoginCodeEmail(mailTo("x@load.test"), CODE);
    expect(entries).toEqual([]);
  });

  it("#4613: no entry carries the address, the subject, the body or the code", async () => {
    const { entries, log } = recording();
    await mailer(log, accepted).sendLoginCodeEmail(RECIPIENT, CODE);
    await expect(
      mailer(log, refused).sendPasswordResetCodeEmail(RECIPIENT, CODE),
    ).rejects.toThrow();
    expect(entries).toHaveLength(2);
    expect(JSON.stringify(entries)).not.toMatch(
      new RegExp(`${ADDRESS}|${CODE}|Doctor|[А-Яа-я]`),
    );
  });

  it("#4613: a template or a provider outside the closed lists does not compile", () => {
    const base = { account: ACCOUNT, channel: "email" } as const;
    const entries: MessageLogEntry[] = [
      // @ts-expect-error — a new mail needs its code in MAIL_TEMPLATES
      { ...base, template: "new.v1", status: "sent", provider: "postbox" },
      // @ts-expect-error — every entry names its template
      { ...base, status: "sent", provider: "postbox" },
      {
        ...base,
        template: "login-code.v1",
        status: "failed",
        // @ts-expect-error — the CHECK on `provider` would refuse the row
        provider: "unconfigured",
        failureClass: "configuration",
      },
    ];
    expect(entries).toHaveLength(3);
  });
});

describe("#4613 the line of rows waiting for the database", () => {
  it("#4613: one insert runs at a time", async () => {
    let running = 0;
    let most = 0;
    const log = new DrizzleMessageLog(
      dbWith(async () => {
        most = Math.max(most, ++running);
        await tick();
        running--;
        return { rowCount: 1 };
      }),
    );
    for (let i = 0; i < 5; i++) log.record(queued());
    await log.flush();
    expect(most).toBe(1);
    expect(await rows()).toEqual({ "sms:written": 5 });
  });

  it("#4613: a late provider id holds up its own row alone, and flush waits for it", async () => {
    const insert = vi.fn(async () => ({ rowCount: 1 }));
    const log = new DrizzleMessageLog(dbWith(insert));
    let answer!: (id: string) => void;
    log.record(sentWithId(new Promise((resolve) => (answer = resolve))));
    for (let i = 0; i < 3; i++) log.record(queued());
    await tick();
    expect(insert).toHaveBeenCalledTimes(3);
    let flushed = false;
    const flush = log.flush().then(() => (flushed = true));
    await tick();
    expect(flushed).toBe(false);
    answer("re_1");
    await flush;
    expect(insert).toHaveBeenCalledTimes(4);
  });

  it("#4613: a provider id that cannot be read still leaves the row", async () => {
    const insert = vi.fn(async () => ({ rowCount: 1 }));
    const log = new DrizzleMessageLog(dbWith(insert));
    log.record(sentWithId(Promise.reject(new Error("body lost"))));
    await log.flush();
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("#4613: rows awaiting a provider id count against the cap; past it a row is dropped and counted", async () => {
    const insert = vi.fn(async () => ({ rowCount: 1 }));
    const log = new DrizzleMessageLog(dbWith(insert));
    let answer!: (id: undefined) => void;
    const late = new Promise<undefined>((resolve) => (answer = resolve));
    for (let i = 0; i < MESSAGE_LOG_MAX_WAITING; i++)
      log.record(sentWithId(late));
    log.record(queued());
    expect(await rows()).toEqual({ "sms:dropped": 1 });
    answer(undefined);
    await log.flush();
    expect(insert).toHaveBeenCalledTimes(MESSAGE_LOG_MAX_WAITING);
    log.record(queued());
    await log.flush();
    expect((await rows())["sms:written"]).toBe(1);
  });

  it("#4613: a message to a person with no account is counted, not written", async () => {
    const insert = vi.fn(async () => ({ rowCount: 0 }));
    const log = new DrizzleMessageLog(dbWith(insert));
    log.record({ ...queued(), account: null });
    expect(insert).not.toHaveBeenCalled();
    log.record(queued());
    await log.flush();
    expect(await rows()).toEqual({ "sms:no-account": 2 });
  });

  it("#4613: a failed insert is counted and warned about by its code only", async () => {
    const lines: string[] = [];
    const driver = Object.assign(new Error(`params: ${ADDRESS}, ${CODE}`), {
      cause: Object.assign(new Error(ADDRESS), { code: "23514" }),
    });
    const log = new DrizzleMessageLog(
      dbWith(() => Promise.reject(driver)),
      (line) => lines.push(line),
    );
    log.record(queued());
    await log.flush();
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      {
        event: "message_log_write_failed",
        channel: "sms",
        template: "login-code-sms.v1",
        code: "23514",
      },
    ]);
    expect(await rows()).toEqual({ "sms:failed": 1 });
  });
});
