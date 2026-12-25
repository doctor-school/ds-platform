import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { FetchLike } from "./zitadel.idp.js";
import { ZitadelIdpClient } from "./zitadel.idp.js";
import { FakeMailer } from "../../mailer/mailer.fake.js";
import { InMemoryOtpChallengeStore } from "./otp-challenge-store.fake.js";
import {
  IdpAmbiguousEmailError,
  IdpInvalidArgumentError,
  IdpPasswordPolicyError,
  IdpUnavailableError,
  type ConfirmedPhoneDirectory,
} from "./idp.types.js";

/**
 * Unit coverage for the real Zitadel adapter's OIDC session→token exchange
 * (EARS-8, design §3) against a scripted `fetch` double — no live instance. It
 * pins the three-hop dance (authorize → link checked session → token endpoint)
 * and the claim parsing (`roles[]` from the Zitadel project-roles claim, `mfa`
 * from `amr`). The live-instance contract is asserted by the `IDP_ISSUER`-gated
 * integration spec; here we prove the wire shape and the parsing deterministically.
 */

/** Build a base64url JWT body (no signature verification — the IdP signs). */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64(payload)}.`;
}

interface ScriptedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | undefined;
}

/**
 * A fetch double scripting the authorize redirect, the auth-request callback,
 * and the token response. Records every call so the test can assert the wire.
 */
function scriptedFetch(opts: {
  authRequestId?: string;
  callbackUrl?: string;
  token?: { ok: boolean; status: number; body: unknown };
}): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
  const calls: ScriptedCall[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
    });
    // 1. authorize → 302 with `authRequest=<id>` in the Location.
    if (url.includes("/oauth/v2/authorize")) {
      return Promise.resolve({
        ok: false,
        status: 302,
        headers: {
          location: `/ui/login/login?authRequest=${opts.authRequestId ?? "AR-1"}`,
        },
        json: () => Promise.resolve({}),
      });
    }
    // 2. link the checked session → { callbackUrl } carrying the code.
    if (url.includes("/v2/oidc/auth_requests/")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            callbackUrl:
              opts.callbackUrl ?? "http://app/callback?code=THE_CODE&state=xyz",
          }),
      });
    }
    // 3. token endpoint.
    if (url.includes("/oauth/v2/token")) {
      const t = opts.token ?? { ok: true, status: 200, body: {} };
      return Promise.resolve({
        ok: t.ok,
        status: t.status,
        json: () => Promise.resolve(t.body),
      });
    }
    return Promise.resolve({
      ok: false,
      status: 404,
      json: () => Promise.resolve({}),
    });
  };
  return { fetchImpl, calls };
}

/** The caller's step before a first confirmation, with nothing to do. */
const beforeFirst = () => Promise.resolve();

const BASE_CONFIG = {
  baseUrl: "http://idp.test:9080",
  serviceToken: "svc-token",
  clientId: "ds-platform-dev",
  clientSecret: "client-secret",
  redirectUri: "http://localhost:3000/auth/callback",
  scopes: ["openid", "profile", "urn:zitadel:iam:org:project:roles"],
};

const ROLES_CLAIM = "urn:zitadel:iam:org:project:roles";

/** 003 EARS-58: a confirmed-phone directory answering only for the given phones. */
function confirmedPhones(
  map: Record<string, string>,
): ConfirmedPhoneDirectory & { lookups: string[] } {
  const lookups: string[] = [];
  return {
    lookups,
    accountFor: (phone: string) => {
      lookups.push(phone);
      const sub = map[phone];
      return Promise.resolve(sub ? { sub, emailVerified: true } : null);
    },
  };
}

/** `GET /v2/users/{id}`: one user as Zitadel answers it, else its own 404. */
function readById(
  sub: string,
  human: {
    email?: { email: string; isVerified: boolean };
    phone?: { phone?: string; isVerified?: boolean };
  },
): (url: string, method: string) => Awaited<ReturnType<FetchLike>> | null {
  return (url, method) => {
    const id = /\/v2\/users\/([^/]+)$/.exec(url)?.[1];
    if (method !== "GET" || id === undefined) return null;
    const found = id === sub;
    return {
      ok: found,
      status: found ? 200 : 404,
      json: () =>
        Promise.resolve(
          found
            ? { user: { userId: sub, state: "USER_STATE_ACTIVE", human } }
            : { code: 5 },
        ),
    };
  };
}

describe("ZitadelIdpClient OIDC session→token exchange", () => {
  it("EARS-8: completes authorize → link-session → token and parses roles[]/mfa from the id_token", async () => {
    const { fetchImpl, calls } = scriptedFetch({
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "ACCESS",
          refresh_token: "REFRESH",
          expires_in: 900,
          id_token: jwt({
            sub: "zid-user-1",
            amr: ["pwd", "mfa"],
            [ROLES_CLAIM]: { doctor_guest: { org1: "doctor.school" } },
          }),
        },
      },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });

    const tokens = await client.exchangeSessionForTokens({
      zitadelSessionId: "sess-1",
      sub: "zid-user-1",
      sessionToken: "session-token-1",
    });

    expect(tokens.accessToken).toBe("ACCESS");
    expect(tokens.refreshToken).toBe("REFRESH");
    expect(tokens.expiresInSeconds).toBe(900);
    expect(tokens.claims.sub).toBe("zid-user-1");
    expect(tokens.claims.roles).toEqual(["doctor_guest"]);
    expect(tokens.claims.mfa).toBe(true);

    // Wire assertions: authorize carried the OIDC app params; the link hop sent
    // the checked session; the token hop used the authorization_code grant.
    const authorize = calls.find((c) => c.url.includes("/oauth/v2/authorize"));
    expect(authorize?.url).toContain("client_id=ds-platform-dev");
    expect(authorize?.url).toContain("response_type=code");
    const link = calls.find((c) => c.url.includes("/v2/oidc/auth_requests/"));
    expect(link?.body).toContain("sess-1");
    expect(link?.body).toContain("session-token-1");
    const token = calls.find((c) => c.url.includes("/oauth/v2/token"));
    expect(token?.body).toContain("grant_type=authorization_code");
    expect(token?.body).toContain("code=THE_CODE");
  });

  it("EARS-8: mfa is false when amr carries only a single primary factor", async () => {
    const { fetchImpl } = scriptedFetch({
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "ACCESS",
          refresh_token: "REFRESH",
          expires_in: 900,
          id_token: jwt({
            sub: "zid-user-2",
            amr: ["pwd"],
            [ROLES_CLAIM]: { doctor_guest: {} },
          }),
        },
      },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    const tokens = await client.exchangeSessionForTokens({
      zitadelSessionId: "sess-2",
      sub: "zid-user-2",
      sessionToken: "session-token-2",
    });
    expect(tokens.claims.mfa).toBe(false);
    expect(tokens.claims.roles).toEqual(["doctor_guest"]);
  });

  it("EARS-8: parses multiple project roles; single-factor otp in amr is NOT mfa", async () => {
    // EARS-6/7 passwordless OTP logins are single factor: Zitadel emits
    // `amr:["otp"]`. That must derive `mfa:false` (only the dedicated RFC 8176
    // `"mfa"` reference means multi-factor) so the `role → mfa_required` seam
    // (design §7) does not fail-open on a passwordless login.
    const { fetchImpl } = scriptedFetch({
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "A",
          refresh_token: "R",
          expires_in: 900,
          id_token: jwt({
            sub: "zid-user-3",
            amr: ["otp"],
            [ROLES_CLAIM]: { doctor_guest: {}, expert: {} },
          }),
        },
      },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    const tokens = await client.exchangeSessionForTokens({
      zitadelSessionId: "sess-3",
      sub: "zid-user-3",
      sessionToken: "t3",
    });
    expect(tokens.claims.roles.sort()).toEqual(["doctor_guest", "expert"]);
    expect(tokens.claims.mfa).toBe(false);
  });

  it("EARS-8: mfa is false when the id_token carries no amr claim", async () => {
    const { fetchImpl } = scriptedFetch({
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "A",
          refresh_token: "R",
          expires_in: 900,
          // No `amr` claim at all.
          id_token: jwt({
            sub: "zid-user-5",
            [ROLES_CLAIM]: { doctor_guest: {} },
          }),
        },
      },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    const tokens = await client.exchangeSessionForTokens({
      zitadelSessionId: "sess-5",
      sub: "zid-user-5",
      sessionToken: "t5",
    });
    expect(tokens.claims.mfa).toBe(false);
  });

  it("EARS-8: mfa is false when amr is empty", async () => {
    const { fetchImpl } = scriptedFetch({
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "A",
          refresh_token: "R",
          expires_in: 900,
          id_token: jwt({
            sub: "zid-user-6",
            amr: [],
            [ROLES_CLAIM]: { doctor_guest: {} },
          }),
        },
      },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    const tokens = await client.exchangeSessionForTokens({
      zitadelSessionId: "sess-6",
      sub: "zid-user-6",
      sessionToken: "t6",
    });
    expect(tokens.claims.mfa).toBe(false);
  });

  it("EARS-8: rejects when the token endpoint fails (no token minted on a non-2xx)", async () => {
    const { fetchImpl } = scriptedFetch({
      token: { ok: false, status: 400, body: { error: "invalid_grant" } },
    });
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await expect(
      client.exchangeSessionForTokens({
        zitadelSessionId: "sess-4",
        sub: "zid-user-4",
        sessionToken: "t4",
      }),
    ).rejects.toThrow();
  });

  it("EARS-8: fails closed when the session handle carries no checked-session token (#143)", async () => {
    // #143: the proof-of-check token now rides the IdpSession handle; a
    // missing/empty one must fail closed (mint nothing) exactly as the old
    // uncaptured-token path did — never an open gate (ADR-0001 §7).
    const { fetchImpl } = scriptedFetch({});
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await expect(
      client.exchangeSessionForTokens({
        zitadelSessionId: "unknown-session",
        sub: "zid-user-x",
        sessionToken: "",
      }),
    ).rejects.toThrow(/checked-session token/i);
  });

  it("EARS-8: fails closed when the OIDC application config is absent (no clientId)", async () => {
    const { fetchImpl } = scriptedFetch({});
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc",
      fetchImpl,
    });
    await expect(
      client.exchangeSessionForTokens({
        zitadelSessionId: "s",
        sub: "zid-user-s",
        sessionToken: "t",
      }),
    ).rejects.toThrow(/OIDC application/i);
  });
});

/**
 * Wire-shape pins for the email/phone verification-code send + verify hops
 * (EARS-3, design §4) against a scripted `fetch` double. These lock the Zitadel
 * v4 User-v2 paths the live dev-stand actually serves (#148): the send is
 * `POST /v2/users/{id}/email/resend` with the `{ sendCode: {} }` oneof (the old
 * `/email/_send_code` 404s live), and the verify is `POST /v2/users/{id}/email/verify`
 * (the old `/email/_verify` also 404s live). The `IDP_ISSUER`-gated integration
 * spec proves the Mailpit round-trip; here we pin the wire deterministically.
 */
describe("ZitadelIdpClient email/phone verification wire shape (#148)", () => {
  /** A fetch double that records calls and returns a scripted ok/status. */
  function recordingFetch(result: { ok: boolean; status: number }): {
    fetchImpl: FetchLike;
    calls: ScriptedCall[];
  } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return Promise.resolve({
        ok: result.ok,
        status: result.status,
        json: () => Promise.resolve({}),
      });
    };
    return { fetchImpl, calls };
  }

  const SEND_CONFIG = {
    baseUrl: "http://idp.test:9080",
    serviceToken: "svc-token",
  };

  /** recordingFetch variant whose 2xx answers carry a returnCode payload. */
  function returnCodeFetch(json: unknown): {
    fetchImpl: FetchLike;
    calls: ScriptedCall[];
  } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(json),
      });
    };
    return { fetchImpl, calls };
  }

  it("003 EARS-29: requestEmailVerification POSTs /email/resend with the returnCode oneof — Zitadel sends nothing, even with a portal origin configured", async () => {
    // #910 owner verdict (supersedes the #869/#904 urlTemplate hop): the
    // verification email is BFF-composed and fully link-free, so the send hop
    // requests the code back (`returnCode`) instead of a Zitadel-side send.
    const { fetchImpl, calls } = returnCodeFetch({
      verificationCode: "482916",
    });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer,
      fetchImpl,
    });
    await client.requestEmailVerification("user-1", "doc+a@example.com");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "http://idp.test:9080/v2/users/user-1/email/resend",
    );
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ returnCode: {} });
  });

  it("003 EARS-29: the returned code is handed to the BFF mailer as ONE §13.3 verification email to the registrant", async () => {
    const { fetchImpl } = returnCodeFetch({ verificationCode: "482916" });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await client.requestEmailVerification("user-1", "doc@example.com");
    expect(mailer.verificationCodeEmails).toEqual([
      { to: "doc@example.com", code: "482916" },
    ]);
    expect(mailer.passwordResetCodeEmails).toEqual([]);
  });

  it("003 EARS-29: a 2xx that carries NO code fails closed — nothing is sent, the caller sees the failure", async () => {
    const { fetchImpl } = returnCodeFetch({});
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(
      client.requestEmailVerification("user-1", "doc@example.com"),
    ).rejects.toThrow(/no verification code/);
    expect(mailer.verificationCodeEmails).toEqual([]);
  });

  it("003 EARS-1 (#1128): with a pre-obtained create-time code, requestEmailVerification mails it DIRECTLY — NO /email/resend, no second code generation", async () => {
    // The single-code registration path: the code echoed by CreateUser is handed
    // straight to the mailer. The resend hop (which would regenerate a second
    // code and invalidate the create-time one) is never touched.
    const { fetchImpl, calls } = returnCodeFetch({ verificationCode: "NEVER" });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await client.requestEmailVerification(
      "user-1",
      "doc@example.com",
      "CR8ATE",
    );
    expect(
      calls.some((c) => c.url.endsWith("/email/resend")),
      "no resend hop when a create-time code is supplied",
    ).toBe(false);
    expect(mailer.verificationCodeEmails).toEqual([
      { to: "doc@example.com", code: "CR8ATE" },
    ]);
  });

  it("003 EARS-1/29 (#1128): with NO create-time code, requestEmailVerification FALLS BACK to the /email/resend regeneration hop and delivers the fresh code", async () => {
    // The code-less-create fallback (the implicit retry seam): no code in hand →
    // regenerate via /email/resend, then mail the returned code.
    const { fetchImpl, calls } = returnCodeFetch({
      verificationCode: "FB5H2K",
    });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await client.requestEmailVerification("user-1", "doc@example.com");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "http://idp.test:9080/v2/users/user-1/email/resend",
    );
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ returnCode: {} });
    expect(mailer.verificationCodeEmails).toEqual([
      { to: "doc@example.com", code: "FB5H2K" },
    ]);
  });

  it("003 EARS-31: a mailer relay failure (both channels down) is swallowed — the registration cascade's enumeration-safe response stays unchanged, never a 500", async () => {
    // #1046: with the failover chain in place, a both-channels-down send throws
    // fail-closed from the transport layer (already logged + metric'd +
    // GlitchTip'd with both provider codes, EARS-32). The cascade hop must NOT
    // surface it: recovery is the EARS-25 resend, and a thrown mailer outage
    // would 500 the register endpoint (EARS-16 forbids that).
    const { fetchImpl } = returnCodeFetch({ verificationCode: "482916" });
    const failingMailer = {
      sendReRegistrationCodeEmail: () => Promise.resolve(),
      sendVerificationCodeEmail: () =>
        Promise.reject(
          new Error(
            "Mailer: verification-code email send failed on all channels: mail.ru=451, resend=429",
          ),
        ),
      sendPasswordResetCodeEmail: () => Promise.resolve(),
      sendLoginCodeEmail: () => Promise.resolve(),
      sendAdminLockoutNotice: () => Promise.resolve(),
      sendPhoneConfirmedNotice: () => Promise.resolve(),
      sendCongressRegistrationConfirmation: () => Promise.resolve(),
      sendCongressSubmissionReceipt: () => Promise.resolve(),
      sendSchoolOpenedNotice: () => Promise.resolve(),
      sendEventRescheduledNotice: () => Promise.resolve(),
      sendEventCancelledNotice: () => Promise.resolve(),
      sendApplicationReceipt: () => Promise.resolve(),
      sendCongressSubmissionDecision: () => Promise.resolve(),
      sendCongressSubmissionReminder: () => Promise.resolve(),
    };
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer: failingMailer,
      fetchImpl,
    });
    await expect(
      client.requestEmailVerification("user-1", "doc@example.com"),
    ).resolves.toBeUndefined();
  });

  it("003 EARS-3: requestPhoneVerification stays a bare sendCode — the SMS hop remains Zitadel-sent (out of the #910 increment)", async () => {
    const { fetchImpl, calls } = recordingFetch({ ok: true, status: 200 });
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await client.requestPhoneVerification("user-1");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ sendCode: {} });
  });

  it("003 EARS-25: resendEmailVerification requests returnCode and hands the fresh code to the mailer, resolving true", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      // Identifier-resolution hop: an existing, UNVERIFIED registrant.
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: {
                    email: { email: "user@ds.test", isVerified: false },
                  },
                },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ verificationCode: "RC7Q2M" }),
      });
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(client.resendEmailVerification("user@ds.test")).resolves.toBe(
      true,
    );
    const resend = calls.find((c) => c.url.endsWith("/email/resend"));
    expect(resend, "the resend hop was reached").toBeTruthy();
    expect(JSON.parse(resend!.body ?? "{}")).toEqual({ returnCode: {} });
    expect(mailer.verificationCodeEmails).toEqual([
      { to: "user@ds.test", code: "RC7Q2M" },
    ]);
  });

  it("003 EARS-25 (amended): a VERIFIED account arms a fresh otp_email login challenge and mails the login code, resolving true", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: { email: { email: "user@ds.test", isVerified: true } },
                },
              ],
            }),
        });
      }
      if (url.endsWith("/otp_email"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      if (url.endsWith("/v2/sessions"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              sessionId: "sess-1",
              sessionToken: "tok-1",
              challenges: { otpEmail: "LC7Q2M" },
            }),
        });
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(client.resendEmailVerification("user@ds.test")).resolves.toBe(
      true,
    );
    await new Promise((r) => setImmediate(r));
    const session = calls.find((c) => c.url.endsWith("/v2/sessions"));
    expect(session, "the otp_email challenge was armed").toBeTruthy();
    expect(JSON.parse(session!.body ?? "{}").challenges).toEqual({
      otpEmail: { returnCode: {} },
    });
    expect(calls.some((c) => c.url.endsWith("/email/resend"))).toBe(false);
    expect(mailer.loginCodeEmails).toEqual([
      { to: "user@ds.test", code: "LC7Q2M", lifetime: "5m" },
    ]);
    expect(mailer.verificationCodeEmails).toEqual([]);
  });

  it("003 EARS-25: a verified account whose challenge hop fails issues no code, resolving false", async () => {
    const fetchImpl: FetchLike = (url) => {
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: { email: { email: "user@ds.test", isVerified: true } },
                },
              ],
            }),
        });
      }
      if (url.endsWith("/otp_email"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      return Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve({}),
      });
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(client.resendEmailVerification("user@ds.test")).resolves.toBe(
      false,
    );
    expect(mailer.loginCodeEmails).toEqual([]);
  });

  it("003 EARS-25/16: an unknown identifier obtains NO code and sends nothing (no-op, false)", async () => {
    const mailer = new FakeMailer();
    const buildFetch = (result: unknown[]): FetchLike => {
      return (url, init) => {
        if (url.endsWith("/v2/users")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ result }),
          });
        }
        throw new Error(`unexpected hop: ${init.method} ${url}`);
      };
    };
    // Unknown identifier: empty search result.
    const unknown = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer,
      fetchImpl: buildFetch([]),
    });
    await expect(
      unknown.resendEmailVerification("ghost@ds.test"),
    ).resolves.toBe(false);
    expect(mailer.verificationCodeEmails).toEqual([]);
    expect(mailer.loginCodeEmails).toEqual([]);
  });

  it("003 EARS-30/16: a mailer failure on the resend path is swallowed — false, never a throw, and the code never leaks", async () => {
    const fetchImpl: FetchLike = (url) => {
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: {
                    email: { email: "user@ds.test", isVerified: false },
                  },
                },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ verificationCode: "RC7Q2M" }),
      });
    };
    const mailer = new FakeMailer();
    mailer.failNextCodeSends(new Error("smtp down"));
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(client.resendEmailVerification("user@ds.test")).resolves.toBe(
      false,
    );
  });

  it("EARS-3: requestEmailVerification throws fail-closed on a non-2xx send", async () => {
    const { fetchImpl } = recordingFetch({ ok: false, status: 404 });
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await expect(
      client.requestEmailVerification("user-1", "doc@example.com"),
    ).rejects.toThrow(/email send_code failed: HTTP 404/);
  });

  it("EARS-3: requestPhoneVerification POSTs /phone/resend with the sendCode oneof", async () => {
    const { fetchImpl, calls } = recordingFetch({ ok: true, status: 200 });
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, fetchImpl });
    await client.requestPhoneVerification("user-1");
    expect(calls[0]?.url).toBe(
      "http://idp.test:9080/v2/users/user-1/phone/resend",
    );
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ sendCode: {} });
  });

  it("EARS-3: verifyEmail POSTs /email/verify and returns true on 2xx", async () => {
    const { fetchImpl, calls } = recordingFetch({ ok: true, status: 200 });
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, fetchImpl });
    const ok = await client.verifyEmail("user-1", "ABC123");
    expect(ok).toBe(true);
    expect(calls[0]?.url).toBe(
      "http://idp.test:9080/v2/users/user-1/email/verify",
    );
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      verificationCode: "ABC123",
    });
  });

  it("EARS-3: verifyEmail returns false on a non-2xx (bad/expired code)", async () => {
    const { fetchImpl } = recordingFetch({ ok: false, status: 400 });
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, fetchImpl });
    expect(await client.verifyEmail("user-1", "BAD")).toBe(false);
  });

  it("EARS-3: verifyPhone POSTs /phone/verify", async () => {
    const { fetchImpl, calls } = recordingFetch({ ok: true, status: 200 });
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, fetchImpl });
    await client.verifyPhone("user-1", "ABC123");
    expect(calls[0]?.url).toBe(
      "http://idp.test:9080/v2/users/user-1/phone/verify",
    );
  });
});

/**
 * #910/#1045 — the password-reset send (EARS-11/29) rides `returnCode`, the
 * same contract as the verification email: Zitadel generates/stores/expires/
 * verifies the code but SENDS NOTHING; the BFF receives the code and delivers
 * the §13.4 branded, Russian, code-only, fully link-free artifact through its
 * own mailer. The former `sendLink.urlTemplate` hop (#880) is retired — a
 * Zitadel-rendered reset mail no longer exists for this product. Enumeration
 * safety is unchanged: every path resolves void (EARS-11/16), and the
 * transiting code is scrubbed from every egress (EARS-30).
 */
describe("003 EARS-11/29 password-reset send wire shape (#910)", () => {
  const SEND_CONFIG = {
    baseUrl: "http://idp.test:9080",
    serviceToken: "svc-token",
  };

  /**
   * A routing fetch double: answers the identifier-resolution hop
   * (`POST /v2/users`) with one known user (email attached) and answers the
   * `/password_reset` hop with a returnCode payload; records every call.
   */
  function resetFetch(
    opts: {
      result?: unknown[];
      resetJson?: unknown;
      resetOk?: boolean;
    } = {},
  ): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: opts.result ?? [
                {
                  userId: "user-11",
                  human: {
                    email: { email: "user@ds.test", isVerified: true },
                  },
                },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: opts.resetOk ?? true,
        status: opts.resetOk === false ? 500 : 200,
        json: () =>
          Promise.resolve(opts.resetJson ?? { verificationCode: "PW9K3T" }),
      });
    };
    return { fetchImpl, calls };
  }

  it("003 EARS-16 (#2642), EARS-58: the reset's account lookup matches the email case-insensitively and a phone only as its confirmed account", async () => {
    const { fetchImpl, calls } = resetFetch();
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+79001234567": "u-confirmed" }),
    });
    await client.requestPasswordReset("USER@DS.test");
    await client.requestPasswordReset("+79001234567");
    // An unconfirmed phone resolves no account: no IdP search at all.
    await client.requestPasswordReset("+79007654321");
    const searches = calls
      .filter((c) => c.url.endsWith("/v2/users"))
      .map((c) => JSON.parse(c.body ?? "{}"));
    expect(searches).toEqual([
      {
        queries: [
          {
            emailQuery: {
              emailAddress: "USER@DS.test",
              method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
            },
          },
        ],
      },
    ]);
    // A confirmed phone's account is read by id, never searched for.
    expect(calls.filter((c) => c.method === "GET").map((c) => c.url)).toEqual([
      "http://idp.test:9080/v2/users/u-confirmed",
    ]);
  });

  it("003 EARS-29: the reset send POSTs /password_reset with the returnCode oneof — no sendLink, even with a portal origin configured", async () => {
    const { fetchImpl, calls } = resetFetch();
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer,
      fetchImpl,
    });
    await client.requestPasswordReset("user@ds.test");
    const reset = calls.find((c) => c.url.endsWith("/password_reset"));
    expect(reset, "the password_reset hop was reached").toBeTruthy();
    expect(reset?.url).toBe(
      "http://idp.test:9080/v2/users/user-11/password_reset",
    );
    expect(reset?.method).toBe("POST");
    expect(JSON.parse(reset?.body ?? "{}")).toEqual({ returnCode: {} });
  });

  it("003 EARS-29: the returned reset code is handed to the mailer as ONE §13.4 email to the user's IdP email", async () => {
    const { fetchImpl } = resetFetch();
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await client.requestPasswordReset("user@ds.test");
    expect(mailer.passwordResetCodeEmails).toEqual([
      { to: "user@ds.test", code: "PW9K3T" },
    ]);
    expect(mailer.verificationCodeEmails).toEqual([]);
  });

  it("003 EARS-11/16: an unknown identifier obtains no code and sends nothing — still resolves void", async () => {
    const { fetchImpl, calls } = resetFetch({ result: [] });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(
      client.requestPasswordReset("ghost@ds.test"),
    ).resolves.toBeUndefined();
    expect(calls.find((c) => c.url.endsWith("/password_reset"))).toBeFalsy();
    expect(mailer.passwordResetCodeEmails).toEqual([]);
  });

  it("003 EARS-11/16: a provider failure on the reset hop is swallowed — void, nothing sent", async () => {
    const { fetchImpl } = resetFetch({ resetOk: false });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...SEND_CONFIG, mailer, fetchImpl });
    await expect(
      client.requestPasswordReset("user@ds.test"),
    ).resolves.toBeUndefined();
    expect(mailer.passwordResetCodeEmails).toEqual([]);
  });

  it("003 EARS-30/16: a 2xx with no code, or a mailer failure, is swallowed — void, no throw, no leak", async () => {
    // No code in the response → nothing to send, still void.
    const noCode = resetFetch({ resetJson: {} });
    const mailer = new FakeMailer();
    const clientNoCode = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer,
      fetchImpl: noCode.fetchImpl,
    });
    await expect(
      clientNoCode.requestPasswordReset("user@ds.test"),
    ).resolves.toBeUndefined();
    expect(mailer.passwordResetCodeEmails).toEqual([]);
    // Mailer failure → swallowed (the caller's ack is not a health oracle).
    const failing = new FakeMailer();
    failing.failNextCodeSends(new Error("smtp down"));
    const clientFailingMailer = new ZitadelIdpClient({
      ...SEND_CONFIG,
      mailer: failing,
      fetchImpl: resetFetch().fetchImpl,
    });
    await expect(
      clientFailingMailer.requestPasswordReset("user@ds.test"),
    ).resolves.toBeUndefined();
  });
});

/**
 * #203 — createUser migrated to the CURRENT resource API `CreateUser`
 * (`POST /v2/users/new`), which REPLACES the deprecated `AddHumanUser`
 * (`POST /v2/users/human`). These pins lock the new wire shape proven live
 * against the v4.15 dev-stand:
 *   • URL `POST /v2/users/new` (the old `/v2/users/human` is gone).
 *   • body `{ organizationId, username, human: { profile, email:{ email,
 *     returnCode:{} }, password:{ password } } }` — the human fields nest under
 *     `human`, and `organizationId` is a NEW required field (the old RPC inferred
 *     it from the token; CreateUser 400s `invalid CreateUserRequest.OrganizationId`
 *     without it).
 *   • the new-user id is read from the response `id` (CreateUserResponse), NOT
 *     `userId`.
 *   • `returnCode: {}` under `human.email` suppresses the auto-send (the code is
 *     echoed as `emailCode` in the response instead — the #153 single-delivered-
 *     code invariant).
 *
 * The #147 failure-mapping contract is preserved: the enumeration-safety hinge
 * stays a 409 → `alreadyExisted`; a password-policy 400 → typed
 * {@link IdpPasswordPolicyError} (→ generic 422); any other deterministic 4xx →
 * {@link IdpInvalidArgumentError} (#202, → generic 4xx); 5xx → opaque (→ 503).
 * The password-policy signal now matches Zitadel's locale-independent `COMMA-`
 * error-id prefix (the live dev-stand answers in Russian, #195/#203 — the old
 * English `"password"`/`"complexity"` body-token match no longer fires).
 */
describe("ZitadelIdpClient createUser → CreateUser /v2/users/new (#203)", () => {
  /**
   * A fetch double that records calls and answers per-URL (orgs/me + create +
   * the User v2 search the 409 duplicate path resolves the existing subject
   * with). `search` is optional: a test that does not script it gets the create
   * answer on the search hop too, which is what the non-409 tests want.
   */
  function createFetch(
    create: { status: number; body?: unknown },
    search?: { status: number; body?: unknown },
  ): {
    fetchImpl: FetchLike;
    calls: ScriptedCall[];
  } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      // Org resolution hop (only hit when `orgId` is not configured).
      if (url.endsWith("/management/v1/orgs/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ org: { id: "org-resolved" } }),
        });
      }
      // User v2 search hop (`/v2/users`, never `/v2/users/new`).
      if (search && url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: search.status >= 200 && search.status < 300,
          status: search.status,
          json: () => Promise.resolve(search.body ?? {}),
        });
      }
      return Promise.resolve({
        ok: create.status >= 200 && create.status < 300,
        status: create.status,
        json: () => Promise.resolve(create.body ?? {}),
      });
    };
    return { fetchImpl, calls };
  }

  // Org id configured ⇒ no orgs/me round-trip; keeps the failure-mapping tests
  // focused on the create hop. The org-resolution fallback has its own test below.
  const CONFIG = {
    baseUrl: "http://idp.test:9080",
    serviceToken: "svc-token",
    orgId: "org-1",
  };
  const INPUT = { email: "user@ds.test", password: "Aa1!aaaa" };

  it("003 EARS-1 (#1128): POSTs /v2/users/new with the returnCode email body and CAPTURES the echoed create-time `emailCode` as verificationCode (single-code registration)", async () => {
    const { fetchImpl, calls } = createFetch({
      status: 201,
      body: {
        id: "u-99",
        creationDate: "2026-06-12T00:00:00Z",
        emailCode: "ABC123",
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    // #1128: the create-time code Zitadel echoes (`emailCode`, because the create
    // body carries the `returnCode` oneof) is captured so registration delivers
    // it directly — no second `/email/resend` generation.
    await expect(client.createUser(INPUT)).resolves.toEqual({
      sub: "u-99",
      alreadyExisted: false,
      verificationCode: "ABC123",
    });
    const create = calls.find((c) => c.url.endsWith("/v2/users/new"));
    expect(
      create,
      "create hit /v2/users/new (not /v2/users/human)",
    ).toBeTruthy();
    expect(create!.method).toBe("POST");
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      organizationId: "org-1",
      username: "user@ds.test",
      human: {
        profile: {
          givenName: "user",
          familyName: "guest",
          displayName: "user@ds.test",
        },
        password: { password: "Aa1!aaaa" },
        email: { email: "user@ds.test", returnCode: {} },
      },
    });
  });

  it("003 EARS-2 (#878): sends an EXPLICIT displayName = the registration identifier — Zitadel must never compute a «<local-part> guest» placeholder that its notification templates greet with", async () => {
    // #878: with no explicit displayName Zitadel computes `givenName familyName`
    // (e.g. "a guest") and renders it via {{.DisplayName}} in bundled email
    // greetings — the placeholder leaked user-facing. The identifier the user
    // registered with is the only truthful display value we hold at creation.
    const emailCase = createFetch({ status: 201, body: { id: "u-1" } });
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl: emailCase.fetchImpl,
    });
    await client.createUser({
      email: "www.alisa99@mail.ru",
      password: "Aa1!aaaa",
    });
    const emailCreate = emailCase.calls.find((c) =>
      c.url.endsWith("/v2/users/new"),
    );
    expect(JSON.parse(emailCreate!.body ?? "{}")).toMatchObject({
      human: {
        profile: {
          givenName: "www.alisa99",
          familyName: "guest",
          displayName: "www.alisa99@mail.ru",
        },
      },
    });

    // Phone-only creation (dormant path) falls back to the phone identifier —
    // never a computed "doctor guest".
    const phoneCase = createFetch({ status: 201, body: { id: "u-2" } });
    const phoneClient = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl: phoneCase.fetchImpl,
    });
    await phoneClient.createUser({
      phone: "+79001234567",
      password: "Aa1!aaaa",
    });
    const phoneCreate = phoneCase.calls.find((c) =>
      c.url.endsWith("/v2/users/new"),
    );
    expect(JSON.parse(phoneCreate!.body ?? "{}")).toMatchObject({
      human: {
        profile: {
          givenName: "doctor",
          familyName: "guest",
          displayName: "+79001234567",
        },
      },
    });
  });

  it("resolves the org id from /management/v1/orgs/me when IDP_ORG_ID is not configured (#203)", async () => {
    const { fetchImpl, calls } = createFetch({
      status: 201,
      body: { id: "u-1" },
    });
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      fetchImpl,
    });
    await expect(client.createUser(INPUT)).resolves.toEqual({
      sub: "u-1",
      alreadyExisted: false,
    });
    expect(
      calls.some((c) => c.url.endsWith("/management/v1/orgs/me")),
      "the org was resolved from orgs/me",
    ).toBe(true);
    const create = calls.find((c) => c.url.endsWith("/v2/users/new"));
    expect(JSON.parse(create!.body ?? "{}")).toMatchObject({
      organizationId: "org-resolved",
    });
  });

  it("maps a 409 duplicate to alreadyExisted (not a throw) and RESOLVES the existing subject — the enumeration-safety hinge (044 EARS-6)", async () => {
    const { fetchImpl, calls } = createFetch(
      {
        status: 409,
        body: { code: 6, message: "Пользователь уже существует (V3-DKcYh)" },
      },
      { status: 200, body: { result: [{ userId: "u-existing" }] } },
    );
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    // `sub` is the subject that OWNS the identifier on BOTH paths, created or
    // found (CreatedUser.sub). An empty sub on the found path made 044 EARS-6
    // key its mirror lookup on "" — no attach at all, and a 400-vs-200 status
    // oracle on exactly the question the feature exists to hide.
    await expect(client.createUser(INPUT)).resolves.toEqual({
      sub: "u-existing",
      alreadyExisted: true,
    });
    const searches = calls.filter((c) => c.url.endsWith("/v2/users"));
    expect(
      searches,
      "exactly one User v2 search, keyed on the email",
    ).toHaveLength(1);
    expect(JSON.parse(searches[0]!.body ?? "{}")).toEqual({
      queries: [
        {
          emailQuery: {
            emailAddress: INPUT.email,
            method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
          },
        },
      ],
    });
  });

  it("003 EARS-16 (#2642): the 409 duplicate lookup matches the stored email case-insensitively — a different-case address resolves the owning subject", async () => {
    const { fetchImpl, calls } = createFetch(
      { status: 409, body: { code: 6 } },
      { status: 200, body: { result: [{ userId: "u-mixed-case" }] } },
    );
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(
      client.createUser({ ...INPUT, email: "Case.User@X.TEST" }),
    ).resolves.toEqual({ sub: "u-mixed-case", alreadyExisted: true });
    const search = calls.find((c) => c.url.endsWith("/v2/users"));
    expect(JSON.parse(search!.body ?? "{}")).toEqual({
      queries: [
        {
          emailQuery: {
            emailAddress: "Case.User@X.TEST",
            method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
          },
        },
      ],
    });
  });

  it("resolves a PHONE-keyed 409 duplicate through the phone query (044 EARS-6)", async () => {
    const { fetchImpl, calls } = createFetch(
      { status: 409, body: { code: 6 } },
      { status: 200, body: { result: [{ userId: "u-phone" }] } },
    );
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(
      client.createUser({ phone: "+79001234567", password: "Aa1!aaaa" }),
    ).resolves.toEqual({ sub: "u-phone", alreadyExisted: true });
    const search = calls.find((c) => c.url.endsWith("/v2/users"));
    expect(JSON.parse(search!.body ?? "{}")).toEqual({
      queries: [{ phoneQuery: { number: "+79001234567" } }],
    });
  });

  it("keeps an EMPTY sub when the 409 duplicate cannot be resolved — fail closed, never a guessed subject (044 EARS-6)", async () => {
    const { fetchImpl } = createFetch(
      { status: 409, body: { code: 6 } },
      { status: 500, body: {} },
    );
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    // The register door (003 EARS-16) ignores `sub` on this path and stays
    // byte-identical; 044's found path refuses as unavailable rather than
    // writing a mirror row keyed on a subject nobody resolved.
    await expect(client.createUser(INPUT)).resolves.toEqual({
      sub: "",
      alreadyExisted: true,
    });
  });

  it("maps a RU-localized password-policy 400 (COMMA- error id) to IdpPasswordPolicyError (#203 locale-independent)", async () => {
    // The live dev-stand answers in Russian (#195) — the old English body-token
    // match would miss this; the `COMMA-` id is the stable signal.
    const { fetchImpl } = createFetch({
      status: 400,
      body: {
        code: 3,
        message: "Пароль слишком короткий (COMMA-HuJf6)",
        details: [{ id: "COMMA-HuJf6", message: "Пароль слишком короткий" }],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(client.createUser(INPUT)).rejects.toBeInstanceOf(
      IdpPasswordPolicyError,
    );
  });

  it("still maps an English password-policy 400 to IdpPasswordPolicyError (fallback for an EN instance)", async () => {
    const { fetchImpl } = createFetch({
      status: 400,
      body: { message: "Password does not match complexity policy" },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(client.createUser(INPUT)).rejects.toBeInstanceOf(
      IdpPasswordPolicyError,
    );
  });

  it("maps a non-password deterministic 4xx (e.g. invalid email) to IdpInvalidArgumentError, not password-policy (#202)", async () => {
    // The live invalid-email 400 carries NO `COMMA-` id, so it is NOT mislabeled
    // as a password rejection — it is the generic enumeration-safe 4xx.
    const { fetchImpl } = createFetch({
      status: 400,
      body: {
        code: 3,
        message:
          "invalid CreateUserRequest.Human: ... invalid SetHumanEmail.Email: value must be a valid email address",
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    const err = await client.createUser(INPUT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IdpInvalidArgumentError);
    expect(err).not.toBeInstanceOf(IdpPasswordPolicyError);
  });

  it("maps a 5xx to IdpUnavailableError (a real infra fault → 503, never a bare 500)", async () => {
    const { fetchImpl } = createFetch({ status: 503 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(client.createUser(INPUT)).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });
});

/**
 * #153 — passwordless OTP-login (EARS-6 email / EARS-7 SMS) against the real
 * Zitadel Session v2 wire, pinned deterministically by a scripted `fetch`. The
 * request hop arms a session+challenge (`POST /v2/sessions`
 * `{ checks: { user: { userId } }, challenges: { otpEmail|otpSms: {} } }`); the
 * verify hop updates that session with the code (`POST /v2/sessions/{id}`
 * `{ sessionToken, checks: { otpEmail|otpSms: { code } } }`) and, on a 2xx,
 * caches the checked-session token so the shared OIDC exchange completes. These
 * exact field names/paths are the same live-wire-shape risk class that bit #122
 * and was corrected by #145/#148 — unit-pinned here, live-confirmed later.
 */
describe("ZitadelIdpClient passwordless OTP login wire shape (#153)", () => {
  /** An account whose e-mail and sign-in phone are confirmed. */
  const SMS_USER = {
    email: { email: "doc@ds.test", isVerified: true },
    phone: { phone: "+15551230000", isVerified: true },
  };

  /**
   * A fetch double scripting the whole OTP-login surface: the User v2 search
   * (`resolveUserId`), the Session v2 create-with-challenge and verify hops, AND
   * the three OIDC exchange hops (reusing the same authorize→link→token shapes as
   * the exchange double above) so a test can assert request→login→exchange
   * end-to-end. Records every call for wire assertions.
   */
  function otpFetch(opts: {
    /** `resolveUserId` result (the User v2 search `result[0].userId`); null ⇒ unknown. */
    userId?: string | null;
    /** The user read by id; defaults to {@link SMS_USER} for `userId`. */
    byId?: ReturnType<typeof readById>;
    /** Status of the session create-with-challenge hop. */
    createStatus?: number;
    /**
     * Status of the session verify hop (non-2xx ⇒ wrong/expired code). A single
     * number applies to every verify; an array scripts successive verify hops by
     * call order (e.g. `[403, 200]` = first attempt fails, retry succeeds) so a
     * test can prove the challenge survives a failed verify and a later correct
     * code still succeeds against the SAME cached session.
     */
    verifyStatus?: number | number[];
    /** Fresh session token the verify hop returns on success. */
    verifiedToken?: string;
    /** Token-endpoint response for the downstream exchange. */
    token?: { ok: boolean; status: number; body: unknown };
  }): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    // How many verify hops have run, so an array `verifyStatus` can vary the
    // response by call order (fail-then-succeed retry proof).
    let verifyCount = 0;
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      const byId = (
        opts.byId ?? readById(opts.userId ?? "otp-user-1", SMS_USER)
      )(url, init.method);
      if (byId) return Promise.resolve(byId);
      // User v2 search (resolveUserId) — a POST to /v2/users carrying `queries`.
      if (url.endsWith("/v2/users") && init.method === "POST") {
        const uid = opts.userId === undefined ? "otp-user-1" : opts.userId;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: uid
                ? [
                    {
                      userId: uid,
                      human: {
                        email: { email: "doc@ds.test", isVerified: true },
                      },
                    },
                  ]
                : [],
            }),
        });
      }
      // OTP factor registration — POST /v2/users/{id}/otp_email|otp_sms (#153).
      // The challenge presupposes the factor; we register it (idempotent) before
      // the create hop. A 201 here = freshly registered.
      if (
        /\/v2\/users\/[^/]+\/otp_(email|sms)$/.test(url) &&
        init.method === "POST"
      ) {
        return Promise.resolve({
          ok: true,
          status: 201,
          json: () => Promise.resolve({}),
        });
      }
      // Session verify hop — PATCH /v2/sessions/{id} (has a path segment after).
      if (/\/v2\/sessions\/[^/]+$/.test(url) && init.method === "PATCH") {
        const scripted = opts.verifyStatus;
        const status = Array.isArray(scripted)
          ? (scripted[verifyCount] ?? scripted[scripted.length - 1] ?? 200)
          : (scripted ?? 200);
        verifyCount++;
        return Promise.resolve({
          ok: status >= 200 && status < 300,
          status,
          json: () =>
            Promise.resolve({
              sessionToken: opts.verifiedToken ?? "checked-token",
            }),
        });
      }
      // Session create-with-challenge — POST /v2/sessions (no path segment).
      if (url.endsWith("/v2/sessions") && init.method === "POST") {
        const status = opts.createStatus ?? 201;
        return Promise.resolve({
          ok: status >= 200 && status < 300,
          status,
          json: () =>
            Promise.resolve({
              sessionId: "otp-sess-1",
              sessionToken: "unchecked-token",
              challenges: { otpEmail: "K7Q2M9" },
            }),
        });
      }
      // OIDC exchange hops (same shapes as the exchange double above).
      if (url.includes("/oauth/v2/authorize")) {
        return Promise.resolve({
          ok: false,
          status: 302,
          headers: { location: `/ui/login/login?authRequestID=AR-otp` },
          json: () => Promise.resolve({}),
        });
      }
      if (url.includes("/v2/oidc/auth_requests/")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              callbackUrl: "http://app/callback?code=OTP_CODE&state=xyz",
            }),
        });
      }
      if (url.includes("/oauth/v2/token")) {
        const t = opts.token ?? { ok: true, status: 200, body: {} };
        return Promise.resolve({
          ok: t.ok,
          status: t.status,
          json: () => Promise.resolve(t.body),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        json: () => Promise.resolve({}),
      });
    };
    return { fetchImpl, calls };
  }

  it("EARS-6: requestEmailOtp creates a session with the user check + otpEmail challenge and caches it", async () => {
    const { fetchImpl, calls } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });

    await expect(
      client.requestEmailOtp("Doc@ds.test"),
    ).resolves.toBeUndefined();

    // #153 live delta: the email OTP factor is registered before the challenge
    // (else Zitadel rejects the challenge with COMMAND-JKLJ3 "OTP isn't ready").
    const factor = calls.find(
      (c) =>
        /\/v2\/users\/otp-user-1\/otp_email$/.test(c.url) &&
        c.method === "POST",
    );
    expect(factor, "the otp_email factor was registered first").toBeTruthy();

    const create = calls.find(
      (c) => c.url.endsWith("/v2/sessions") && c.method === "POST",
    );
    expect(create, "a session create hop was issued").toBeTruthy();
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: { user: { userId: "otp-user-1" } },
      challenges: { otpEmail: { returnCode: {} } },
    });
  });

  it("003 EARS-6 (#878): with a portal origin configured the otpEmail challenge carries a BARE /login urlTemplate — no code/session params, no hosted-UI dead end", async () => {
    // Portal configuration must not re-enable the native send or action URL.
    const { fetchImpl, calls } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await client.requestEmailOtp("doc@ds.test");
    const create = calls.find(
      (c) => c.url.endsWith("/v2/sessions") && c.method === "POST",
    );
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: { user: { userId: "otp-user-1" } },
      challenges: {
        otpEmail: {
          returnCode: {},
        },
      },
    });
    const body = create!.body ?? "";
    expect(body).not.toContain("{{.Code}}");
    expect(body).not.toContain("{{.OTP}}");
  });

  it("003 EARS-7 (#878): the otpSms challenge stays a bare {} even with a portal origin configured — the SMS hop has no urlTemplate", async () => {
    const { fetchImpl, calls } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+15551230000": "otp-user-1" }),
    });
    await client.requestSmsOtp("+15551230000");
    const create = calls.find(
      (c) => c.url.endsWith("/v2/sessions") && c.method === "POST",
    );
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: { user: { userId: "otp-user-1" } },
      challenges: { otpSms: {} },
    });
  });

  it("EARS-7: requestSmsOtp uses the otpSms challenge", async () => {
    const { fetchImpl, calls } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+15551230000": "otp-user-1" }),
    });
    await client.requestSmsOtp("+15551230000");
    const factor = calls.find(
      (c) =>
        /\/v2\/users\/otp-user-1\/otp_sms$/.test(c.url) && c.method === "POST",
    );
    expect(factor, "the otp_sms factor was registered first").toBeTruthy();
    const create = calls.find(
      (c) => c.url.endsWith("/v2/sessions") && c.method === "POST",
    );
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: { user: { userId: "otp-user-1" } },
      challenges: { otpSms: {} },
    });
  });

  it("EARS-6/16: an unknown identifier sends NOTHING and still resolves void", async () => {
    const { fetchImpl, calls } = otpFetch({ userId: null });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await expect(
      client.requestEmailOtp("nobody@ds.test"),
    ).resolves.toBeUndefined();
    // Only the User v2 search ran; no session was created (enumeration-safe).
    expect(calls.some((c) => c.url.endsWith("/v2/sessions"))).toBe(false);
  });

  it("EARS-6/16: a provider hiccup on the request hop still resolves void (no throw)", async () => {
    // The session-create hop 500s — must be swallowed exactly like the unknown
    // identifier so the acknowledgement is not a health/existence oracle.
    const { fetchImpl } = otpFetch({ userId: "otp-user-1", createStatus: 500 });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await expect(
      client.requestEmailOtp("doc@ds.test"),
    ).resolves.toBeUndefined();
  });

  it("EARS-6/16: a thrown fetch on the request hop still resolves void", async () => {
    const fetchImpl: FetchLike = () =>
      Promise.reject(new Error("network down"));
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await expect(
      client.requestEmailOtp("doc@ds.test"),
    ).resolves.toBeUndefined();
  });

  it("EARS-6: loginWithEmailOtp verifies the code, threads the checked-session token on the handle, then exchange yields tokens", async () => {
    const { fetchImpl, calls } = otpFetch({
      userId: "otp-user-1",
      verifiedToken: "checked-token-1",
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "ACCESS",
          refresh_token: "REFRESH",
          expires_in: 900,
          id_token: jwt({ sub: "otp-user-1", amr: ["otp"] }),
        },
      },
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });

    await client.requestEmailOtp("doc@ds.test");
    const session = await client.loginWithEmailOtp("Doc@ds.test", "123456");
    // #143: the checked session carries the fresh verify token on the handle.
    expect(session).toEqual({
      zitadelSessionId: "otp-sess-1",
      sub: "otp-user-1",
      sessionToken: "checked-token-1",
    });

    // The verify hop hit /v2/sessions/{id} with the unchecked token + the otpEmail
    // code. #153 live delta: the session update is a PATCH (a POST 405s live).
    const verify = calls.find((c) => /\/v2\/sessions\/otp-sess-1$/.test(c.url));
    expect(verify, "a session verify hop was issued").toBeTruthy();
    expect(verify!.method, "session update verb is PATCH (#153)").toBe("PATCH");
    expect(JSON.parse(verify!.body ?? "{}")).toEqual({
      sessionToken: "unchecked-token",
      checks: { otpEmail: { code: "123456" } },
    });

    // End-to-end linchpin (#143): the checked-session token rides the returned
    // handle, so the downstream OIDC exchange (which reads session.sessionToken)
    // completes and mints real tokens — no adapter-side cache.
    const tokens = await client.exchangeSessionForTokens(session!);
    expect(tokens.accessToken).toBe("ACCESS");
    expect(tokens.refreshToken).toBe("REFRESH");
    expect(tokens.claims.sub).toBe("otp-user-1");
    // Single-factor passwordless OTP is NOT mfa (design §7).
    expect(tokens.claims.mfa).toBe(false);
  });

  it("EARS-7: loginWithSmsOtp happy path verifies with the otpSms check", async () => {
    const { fetchImpl, calls } = otpFetch({
      userId: "otp-user-2",
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "A",
          refresh_token: "R",
          expires_in: 900,
          id_token: jwt({ sub: "otp-user-2", amr: ["otp"] }),
        },
      },
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+15551230000": "otp-user-2" }),
    });
    await client.requestSmsOtp("+15551230000");
    const session = await client.loginWithSmsOtp("+15551230000", "654321");
    expect(session?.sub).toBe("otp-user-2");
    const verify = calls.find((c) => /\/v2\/sessions\/otp-sess-1$/.test(c.url));
    expect(JSON.parse(verify!.body ?? "{}")).toEqual({
      sessionToken: "unchecked-token",
      checks: { otpSms: { code: "654321" } },
    });
    await expect(
      client.exchangeSessionForTokens(session!),
    ).resolves.toMatchObject({ accessToken: "A" });
  });

  it("EARS-7/58: when the number moves to another account after the code was sent, the code is not checked and the challenge is dropped", async () => {
    const holders = { "+15551230000": "otp-user-2" };
    const { fetchImpl, calls } = otpFetch({
      byId: (url, method) =>
        readById(holders["+15551230000"], SMS_USER)(url, method),
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones(holders),
    });
    await expect(client.requestSmsOtp("+15551230000")).resolves.toBe("sent");
    holders["+15551230000"] = "otp-user-3";
    await expect(
      client.loginWithSmsOtp("+15551230000", "654321"),
    ).resolves.toBeNull();
    // Dropped: the number coming back does not revive the code.
    holders["+15551230000"] = "otp-user-2";
    await expect(
      client.loginWithSmsOtp("+15551230000", "654321"),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("EARS-58: when the e-mail stops being confirmed after the code was sent, the SMS code signs nobody in", async () => {
    let isVerified = true;
    const { fetchImpl, calls } = otpFetch({
      byId: (url, method) =>
        readById("otp-user-2", {
          ...SMS_USER,
          email: { email: "doc@ds.test", isVerified },
        })(url, method),
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+15551230000": "otp-user-2" }),
    });
    await expect(client.requestSmsOtp("+15551230000")).resolves.toBe("sent");
    isVerified = false;
    await expect(
      client.loginWithSmsOtp("+15551230000", "654321"),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("EARS-16: login with no prior challenge for the identifier returns null", async () => {
    const { fetchImpl, calls } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    // No requestEmailOtp first → no cached challenge.
    const session = await client.loginWithEmailOtp("doc@ds.test", "123456");
    expect(session).toBeNull();
    // Nothing was even sent (the miss is decided from the cache, no verify hop).
    expect(calls.some((c) => /\/v2\/sessions\/[^/]+$/.test(c.url))).toBe(false);
  });

  it("EARS-16: a wrong/expired code (non-2xx on verify) returns null", async () => {
    const { fetchImpl } = otpFetch({ userId: "otp-user-1", verifyStatus: 403 });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await client.requestEmailOtp("doc@ds.test");
    expect(await client.loginWithEmailOtp("doc@ds.test", "000000")).toBeNull();
  });

  it("EARS-15: a failed verify KEEPS the challenge so the user retries the same delivered code (parity with the fake; Zitadel owns the attempt-limit, no SMS re-burn)", async () => {
    // First verify 403s (wrong/expired code), the retry 200s — the cached
    // challenge must survive the failure so the SAME Zitadel session accepts the
    // correct code WITHOUT a fresh `request*Otp` (which would burn the EARS-14 SMS
    // budget). Mirrors `FakeIdpClient.loginWithEmailOtp`, which leaves the
    // challenge armed on a wrong code and only deletes it on success.
    const { fetchImpl, calls } = otpFetch({
      userId: "otp-user-1",
      verifyStatus: [403, 200],
      verifiedToken: "checked-token-retry",
      token: {
        ok: true,
        status: 200,
        body: {
          access_token: "ACCESS",
          refresh_token: "REFRESH",
          expires_in: 900,
          id_token: jwt({ sub: "otp-user-1", amr: ["otp"] }),
        },
      },
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });

    await client.requestEmailOtp("doc@ds.test");
    // Wrong code → null, but the challenge stays armed (no re-request).
    expect(await client.loginWithEmailOtp("doc@ds.test", "000000")).toBeNull();
    // Exactly one session-create (request) hop ran — the failed verify did NOT
    // force a new `request*Otp` / `POST /v2/sessions`.
    expect(
      calls.filter((c) => c.url.endsWith("/v2/sessions") && c.method === "POST")
        .length,
    ).toBe(1);
    // The retry with the correct code verifies against the SAME session and wins.
    const session = await client.loginWithEmailOtp("doc@ds.test", "123456");
    expect(session).toEqual({
      zitadelSessionId: "otp-sess-1",
      sub: "otp-user-1",
      sessionToken: "checked-token-retry",
    });
    // Both verify hops hit the same cached session id.
    const verifyHops = calls.filter((c) =>
      /\/v2\/sessions\/otp-sess-1$/.test(c.url),
    );
    expect(verifyHops).toHaveLength(2);
    // The retried checked-session token (on the handle) feeds the OIDC exchange.
    const tokens = await client.exchangeSessionForTokens(session!);
    expect(tokens.accessToken).toBe("ACCESS");
  });

  it("EARS-6: a SUCCESSFUL verify consumes the challenge (single-use) — a second correct attempt is null", async () => {
    const { fetchImpl } = otpFetch({ userId: "otp-user-1" });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await client.requestEmailOtp("doc@ds.test");
    // First correct code succeeds and deletes the challenge.
    expect(await client.loginWithEmailOtp("doc@ds.test", "123456")).toEqual({
      zitadelSessionId: "otp-sess-1",
      sub: "otp-user-1",
      sessionToken: "checked-token",
    });
    // The challenge was consumed on success → a second attempt finds nothing.
    expect(await client.loginWithEmailOtp("doc@ds.test", "123456")).toBeNull();
  });

  it("EARS-16: login for an unknown identifier (nothing armed) returns null", async () => {
    const { fetchImpl } = otpFetch({ userId: null });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      mailer: new FakeMailer(),
      fetchImpl,
    });
    await client.requestEmailOtp("nobody@ds.test"); // arms nothing
    expect(
      await client.loginWithEmailOtp("nobody@ds.test", "123456"),
    ).toBeNull();
  });

  it("#410: a challenge armed on instance A is verified on instance B through the SHARED store (scale-out proof)", async () => {
    // The Issue's core AC: request #1 and request #2 are two distinct HTTP
    // requests with no instance affinity — with the challenge in a shared
    // store, the verify hop must succeed on a DIFFERENT ZitadelIdpClient
    // instance than the one that armed it.
    const { fetchImpl, calls } = otpFetch({
      userId: "otp-user-1",
      verifiedToken: "checked-token-b",
    });
    const sharedStore = new InMemoryOtpChallengeStore();
    const instanceA = new ZitadelIdpClient(
      { ...BASE_CONFIG, mailer: new FakeMailer(), fetchImpl },
      sharedStore,
    );
    const instanceB = new ZitadelIdpClient(
      { ...BASE_CONFIG, mailer: new FakeMailer(), fetchImpl },
      sharedStore,
    );

    await instanceA.requestEmailOtp("Doc@ds.test");
    // Instance B never saw the request hop — only the shared store bridges it.
    const session = await instanceB.loginWithEmailOtp("doc@ds.test", "123456");
    expect(session).toEqual({
      zitadelSessionId: "otp-sess-1",
      sub: "otp-user-1",
      sessionToken: "checked-token-b",
    });
    // B verified against the exact Zitadel session A armed (same session id,
    // presenting A's unchecked token).
    const verify = calls.find((c) => /\/v2\/sessions\/otp-sess-1$/.test(c.url));
    expect(JSON.parse(verify!.body ?? "{}")).toEqual({
      sessionToken: "unchecked-token",
      checks: { otpEmail: { code: "123456" } },
    });
    // Consumed on success in the SHARED store: a replay on instance A misses too.
    expect(
      await instanceA.loginWithEmailOtp("doc@ds.test", "123456"),
    ).toBeNull();
  });

  it("#410/EARS-16: a store miss and a Zitadel-rejected code are the SAME generic null — no oracle distinguishing them", async () => {
    const { fetchImpl } = otpFetch({ userId: "otp-user-1", verifyStatus: 403 });
    // Store miss: nothing armed in this (empty) shared store.
    const missClient = new ZitadelIdpClient(
      { ...BASE_CONFIG, mailer: new FakeMailer(), fetchImpl },
      new InMemoryOtpChallengeStore(),
    );
    const missResult = await missClient.loginWithEmailOtp(
      "doc@ds.test",
      "123456",
    );
    // Zitadel reject: challenge armed, verify hop 403s (wrong/expired code).
    const rejectClient = new ZitadelIdpClient(
      { ...BASE_CONFIG, mailer: new FakeMailer(), fetchImpl },
      new InMemoryOtpChallengeStore(),
    );
    await rejectClient.requestEmailOtp("doc@ds.test");
    const rejectResult = await rejectClient.loginWithEmailOtp(
      "doc@ds.test",
      "123456",
    );
    // Both fall through to the identical generic failure value.
    expect(missResult).toBeNull();
    expect(rejectResult).toBeNull();
    expect(missResult).toStrictEqual(rejectResult);
  });
});

/**
 * #157/#203 — `grantProjectRole` migrated to the CURRENT resource API, the v2
 * **AuthorizationService.CreateAuthorization** ("Role Assignment"), which
 * REPLACES the deprecated management-v1 user-grant `POST
 * /management/v1/users/{sub}/grants`. The OIDC token's
 * `urn:zitadel:iam:org:project:roles` claim is asserted only for granted roles,
 * so without this assignment a registered user's token carries empty roles and
 * the `doctor_guest`-requiring guard 403s. The assignment must be idempotent (the
 * account sync and the self-heal re-grant): an ALREADY_EXISTS / 409 is SUCCESS; any
 * other non-2xx is a real failure and throws. Absent `projectId` fails closed.
 *
 * #203 wire deltas (proven live, v4.15 dev-stand):
 *   • URL = the GA connect-RPC path
 *     `POST /zitadel.authorization.v2.AuthorizationService/CreateAuthorization`
 *     (the `/v2/authorizations` REST alias is not served by v4.15.0 — it 404s).
 *   • body = `{ userId, projectId, organizationId, roleKeys }` — the v2 RPC
 *     requires `organizationId` (resolved via orgs/me when not configured), which
 *     the v1 grant inferred from the token.
 */
describe("ZitadelIdpClient grantProjectRole → v2 CreateAuthorization (#157/#203)", () => {
  /** A fetch double answering the orgs/me hop + the CreateAuthorization hop. */
  function grantFetch(result: {
    ok: boolean;
    status: number;
    body?: unknown;
  }): {
    fetchImpl: FetchLike;
    calls: ScriptedCall[];
  } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/management/v1/orgs/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ org: { id: "org-resolved" } }),
        });
      }
      return Promise.resolve({
        ok: result.ok,
        status: result.status,
        json: () => Promise.resolve(result.body ?? {}),
      });
    };
    return { fetchImpl, calls };
  }

  const AUTHZ_URL =
    "http://idp.test:9080/zitadel.authorization.v2.AuthorizationService/CreateAuthorization";

  // Org id configured ⇒ no orgs/me round-trip in these focused assertions.
  const CONFIG = {
    baseUrl: "http://idp.test:9080",
    serviceToken: "svc-token",
    projectId: "proj-1",
    orgId: "org-1",
  };

  it("POSTs the v2 CreateAuthorization RPC with userId + projectId + organizationId + roleKeys on success", async () => {
    const { fetchImpl, calls } = grantFetch({
      ok: true,
      status: 200,
      body: { id: "auth-1" },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(
      client.grantProjectRole("user-1", "doctor_guest"),
    ).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(AUTHZ_URL);
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      userId: "user-1",
      projectId: "proj-1",
      organizationId: "org-1",
      roleKeys: ["doctor_guest"],
    });
  });

  it("resolves the org from orgs/me when IDP_ORG_ID is not configured", async () => {
    const { fetchImpl, calls } = grantFetch({
      ok: true,
      status: 200,
      body: { id: "a" },
    });
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      projectId: "proj-1",
      fetchImpl,
    });
    await expect(
      client.grantProjectRole("user-1", "doctor_guest"),
    ).resolves.toBeUndefined();
    expect(calls.some((c) => c.url.endsWith("/management/v1/orgs/me"))).toBe(
      true,
    );
    const grant = calls.find((c) => c.url === AUTHZ_URL);
    expect(JSON.parse(grant!.body ?? "{}")).toMatchObject({
      organizationId: "org-resolved",
    });
  });

  it("treats an already-existing assignment (409 ALREADY_EXISTS) as success (idempotent)", async () => {
    const { fetchImpl } = grantFetch({
      ok: false,
      status: 409,
      body: {
        code: "already_exists",
        message: "Допуск пользователя уже существует (V3-DKcYh)",
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(
      client.grantProjectRole("user-1", "doctor_guest"),
    ).resolves.toBeUndefined();
  });

  it("throws on any other non-2xx (a real failure surfaces loudly)", async () => {
    const { fetchImpl } = grantFetch({ ok: false, status: 500 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(
      client.grantProjectRole("user-1", "doctor_guest"),
    ).rejects.toThrow(/grant.*HTTP 500/i);
  });

  it("fails closed when projectId is not configured", async () => {
    const { fetchImpl, calls } = grantFetch({ ok: true, status: 200 });
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      orgId: "org-1",
      fetchImpl,
    });
    await expect(
      client.grantProjectRole("user-1", "doctor_guest"),
    ).rejects.toThrow(/project/i);
    // Nothing was sent — the fail-closed gate is before the HTTP hop.
    expect(calls).toHaveLength(0);
  });
});

// 003 EARS-34 (#1131): the real Zitadel adapter's email login-code branch — the
// wire shape behind the FakeIdpClient parity proven in auth.service.spec.ts. A
// verified account arms `otp_email` (EARS-6 unchanged); an existing-unverified
// account rides the `returnCode` /email/resend hop + the BFF mailer, fire-and-
// forget, and arms NO login challenge; an unknown identifier is a silent no-op.
// Every path resolves an EmailLoginOutcome, never throws (enumeration-safe).
describe("ZitadelIdpClient.requestEmailLoginCode wire shape (003 EARS-34, #1131)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };
  const flush = () => new Promise((r) => setImmediate(r));

  it("003 EARS-34: an existing-UNVERIFIED account rides the returnCode /email/resend hop, mails the code, and arms NO otp_email challenge, resolving verification", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: {
                    email: { email: "user@ds.test", isVerified: false },
                  },
                },
              ],
            }),
        });
      }
      if (url.endsWith("/email/resend")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ verificationCode: "LC7Q2M" }),
        });
      }
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...CONFIG, mailer, fetchImpl });

    await expect(client.requestEmailLoginCode("user@ds.test")).resolves.toBe(
      "verification",
    );
    await flush(); // let the fire-and-forget mail settle

    const resend = calls.find((c) => c.url.endsWith("/email/resend"));
    expect(resend, "the /email/resend hop was reached").toBeTruthy();
    expect(JSON.parse(resend!.body ?? "{}")).toEqual({ returnCode: {} });
    // 003 EARS-34: the verification code travels in the SIGN-IN mail, stating
    // its 1-hour lifetime — never the registration verification mail.
    expect(mailer.loginCodeEmails).toEqual([
      { to: "user@ds.test", code: "LC7Q2M", lifetime: "1h" },
    ]);
    expect(mailer.verificationCodeEmails).toEqual([]);
    // No otp_email LOGIN challenge was armed (no session-create hop).
    expect(calls.some((c) => c.url.endsWith("/v2/sessions"))).toBe(false);
  });

  it("003 EARS-34: an existing-VERIFIED account arms the otp_email challenge and sends NO verification mail, resolving challenge", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "user-9",
                  human: { email: { email: "user@ds.test", isVerified: true } },
                },
              ],
            }),
        });
      }
      if (url.endsWith("/otp_email"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      if (url.endsWith("/v2/sessions"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              sessionId: "sess-1",
              sessionToken: "tok-1",
              challenges: { otpEmail: "K7Q2M9" },
            }),
        });
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...CONFIG, mailer, fetchImpl });

    await expect(client.requestEmailLoginCode("user@ds.test")).resolves.toBe(
      "challenge",
    );
    const session = calls.find((c) => c.url.endsWith("/v2/sessions"));
    expect(session, "the otp_email challenge was armed").toBeTruthy();
    expect(JSON.parse(session!.body ?? "{}").challenges).toHaveProperty(
      "otpEmail",
    );
    expect(mailer.verificationCodeEmails).toEqual([]);
    expect(mailer.loginCodeEmails).toEqual([
      { to: "user@ds.test", code: "K7Q2M9", lifetime: "5m" },
    ]);
    expect(calls.some((c) => c.url.endsWith("/email/resend"))).toBe(false);
  });

  it("003 EARS-34/16: an unknown identifier is a silent no-op resolving none (no resend, no challenge, no mail)", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ result: [] }),
        });
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...CONFIG, mailer, fetchImpl });

    await expect(client.requestEmailLoginCode("ghost@ds.test")).resolves.toBe(
      "none",
    );
    expect(calls.some((c) => c.url.endsWith("/email/resend"))).toBe(false);
    expect(calls.some((c) => c.url.endsWith("/v2/sessions"))).toBe(false);
    expect(mailer.verificationCodeEmails).toEqual([]);
  });
});

// 003 EARS-35 (#1131): the real Zitadel adapter's code-less proof-of-mailbox flip
// behind the FakeIdpClient parity. It reads current state (idempotent skip if
// already verified or no email), then — because SetEmail(isVerified) 400s
// `COMMAND-Uch5e "email not changed"` for the current address (proven live) —
// flips via the two #148-proven hops: `/email/resend` (returnCode) → `/email/verify`.
// Fails soft — any hiccup resolves false rather than throwing.
describe("ZitadelIdpClient.markEmailVerified wire shape (003 EARS-35, #1131)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };

  it("003 EARS-35: an unverified account is flipped via /email/resend (returnCode) then /email/verify, resolving true", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users/user-9/email/resend"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ verificationCode: "MV7Q2M" }),
        });
      if (url.endsWith("/v2/users/user-9/email/verify"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      const read = readById("user-9", {
        email: { email: "user@ds.test", isVerified: false },
      })(url, init.method);
      if (read) return Promise.resolve(read);
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.markEmailVerified("user-9")).resolves.toBe(true);
    const resend = calls.find((c) =>
      c.url.endsWith("/v2/users/user-9/email/resend"),
    );
    expect(resend, "the /email/resend hop was reached").toBeTruthy();
    expect(JSON.parse(resend!.body ?? "{}")).toEqual({ returnCode: {} });
    const verify = calls.find((c) =>
      c.url.endsWith("/v2/users/user-9/email/verify"),
    );
    expect(verify, "the /email/verify hop was reached").toBeTruthy();
    expect(JSON.parse(verify!.body ?? "{}")).toEqual({
      verificationCode: "MV7Q2M",
    });
  });

  it("003 EARS-35: an already-verified account is a no-op resolving false (no resend/verify hop)", async () => {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      const read = readById("user-9", {
        email: { email: "user@ds.test", isVerified: true },
      })(url, init.method);
      if (read) return Promise.resolve(read);
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.markEmailVerified("user-9")).resolves.toBe(false);
    expect(calls.some((c) => c.url.includes("/email/"))).toBe(false);
  });

  it("003 EARS-35: an unknown sub is a no-op resolving false", async () => {
    const fetchImpl: FetchLike = (url, init) => {
      const read = readById("user-9", {})(url, init.method);
      if (read) return Promise.resolve(read);
      throw new Error(`unexpected hop: ${url}`);
    };
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(client.markEmailVerified("no-such-sub")).resolves.toBe(false);
  });
});

// 011 EARS-3 (#1208): the real adapter's registered-TOTP-factor read. The
// factor list is served by the management-v1 **search** RPC
// (`POST …/auth_factors/_search`) — the plain `GET …/auth_factors` this
// adapter first shipped is not routed by the deployed Zitadel and answers 404
// for EVERY user, enrolled or not. Combined with a 404→`false` carve-out that
// made a genuinely enrolled admin look factor-less, re-routing them into
// `mfa_pending_enrollment` on every login and (composed with the #1191
// enrollment endpoints — PR #1207 Mode (a) round 3) opening a password-only
// caller a path to REPLACE the victim's factor. So these pin the METHOD + PATH,
// not only the READY-filter semantics, and pin every non-2xx — 404 included —
// as a loud {@link IdpUnavailableError}, never a silent `false`.
describe("ZitadelIdpClient.hasTotpFactor wire shape (011 EARS-3, #1208)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };
  const SEARCH_PATH =
    "http://idp.test:9080/management/v1/users/user-1/auth_factors/_search";

  /** A fetch double recording the single factor-read hop. */
  function factorFetch(res: {
    ok?: boolean;
    status?: number;
    json?: unknown;
  }): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return Promise.resolve({
        ok: res.ok ?? true,
        status: res.status ?? 200,
        json: () => Promise.resolve(res.json ?? {}),
      });
    };
    return { fetchImpl, calls };
  }

  it("011 EARS-3: a READY otp factor resolves true — read via POST …/auth_factors/_search, never the unrouted GET", async () => {
    const { fetchImpl, calls } = factorFetch({
      json: {
        result: [{ otp: {}, state: "AUTH_FACTOR_STATE_READY" }],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe(SEARCH_PATH);
    expect(calls[0]!.headers.authorization).toBe("Bearer svc-token");
  });

  it("011 EARS-3: an empty result resolves false (a genuinely factor-less user)", async () => {
    const { fetchImpl, calls } = factorFetch({ json: { result: [] } });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).resolves.toBe(false);
    expect(calls[0]!.url).toBe(SEARCH_PATH);
  });

  it("011 EARS-3: a provisional (NOT_READY) otp factor resolves false — an unverified enrollment is not a usable second factor", async () => {
    // The canonical wire shape the live `_search` returns, with `state` on the
    // FACTOR (not nested under `otp`) — exactly what #1191's enrollment-start
    // creates before the first code is verified.
    const { fetchImpl } = factorFetch({
      json: {
        result: [{ otp: {}, state: "AUTH_FACTOR_STATE_NOT_READY" }],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).resolves.toBe(false);
  });

  it("011 EARS-3: a NOT_READY state nested under `otp` also resolves false (the defensive shape the filter falls back to)", async () => {
    const { fetchImpl } = factorFetch({
      json: {
        result: [{ otp: { state: "AUTH_FACTOR_STATE_NOT_READY" } }],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).resolves.toBe(false);
  });

  it("011 EARS-3: a non-2xx throws IdpUnavailableError — an IdP fault never reads as 'no factor'", async () => {
    const { fetchImpl } = factorFetch({ ok: false, status: 500 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-3/#1208: a 404 throws IdpUnavailableError — the unrouted-path signal must not be swallowed as 'no factor'", async () => {
    const { fetchImpl } = factorFetch({ ok: false, status: 404 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-3: a transport-level failure throws IdpUnavailableError", async () => {
    const fetchImpl: FetchLike = () =>
      Promise.reject(new Error("ECONNREFUSED"));
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.hasTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });
});

// 011 EARS-13 (#1214 Mode (a)): the real adapter's two factor-removal hops. Every
// e2e suite behind this route runs against `FakeIdpClient` — which verifies codes
// for real — so the ONLY thing that can be wrong in production is the WIRE, and
// only these tests can see it. Both methods are pinned the way `hasTotpFactor`
// is: method + path + body, then each outcome class, with 404 loud rather than
// semantic (#1208 — on this instance an unrouted verb answers 404 exactly like a
// legitimate "not there").
describe("ZitadelIdpClient.checkTotpCode wire shape (011 EARS-13)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };
  const CREATE_PATH = "http://idp.test:9080/v2/sessions";
  const SESSION_PATH = "http://idp.test:9080/v2/sessions/sess-1";

  /**
   * A fetch double for the three hops the check can make: the session create
   * (POST), the factor read-back (GET), and the disposal (DELETE).
   */
  function checkFetch(opts: {
    create?: { ok?: boolean; status?: number; json?: unknown };
    read?: { ok?: boolean; status?: number; json?: unknown };
    createThrows?: boolean;
    readThrows?: boolean;
  }): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (init.method === "POST") {
        if (opts.createThrows) return Promise.reject(new Error("ECONNREFUSED"));
        const c = opts.create ?? {};
        return Promise.resolve({
          ok: c.ok ?? true,
          status: c.status ?? 200,
          json: () =>
            Promise.resolve(
              c.json ?? { sessionId: "sess-1", sessionToken: "tok-1" },
            ),
        });
      }
      if (init.method === "GET") {
        if (opts.readThrows) return Promise.reject(new Error("ECONNREFUSED"));
        const r = opts.read ?? {};
        return Promise.resolve({
          ok: r.ok ?? true,
          status: r.status ?? 200,
          json: () =>
            Promise.resolve(
              r.json ?? {
                session: {
                  factors: {
                    user: { id: "user-1" },
                    totp: { verifiedAt: "2026-08-11T09:00:00Z" },
                  },
                },
              },
            ),
        });
      }
      // The disposal.
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
      });
    };
    return { fetchImpl, calls };
  }

  it("011 EARS-13: a session whose totp factor is verifiedAt resolves true — POST /v2/sessions with a user + totp check pair", async () => {
    const { fetchImpl, calls } = checkFetch({});
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.checkTotpCode("user-1", "123456")).resolves.toBe(true);

    const create = calls[0]!;
    expect(create.method).toBe("POST");
    expect(create.url).toBe(CREATE_PATH);
    expect(create.headers.authorization).toBe("Bearer svc-token");
    // The check pair is the whole protection: a drifted field name here is what
    // would admit any six digits, so the body is pinned exactly.
    expect(JSON.parse(create.body!)).toEqual({
      checks: { user: { userId: "user-1" }, totp: { code: "123456" } },
    });
  });

  it("011 EARS-13: the verdict is read off the SESSION, not the create status — a 2xx create whose factor never verified resolves false", async () => {
    // The regression this suite exists for: `POST /v2/sessions` answers 2xx with
    // `sessionId`/`sessionToken` and does NOT echo `factors` (#145), so a bare
    // `true` on 2xx would admit any code the instance happened to accept-and-
    // ignore — on the route that strips another admin's second factor.
    const { fetchImpl, calls } = checkFetch({
      read: { json: { session: { factors: { user: { id: "user-1" } } } } },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.checkTotpCode("user-1", "123456")).resolves.toBe(false);
    const read = calls[1]!;
    expect(read.method).toBe("GET");
    expect(read.url).toBe(SESSION_PATH);
  });

  it("011 EARS-13: a session checked for a DIFFERENT subject resolves false, however verified its totp factor is", async () => {
    const { fetchImpl } = checkFetch({
      read: {
        json: {
          session: {
            factors: {
              user: { id: "somebody-else" },
              totp: { verifiedAt: "2026-08-11T09:00:00Z" },
            },
          },
        },
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.checkTotpCode("user-1", "123456")).resolves.toBe(false);
  });

  it("011 EARS-13: the proof session is DISPOSED with its own id and token — a possession check must never mint a usable credential", async () => {
    const { fetchImpl, calls } = checkFetch({});
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await client.checkTotpCode("user-1", "123456");

    const dispose = calls.find((c) => c.method === "DELETE");
    expect(dispose, "the proof session must be terminated").toBeDefined();
    expect(dispose!.url).toBe(SESSION_PATH);
    expect(JSON.parse(dispose!.body!)).toEqual({ sessionToken: "tok-1" });
  });

  it("011 EARS-13: the proof session is disposed even when the read-back faults", async () => {
    const { fetchImpl, calls } = checkFetch({
      read: { ok: false, status: 500 },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.checkTotpCode("user-1", "123456"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("011 EARS-13: a refused check (4xx on the create) resolves false — a wrong/expired/replayed code is not a fault", async () => {
    const { fetchImpl, calls } = checkFetch({
      create: { ok: false, status: 400 },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.checkTotpCode("user-1", "123456")).resolves.toBe(false);
    // No session was created, so nothing is read back or disposed.
    expect(calls).toHaveLength(1);
  });

  it("011 EARS-13/#1208: a 404 on the create throws — Zitadel refuses a bad code with 4xx, so 404 means the route moved, not that the code is wrong", async () => {
    const { fetchImpl } = checkFetch({ create: { ok: false, status: 404 } });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.checkTotpCode("user-1", "123456"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("011 EARS-13: a 5xx on the create throws IdpUnavailableError", async () => {
    const { fetchImpl } = checkFetch({ create: { ok: false, status: 503 } });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.checkTotpCode("user-1", "123456"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("011 EARS-13: a 2xx create carrying no session id throws — there is nothing to read a verdict off", async () => {
    const { fetchImpl } = checkFetch({ create: { json: {} } });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.checkTotpCode("user-1", "123456"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("011 EARS-13: a transport failure on either hop throws IdpUnavailableError, never a code verdict", async () => {
    const created = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl: checkFetch({ createThrows: true }).fetchImpl,
    });
    await expect(
      created.checkTotpCode("user-1", "123456"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);

    const read = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl: checkFetch({ readThrows: true }).fetchImpl,
    });
    await expect(read.checkTotpCode("user-1", "123456")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });
});

// 011 EARS-13: the removal, whose contract is PROVEN ABSENCE rather than a status
// — see the method docblock. The 404 case is the one that matters: this is the
// `…/auth_factors` family the deployed Zitadel does not route (#1208), so a
// 404-as-converged carve-out would let the endpoint write `auth.mfa.reset` and
// answer 200 while removing nothing.
describe("ZitadelIdpClient.removeTotpFactor wire shape (011 EARS-13, #1208)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };
  const DELETE_PATH =
    "http://idp.test:9080/management/v1/users/user-1/auth_factors/otp";
  const SEARCH_PATH =
    "http://idp.test:9080/management/v1/users/user-1/auth_factors/_search";

  /** A fetch double for the DELETE plus the `_search` convergence read. */
  function removalFetch(opts: {
    del?: { ok?: boolean; status?: number };
    stillRegistered?: boolean;
    searchFails?: boolean;
    deleteThrows?: boolean;
  }): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (init.method === "DELETE") {
        if (opts.deleteThrows) return Promise.reject(new Error("ECONNREFUSED"));
        const d = opts.del ?? {};
        return Promise.resolve({
          ok: d.ok ?? true,
          status: d.status ?? 200,
          json: () => Promise.resolve({}),
        });
      }
      // The `_search` convergence read.
      if (opts.searchFails) {
        return Promise.resolve({
          ok: false,
          status: 500,
          json: () => Promise.resolve({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            result: opts.stillRegistered
              ? [{ otp: {}, state: "AUTH_FACTOR_STATE_READY" }]
              : [],
          }),
      });
    };
    return { fetchImpl, calls };
  }

  it("011 EARS-13: a 2xx delete resolves only after the _search read confirms the factor is gone", async () => {
    const { fetchImpl, calls } = removalFetch({});
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).resolves.toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.method).toBe("DELETE");
    expect(calls[0]!.url).toBe(DELETE_PATH);
    expect(calls[0]!.headers.authorization).toBe("Bearer svc-token");
    // The confirmation goes through the POST `_search` hop, never the GET the
    // deployed instance does not route.
    expect(calls[1]!.method).toBe("POST");
    expect(calls[1]!.url).toBe(SEARCH_PATH);
  });

  it("011 EARS-13/#1208: a 404 delete does NOT report success on its own — it is confirmed by the _search read", async () => {
    const { fetchImpl, calls } = removalFetch({
      del: { ok: false, status: 404 },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    // Genuinely absent → converged, and the caller still gets its uniform answer.
    await expect(client.removeTotpFactor("user-1")).resolves.toBeUndefined();
    expect(calls[1]!.url).toBe(SEARCH_PATH);
  });

  it("011 EARS-13/#1208: a 404 delete on a user who STILL holds the factor throws — the unrouted-verb case that would otherwise ledger a phantom recovery", async () => {
    const { fetchImpl } = removalFetch({
      del: { ok: false, status: 404 },
      stillRegistered: true,
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13: a 2xx delete that did not actually remove the factor throws — the status is never the answer", async () => {
    const { fetchImpl } = removalFetch({ stillRegistered: true });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13: an unverifiable removal is a fault — a failing _search read throws rather than assuming success", async () => {
    const { fetchImpl } = removalFetch({ searchFails: true });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13: a non-404 error status throws immediately, without a convergence read", async () => {
    const { fetchImpl, calls } = removalFetch({
      del: { ok: false, status: 500 },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
    expect(calls).toHaveLength(1);
  });

  it("011 EARS-13: a transport-level failure throws IdpUnavailableError", async () => {
    const { fetchImpl } = removalFetch({ deleteThrows: true });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.removeTotpFactor("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });
});

// 011 EARS-13 (#1194 Mode (a)): the target-role floor on the LD-2 factor-removal
// route rests entirely on this read, and every e2e behind that route runs against
// `FakeIdpClient` — which answers from an in-memory Map and can never be wrong
// about the WIRE. So only these tests can see the failure that matters here, and
// it is the QUIET one: a 200 whose shape differs (a renamed result key, an absent
// `projectId`) yields `[]`, `requiresMfa([])` is false, and the recovery endpoint
// goes silently dead behind a uniform 401 — an outage wearing a policy refusal's
// clothes. Pinned the way `hasTotpFactor` (#1208) is: method + path + org header
// + body, then each outcome class, with every fault loud rather than semantic.
//
// The shape asserted below was probed live against the v4.15 dev-stand Zitadel
// (#1194): `{ details, result: [{ id, roleKeys, state, userId, orgId, projectId,
// … }] }`, with a multi-role holder returning
// `roleKeys: ["doctor_guest", "platform_admin"]`.
describe("ZitadelIdpClient.getProjectRoles wire shape (011 EARS-13, #1194)", () => {
  const SEARCH_URL = "http://idp.test:9080/management/v1/users/grants/_search";
  const ORGS_ME_URL = "http://idp.test:9080/management/v1/orgs/me";

  /** Org id configured ⇒ no orgs/me round-trip in the focused assertions. */
  const CONFIG = {
    baseUrl: "http://idp.test:9080",
    serviceToken: "svc-token",
    projectId: "proj-1",
    orgId: "org-1",
  };

  /** A fetch double recording the grant-search hop (and any orgs/me hop). */
  function grantsFetch(res: {
    ok?: boolean;
    status?: number;
    json?: unknown;
    throws?: boolean;
    orgsMe?: { ok: boolean; status: number; body?: unknown };
  }): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/management/v1/orgs/me")) {
        const om = res.orgsMe ?? { ok: true, status: 200 };
        return Promise.resolve({
          ok: om.ok,
          status: om.status,
          json: () =>
            Promise.resolve(om.body ?? { org: { id: "org-resolved" } }),
        });
      }
      if (res.throws) return Promise.reject(new Error("ECONNREFUSED"));
      return Promise.resolve({
        ok: res.ok ?? true,
        status: res.status ?? 200,
        json: () => Promise.resolve(res.json ?? {}),
      });
    };
    return { fetchImpl, calls };
  }

  it("011 EARS-13: POSTs users/grants/_search with a userIdQuery and the org header, and returns the grant's roleKeys", async () => {
    const { fetchImpl, calls } = grantsFetch({
      json: {
        details: { totalResult: "1" },
        result: [
          {
            id: "grant-1",
            userId: "user-1",
            orgId: "org-1",
            projectId: "proj-1",
            roleKeys: ["doctor_guest", "platform_admin"],
            state: "USER_GRANT_STATE_ACTIVE",
          },
        ],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).resolves.toEqual([
      "doctor_guest",
      "platform_admin",
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SEARCH_URL);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.headers.authorization).toBe("Bearer svc-token");
    // Symmetric with `grantProjectRole`'s `organizationId`: without it the search
    // falls back to the token's own org, so a deployment with a configured
    // `IDP_ORG_ID` would write the grant to one org and read roles from another.
    expect(calls[0]!.headers["x-zitadel-orgid"]).toBe("org-1");
    expect(JSON.parse(calls[0]!.body ?? "{}")).toEqual({
      queries: [{ userIdQuery: { userId: "user-1" } }],
    });
  });

  it("011 EARS-13: a grant on ANOTHER project is not readable as a role here — the projectId filter is the security claim", async () => {
    // The whole point of the filter: `platform_admin` granted on some other
    // project in the same org must not admit its holder to THIS deployment's
    // factor-removal target check.
    const { fetchImpl } = grantsFetch({
      json: {
        result: [
          { projectId: "other-proj", roleKeys: ["platform_admin", "admin"] },
          { projectId: "proj-1", roleKeys: ["doctor_guest"] },
        ],
      },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).resolves.toEqual([
      "doctor_guest",
    ]);
  });

  it("011 EARS-13: a grant with no roleKeys, and an empty result, both resolve to no roles", async () => {
    const { fetchImpl } = grantsFetch({
      json: { result: [{ projectId: "proj-1" }] },
    });
    await expect(
      new ZitadelIdpClient({ ...CONFIG, fetchImpl }).getProjectRoles("user-1"),
    ).resolves.toEqual([]);

    const empty = grantsFetch({ json: { result: [] } });
    await expect(
      new ZitadelIdpClient({
        ...CONFIG,
        fetchImpl: empty.fetchImpl,
      }).getProjectRoles("user-1"),
    ).resolves.toEqual([]);
  });

  it("011 EARS-13: a 200 with an unrecognised body shape resolves to no roles — which is exactly why the shape above is pinned", async () => {
    // This is the QUIET failure the live probe and these assertions exist to
    // catch: nothing throws, the caller reads "not a platform_admin", and the
    // recovery route answers a uniform 401 forever. A drifted Zitadel projection
    // must fail the wire assertion above rather than reach production here.
    const { fetchImpl } = grantsFetch({
      json: { authorizations: [{ projectId: "proj-1", roleKeys: ["x"] }] },
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).resolves.toEqual([]);
  });

  it("011 EARS-13: a non-2xx throws IdpUnavailableError — an IdP fault never reads as 'holds no role'", async () => {
    const { fetchImpl } = grantsFetch({ ok: false, status: 500 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13/#203: a 404 throws too — on this instance an unrouted management-v1 verb answers 404 exactly like a legitimate 'not there'", async () => {
    const { fetchImpl } = grantsFetch({ ok: false, status: 404 });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13: a transport-level failure throws IdpUnavailableError", async () => {
    const { fetchImpl } = grantsFetch({ throws: true });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(client.getProjectRoles("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("011 EARS-13: an absent project config fails CLOSED, before any IdP call", async () => {
    const { fetchImpl, calls } = grantsFetch({ json: { result: [] } });
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      fetchImpl,
    });

    await expect(client.getProjectRoles("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
    expect(calls).toHaveLength(0);
  });

  it("011 EARS-13: an unconfigured org is resolved via orgs/me, and a failing resolution is loud", async () => {
    const resolved = grantsFetch({ json: { result: [] } });
    const client = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      projectId: "proj-1",
      fetchImpl: resolved.fetchImpl,
    });
    await expect(client.getProjectRoles("user-1")).resolves.toEqual([]);
    expect(resolved.calls[0]!.url).toBe(ORGS_ME_URL);
    expect(resolved.calls[1]!.headers["x-zitadel-orgid"]).toBe("org-resolved");

    const broken = grantsFetch({
      json: { result: [] },
      orgsMe: { ok: false, status: 503 },
    });
    const failing = new ZitadelIdpClient({
      baseUrl: "http://idp.test:9080",
      serviceToken: "svc-token",
      projectId: "proj-1",
      fetchImpl: broken.fetchImpl,
    });
    await expect(failing.getProjectRoles("user-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
    // The grant search is never attempted without a resolved org scope.
    expect(broken.calls).toHaveLength(1);
  });
});

// 003 EARS-41/23: the real adapter's ONE email-code submission. The account
// state decides the check; an unverified address is verified by the code, its
// pre-verification password replaced (registration) or invalidated (login by
// code), and the session established from an otp_email check armed with
// `returnCode` — the code never leaves the adapter (EARS-30).
describe("ZitadelIdpClient.submitEmailCode wire shape (003 EARS-41/23)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };
  const flush = () => new Promise((r) => setImmediate(r));

  function scripted(opts: {
    verified: boolean;
    methods?: string[];
    verifyOk?: boolean;
    /** The first N SetPassword hops answer 503 (a provider fault). */
    passwordFailures?: number;
  }) {
    const calls: ScriptedCall[] = [];
    let passwordFailuresLeft = opts.passwordFailures ?? 0;
    const ok = (body: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
      });
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users"))
        return ok({
          result: [
            {
              userId: "user-9",
              human: {
                email: { email: "user@ds.test", isVerified: opts.verified },
              },
            },
          ],
        });
      if (url.endsWith("/authentication_methods"))
        return ok({ authMethodTypes: opts.methods ?? [] });
      if (url.endsWith("/email/verify"))
        return opts.verifyOk === false
          ? Promise.resolve({
              ok: false,
              status: 400,
              json: () => Promise.resolve({}),
            })
          : ok({});
      if (url.endsWith("/email/resend"))
        return ok({ verificationCode: "LC7Q2M" });
      if (url.endsWith("/password") && passwordFailuresLeft > 0) {
        passwordFailuresLeft -= 1;
        return Promise.resolve({
          ok: false,
          status: 503,
          json: () => Promise.resolve({}),
        });
      }
      if (url.endsWith("/password") || url.endsWith("/otp_email"))
        return ok({});
      if (url.endsWith("/v2/sessions") && init.method === "POST")
        return ok({
          sessionId: "sess-1",
          sessionToken: "tok-1",
          challenges: { otpEmail: "K7Q2MX" },
        });
      if (url.endsWith("/v2/sessions/sess-1") && init.method === "PATCH")
        return ok({ sessionToken: "tok-2" });
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    return { calls, fetchImpl };
  }

  it("003 EARS-41: an unverified address submitted from the registration step is verified, the submitted password replaces the pre-verification one, and the session comes from the code", async () => {
    const { calls, fetchImpl } = scripted({ verified: false });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.submitEmailCode("user@ds.test", "LC7Q2M", beforeFirst, {
        password: "Fresh-Passw0rd!",
      }),
    ).resolves.toEqual({
      sub: "user-9",
      verifiedNow: true,
      session: {
        zitadelSessionId: "sess-1",
        sub: "user-9",
        sessionToken: "tok-2",
      },
    });
    const verify = calls.find((c) => c.url.endsWith("/email/verify"));
    expect(JSON.parse(verify!.body ?? "{}")).toEqual({
      verificationCode: "LC7Q2M",
    });
    const password = calls.find((c) => c.url.endsWith("/password"));
    expect(JSON.parse(password!.body ?? "{}").newPassword.password).toBe(
      "Fresh-Passw0rd!",
    );
    const armed = calls.find(
      (c) => c.url.endsWith("/v2/sessions") && c.method === "POST",
    );
    expect(JSON.parse(armed!.body ?? "{}")).toEqual({
      checks: { user: { userId: "user-9" } },
      challenges: { otpEmail: { returnCode: {} } },
    });
    const checked = calls.find((c) => c.method === "PATCH");
    expect(JSON.parse(checked!.body ?? "{}")).toEqual({
      sessionToken: "tok-1",
      checks: { otpEmail: { code: "K7Q2MX" } },
    });
    // The password is replaced only AFTER the code is accepted.
    expect(calls.indexOf(verify!)).toBeLessThan(calls.indexOf(password!));
    expect(calls.some((c) => c.url.endsWith("/authentication_methods"))).toBe(
      false,
    );
  });

  it("003 EARS-41: an unverified address signed in by code invalidates the pre-verification password with an unrecorded value", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
    );
    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(result?.session).not.toBeNull();
    const password = calls.find((c) => c.url.endsWith("/password"));
    const sent = JSON.parse(password!.body ?? "{}").newPassword;
    expect(sent.changeRequired).toBe(false);
    expect(sent.password.length).toBeGreaterThanOrEqual(40);
  });

  it("003 EARS-41: the sign-in host's warm proof for this very account keeps the pre-verification password", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        keepPasswordOf: "user-9",
      },
    );
    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(result?.session).not.toBeNull();
    expect(calls.filter((c) => c.url.endsWith("/password"))).toHaveLength(0);
  });

  it("003 EARS-41: a warm proof naming another account is the cold step — the pre-verification password is invalidated", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        keepPasswordOf: "user-other",
      },
    );
    expect(result?.session).not.toBeNull();
    const sets = calls.filter((c) => c.url.endsWith("/password"));
    expect(sets).toHaveLength(1);
    expect(
      JSON.parse(sets[0]!.body ?? "{}").newPassword.password.length,
    ).toBeGreaterThanOrEqual(40);
  });

  it("003 EARS-41: a transient SetPassword fault after the code flipped the address is retried, and the submitted password still replaces the pre-verification one", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      passwordFailures: 1,
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        password: "Fresh-Passw0rd!",
      },
    );
    expect(result?.session).not.toBeNull();
    const sets = calls.filter((c) => c.url.endsWith("/password"));
    expect(sets).toHaveLength(2);
    for (const set of sets)
      expect(JSON.parse(set.body ?? "{}").newPassword.password).toBe(
        "Fresh-Passw0rd!",
      );
  });

  it("003 EARS-41: when the submitted password cannot be set after the flip, the pre-verification password is still invalidated with an unrecorded value", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      passwordFailures: 2,
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        password: "Fresh-Passw0rd!",
      },
    );
    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(result?.session).not.toBeNull();
    const sets = calls.filter((c) => c.url.endsWith("/password"));
    expect(sets).toHaveLength(3);
    const last = JSON.parse(sets[2]!.body ?? "{}").newPassword.password;
    expect(last).not.toBe("Fresh-Passw0rd!");
    expect(last.length).toBeGreaterThanOrEqual(40);
  });

  it("003 EARS-41: when no invalidation lands after the flip, no session is issued and an operator-facing error names the account for a forced reset", async () => {
    const error = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
    try {
      const { calls, fetchImpl } = scripted({
        verified: false,
        methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
        passwordFailures: 99,
      });
      const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

      const result = await client.submitEmailCode(
        "user@ds.test",
        "LC7Q2M",
        beforeFirst,
      );
      expect(result).toEqual({
        sub: "user-9",
        verifiedNow: true,
        session: null,
        passwordOwed: true,
      });
      expect(calls.filter((c) => c.url.endsWith("/password"))).toHaveLength(2);
      expect(calls.some((c) => c.url.includes("/v2/sessions"))).toBe(false);
      expect(error).toHaveBeenCalledTimes(1);
      expect(String(error.mock.calls[0]?.[0])).toContain("user-9");
    } finally {
      error.mockRestore();
    }
  });

  it.each([
    ["a password", undefined, ["AUTHENTICATION_METHOD_TYPE_PASSWORD"], 0, 1],
    ["no password", undefined, [], 0, 0],
    ["a submitted password", "Fresh-Passw0rd!", [], 0, 1],
    [
      "one refused attempt",
      undefined,
      ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
      1,
      2,
    ],
  ])(
    "003 EARS-41: replacePassword on an account with %s leaves no earlier password",
    async (_case, submitted, methods, passwordFailures, hops) => {
      const { calls, fetchImpl } = scripted({
        verified: true,
        methods,
        passwordFailures,
      });
      const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
      await expect(client.replacePassword("user-9", submitted)).resolves.toBe(
        "replaced",
      );
      const set = calls.filter((c) => c.url.endsWith("/user-9/password"));
      expect(set).toHaveLength(hops);
      if (submitted) expect(set[0]!.body).toContain(submitted);
    },
  );

  it("003 EARS-41: replacePassword fails when every attempt is refused, and when the credential state cannot be read", async () => {
    const error = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
    try {
      const refused = scripted({ verified: true, passwordFailures: 99 });
      const client = new ZitadelIdpClient({
        ...CONFIG,
        fetchImpl: refused.fetchImpl,
      });
      await expect(client.replacePassword("user-9", "Aa1!typed")).resolves.toBe(
        "failed",
      );
      expect(refused.calls).toHaveLength(4);
      const unread = new ZitadelIdpClient({
        ...CONFIG,
        fetchImpl: () => Promise.reject(new Error("down")),
      });
      await expect(unread.replacePassword("user-9")).resolves.toBe("failed");
      expect(error).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
    }
  });

  it("044 EARS-14: an unverified credential-less (congress) account signed in by code stays credential-less", async () => {
    const { calls, fetchImpl } = scripted({ verified: false, methods: [] });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
    );
    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(calls.some((c) => c.url.endsWith("/password"))).toBe(false);
  });

  it("003 EARS-41: the caller's step before a first confirmation runs before the code is submitted, and its refusal is passed on with the code unused", async () => {
    const { calls, fetchImpl } = scripted({ verified: false, methods: [] });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    const refused = new Error("the row could not be written");
    const step = vi.fn().mockRejectedValue(refused);

    await expect(
      client.submitEmailCode("user@ds.test", "LC7Q2M", step),
    ).rejects.toBe(refused);
    await expect(
      client.completePasswordReset(
        "user@ds.test",
        "LC7Q2M",
        "Fresh-Passw0rd!",
        step,
      ),
    ).rejects.toBe(refused);
    expect(step.mock.calls).toEqual([["user-9"], ["user-9"]]);
    expect(calls.some((c) => c.url.includes("/email/verify"))).toBe(false);
    expect(calls.some((c) => c.url.endsWith("/password"))).toBe(false);
  });

  it("003 EARS-41: an address the IdP holds confirmed needs no step before its code", async () => {
    const { fetchImpl } = scripted({ verified: true, methods: [] });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    const step = vi.fn().mockResolvedValue(undefined);
    await client.submitEmailCode("user@ds.test", "LC7Q2M", step);
    expect(step).not.toHaveBeenCalled();
  });

  it("003 EARS-41: a rejected code changes nothing — no password hop, no session, null", async () => {
    const { calls, fetchImpl } = scripted({
      verified: false,
      methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
      verifyOk: false,
    });
    const client = new ZitadelIdpClient({ ...CONFIG, fetchImpl });

    await expect(
      client.submitEmailCode("user@ds.test", "WRONG1", beforeFirst),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.url.endsWith("/password"))).toBe(false);
    expect(calls.some((c) => c.url.includes("/v2/sessions"))).toBe(false);
  });

  it("003 EARS-23: a re-registration onto a verified account mails the code with the password-unchanged line", async () => {
    const { fetchImpl } = scripted({
      verified: true,
      methods: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"],
    });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...CONFIG, mailer, fetchImpl });

    await expect(
      client.requestEmailLoginCode("user@ds.test", "re-registration"),
    ).resolves.toBe("challenge");
    await flush();
    expect(mailer.reRegistrationCodeEmails).toEqual([
      {
        to: "user@ds.test",
        code: "K7Q2MX",
        lifetime: "5m",
        passwordKept: true,
      },
    ]);
    expect(mailer.loginCodeEmails).toEqual([]);
  });

  it("003 EARS-23: a re-registration onto an unverified account mails the verification code with its 1-hour lifetime", async () => {
    const { calls, fetchImpl } = scripted({ verified: false });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({ ...CONFIG, mailer, fetchImpl });

    await expect(
      client.requestEmailLoginCode("user@ds.test", "re-registration"),
    ).resolves.toBe("verification");
    await flush();
    expect(mailer.reRegistrationCodeEmails).toEqual([
      {
        to: "user@ds.test",
        code: "LC7Q2M",
        lifetime: "1h",
        passwordKept: false,
      },
    ]);
    expect(calls.some((c) => c.url.endsWith("/email/resend"))).toBe(true);
  });
});

describe("003 confirmed phone (#2449) — adapter wire shape", () => {
  function recordingFetch(
    status = 200,
    body: unknown = { sessionId: "s-1", sessionToken: "t-1" },
  ): {
    fetchImpl: FetchLike;
    calls: ScriptedCall[];
  } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return Promise.resolve({
        ok: status < 400,
        status,
        json: () => Promise.resolve(body),
      });
    };
    return { fetchImpl, calls };
  }

  it("EARS-47: setPhone stores the number unverified and has Zitadel send the code — POST /v2/users/{id}/phone {phone, sendCode}", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await client.setPhone("u-1", "+79991234567", "sms");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://idp.test:9080/v2/users/u-1/phone");
    expect(calls[0]!.method).toBe("POST");
    expect(JSON.parse(calls[0]!.body ?? "{}")).toEqual({
      phone: "+79991234567",
      sendCode: {},
    });
  });

  it("EARS-47: a suppressed (synthetic) recipient is set with returnCode — nothing is sent", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await client.setPhone("u-1", "+79991234567", "none");
    expect(JSON.parse(calls[0]!.body ?? "{}")).toEqual({
      phone: "+79991234567",
      returnCode: {},
    });
  });

  it("EARS-47: an IdP refusal of setPhone is an IdpUnavailableError", async () => {
    const { fetchImpl } = recordingFetch(500);
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await expect(
      client.setPhone("u-1", "+79991234567", "sms"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("EARS-51: removePhone drops the user's phone — DELETE /v2/users/{id}/phone", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await client.removePhone("u-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://idp.test:9080/v2/users/u-1/phone");
    expect(calls[0]!.method).toBe("DELETE");
  });

  // Bodies recorded on the dev stand (Zitadel v4.15): a user without a phone
  // answers 400, a user that does not exist 404, both under one error id.
  it.each([
    [400, 9],
    [404, 5],
  ])(
    "EARS-41/51: removePhone answered HTTP %i «phone not found» is a success — the desired state holds",
    async (status, code) => {
      const { fetchImpl } = recordingFetch(status, {
        code,
        message: "Телефон не найден (COMMAND-ieJ2e)",
        details: [
          {
            "@type": "type.googleapis.com/zitadel.v1.ErrorDetail",
            id: "COMMAND-ieJ2e",
            message: "Телефон не найден",
          },
        ],
      });
      const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
      await expect(client.removePhone("u-1")).resolves.toBeUndefined();
    },
  );

  it.each([
    [500, {}],
    [404, {}],
    [400, { code: 9, details: [{ id: "COMMAND-other" }] }],
  ])(
    "EARS-51: any other refusal of removePhone (HTTP %i) is an IdpUnavailableError",
    async (status, body) => {
      const { fetchImpl } = recordingFetch(status, body);
      const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
      await expect(client.removePhone("u-1")).rejects.toBeInstanceOf(
        IdpUnavailableError,
      );
    },
  );

  it("4894: deleteUser deletes the user — DELETE /v2/users/{id}", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await client.deleteUser("u-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://idp.test:9080/v2/users/u-1");
    expect(calls[0]!.method).toBe("DELETE");
  });

  it("4894: a deleteUser the IdP refuses throws — a 404 is no success, a 5xx is unavailable", async () => {
    const notFound = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl: recordingFetch(404).fetchImpl,
    });
    await expect(notFound.deleteUser("u-1")).rejects.toMatchObject({
      constructor: IdpInvalidArgumentError,
      status: 404,
    });
    const down = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl: recordingFetch(500).fetchImpl,
    });
    await expect(down.deleteUser("u-1")).rejects.toBeInstanceOf(
      IdpUnavailableError,
    );
  });

  it("EARS-13: password sign-in checks the email under the normalised identifier the per-user window keys on", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await client.passwordLogin("  Ｕser@DS.test	", "pw");
    const create = calls.find((c) => c.url.endsWith("/v2/sessions"));
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: {
        user: { loginName: "user@ds.test" },
        password: { password: "pw" },
      },
    });
  });

  /** {@link recordingFetch}, with `u-confirmed` read by id as `human`. */
  function phoneAccountFetch(isVerified: { email: boolean; phone: boolean }) {
    const { fetchImpl, calls } = recordingFetch();
    const read = readById("u-confirmed", {
      email: { email: "a@ds.test", isVerified: isVerified.email },
      phone: { phone: "+79991234567", isVerified: isVerified.phone },
    });
    const answering: FetchLike = (url, init) => {
      const answer = read(url, init.method);
      return answer ? Promise.resolve(answer) : fetchImpl(url, init);
    };
    return { fetchImpl: answering, calls };
  }

  it("EARS-58: password sign-in by a confirmed phone checks the confirmed account by id, never by the phone as a login name", async () => {
    const { fetchImpl, calls } = phoneAccountFetch({
      email: true,
      phone: true,
    });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: confirmedPhones({ "+79991234567": "u-confirmed" }),
    });
    await client.passwordLogin("+79991234567", "pw");
    const create = calls.find((c) => c.url.endsWith("/v2/sessions"));
    expect(JSON.parse(create!.body ?? "{}")).toEqual({
      checks: { user: { userId: "u-confirmed" }, password: { password: "pw" } },
    });
  });

  it("EARS-58: password sign-in, SMS sign-in and reset completion by an unconfirmed phone resolve no account and reach no IdP endpoint", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const directory = confirmedPhones({});
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: directory,
    });
    await expect(client.passwordLogin("+79997654321", "pw")).resolves.toEqual({
      outcome: "rejected",
    });
    await client.requestSmsOtp("+79997654321");
    await expect(
      client.loginWithSmsOtp("+79997654321", "123456"),
    ).resolves.toBeNull();
    await expect(
      client.completePasswordReset(
        "+79997654321",
        "123456",
        "Aa1!aaaaaaaa",
        beforeFirst,
      ),
    ).resolves.toBeNull();
    expect(calls).toEqual([]);
    // The password, the request, the code and the reset each ask.
    expect(directory.lookups).toEqual([
      "+79997654321",
      "+79997654321",
      "+79997654321",
      "+79997654321",
    ]);
  });

  it.each([
    {
      at: "the mirror",
      emailVerified: false,
      idp: { email: true, phone: true },
      outcome: "email_unverified",
    },
    {
      at: "the IdP",
      emailVerified: true,
      idp: { email: false, phone: true },
      outcome: "email_unverified",
    },
    {
      at: "the mirror only, the IdP holding the phone unconfirmed",
      emailVerified: true,
      idp: { email: true, phone: false },
      outcome: "unconfirmed",
    },
  ])(
    "EARS-58: a phone whose account is not confirmed at $at signs nobody in — no password, SMS code or reset reaches the IdP",
    async ({ emailVerified, idp, outcome }) => {
      const phone = "+79991234567";
      const { fetchImpl, calls } = phoneAccountFetch(idp);
      const client = new ZitadelIdpClient({
        ...BASE_CONFIG,
        fetchImpl,
        confirmedPhones: {
          accountFor: () =>
            Promise.resolve({ sub: "u-confirmed", emailVerified }),
        },
      });
      await expect(client.passwordLogin(phone, "pw")).resolves.toEqual({
        outcome: "rejected",
      });
      await expect(client.requestSmsOtp(phone)).resolves.toBe(outcome);
      await expect(client.loginWithSmsOtp(phone, "123456")).resolves.toBeNull();
      await expect(client.requestSmsPasswordReset(phone)).resolves.toBe(
        outcome,
      );
      await expect(
        client.completePasswordReset(
          phone,
          "123456",
          "Aa1!aaaaaaaa",
          beforeFirst,
        ),
      ).resolves.toBeNull();
      expect(calls).toEqual([]);
    },
  );

  it("EARS-58: with no confirmed-phone directory wired, a phone identifier resolves no account (fail closed)", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = new ZitadelIdpClient({ ...BASE_CONFIG, fetchImpl });
    await expect(client.passwordLogin("+79991234567", "pw")).resolves.toEqual({
      outcome: "rejected",
    });
    await client.requestSmsOtp("+79991234567");
    expect(calls).toEqual([]);
  });
});

describe("ZitadelIdpClient — reset code by SMS (003 EARS-53/56)", () => {
  const PHONE = "+79991234567";

  /** The IdP holds `idpPhone` on `u-1`; the reset send answers `resetStatus`. */
  function idpFetch(
    idpPhone: { phone?: string; isVerified?: boolean } | undefined,
    resetStatus = 200,
    emailVerified = true,
  ): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      const read = readById("u-1", {
        email: { email: "a@ds.test", isVerified: emailVerified },
        ...(idpPhone ? { phone: idpPhone } : {}),
      })(url, init.method);
      if (read) return Promise.resolve(read);
      return Promise.resolve({
        ok: resetStatus < 400,
        status: resetStatus,
        json: () => Promise.resolve({}),
      });
    };
    return { fetchImpl, calls };
  }

  it("EARS-53: a confirmed phone the IdP holds verified gets the reset code by SMS — sendLink NOTIFICATION_TYPE_SMS, no returnCode", async () => {
    const { fetchImpl, calls } = idpFetch({ phone: PHONE, isVerified: true });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: confirmedPhones({ [PHONE]: "u-1" }),
    });

    await expect(client.requestSmsPasswordReset(PHONE)).resolves.toBe("sent");

    const reset = calls.find((c) => c.url.endsWith("/password_reset"));
    expect(reset?.url).toBe("http://idp.test:9080/v2/users/u-1/password_reset");
    expect(JSON.parse(reset!.body ?? "{}")).toEqual({
      sendLink: { notificationType: "NOTIFICATION_TYPE_SMS" },
    });
  });

  it("EARS-53: a mirror-confirmed phone the IdP no longer holds verified, or holds a different number, is not texted", async () => {
    for (const idpPhone of [
      { phone: PHONE, isVerified: false },
      { phone: "+79990000000", isVerified: true },
      undefined,
    ]) {
      const { fetchImpl, calls } = idpFetch(idpPhone);
      const client = new ZitadelIdpClient({
        ...BASE_CONFIG,
        fetchImpl,
        confirmedPhones: confirmedPhones({ [PHONE]: "u-1" }),
      });
      await expect(client.requestSmsPasswordReset(PHONE)).resolves.toBe(
        "unconfirmed",
      );
      expect(calls.some((c) => c.url.endsWith("/password_reset"))).toBe(false);
    }
  });

  it("EARS-53/35: a verified phone on an account whose email the IdP holds unverified is not texted and is reported email_unverified", async () => {
    const { fetchImpl, calls } = idpFetch(
      { phone: PHONE, isVerified: true },
      200,
      false,
    );
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: confirmedPhones({ [PHONE]: "u-1" }),
    });
    await expect(client.requestSmsPasswordReset(PHONE)).resolves.toBe(
      "email_unverified",
    );
    expect(calls.some((c) => c.url.endsWith("/password_reset"))).toBe(false);
  });

  it("EARS-53/58: a phone no account holds confirmed reaches no IdP endpoint and is reported unconfirmed", async () => {
    const { fetchImpl, calls } = idpFetch({ phone: PHONE, isVerified: true });
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: confirmedPhones({}),
    });
    await expect(client.requestSmsPasswordReset(PHONE)).resolves.toBe(
      "unconfirmed",
    );
    await expect(client.requestSmsOtp(PHONE)).resolves.toBe("unconfirmed");
    expect(calls).toEqual([]);
  });

  it("EARS-53/16: an IdP refusal of the send is a failure, never a throw", async () => {
    const { fetchImpl } = idpFetch({ phone: PHONE, isVerified: true }, 500);
    const client = new ZitadelIdpClient({
      ...BASE_CONFIG,
      fetchImpl,
      confirmedPhones: confirmedPhones({ [PHONE]: "u-1" }),
    });
    await expect(client.requestSmsPasswordReset(PHONE)).resolves.toBe("failed");
  });
});

describe("ZitadelIdpClient 047 staff-access calls wire shape (V-8)", () => {
  const BASE = "http://idp.test:9080";
  const CONFIG = {
    baseUrl: BASE,
    serviceToken: "svc-token",
    projectId: "proj-1",
    orgId: "org-1",
  };

  /** A fetch double answering by URL suffix and recording every hop. */
  function routedFetch(
    routes: Record<
      string,
      { ok?: boolean; status?: number; json?: unknown; throws?: boolean }
    >,
  ): { fetchImpl: FetchLike; calls: ScriptedCall[] } {
    const calls: ScriptedCall[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      const key = Object.keys(routes).find((k) => url.endsWith(k));
      const route = key ? routes[key]! : { ok: false, status: 404 };
      if (route.throws) return Promise.reject(new Error("ECONNREFUSED"));
      return Promise.resolve({
        ok: route.ok ?? true,
        status: route.status ?? 200,
        json: () => Promise.resolve(route.json ?? {}),
      });
    };
    return { fetchImpl, calls };
  }

  function client(fetchImpl: FetchLike): ZitadelIdpClient {
    return new ZitadelIdpClient({ ...CONFIG, fetchImpl });
  }

  it("047 EARS-4: getProjectGrant returns this project's grant id and role keys from the user-grant search", async () => {
    const { fetchImpl, calls } = routedFetch({
      "/management/v1/users/grants/_search": {
        json: {
          result: [
            { id: "g-other", projectId: "other", roleKeys: ["platform_admin"] },
            {
              id: "g-1",
              userId: "u-1",
              projectId: "proj-1",
              roleKeys: ["doctor_guest"],
            },
          ],
        },
      },
    });
    await expect(client(fetchImpl).getProjectGrant("u-1")).resolves.toEqual({
      grantId: "g-1",
      roleKeys: ["doctor_guest"],
    });
    expect(calls[0]!.headers["x-zitadel-orgid"]).toBe("org-1");
    expect(JSON.parse(calls[0]!.body ?? "{}")).toEqual({
      queries: [{ userIdQuery: { userId: "u-1" } }],
    });
  });

  it("047 EARS-4: getProjectGrant answers null with no grant and fails loud on a grant without an id", async () => {
    const none = routedFetch({
      "/management/v1/users/grants/_search": { json: { result: [] } },
    });
    await expect(
      client(none.fetchImpl).getProjectGrant("u-1"),
    ).resolves.toBeNull();
    const noId = routedFetch({
      "/management/v1/users/grants/_search": {
        json: { result: [{ projectId: "proj-1", roleKeys: ["doctor_guest"] }] },
      },
    });
    await expect(
      client(noId.fetchImpl).getProjectGrant("u-1"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-4: updateProjectGrantRoles PUTs the full role-key set to the grant, org-scoped, and fails loud on a non-2xx", async () => {
    const { fetchImpl, calls } = routedFetch({
      "/management/v1/users/u-1/grants/g-1": {},
    });
    await client(fetchImpl).updateProjectGrantRoles("u-1", "g-1", [
      "doctor_guest",
      "event-registrar",
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${BASE}/management/v1/users/u-1/grants/g-1`);
    expect(calls[0]!.method).toBe("PUT");
    expect(calls[0]!.headers["x-zitadel-orgid"]).toBe("org-1");
    expect(JSON.parse(calls[0]!.body ?? "{}")).toEqual({
      roleKeys: ["doctor_guest", "event-registrar"],
    });

    const refused = routedFetch({
      "/management/v1/users/u-1/grants/g-1": { ok: false, status: 409 },
    });
    await expect(
      client(refused.fetchImpl).updateProjectGrantRoles("u-1", "g-1", [
        "doctor_guest",
      ]),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-7: removeProjectGrant DELETEs the user grant, org-scoped; a 404 counts as removed, another non-2xx fails loud", async () => {
    const { fetchImpl, calls } = routedFetch({
      "/management/v1/users/u-1/grants/g-1": {},
    });
    await client(fetchImpl).removeProjectGrant("u-1", "g-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${BASE}/management/v1/users/u-1/grants/g-1`);
    expect(calls[0]!.method).toBe("DELETE");
    expect(calls[0]!.headers["x-zitadel-orgid"]).toBe("org-1");

    const gone = routedFetch({
      "/management/v1/users/u-1/grants/g-1": { ok: false, status: 404 },
    });
    await expect(
      client(gone.fetchImpl).removeProjectGrant("u-1", "g-1"),
    ).resolves.toBeUndefined();

    const down = routedFetch({
      "/management/v1/users/u-1/grants/g-1": { ok: false, status: 503 },
    });
    await expect(
      client(down.fetchImpl).removeProjectGrant("u-1", "g-1"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-2: listProjectGrantsWithRoles searches once per role key by project and role, merging hits by grant id", async () => {
    const { fetchImpl, calls } = routedFetch({
      "/management/v1/users/grants/_search": {
        json: {
          result: [
            {
              id: "g-1",
              userId: "u-1",
              projectId: "proj-1",
              roleKeys: ["doctor_guest", "platform_admin", "event-registrar"],
              email: "a@ds.test",
              displayName: "Иванова Анна",
            },
          ],
        },
      },
    });
    await expect(
      client(fetchImpl).listProjectGrantsWithRoles([
        "platform_admin",
        "event-registrar",
      ]),
    ).resolves.toEqual([
      {
        grantId: "g-1",
        sub: "u-1",
        roleKeys: ["doctor_guest", "platform_admin", "event-registrar"],
        email: "a@ds.test",
        displayName: "Иванова Анна",
      },
    ]);
    expect(calls).toHaveLength(2);
    const bodies = calls.map(
      (c) =>
        JSON.parse(c.body ?? "{}") as {
          query: { limit: number };
          queries: Record<string, { roleKey?: string }>[];
        },
    );
    expect(bodies[0]!.queries).toEqual([
      { projectIdQuery: { projectId: "proj-1" } },
      {
        roleKeyQuery: {
          roleKey: "platform_admin",
          method: "TEXT_QUERY_METHOD_EQUALS",
        },
      },
    ]);
    expect(bodies[1]!.queries[1]!["roleKeyQuery"]!.roleKey).toBe(
      "event-registrar",
    );
    expect(bodies[0]!.query.limit).toBeGreaterThan(0);
  });

  it("047 EARS-2: listProjectGrantsWithRoles reads every page of a role's grants, not only the first", async () => {
    const bodies: { query: { limit: number; offset?: number } }[] = [];
    const fetchImpl: FetchLike = (_url, init) => {
      const body = JSON.parse(init.body ?? "{}") as {
        query: { limit: number; offset?: number };
      };
      bodies.push(body);
      const offset = Number(body.query.offset ?? 0);
      // A full first page, then one more grant: a role held by limit + 1 people.
      const size = offset === 0 ? body.query.limit : 1;
      const result = Array.from({ length: size }, (_, i) => ({
        id: `g-${offset + i}`,
        userId: `u-${offset + i}`,
        projectId: "proj-1",
        roleKeys: ["platform_admin"],
      }));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ result }),
      });
    };
    const holders = await client(fetchImpl).listProjectGrantsWithRoles([
      "platform_admin",
    ]);
    const limit = bodies[0]!.query.limit;
    expect(holders).toHaveLength(limit + 1);
    expect(holders.at(-1)!.sub).toBe(`u-${limit}`);
    expect(bodies).toHaveLength(2);
    expect(Number(bodies[1]!.query.offset)).toBe(limit);
  });

  it("047 EARS-4: findUserByEmail returns the subject, null for nobody, and fails loud on a fault, never nobody on an outage", async () => {
    const found = routedFetch({
      "/v2/users": { json: { result: [{ userId: "u-7" }] } },
    });
    await expect(
      client(found.fetchImpl).findUserByEmail("staff@ds.test"),
    ).resolves.toBe("u-7");
    expect(found.calls[0]!.method).toBe("POST");
    expect(found.calls[0]!.url).toBe(`${BASE}/v2/users`);
    expect(found.calls[0]!.body).toContain("staff@ds.test");

    const nobody = routedFetch({ "/v2/users": { json: { result: [] } } });
    await expect(
      client(nobody.fetchImpl).findUserByEmail("staff@ds.test"),
    ).resolves.toBeNull();

    const down = routedFetch({ "/v2/users": { ok: false, status: 503 } });
    await expect(
      client(down.fetchImpl).findUserByEmail("staff@ds.test"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
    const unreachable = routedFetch({ "/v2/users": { throws: true } });
    await expect(
      client(unreachable.fetchImpl).findUserByEmail("staff@ds.test"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-3: findUserByEmail refuses an email that more than one account holds instead of picking the first", async () => {
    const two = routedFetch({
      "/v2/users": {
        json: { result: [{ userId: "u-7" }, { userId: "u-8" }] },
      },
    });
    await expect(
      client(two.fetchImpl).findUserByEmail("staff@ds.test"),
    ).rejects.toBeInstanceOf(IdpAmbiguousEmailError);
    // The same account listed twice is still one account.
    const repeated = routedFetch({
      "/v2/users": {
        json: { result: [{ userId: "u-7" }, { userId: "u-7" }] },
      },
    });
    await expect(
      client(repeated.fetchImpl).findUserByEmail("staff@ds.test"),
    ).resolves.toBe("u-7");
  });

  it("047 EARS-6: userHasPassword reads the authentication methods and fails loud when it cannot", async () => {
    const held = routedFetch({
      "/v2/users/u-1/authentication_methods": {
        json: { authMethodTypes: ["AUTHENTICATION_METHOD_TYPE_PASSWORD"] },
      },
    });
    await expect(client(held.fetchImpl).userHasPassword("u-1")).resolves.toBe(
      true,
    );
    const down = routedFetch({
      "/v2/users/u-1/authentication_methods": { ok: false, status: 500 },
    });
    await expect(
      client(down.fetchImpl).userHasPassword("u-1"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-6: setUserPassword fails loud on a refused set", async () => {
    const refused = routedFetch({
      "/v2/users/u-1/password": { ok: false, status: 400 },
    });
    await expect(
      client(refused.fetchImpl).setUserPassword("u-1", "Aa1!aaaaaaaaaaaa"),
    ).rejects.toBeInstanceOf(IdpUnavailableError);
  });

  it("047 EARS-5: a passwordless create with emailVerified sends the address verified, no returnCode, and the full-name displayName", async () => {
    const { fetchImpl, calls } = routedFetch({
      "/v2/users/new": { status: 201, json: { id: "u-new" } },
    });
    await client(fetchImpl).createUser({
      email: "staff@ds.test",
      credential: "none",
      profile: {
        familyName: "Иванова",
        givenName: "Анна Сергеевна",
        displayName: "Иванова Анна Сергеевна",
      },
      emailVerified: true,
    });
    const create = calls.find((c) => c.url.endsWith("/v2/users/new"))!;
    const body = JSON.parse(create.body ?? "{}") as {
      human: { email: unknown; password?: unknown; profile: unknown };
    };
    expect(body.human.email).toEqual({
      email: "staff@ds.test",
      isVerified: true,
    });
    expect(body.human.password).toBeUndefined();
    expect(body.human.profile).toEqual({
      familyName: "Иванова",
      givenName: "Анна Сергеевна",
      displayName: "Иванова Анна Сергеевна",
    });
  });
});

// 003 EARS-41 (#3525): a code entered right after sign-up must verify. The
// User v2 search reads an asynchronously updated projection that may not yet
// hold a just-created user; the subject therefore comes from the `users`
// mirror (written before the code is mailed) and is re-read from the IdP by id.
describe("ZitadelIdpClient email-code subject resolution off the mirror (003 EARS-41, #3525)", () => {
  const CONFIG = { baseUrl: "http://idp.test:9080", serviceToken: "svc-token" };

  function freshUser(opts: {
    /** The address `GET /v2/users/{id}` reports for the subject. */
    idpEmail?: string;
    /** Whether the search projection already holds the user. */
    searchable?: boolean;
  }) {
    const calls: ScriptedCall[] = [];
    const ok = (body: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
      });
    const human = (email: string) => ({
      email: { email, isVerified: false },
    });
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      if (url.endsWith("/v2/users") && init.method === "POST")
        return ok({
          result: opts.searchable
            ? [{ userId: "user-9", human: human("user@ds.test") }]
            : [],
        });
      if (url.endsWith("/v2/users/user-9") && init.method === "GET")
        return ok({
          user: {
            userId: "user-9",
            state: "USER_STATE_ACTIVE",
            human: human(opts.idpEmail ?? "User@ds.test"),
          },
        });
      if (url.endsWith("/email/verify")) return ok({});
      if (url.endsWith("/email/resend"))
        return ok({ verificationCode: "LC7Q2M" });
      if (url.endsWith("/password") || url.endsWith("/otp_email"))
        return ok({});
      if (url.endsWith("/v2/sessions") && init.method === "POST")
        return ok({
          sessionId: "sess-1",
          sessionToken: "tok-1",
          challenges: { otpEmail: "K7Q2MX" },
        });
      if (url.endsWith("/v2/sessions/sess-1") && init.method === "PATCH")
        return ok({ sessionToken: "tok-2" });
      throw new Error(`unexpected hop: ${init.method} ${url}`);
    };
    return { calls, fetchImpl };
  }

  const mirror = (sub: string | null) => ({
    subjectFor: vi.fn(() => Promise.resolve(sub)),
  });

  it("003 EARS-41: a correct code entered before the search projection holds the just-created user verifies through the mirror subject", async () => {
    const { calls, fetchImpl } = freshUser({ searchable: false });
    const registeredEmails = mirror("user-9");
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl,
      registeredEmails,
    });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        password: "Fresh-Passw0rd!",
      },
    );

    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(result?.session).not.toBeNull();
    expect(registeredEmails.subjectFor).toHaveBeenCalledWith("user@ds.test");
    expect(
      calls.some((c) => c.url.endsWith("/v2/users") && c.method === "POST"),
    ).toBe(false);
    const verify = calls.find((c) => c.url.endsWith("/email/verify"));
    expect(verify?.url).toBe(
      "http://idp.test:9080/v2/users/user-9/email/verify",
    );
  });

  it("003 EARS-25: a resend clicked before the search projection holds the just-created user still re-issues the code", async () => {
    const { calls, fetchImpl } = freshUser({ searchable: false });
    const mailer = new FakeMailer();
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl,
      mailer,
      registeredEmails: mirror("user-9"),
    });

    await expect(client.resendEmailVerification("user@ds.test")).resolves.toBe(
      true,
    );
    expect(
      calls.some((c) => c.url.endsWith("/v2/users/user-9/email/resend")),
    ).toBe(true);
  });

  it("003 EARS-41: a mirror miss falls back to the IdP search (an account created outside registration)", async () => {
    const { calls, fetchImpl } = freshUser({ searchable: true });
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl,
      registeredEmails: mirror(null),
    });

    const result = await client.submitEmailCode(
      "user@ds.test",
      "LC7Q2M",
      beforeFirst,
      {
        password: "Fresh-Passw0rd!",
      },
    );

    expect(result).toMatchObject({ sub: "user-9", verifiedNow: true });
    expect(calls.some((c) => c.method === "GET")).toBe(false);
  });

  it("003 EARS-16: a mirror subject whose IdP address is another one is not trusted, and an absent search hit stays the generic null", async () => {
    const { calls, fetchImpl } = freshUser({
      searchable: false,
      idpEmail: "someone-else@ds.test",
    });
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl,
      registeredEmails: mirror("user-9"),
    });

    await expect(
      client.submitEmailCode("user@ds.test", "LC7Q2M", beforeFirst),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.url.endsWith("/email/verify"))).toBe(false);
  });

  it("003 EARS-16: a failing mirror lookup falls back to the IdP search and never throws", async () => {
    const { fetchImpl } = freshUser({ searchable: true });
    const client = new ZitadelIdpClient({
      ...CONFIG,
      fetchImpl,
      registeredEmails: {
        subjectFor: () => Promise.reject(new Error("db down")),
      },
    });

    await expect(
      client.submitEmailCode("user@ds.test", "LC7Q2M", beforeFirst, {
        password: "Fresh-Passw0rd!",
      }),
    ).resolves.toMatchObject({ sub: "user-9", verifiedNow: true });
  });
});
