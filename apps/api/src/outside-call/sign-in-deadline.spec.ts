import {
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from "node:net";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Controller,
  Logger,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { APP_FILTER, HttpAdapterHost } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../auth/auth.service.js";
import { IdpDeadlineError, type IdpCallLimits } from "../auth/idp/idp.types.js";
import type { OtpChallengeStore } from "../auth/idp/otp-challenge-store.types.js";
import { RedisOtpChallengeStore } from "../auth/idp/otp-challenge-store.redis.js";
import { ZitadelIdpClient, type FetchLike } from "../auth/idp/zitadel.idp.js";
import { SessionAuthHook } from "../auth/session/session-auth.hook.js";
import { SmartCaptchaProvider } from "../bot-protection/smart-captcha.provider.js";
import { SentryExceptionFilter } from "../observability/sentry-exception.filter.js";
import { SubmittedDataFilter } from "../observability/submitted-data.filter.js";
import { ZitadelSignInHostIdp } from "../sign-in-host/sign-in-host.idp.js";
import { SignInHostSubjectRevocation } from "../sign-in-host/sign-in-host-subject-revocation.js";
import { SignInHostService } from "../sign-in-host/sign-in-host.service.js";
import { ZitadelStorefrontOidc } from "../sign-in-host/storefront-oidc.idp.js";
import { stepOf } from "./bounded-fetch.js";
import { REDIS_CLIENT_OPTIONS } from "./redis-options.js";

const EMAIL = "typed.person@example.test";
const PASSWORD = "Typed-Password-1";
const CODE = "482913";
const USER_ID = "287364501928374650";
const LIMITS: IdpCallLimits = { callMs: 80, longMs: 160 };

type Answer = Awaited<ReturnType<FetchLike>>;
const answer = (status: number, body: unknown): Answer => ({
  ok: status < 300,
  status,
  json: () => Promise.resolve(body),
});
/** An answer whose body never arrives; like a real one it ignores nothing but time. */
const SILENT = (): Promise<never> => new Promise<never>(() => {});

/** A server that accepts a connection, reads and never writes a byte. */
async function silentServer(): Promise<{
  server: Server;
  port: number;
  close(): void;
}> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.resume();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

describe("#4883 sign-in with an outside call that never answers", () => {
  let lines: string[];
  let cleanup: Array<() => unknown>;

  beforeEach(() => {
    lines = [];
    cleanup = [];
    for (const level of ["log", "warn", "error"] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      });
  });

  afterEach(async () => {
    for (const step of cleanup.reverse()) await step();
    vi.restoreAllMocks();
  });

  const deadlines = () =>
    lines.filter((line) => line.startsWith("evt=outside_call.deadline"));

  function idpWith(
    fetchImpl: FetchLike | undefined,
    baseUrl = "https://idp.test",
    store?: OtpChallengeStore,
  ) {
    return new ZitadelIdpClient(
      {
        baseUrl,
        serviceToken: "service-token",
        limits: LIMITS,
        ...(fetchImpl ? { fetchImpl } : {}),
      },
      store,
    );
  }

  /** The real password and code steps behind the real filter, with inert stores. */
  async function appWith(idp: ZitadelIdpClient) {
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const mirror = {
      markEmailVerified: vi.fn().mockResolvedValue(true),
      listIdentities: (subs: readonly string[]) =>
        Promise.resolve(
          new Map(subs.map((sub) => [sub, { emailVerified: false }])),
        ),
    };
    const sessions = {
      revokeAllBeforeVerification: vi.fn().mockResolvedValue(new Date()),
      revokeAllForSub: vi.fn().mockResolvedValue(new Date()),
    };
    const auth = new AuthService(
      idp,
      {} as never,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      mirror as never,
      sessions as never,
      {} as never,
      {
        remove: vi.fn().mockResolvedValue(undefined),
        confirmationUnfinished: vi.fn().mockResolvedValue(false),
      } as never,
    );
    const accept = vi.fn(() => Promise.resolve("accepted"));

    @Controller()
    class Steps {
      @Post("password")
      async password() {
        const step = await auth.passwordStep(EMAIL, PASSWORD, accept);
        if (step.outcome !== "established")
          throw new UnauthorizedException("invalid credentials");
      }
      @Post("code")
      async code() {
        const done = await auth.otpStep(
          { identifier: EMAIL, code: CODE, channel: "email" },
          accept,
        );
        if (!done) throw new UnauthorizedException("invalid credentials");
      }
      @Post("registration-code")
      async registrationCode() {
        const done = await auth.verifyStep(
          {
            email: EMAIL,
            code: CODE,
            registration: { password: PASSWORD, consent: [] },
          },
          accept,
        );
        if (!done) throw new UnauthorizedException("invalid credentials");
      }
      @Post("reset")
      async reset() {
        await auth.resetCompleteStep(EMAIL, CODE, PASSWORD, accept);
      }
    }
    const module = await Test.createTestingModule({
      controllers: [Steps],
      providers: [{ provide: APP_FILTER, useClass: SentryExceptionFilter }],
    }).compile();
    const app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    cleanup.push(() => app.close());
    const post = async (url: string) => {
      const startedAt = Date.now();
      const res = await app.inject({ method: "POST", url });
      return {
        status: res.statusCode,
        body: res.body,
        ms: Date.now() - startedAt,
      };
    };
    return { post, audit, mirror, sessions, accept };
  }

  it.each(["/password", "/code"])(
    "EARS-5: %s against a Zitadel that accepts and never replies is 503 within the limit, not a wrong credential",
    async (url) => {
      const silent = await silentServer();
      cleanup.push(silent.close);
      const { post, audit } = await appWith(
        idpWith(undefined, `http://127.0.0.1:${silent.port}`),
      );

      const res = await post(url);

      expect(res.status).toBe(503);
      expect(res.ms).toBeLessThan(2_000);
      expect(audit.record).not.toHaveBeenCalled();
      expect(deadlines()).toEqual([
        `evt=outside_call.deadline dep=idp step="POST /v2/${url === "/password" ? "sessions" : "users"}" limit_ms=${LIMITS.callMs}`,
      ]);
      for (const value of [EMAIL, PASSWORD, CODE, "service-token", "127.0.0.1"])
        expect(lines.join("\n")).not.toContain(value);
    },
  );

  it("the limit covers a body that never arrives", async () => {
    const { post } = await appWith(
      idpWith(() => Promise.resolve({ ok: true, status: 200, json: SILENT })),
    );
    expect((await post("/password")).status).toBe(503);
  });

  const user = (isVerified: boolean) =>
    answer(200, {
      result: [
        {
          userId: USER_ID,
          state: "USER_STATE_ACTIVE",
          human: { email: { email: EMAIL, isVerified } },
        },
      ],
    });

  it("EARS-6: a code check that gets no answer is 503, not a wrong code", async () => {
    const store = {
      get: () =>
        Promise.resolve({
          sessionId: "s-1",
          sessionToken: "t-1",
          sub: USER_ID,
        }),
    } as unknown as OtpChallengeStore;
    const { post, audit } = await appWith(
      idpWith(
        (url) =>
          url.endsWith("/v2/users") ? Promise.resolve(user(true)) : SILENT(),
        undefined,
        store,
      ),
    );
    expect((await post("/code")).status).toBe(503);
    expect(audit.record).not.toHaveBeenCalled();
    expect(deadlines()).toEqual([
      `evt=outside_call.deadline dep=idp step="PATCH /v2/sessions/:id" limit_ms=${LIMITS.callMs}`,
    ]);
  });

  it.each([
    ["gets no answer", SILENT],
    ["fails", () => Promise.reject(new TypeError("fetch failed"))],
  ])(
    "EARS-41: a session step that %s after an accepted verification code still revokes the older sessions, then is 503",
    async (_case, sessionStep) => {
      const { post, mirror, sessions, audit } = await appWith(
        idpWith((url) => {
          if (url.endsWith("/v2/users")) return Promise.resolve(user(false));
          if (url.endsWith("/authentication_methods"))
            return Promise.resolve(answer(200, { authMethodTypes: [] }));
          if (url.endsWith("/email/verify"))
            return Promise.resolve(answer(200, {}));
          return sessionStep();
        }),
      );
      expect((await post("/code")).status).toBe(503);
      expect(mirror.markEmailVerified).toHaveBeenCalledWith(USER_ID);
      expect(sessions.revokeAllBeforeVerification).toHaveBeenCalledWith(
        USER_ID,
      );
      expect(audit.record).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "LoginFailed" }),
      );
    },
  );

  it("EARS-41: an unanswered password list before the code is spent is 503, and no code is spent", async () => {
    const urls: string[] = [];
    const { post } = await appWith(
      idpWith((url) => {
        urls.push(url);
        return url.endsWith("/v2/users")
          ? Promise.resolve(user(false))
          : SILENT();
      }),
    );
    expect((await post("/code")).status).toBe(503);
    expect(urls.some((url) => url.endsWith("/email/verify"))).toBe(false);
  });

  it.each([
    ["is wrong", () => Promise.resolve(answer(400, {}))],
    ["is never proven", () => Promise.reject(new TypeError("fetch failed"))],
  ])(
    "EARS-41: a verification code that %s revokes no session and leaves the password alone",
    async (_case, verify) => {
      const written: string[] = [];
      const { post, mirror, sessions, accept } = await appWith(
        idpWith((url) => {
          if (url.endsWith("/v2/users")) return Promise.resolve(user(false));
          if (url.endsWith("/email/verify")) return verify();
          if (url.endsWith("/password")) written.push(url);
          return Promise.resolve(answer(200, {}));
        }),
      );
      expect((await post("/registration-code")).status).toBe(400);
      expect(written).toEqual([]);
      expect(mirror.markEmailVerified).not.toHaveBeenCalled();
      expect(sessions.revokeAllBeforeVerification).not.toHaveBeenCalled();
      expect(accept).not.toHaveBeenCalled();
    },
  );

  it("the two writes that take a code and cannot be undone have no limit of ours", async () => {
    const late = (url: string) =>
      url.endsWith("/v2/users")
        ? Promise.resolve(user(false))
        : new Promise<Answer>((done) =>
            setTimeout(() => done(answer(400, {})), LIMITS.longMs * 2),
          );
    const idp = idpWith(late);
    await expect(idp.verifyEmail(USER_ID, CODE)).resolves.toBe(false);
    await expect(
      idp.completePasswordReset(EMAIL, CODE, PASSWORD, () =>
        Promise.resolve(true),
      ),
    ).resolves.toBeNull();
    expect(deadlines()).toEqual([]);
  });

  it.each([
    ["gets no answer", SILENT],
    ["is refused", () => Promise.resolve(answer(500, {}))],
    ["cannot reach Zitadel", () => Promise.reject(new TypeError("down"))],
  ])(
    "EARS-12: after an accepted new password, a session step that %s still revokes the older sessions, then is 503",
    async (_case, sessionStep) => {
      const { post, sessions, audit, accept } = await appWith(
        idpWith((url) => {
          if (url.endsWith("/v2/users")) return Promise.resolve(user(true));
          if (url.endsWith("/password"))
            return Promise.resolve(answer(200, {}));
          return sessionStep();
        }),
      );
      expect((await post("/reset")).status).toBe(503);
      expect(sessions.revokeAllForSub).toHaveBeenCalledWith(USER_ID);
      expect(audit.record).not.toHaveBeenCalled();
      expect(accept).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["is wrong", () => Promise.resolve(answer(400, {})), 400],
    [
      "is never proven",
      () => Promise.reject(new TypeError("fetch failed")),
      500,
    ],
  ])(
    "EARS-12: a reset code that %s revokes no session and makes none",
    async (_case, write, status) => {
      const urls: string[] = [];
      const { post, sessions, accept } = await appWith(
        idpWith((url) => {
          urls.push(url);
          return url.endsWith("/v2/users")
            ? Promise.resolve(user(true))
            : write();
        }),
      );
      expect((await post("/reset")).status).toBe(status);
      // The refused write is the last call: nothing else touches the password.
      expect(urls.filter((url) => url.endsWith("/password"))).toHaveLength(1);
      expect(urls.at(-1)).toMatch(/\/password$/);
      expect(sessions.revokeAllForSub).not.toHaveBeenCalled();
      expect(accept).not.toHaveBeenCalled();
    },
  );

  it("EARS-41: a mirror write that fails after an accepted verification code does not skip the revocation", async () => {
    const { post, mirror, sessions } = await appWith(
      idpWith((url) =>
        Promise.resolve(
          url.endsWith("/v2/users") ? user(false) : answer(200, {}),
        ),
      ),
    );
    mirror.markEmailVerified.mockRejectedValue(new Error("postgres down"));
    expect((await post("/code")).status).toBe(500);
    expect(sessions.revokeAllBeforeVerification).toHaveBeenCalledWith(USER_ID);
  });

  it("a Redis timeout while the session hook reads the session is 503 through the global filter", async () => {
    @Controller()
    class Anything {
      @Post("anything")
      anything() {}
    }
    const module = await Test.createTestingModule({
      controllers: [Anything],
      providers: [
        { provide: APP_FILTER, useClass: SentryExceptionFilter },
        {
          provide: SessionAuthHook,
          inject: [HttpAdapterHost],
          useFactory: (host: HttpAdapterHost) =>
            new SessionAuthHook(
              host,
              {
                getBySid: () => Promise.reject(new Error("Command timed out")),
              } as never,
              {} as never,
            ),
        },
      ],
    }).compile();
    const app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    cleanup.push(() => app.close());
    const res = await app.inject({
      method: "POST",
      url: "/anything",
      headers: { cookie: "__Host-ds_session=sid" },
    });
    expect(res.statusCode).toBe(503);
    expect(deadlines()[0]).toContain("dep=redis");
  });

  it("a page of the account sync's grant read has the longer limit", async () => {
    const late = new ZitadelIdpClient({
      baseUrl: "https://idp.test",
      serviceToken: "service-token",
      orgId: "org",
      projectId: "project",
      limits: { callMs: 30, longMs: 2_000 },
      fetchImpl: () =>
        new Promise<Answer>((done) =>
          setTimeout(
            () =>
              done(answer(200, { details: { totalResult: "0" }, result: [] })),
            100,
          ),
        ),
    });
    await expect(
      late.listProjectGrantsWithRoles(["doctor_guest"]),
    ).resolves.toEqual([]);
  });

  it("the default limit takes a session that Zitadel makes after 19.1 s and ends a silent call before the proxy's 30 s", async () => {
    const signIn = (fetchImpl: FetchLike) =>
      new ZitadelIdpClient({
        baseUrl: "https://idp.test",
        serviceToken: "service-token",
        fetchImpl,
      }).passwordLogin(EMAIL, PASSWORD);
    vi.useFakeTimers();
    cleanup.push(() => vi.useRealTimers());
    const made = { sessionId: "s", factors: { user: { id: USER_ID } } };
    const late = signIn(
      () =>
        new Promise<Answer>((done) =>
          setTimeout(() => done(answer(201, made)), 19_100),
        ),
    ).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(19_100);
    expect(await late).toMatchObject({ outcome: "authenticated" });

    const silent = signIn(SILENT).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(await silent).toBeInstanceOf(IdpDeadlineError);
  });

  it("a refusal and an unreachable Zitadel answer as before", async () => {
    const refused = await appWith(
      idpWith(() => Promise.resolve(answer(400, {}))),
    );
    expect((await refused.post("/password")).status).toBe(401);
    const down = await appWith(
      idpWith(() => Promise.reject(new TypeError("fetch failed"))),
    );
    expect((await down.post("/password")).status).toBe(500);
    expect((await down.post("/code")).status).toBe(401);
    expect(deadlines()).toEqual([]);
  });

  it("a Redis that accepts and never replies ends the code step with a 503 within the command limit", async () => {
    const silent = await silentServer();
    const redis = new Redis(
      `redis://:pw@127.0.0.1:${silent.port}`,
      REDIS_CLIENT_OPTIONS,
    );
    redis.on("error", () => {});
    cleanup.push(silent.close, () => redis.disconnect());

    const { post, audit } = await appWith(
      idpWith(
        () => Promise.resolve(user(true)),
        undefined,
        new RedisOtpChallengeStore(redis),
      ),
    );
    const res = await post("/code");
    expect(res.status).toBe(503);
    expect(res.ms).toBeLessThan(5_000);
    expect(audit.record).not.toHaveBeenCalled();
    expect(deadlines()).toHaveLength(1);
    expect(deadlines()[0]).toContain('dep=redis step="command"');
    expect(lines.join("\n")).not.toContain(EMAIL);
  });

  it("every Redis client of the API is made with the limits", () => {
    const src = fileURLToPath(new URL("..", import.meta.url));
    const made = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith("spec.ts"))
      .flatMap((file) =>
        [
          ...readFileSync(join(src, file), "utf8").matchAll(
            /new Redis\([\s\S]*?\);/g,
          ),
        ].map((match) => ({ file, call: match[0] })),
      );
    expect(made.length).toBeGreaterThan(0);
    for (const { file, call } of made)
      expect(call, file).toContain("REDIS_CLIENT_OPTIONS");
  });

  it("EARS-17: a captcha provider that never answers fails closed within the limit", async () => {
    const provider = new SmartCaptchaProvider({
      isEnabled: () => true,
      serverKey: "server-key",
      validateUrl: "https://captcha.test/validate",
      limitMs: 50,
      fetchImpl: SILENT,
    });
    await expect(
      provider.verify("token", "login-challenge", "203.0.113.7"),
    ).resolves.toEqual({
      ok: false,
      reason: "validate-error:login-challenge:no answer in time",
    });
    expect(deadlines()).toEqual([
      'evt=outside_call.deadline dep=captcha step="POST /validate" limit_ms=50',
    ]);
  });

  it("a route that takes personal data answers the same 503", () => {
    const send = vi.fn();
    const host = {
      getArgByIndex: () => ({}),
      getType: () => "http",
      switchToHttp: () => ({ getResponse: () => ({}) }),
    };
    const filter = new SubmittedDataFilter({
      isHeadersSent: () => false,
      reply: send,
      end: vi.fn(),
    } as never);
    filter.catch(
      new IdpDeadlineError("POST /v2/users/new", 60_000),
      host as never,
    );
    expect(send.mock.calls[0]?.[2]).toBe(503);
  });

  it("the step names a path without its ids or its query", () => {
    expect(
      stepOf(
        "POST",
        `https://idp.test/v2/oidc/auth_requests/${EMAIL}?q=${CODE}`,
      ),
    ).toBe("POST /v2/oidc/auth_requests/:id");
    expect(
      stepOf("GET", `https://idp.test/v2/users/${USER_ID}/totp/verify`),
    ).toBe("GET /v2/users/:id/totp/verify");
  });

  describe("the sign-in host and the hand-off", () => {
    const session = {
      zitadelSessionId: "zs-1",
      sub: USER_ID,
      sessionToken: "t",
    };
    const hostIdp = () =>
      new ZitadelSignInHostIdp({
        baseUrl: "https://idp.test",
        serviceToken: "service-token",
        fetchImpl: SILENT,
        limits: LIMITS,
      });

    it("EARS-64: an unanswered read or finalisation is no word on the live session", async () => {
      await expect(hostIdp().readAuthRequest("V2_1")).rejects.toThrow(
        IdpDeadlineError,
      );
      await expect(
        hostIdp().finaliseWithSession("V2_1", session),
      ).rejects.toThrow(IdpDeadlineError);
      await expect(
        hostIdp().finaliseWithError("V2_1", "login_required"),
      ).resolves.toBeNull();
      await expect(
        hostIdp().setSessionLifetime(session, 60),
      ).resolves.toBeNull();
    });

    it("EARS-12: a revocation fence that fails does not keep the records alive, and the failure is passed on", async () => {
      const records = {
        deleteBySubject: vi.fn().mockResolvedValue([session]),
      };
      const terminateSession = vi.fn().mockResolvedValue(undefined);
      const revocation = new SignInHostSubjectRevocation(
        {} as never,
        {} as never,
        records as never,
        {
          markSubjectRevoked: () =>
            Promise.reject(new Error("Command timed out")),
        } as never,
        { terminateSession } as never,
        () => new Date(),
        {} as never,
      );
      const last: Array<() => Promise<void>> = [];
      await expect(revocation.revokeSubject(USER_ID, last)).rejects.toThrow(
        "Command timed out",
      );
      expect(records.deleteBySubject).toHaveBeenCalledWith(USER_ID);
      // The Zitadel sessions wait for the caller: they may be slow to end.
      expect(terminateSession).not.toHaveBeenCalled();
      for (const step of last) await step();
      expect(terminateSession).toHaveBeenCalledWith(session);
    });

    it("EARS-66: an accepted credential whose finalisation gets no answer keeps its record and goes back to the storefront", async () => {
      const records = {
        insert: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn(),
      };
      const host = new SignInHostService(
        { loginUrls: { doctor: "https://doctor.test/login" } } as never,
        {
          setSessionLifetime: () => Promise.resolve(session),
          finaliseWithSession: () =>
            Promise.reject(
              new IdpDeadlineError("POST /v2/oidc/auth_requests/:id", 1),
            ),
        } as never,
        { subjectRevokedAt: () => Promise.resolve(null) } as never,
        {} as never,
        () => new Date(),
        records as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const accept = host.acceptInto(
        { state: { storefront: "doctor", authRequestId: "V2_1" } } as never,
        { cookies: {}, ip: "203.0.113.7", fingerprint: "f" } as never,
        "record",
      );
      const outcome = await accept(session);
      expect(outcome.url).toBe("https://doctor.test/login");
      expect(outcome.setCookies).toHaveLength(1);
      expect(records.delete).not.toHaveBeenCalled();
    });

    it("EARS-62: an unanswered token call throws on redeem; a refresh keeps `failed`, never a reuse verdict", async () => {
      const { generateKeyPairSync } = await import("node:crypto");
      const oidc = new ZitadelStorefrontOidc({
        issuer: "https://idp.test",
        keys: new Map([
          [
            "client",
            {
              clientId: "client",
              keyId: "k",
              privateKey: generateKeyPairSync("rsa", { modulusLength: 2048 })
                .privateKey,
            } as never,
          ],
        ]),
        fetchImpl: SILENT,
        limits: LIMITS,
      });
      await expect(
        oidc.redeemCode({
          clientId: "client",
          code: "c",
          codeVerifier: "v",
          redirectUri: "https://doctor.test/cb",
        }),
      ).rejects.toThrow(IdpDeadlineError);
      await expect(
        oidc.refreshTokens({ clientId: "client", refreshToken: "r" }),
      ).resolves.toEqual({ reuseDetected: false, failed: true });
    });
  });
});
