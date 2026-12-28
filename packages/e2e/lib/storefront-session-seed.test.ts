import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  authRequestOf,
  callbackParams,
  confirmAccountEmail,
  seedStorefrontSession,
  setCookiePairs,
} from "./storefront-session-seed.js";

describe("storefront session seed — the pure hops", () => {
  it("reads name=value of every set-cookie header, attributes dropped", () => {
    const pairs = setCookiePairs([
      { name: "content-type", value: "application/json" },
      {
        name: "Set-Cookie",
        value: "__Host-ds_login_form=abc; Path=/; HttpOnly; Secure",
      },
      { name: "set-cookie", value: "__Host-ds_session=s=1; Path=/\nother=2" },
    ]);
    expect([...pairs]).toEqual([
      ["__Host-ds_login_form", "abc"],
      ["__Host-ds_session", "s=1"],
      ["other", "2"],
    ]);
  });

  it("takes the auth request from the IdP's sign-in host Location", () => {
    expect(
      authRequestOf("http://localhost:3005/login?authRequest=V2_123"),
    ).toBe("V2_123");
  });

  it("refuses an authorize answer that names no auth request", () => {
    expect(() => authRequestOf(undefined)).toThrow(
      /no sign-in host auth request/,
    );
    expect(() =>
      authRequestOf("http://localhost:3001/auth/callback?error=x"),
    ).toThrow(/no sign-in host auth request/);
  });

  it("takes code and state from the storefront callback URL, or refuses", () => {
    expect(
      callbackParams("http://localhost:3001/auth/callback?code=c1&state=s1"),
    ).toEqual({ code: "c1", state: "s1" });
    expect(() =>
      callbackParams("http://localhost:3001/auth/callback?error=access_denied"),
    ).toThrow(/no callback code\/state/);
  });
});

/**
 * One server for the IdP and the API, answering as they do: the password step
 * opens a session only once the code step confirmed the address (003 EARS-5).
 */
describe("storefront session seed — a registered account", () => {
  const account = { email: "doc@ds.test", password: "Aa1!long-enough" };
  const fingerprint = { userAgent: "ua", acceptLanguage: "ru-RU" };
  let server: Server | undefined;

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise((done) => server?.close(done) ?? done(undefined));
    server = undefined;
  });

  async function boot(refusedCodes: number) {
    const seen: { path: string; body: Record<string, unknown> }[] = [];
    let issued = 0;
    let confirmed = false;
    let reads = 0;
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const path = new URL(req.url!, "http://x").pathname;
        const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
        seen.push({ path, body });
        const answer = (
          status: number,
          json: unknown,
          headers: Record<string, string> = {},
        ) => {
          res.writeHead(status, {
            "content-type": "application/json",
            ...headers,
          });
          res.end(JSON.stringify(json));
        };
        const callback = {
          status: "redirect",
          url: "http://localhost:3001/auth/callback?code=c1&state=s1",
        };
        switch (path) {
          case "/management/v1/users/_search":
            return answer(200, { result: [{ id: "sub-1" }] });
          case "/v2/users/sub-1/email/resend":
            return answer(200, { verificationCode: `code-${++issued}` });
          case "/v2/users/sub-1":
            // The read lags the write by one answer.
            return answer(200, {
              user: {
                human: { email: { isVerified: confirmed && ++reads > 1 } },
              },
            });
          case "/v1/internal/oidc/transaction":
            return answer(200, {
              txId: "tx",
              authorizeUrl: `${process.env.IDP_ISSUER}/authorize`,
            });
          case "/authorize":
            return answer(
              302,
              {},
              { location: "http://h/login?authRequest=A" },
            );
          case "/v1/sign-in-host/entry":
            return answer(
              200,
              { action: "render", csrf: "csrf" },
              { "set-cookie": "form=f1; Path=/" },
            );
          case "/v1/sign-in-host/verify":
            if (issued <= refusedCodes) return answer(400, {});
            confirmed = true;
            return answer(200, callback);
          case "/v1/sign-in-host/login":
            return answer(200, confirmed ? callback : { status: "otp_sent" });
          case "/v1/internal/oidc/redeem":
            return answer(
              200,
              {},
              { "set-cookie": "__Host-ds_session=s1; Path=/" },
            );
        }
        return answer(404, {});
      });
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.stubEnv("IDP_ISSUER", url);
    vi.stubEnv("IDP_SERVICE_TOKEN", "t");
    vi.stubEnv("INTERNAL_API_URL", url);
    vi.stubEnv("INTERNAL_API_TOKEN", "t");
    vi.stubEnv("IDP_SIGN_IN_BASE_URI", "http://localhost:3005/");
    return {
      seen,
      reads: () => reads,
      verifies: () =>
        seen.filter(({ path }) => path === "/v1/sign-in-host/verify"),
    };
  }

  it("names the code step a password sign-in stops at while the e-mail is unconfirmed", async () => {
    await boot(0);
    await expect(
      seedStorefrontSession({ ...account, fingerprint }),
    ).rejects.toThrow(/password step.*otp_sent/);
  });

  it("confirms the e-mail through the code step, after which the password mints the session", async () => {
    const stand = await boot(0);
    await confirmAccountEmail(account);
    expect(stand.verifies().map(({ body }) => body)).toEqual([
      {
        email: account.email,
        code: "code-1",
        registration: { password: account.password, consent: [] },
        authRequest: "A",
        csrf: "csrf",
      },
    ]);
    expect(stand.reads(), "waits out the lagging IdP read").toBe(2);
    await expect(
      seedStorefrontSession({ ...account, fingerprint }),
    ).resolves.toEqual({ name: "__Host-ds_session", value: "s1" });
  });

  it("asks for another code when one is refused, and gives up after three", async () => {
    const stand = await boot(1);
    await confirmAccountEmail(account);
    expect(stand.verifies().map(({ body }) => body.code)).toEqual([
      "code-1",
      "code-2",
    ]);
    await new Promise((done) => server!.close(done));

    const refusing = await boot(9);
    await expect(confirmAccountEmail(account)).rejects.toThrow(
      /code step: HTTP 400/,
    );
    expect(refusing.verifies()).toHaveLength(3);
  });
});
