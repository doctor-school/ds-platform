import { Logger } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMailer } from "../../mailer/mailer.fake.js";
import { InMemoryOtpChallengeStore } from "./otp-challenge-store.fake.js";
import { ZitadelIdpClient, type FetchLike } from "./zitadel.idp.js";

const EMAIL = "ivan.petrov@example.ru";
const PHONE = "+79161234567";
const SUB = "349871234567890123";
const CODE = "K7Q2M9";
const TOKEN = "session-token-value";
const BODY = "provider-body-text";

type Answer = { status?: number; json?: unknown; throws?: unknown };
type Route = "search" | "byId" | "issue" | "factor";

function routeOf(url: string): Route {
  if (url.endsWith("/v2/users")) return "search";
  if (/\/otp_(email|sms)$/.test(url)) return "factor";
  if (/\/(password_reset|resend|sessions)$/.test(url)) return "issue";
  return "byId";
}

const user = (verified: boolean) => ({
  userId: SUB,
  human: {
    email: { email: EMAIL, isVerified: verified },
    phone: { phone: PHONE, isVerified: true },
  },
});
const found = (verified: boolean): Answer => ({
  json: { result: [user(verified)] },
});
const NOBODY: Answer = { json: { result: [] } };
const ISSUED: Answer = {
  json: {
    verificationCode: CODE,
    sessionId: "session-1",
    sessionToken: TOKEN,
    challenges: { otpEmail: CODE },
  },
};
const REFUSED: Answer = { status: 503, json: { message: `${BODY} ${EMAIL}` } };
const NO_CODE: Answer = { json: { message: BODY } };
const UNREACHABLE: Answer = {
  throws: new TypeError("fetch failed", {
    cause: Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
  }),
};
const NOT_JSON: Answer = {
  throws: new SyntaxError(`Unexpected token 'K', "${CODE} ${BODY}"`),
};
const DB_DOWN = new DrizzleQueryError(
  'select "zitadel_sub" from "users" where "email" = $1',
  [EMAIL],
  Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
);

interface Setup {
  search?: Answer;
  byId?: Answer;
  issue?: Answer;
  factor?: Answer;
  /** Binds the mirror's email directory. */
  mirror?: () => Promise<string | null>;
  phone?: () => Promise<string | null>;
  store?: InMemoryOtpChallengeStore;
  mailer?: FakeMailer;
  /** Collects the URL of every request sent. */
  requests?: string[];
}

function client(setup: Setup): ZitadelIdpClient {
  const answers: Record<Route, Answer> = {
    search: setup.search ?? found(true),
    byId: setup.byId ?? { json: { user: user(true) } },
    issue: setup.issue ?? ISSUED,
    factor: setup.factor ?? {},
  };
  const fetchImpl: FetchLike = async (url) => {
    setup.requests?.push(url);
    const { status = 200, json = {}, throws } = answers[routeOf(url)];
    if (throws instanceof SyntaxError)
      return { ok: true, status, json: () => Promise.reject(throws) };
    if (throws) throws_(throws);
    return { ok: status < 300, status, json: async () => json };
  };
  return new ZitadelIdpClient(
    {
      baseUrl: "https://idp.test",
      serviceToken: "service-token-value",
      mailer: setup.mailer ?? new FakeMailer(),
      fetchImpl,
      confirmedPhones: { subjectFor: setup.phone ?? (async () => SUB) },
      registeredEmails: setup.mirror && { subjectFor: setup.mirror },
    },
    setup.store ?? new InMemoryOtpChallengeStore(),
  );
}

function throws_(error: unknown): never {
  throw error;
}

/** Each flow with the account state that reaches its code-issuing call. */
const FLOWS = [
  {
    ears: "EARS-11",
    flow: "password_reset",
    verified: true,
    failed: undefined,
    run: (c: ZitadelIdpClient, id: string = EMAIL) =>
      c.requestPasswordReset(id),
  },
  {
    ears: "EARS-53",
    flow: "password_reset_sms",
    verified: true,
    failed: "failed",
    run: (c: ZitadelIdpClient, id: string = PHONE) =>
      c.requestSmsPasswordReset(id),
  },
  {
    ears: "EARS-25",
    flow: "email_verification",
    verified: false,
    failed: false,
    run: (c: ZitadelIdpClient, id: string = EMAIL) =>
      c.resendEmailVerification(id),
  },
  {
    ears: "EARS-34",
    flow: "login_email",
    verified: false,
    failed: "none",
    run: (c: ZitadelIdpClient, id: string = EMAIL) =>
      c.requestEmailLoginCode(id),
  },
  {
    ears: "EARS-6",
    flow: "login_email",
    verified: true,
    failed: undefined,
    run: (c: ZitadelIdpClient, id: string = EMAIL) => c.requestEmailOtp(id),
  },
  {
    ears: "EARS-7",
    flow: "login_sms",
    verified: true,
    failed: "failed",
    run: (c: ZitadelIdpClient, id: string = PHONE) => c.requestSmsOtp(id),
  },
] as const;

describe("003 a one-time code that did not go out leaves one log line (#4819)", () => {
  let lines: string[];

  beforeEach(() => {
    lines = [];
    const record = (line: unknown) => void lines.push(String(line));
    for (const level of ["error", "warn", "log", "debug"] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    // EARS-30 holds for every line any case here wrote.
    for (const secret of [EMAIL, PHONE, SUB, CODE, TOKEN, BODY])
      expect(lines.join("\n")).not.toContain(secret);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe.each(FLOWS)("$flow ($ears)", ({ ears, flow, ...f }) => {
    const prefix = `evt=auth.code_send_failed flow=${flow}`;

    it(`${ears}: a refused issue call is class=http with its status`, async () => {
      const c = client({ search: found(f.verified), issue: REFUSED });
      expect(await f.run(c)).toBe(f.failed);
      expect(lines).toEqual([`${prefix} step=issue class=http status=503`]);
    });

    it(`${ears}: an unreachable Zitadel on the issue call is class=network`, async () => {
      const c = client({ search: found(f.verified), issue: UNREACHABLE });
      expect(await f.run(c)).toBe(f.failed);
      expect(lines).toEqual([
        `${prefix} step=issue class=network detail=fetch failed ECONNREFUSED`,
      ]);
    });

    it(`${ears}: a code that went out writes nothing`, async () => {
      await f.run(client({ search: found(f.verified) }));
      expect(lines).toEqual([]);
    });
  });

  for (const { ears, flow, verified, failed, run } of FLOWS.filter(
    (f) => f.flow !== "password_reset_sms",
  ))
    it(`${ears}: a 2xx without a code is class=no_code (${flow})`, async () => {
      const prefix = `evt=auth.code_send_failed flow=${flow} step=issue class=no_code`;
      const search = found(verified);
      expect(await run(client({ search, issue: NO_CODE }))).toBe(failed);
      // A JSON parse error quotes the body: only its name may be told.
      expect(await run(client({ search, issue: NOT_JSON }))).toBe(failed);
      expect(lines).toEqual([prefix, `${prefix} detail=SyntaxError`]);
    });

  for (const { ears, flow, failed, run } of FLOWS.filter(
    (f) => f.flow !== "login_sms",
  ))
    it(`${ears}: a failed account search is step=lookup, not an unknown account (${flow})`, async () => {
      const prefix = `evt=auth.code_send_failed flow=${flow} step=lookup`;
      expect(await run(client({ search: REFUSED }))).toBe(failed);
      expect(await run(client({ search: UNREACHABLE }))).toBe(failed);
      expect(lines).toEqual([
        `${prefix} class=http status=503`,
        `${prefix} class=network detail=fetch failed ECONNREFUSED`,
      ]);
    });

  for (const { ears, flow, failed, run } of FLOWS.filter(
    (f) => !f.flow.endsWith("_sms"),
  ))
    it(`EARS-16: an unknown account writes nothing (${flow}, ${ears})`, async () => {
      expect(await run(client({ search: NOBODY }))).toBe(failed);
      const mirror = async () => SUB;
      // The mirror may still name a user Zitadel no longer has.
      await run(client({ search: NOBODY, mirror, byId: { status: 404 } }));
      expect(lines).toEqual([]);
    });

  it("EARS-58: an unconfirmed phone and an unverified email write nothing", async () => {
    const none = client({ phone: async () => null });
    expect(await none.requestSmsOtp(PHONE)).toBe("unconfirmed");
    expect(await none.requestSmsPasswordReset(PHONE)).toBe("unconfirmed");
    const unverified = client({ search: found(false) });
    expect(await unverified.requestSmsPasswordReset(PHONE)).toBe(
      "email_unverified",
    );
    expect(lines).toEqual([]);
  });

  it("EARS-53: a confirmed phone whose account Zitadel no longer has writes nothing", async () => {
    // The search answers 2xx with an empty list: one account's state, which
    // anyone entering that number could turn into an alert (#4819).
    const c = client({ search: NOBODY });
    expect(await c.requestSmsPasswordReset(PHONE)).toBe("failed");
    expect(lines).toEqual([]);
  });

  it("EARS-7: a sign-in SMS for an account Zitadel no longer has tells its 404, never no_code", async () => {
    const gone: Answer = { status: 404 };
    const c = client({ search: NOBODY, factor: gone, issue: gone });
    expect(await c.requestSmsOtp(PHONE)).toBe("failed");
    expect(lines).toEqual([
      "evt=auth.code_send_failed flow=login_sms step=issue class=http status=404",
    ]);
  });

  for (const { ears, flow, run } of FLOWS)
    it(`EARS-16: an identifier with a control character is an unknown account: no request, no line (${flow}, ${ears})`, async () => {
      // For a NUL byte the real Zitadel search answers HTTP 500 and Postgres
      // refuses the query, so anyone could raise the alert by typing one.
      const requests: string[] = [];
      const refused = new DrizzleQueryError(
        "select",
        [],
        Object.assign(new Error("invalid byte sequence"), { code: "22021" }),
      );
      const directory = vi.fn(() => Promise.reject(refused));
      const c = client({
        requests,
        mirror: directory,
        phone: directory,
        search: { status: 500 },
      });
      const unknown = await run(
        client({ search: NOBODY, phone: async () => null }),
      );
      for (const bad of ["\u0000", "\t", "\u007f", "\u0085"])
        for (const id of [`a${bad}b@example.test`, `+7916${bad}1234567`, bad])
          expect(await run(c, id)).toBe(unknown);
      expect(requests).toEqual([]);
      expect(directory).not.toHaveBeenCalled();
      expect(lines).toEqual([]);
    });

  it("EARS-30: a service token quoted by a refused request header is not told", async () => {
    const throws = new TypeError(
      `Headers.append: "Bearer ${TOKEN}\nrest" is an invalid header value.`,
    );
    await client({ search: { throws } }).requestPasswordReset(EMAIL);
    expect(lines).toEqual([
      'evt=auth.code_send_failed flow=password_reset step=lookup class=network detail=Headers.append: "<redacted>',
    ]);
  });

  it("EARS-7: a failed search for an email on the SMS channel is logged", async () => {
    const c = client({ search: REFUSED });
    expect(await c.requestSmsOtp(EMAIL)).toBe("unconfirmed");
    expect(lines).toEqual([
      "evt=auth.code_send_failed flow=login_sms step=lookup class=http status=503",
    ]);
  });

  it("EARS-41: a mirror fault is logged only when the search finds nobody either", async () => {
    const mirror = async () => SUB;
    await client({ mirror, byId: REFUSED }).requestPasswordReset(EMAIL);
    expect(lines).toEqual([]);
    const c = client({ mirror, byId: REFUSED, search: NOBODY });
    await c.requestPasswordReset(EMAIL);
    expect(lines).toEqual([
      "evt=auth.code_send_failed flow=password_reset step=lookup class=http status=503",
    ]);
  });

  it("EARS-58: an unreadable account mirror is class=store", async () => {
    const c = client({ phone: () => Promise.reject(DB_DOWN) });
    expect(await c.requestSmsOtp(PHONE)).toBe("failed");
    expect(await c.requestSmsPasswordReset(PHONE)).toBe("failed");
    const rest =
      "step=lookup class=store detail=DrizzleQueryError ECONNREFUSED";
    expect(lines).toEqual([
      `evt=auth.code_send_failed flow=login_sms ${rest}`,
      `evt=auth.code_send_failed flow=password_reset_sms ${rest}`,
    ]);
  });

  it.each([
    ["login_email", (c: ZitadelIdpClient) => c.requestEmailLoginCode(EMAIL)],
    ["login_email", (c: ZitadelIdpClient) => c.resendEmailVerification(EMAIL)],
    ["login_sms", (c: ZitadelIdpClient) => c.requestSmsOtp(PHONE)],
  ] as const)(
    "EARS-6: a challenge store that refuses the write is one step=store line (%s)",
    async (flow, run) => {
      const store = new InMemoryOtpChallengeStore();
      store.set = () =>
        Promise.reject(new Error(`READONLY replica, user ${SUB}`));
      await run(client({ store }));
      expect(lines).toEqual([
        `evt=auth.code_send_failed flow=${flow} step=store class=store detail=READONLY replica, user <redacted>`,
      ]);
    },
  );

  it.each([
    [
      "password_reset",
      (c: ZitadelIdpClient) => c.requestPasswordReset(EMAIL),
      "search",
      "lookup",
    ],
    [
      "password_reset",
      (c: ZitadelIdpClient) => c.requestPasswordReset(EMAIL),
      "issue",
      "issue",
    ],
    [
      "email_verification",
      (c: ZitadelIdpClient) => c.resendEmailVerification(EMAIL),
      "issue",
      "issue",
    ],
  ] as const)(
    "EARS-16: the five-second deadline is class=deadline (%s, %s)",
    async (flow, run, stalled, step) => {
      vi.useFakeTimers();
      const c = new ZitadelIdpClient({
        baseUrl: "https://idp.test",
        serviceToken: "service-token-value",
        mailer: new FakeMailer(),
        fetchImpl: (url, { signal }) =>
          routeOf(url) === stalled
            ? new Promise((_resolve, reject) => {
                signal?.addEventListener("abort", () => reject(signal.reason));
              })
            : Promise.resolve({
                ok: true,
                status: 200,
                json: async () => found(false).json,
              }),
      });
      const done = run(c);
      await vi.advanceTimersByTimeAsync(5_000);
      await done;
      expect(lines).toEqual([
        `evt=auth.code_send_failed flow=${flow} step=${step} class=deadline`,
      ]);
    },
  );

  for (const { ears, flow, verified, run } of FLOWS.filter(
    (f) => !f.flow.endsWith("_sms"),
  ))
    it(`EARS-32: a mailer failure writes no second line from here (${flow}, ${ears})`, async () => {
      const mailer = new FakeMailer();
      const refuse = () => Promise.reject(new Error(`relay refused ${CODE}`));
      mailer.sendPasswordResetCodeEmail = refuse;
      mailer.sendVerificationCodeEmail = refuse;
      mailer.sendLoginCodeEmail = refuse;
      await run(client({ mailer, search: found(verified) }));
      await Promise.resolve();
      expect(lines).toEqual([]);
    });
});
