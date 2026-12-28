import {
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

import { resolveSub } from "../admin/admin-session.js";
import {
  AUTH_REQUEST_PARAM,
  SIGN_IN_HOST_API_ROOT,
  signInHostApiPath,
} from "./sign-in-host-api.js";

/**
 * A storefront session for a tier that runs NO storefront and NO sign-in host
 * app (the admin tier, #3565): the very steps a storefront server and the
 * sign-in host take in production (ADR-0015 §4, 003 EARS-60/61/62/64), sent
 * from a Playwright `APIRequestContext` against the stand's real IdP and API:
 *
 * 1. the storefront entry's transaction — `POST /v1/internal/oidc/transaction`
 *    on the internal credential (`INTERNAL_API_URL` / `INTERNAL_API_TOKEN`,
 *    the storefront servers' own env names);
 * 2. the IdP's authorize hop, never followed: its `Location` is the sign-in
 *    host form and names the auth request;
 * 3. the host form's entry `GET /v1/sign-in-host/entry` (form state + CSRF);
 * 4. the host password step `POST /v1/sign-in-host/login` as a same-origin
 *    form post of the host origin (`IDP_SIGN_IN_BASE_URI`), which finalises
 *    the auth request and answers the storefront callback URL;
 * 5. the storefront callback's redeem `POST /v1/internal/oidc/redeem` with
 *    the callback's `code` and `state`, which mints the session cookie.
 *
 * The session is bound to the fingerprint of the requests that minted it, so
 * the caller passes the `user-agent` / `accept-language` the browser that will
 * carry the cookie sends. Browser tiers with a storefront use
 * `signInPageThroughHost` (`./host-sign-in.ts`) instead.
 *
 * The password step opens a session only on an account whose e-mail is confirmed
 * (003 EARS-5): a caller that registered the account first confirms it with
 * {@link confirmAccountEmail}.
 */

export interface StorefrontSessionSeedInput {
  readonly email: string;
  readonly password: string;
  /** The headers of the browser that will carry the cookie (the session fingerprint). */
  readonly fingerprint: {
    readonly userAgent: string;
    readonly acceptLanguage: string;
  };
  /** The storefront client the session belongs to; the Academy by default. */
  readonly client?: "academy" | "doctor";
}

export interface StorefrontSessionCookie {
  readonly name: string;
  readonly value: string;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`storefront session seed requires ${name}`);
  return value;
}

/** `name=value` of every `set-cookie` header of `response`, attributes dropped. */
export function setCookiePairs(
  headers: readonly { name: string; value: string }[],
): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const { name, value } of headers) {
    if (name.toLowerCase() !== "set-cookie") continue;
    for (const line of value.split("\n")) {
      const first = line.split(";")[0] ?? "";
      const at = first.indexOf("=");
      if (at <= 0) continue;
      pairs.set(first.slice(0, at).trim(), first.slice(at + 1).trim());
    }
  }
  return pairs;
}

/** The auth request the IdP's authorize answer hands the sign-in host. */
export function authRequestOf(location: string | undefined): string {
  const id = location
    ? new URL(location).searchParams.get(AUTH_REQUEST_PARAM)
    : null;
  if (!id) {
    throw new Error(
      `the IdP authorize hop named no sign-in host auth request (Location ${location ?? "absent"})`,
    );
  }
  return id;
}

/** The `code` and `state` of the storefront callback URL the host step answers. */
export function callbackParams(url: string): { code: string; state: string } {
  const params = new URL(url).searchParams;
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) {
    throw new Error(
      `the sign-in host answered no callback code/state (${url})`,
    );
  }
  return { code, state };
}

async function expectOk(step: string, res: APIResponse): Promise<void> {
  if (!res.ok()) {
    throw new Error(`${step}: HTTP ${res.status()} ${await res.text()}`);
  }
}

/** The storefront client and the browser headers a host form is opened for. */
type FormInput = Pick<StorefrontSessionSeedInput, "fingerprint" | "client">;

/** Steps 1-3: a sign-in host form opened for `client`, ready for its step. */
async function openHostForm(ctx: APIRequestContext, input: FormInput) {
  const api = required("INTERNAL_API_URL").replace(/\/$/, "");
  const token = required("INTERNAL_API_TOKEN");
  const hostOrigin = new URL(required("IDP_SIGN_IN_BASE_URI")).origin;
  const client = input.client ?? "academy";
  const browserHeaders = {
    "user-agent": input.fingerprint.userAgent,
    "accept-language": input.fingerprint.acceptLanguage,
  };
  const internal = {
    ...browserHeaders,
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const tx = await ctx.post(`${api}/v1/internal/oidc/transaction`, {
    headers: internal,
    data: { client, kind: "interactive", door: "login" },
  });
  await expectOk("storefront transaction", tx);
  const { txId, authorizeUrl } = (await tx.json()) as {
    txId: string;
    authorizeUrl: string;
  };

  const authorize = await ctx.get(authorizeUrl, {
    headers: browserHeaders,
    maxRedirects: 0,
  });
  const authRequest = authRequestOf(authorize.headers()["location"]);

  const entry = await ctx.get(
    `${api}${SIGN_IN_HOST_API_ROOT}/entry?${AUTH_REQUEST_PARAM}=${encodeURIComponent(authRequest)}`,
    { headers: browserHeaders },
  );
  await expectOk("sign-in host entry", entry);
  const form = (await entry.json()) as { action: string; csrf?: string };
  if (form.action !== "render" || !form.csrf) {
    throw new Error(
      `sign-in host entry did not render a form: ${JSON.stringify(form)}`,
    );
  }
  const cookie = [...setCookiePairs(entry.headersArray())]
    .map(([n, v]) => `${n}=${v}`)
    .join("; ");

  return {
    /** A host step, as a same-origin form post of the host origin. */
    step: (path: string, command: Record<string, unknown>) =>
      ctx.post(`${api}${signInHostApiPath(path)}`, {
        headers: {
          ...browserHeaders,
          "content-type": "application/json",
          origin: hostOrigin,
          "sec-fetch-site": "same-origin",
          cookie,
        },
        data: { ...command, authRequest, csrf: form.csrf },
      }),
    /** The storefront callback's redeem of the code the host step answered. */
    redeem: (callback: { code: string; state: string }) =>
      ctx.post(`${api}/v1/internal/oidc/redeem`, {
        headers: internal,
        data: { client, txId, ...callback },
      }),
  };
}

/** The callback URL a finished host step answers. */
async function callbackOf(step: string, res: APIResponse): Promise<string> {
  await expectOk(step, res);
  const body = (await res.json()) as { status: string; url?: string };
  if (body.status !== "redirect" || !body.url) {
    throw new Error(`${step}: ${JSON.stringify(body)}`);
  }
  return body.url;
}

/**
 * Sign the CONFIRMED account `email` in through the sign-in host and return
 * the storefront session cookie the redeem minted.
 */
export async function seedStorefrontSession(
  input: StorefrontSessionSeedInput,
): Promise<StorefrontSessionCookie> {
  // No jar: every cookie a step needs is named on the request, so nothing a
  // context would keep (or drop as `Secure` on plain http) decides the steps.
  const ctx = await playwrightRequest.newContext();
  try {
    const form = await openHostForm(ctx, input);
    const url = await callbackOf(
      "sign-in host password step",
      await form.step("/v1/auth/login", {
        identifier: input.email,
        password: input.password,
      }),
    );
    const redeem = await form.redeem(callbackParams(url));
    await expectOk("storefront redeem", redeem);
    const minted = [...setCookiePairs(redeem.headersArray())];
    const session = minted.find(([name]) => name.endsWith("ds_session"));
    if (!session) throw new Error("storefront redeem set no session cookie");
    return { name: session[0], value: session[1] };
  } finally {
    await ctx.dispose();
  }
}

const CODE_ATTEMPTS = 3;
const PROJECTION_ATTEMPTS = 20;

function idp(): { users: string; headers: Record<string, string> } {
  return {
    users: `${required("IDP_ISSUER").replace(/\/$/, "")}/v2/users`,
    headers: {
      authorization: `Bearer ${required("IDP_SERVICE_TOKEN")}`,
      "content-type": "application/json",
    },
  };
}

/** A fresh e-mail code, returned by the IdP instead of being mailed. */
async function issueEmailCode(sub: string): Promise<string> {
  const { users, headers } = idp();
  const res = await fetch(`${users}/${sub}/email/resend`, {
    method: "POST",
    headers,
    body: JSON.stringify({ returnCode: {} }),
  });
  if (!res.ok) throw new Error(`IdP email code: HTTP ${res.status}`);
  const { verificationCode } = (await res.json()) as {
    verificationCode?: string;
  };
  if (!verificationCode) throw new Error("the IdP returned no email code");
  return verificationCode;
}

/** Resolves once the IdP's user read, which lags the write, shows the address confirmed. */
async function untilConfirmedAtIdp(sub: string): Promise<void> {
  const { users, headers } = idp();
  for (let attempt = 0; attempt < PROJECTION_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 250));
    const res = await fetch(`${users}/${sub}`, { headers });
    if (!res.ok) continue;
    const { user } = (await res.json()) as {
      user?: { human?: { email?: { isVerified?: boolean } } };
    };
    if (user?.human?.email?.isVerified) return;
  }
  throw new Error("the IdP does not show the address confirmed");
}

/**
 * Confirm the e-mail of the registered account `email` the way a registrant
 * does (003 EARS-3/41): the code goes through the Academy form's own code step,
 * together with the registration password, so the IdP and the `users` row both
 * hold the address confirmed and the account keeps `password`. For the tiers
 * without a mail sink: the code is returned by the IdP, not read from a mailbox.
 *
 * The registration's own mail is sent in the background and its code replaces
 * an earlier one, so a refused code is asked for again.
 */
export async function confirmAccountEmail(account: {
  readonly email: string;
  readonly password: string;
}): Promise<void> {
  const sub = await resolveSub(account.email);
  const ctx = await playwrightRequest.newContext();
  try {
    const form = await openHostForm(ctx, {
      fingerprint: { userAgent: "ds-e2e/1.0", acceptLanguage: "ru-RU" },
    });
    for (let attempt = 1; ; attempt++) {
      const answer = await form.step("/v1/auth/verify", {
        email: account.email,
        code: await issueEmailCode(sub),
        registration: { password: account.password, consent: [] },
      });
      if (answer.status() === 400 && attempt < CODE_ATTEMPTS) continue;
      await callbackOf("sign-in host code step", answer);
      break;
    }
  } finally {
    await ctx.dispose();
  }
  await untilConfirmedAtIdp(sub);
}
