import {
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from "node:net";
import {
  Controller,
  Logger,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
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
import { SmartCaptchaProvider } from "../bot-protection/smart-captcha.provider.js";
import { SentryExceptionFilter } from "../observability/sentry-exception.filter.js";
import { SubmittedDataFilter } from "../observability/submitted-data.filter.js";
import { ZitadelSignInHostIdp } from "../sign-in-host/sign-in-host.idp.js";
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
    const mirror = { markEmailVerified: vi.fn().mockResolvedValue(true) };
    const sessions = {
      revokeAllBeforeVerification: vi.fn().mockResolvedValue(new Date()),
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
    );
    const accept = () => Promise.resolve("accepted");

    @Controller()
    class Steps {
      @Post("password")
      async password() {
        if (!(await auth.passwordStep(EMAIL, PASSWORD, accept)))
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
    return { post, audit, mirror, sessions };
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

  it("EARS-41: no answer after an accepted verification code still revokes the older sessions, then is 503", async () => {
    const { post, mirror, sessions, audit } = await appWith(
      idpWith((url) => {
        if (url.endsWith("/v2/users")) return Promise.resolve(user(false));
        if (url.endsWith("/authentication_methods"))
          return Promise.resolve(answer(200, { authMethodTypes: [] }));
        if (url.endsWith("/email/verify"))
          return Promise.resolve(answer(200, {}));
        return SILENT();
      }),
    );
    expect((await post("/code")).status).toBe(503);
    expect(mirror.markEmailVerified).toHaveBeenCalledWith(USER_ID);
    expect(sessions.revokeAllBeforeVerification).toHaveBeenCalledWith(USER_ID);
    expect(audit.record).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "LoginFailed" }),
    );
  });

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

  it("a Redis that accepts and never replies fails the command within the limit, and the code step is 503", async () => {
    const silent = await silentServer();
    const redis = new Redis(`redis://:pw@127.0.0.1:${silent.port}`, {
      ...REDIS_CLIENT_OPTIONS,
      commandTimeout: 100,
    });
    redis.on("error", () => {});
    cleanup.push(silent.close, () => redis.disconnect());

    await expect(redis.get("k")).rejects.toThrow("Command timed out");

    const { post, audit } = await appWith(
      idpWith(
        () => Promise.resolve(user(true)),
        undefined,
        new RedisOtpChallengeStore(redis),
      ),
    );
    const res = await post("/code");
    expect(res.status).toBe(503);
    expect(res.ms).toBeLessThan(2_000);
    expect(audit.record).not.toHaveBeenCalled();
    expect(deadlines()).toHaveLength(1);
    expect(deadlines()[0]).toContain('dep=redis step="command"');
    expect(lines.join("\n")).not.toContain(EMAIL);
  });

  it("every Redis client of the API carries the limits", () => {
    expect(REDIS_CLIENT_OPTIONS).toEqual({
      lazyConnect: true,
      connectTimeout: 5_000,
      commandTimeout: 3_000,
    });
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
