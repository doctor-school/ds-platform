import { randomBytes } from "node:crypto";
import { Logger } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import type { Mailer, MailRecipient } from "../../mailer/mailer.types.js";
import { type MessageLog, recordMessage } from "../../mailer/message-log.js";
import type { SmsTemplate } from "../../mailer/message-templates.js";
import {
  boundedFetch,
  type BoundedFetch,
} from "../../outside-call/bounded-fetch.js";
import { isDeadlineFailure } from "../../outside-call/deadline-failure.js";
import { describeSyncFailure } from "../sync-failure.js";
import {
  IDP_CALL_LIMITS,
  IdpAmbiguousEmailError,
  IdpDeadlineError,
  IdpInvalidArgumentError,
  IdpPasswordPolicyError,
  IdpUnavailableError,
  type AdminAuthorityVerdict,
  type CreatedUser,
  type ConfirmedPhoneDirectory,
  type RegisteredEmailDirectory,
  type CreateUserInput,
  type BeforeFirstConfirmation,
  type EmailCodeRegistration,
  type EmailCodeSubmission,
  type EmailCodeTrigger,
  type EmailLoginOutcome,
  type IdpCallLimits,
  type IdpClaims,
  type IdpClient,
  type IdpSession,
  type PasswordReplacement,
  type PasswordResetSubmission,
  type IdpTokens,
  type IdpProjectGrant,
  type IdpProjectGrantHolder,
  type IdpUser,
  type IdpUserChange,
  isPhoneIdentifier,
  normalizeSignInIdentifier,
  type PasswordLoginResult,
  type RevalidateAdminAuthorityInput,
  type SmsSendOutcome,
  type TotpRegistration,
} from "./idp.types.js";
import { InMemoryOtpChallengeStore } from "./otp-challenge-store.fake.js";
import type { OtpChallengeStore } from "./otp-challenge-store.types.js";

/** Subset of `fetch` the adapter needs — narrowed so it can be faked in tests. */
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    /**
     * The OIDC authorize hop must read the `Location` redirect rather than
     * follow it — `manual` keeps the 302 visible. Optional so the User/Session
     * v2 callers (which omit it) are unchanged.
     */
    redirect?: "manual" | "follow";
  },
) => Promise<{
  ok: boolean;
  status: number;
  /**
   * Response headers — only the OIDC authorize hop reads them (the `Location`
   * redirect carrying the `authRequest` id). Optional so the existing fetch
   * doubles for the User/Session v2 paths need not provide them.
   */
  headers?: { get?(name: string): string | null } | Record<string, string>;
  json: () => Promise<unknown>;
}>;

export interface ZitadelConfig {
  /** Zitadel instance base URL, e.g. `https://idp.example.com`. */
  baseUrl: string;
  /** Service-account bearer token with User v2 management scope. */
  serviceToken: string;
  /**
   * OIDC **application** client id (the `ds-platform-dev` app created in the
   * Zitadel console — design §3, §11). Required for the session→token exchange
   * and the refresh-token grant; absent ⇒ those two paths fail closed (the
   * adapter still serves the whole User/Session v2 surface). Plumbed from
   * `IDP_CLIENT_ID` (`apps/api/src/config/env.schema.ts`).
   */
  clientId?: string | undefined;
  /** OIDC application client secret — confidential-client token-endpoint auth. */
  clientSecret?: string | undefined;
  /** OIDC redirect URI registered on the application (must match per grant). */
  redirectUri?: string | undefined;
  /**
   * OIDC scopes requested at authorize time. The project-roles claim
   * (`urn:zitadel:iam:org:project:roles`) requires the corresponding scope, so
   * the default includes it alongside `openid profile offline_access`.
   */
  scopes?: string[] | undefined;
  /**
   * #157: the Zitadel **project** that owns the `doctor_guest` role (the
   * `PROJECT_ID` emitted by `infra/dev-stand/idp/provision.sh`). Required by
   * {@link ZitadelIdpClient.grantProjectRole} — it is the project the per-user
   * grant authorizes, which is what the OIDC token's project-roles claim then
   * asserts. Absent ⇒ `grantProjectRole` fails closed, consistent with the
   * adapter's other OIDC-config-gated paths (clientId/redirectUri). Plumbed from
   * `IDP_PROJECT_ID` (`apps/api/src/config/env.schema.ts`).
   */
  projectId?: string | undefined;
  /**
   * #203: the Zitadel **organization** id the resource API requires in the body
   * of {@link ZitadelIdpClient.createUser} (`CreateUser` `POST /v2/users/new`) and
   * {@link ZitadelIdpClient.grantProjectRole} (`CreateAuthorization`). The
   * deprecated `AddHumanUser` / management-v1 grant inferred the org from the
   * service token; the resource API does NOT — `organizationId` is a required
   * request field (proven live: a `CreateUser` without it 400s
   * `invalid CreateUserRequest.OrganizationId: value length must be between 1 and
   * 200`). Optional here: absent, the adapter resolves the service account's own
   * org once via `GET /management/v1/orgs/me` and caches it (see
   * {@link ZitadelIdpClient.resolveOrgId}), so the dev-stand needs no new env.
   * Plumbed from `IDP_ORG_ID`.
   */
  orgId?: string | undefined;
  /**
   * #910/#1045 (EARS-29): the BFF mailer the verify/reset send hops hand the
   * Zitadel-returned one-time code to — the hop obtains the code via
   * `returnCode` (Zitadel sends nothing) and this port dispatches the
   * §13.3/§13.4 branded, Russian, code-only, link-free artifact. Bound to the
   * shared {@link MAILER} provider by `IdpModule`; optional only for legacy
   * direct construction — a send hop that obtains a code with no mailer to
   * deliver it FAILS (the registrant would otherwise silently never receive
   * a code). EARS-30 holds across the hand-off: the code lives in a local
   * variable for the in-flight send only and is never logged or persisted.
   */
  mailer?: Mailer | undefined;
  /** ADR-0016 design §2.22: takes a `queued` row per SMS code; absent ⇒ none. */
  messageLog?: MessageLog | undefined;
  /**
   * 003 EARS-58: resolves a phone identifier to the account that holds it
   * confirmed. Absent => no phone identifier resolves to any account (fail
   * closed): an unverified IdP phone must never authenticate anyone.
   */
  confirmedPhones?: ConfirmedPhoneDirectory | undefined;
  /**
   * 003 EARS-41 (#3525): resolves an email identifier to the account the
   * `users` mirror registered under it. The email-code paths read their
   * subject here first, because the IdP search projection lags a just-created
   * user. Absent => those paths resolve through the IdP search alone.
   */
  registeredEmails?: RegisteredEmailDirectory | undefined;
  /** Injected for tests; defaults to the global `fetch`. */
  fetchImpl?: FetchLike | undefined;
  /** Injected for tests; defaults to {@link IDP_CALL_LIMITS}. */
  limits?: IdpCallLimits | undefined;
}

/**
 * Whether an identifier holds a control character, which no email or phone
 * does: it names no account, so every lookup answers `null` without asking.
 * Zitadel's user search answers HTTP 500 to a NUL byte and Postgres refuses the
 * query, so a visitor could otherwise pass typed input off as an outage (#4819).
 */
function namesNoAccount(identifier: string): boolean {
  return /\p{Cc}/u.test(identifier);
}

/** The request whose one-time code did not go out, in {@link codeSendFailureLine}. */
type CodeSendFlow =
  | "password_reset"
  | "password_reset_sms"
  | "email_verification"
  | "login_email"
  | "login_sms";

/**
 * Where a request is when it fails. The methods below keep it in a local that
 * turns `null` once only the mailer is left: the mailer reports its own
 * failures (003 EARS-32).
 */
type CodeSendStep = "lookup" | "issue" | "store";

/**
 * A non-2xx answer, an issue call's 2xx without a code, or a thrown error. An
 * account's own state (removed, unverified, no address) is never a fault:
 * anyone who enters its identifier could then raise the alert at will.
 */
type CodeSendFault = { status: number } | "no_code" | { error: unknown };

/**
 * Of two failed calls, the one to report: a 4xx may only tell the account's
 * state, or follow from the call that failed before it, so an earlier outage
 * (a thrown error, 5xx, 401, 403, 429) wins over it.
 */
function faultToReport(
  earlier: CodeSendFault | undefined,
  last: { status: number },
): CodeSendFault {
  return earlier && isOutage(earlier) && !isOutage(last) ? earlier : last;
}

function isOutage(fault: CodeSendFault): boolean {
  if (fault === "no_code" || "error" in fault) return true;
  return fault.status >= 500 || [401, 403, 429].includes(fault.status);
}

/** A read of one user by id that the IdP answered with a non-2xx status. */
class UserReadRefused extends Error {
  constructor(readonly status: number) {
    super(`zitadel user read failed: HTTP ${status}`);
  }
}

type CodeSendFaultSink = (fault: CodeSendFault) => void;

/**
 * The log line for a one-time code that Zitadel or a store kept from going out
 * (#4819). The field names, their order and their values are a contract: a
 * Grafana rule in the monitoring repository matches them. The line never holds
 * an identifier, a user id, a code or a response body (003 EARS-30).
 */
function codeSendFailureLine(
  flow: CodeSendFlow,
  step: CodeSendStep,
  fault: CodeSendFault,
  deadlinePassed: boolean,
): string {
  const line = (cls: string, rest = "") =>
    `evt=auth.code_send_failed flow=${flow} step=${step} class=${cls}${rest}`;
  if (fault === "no_code") return line("no_code");
  if ("status" in fault) return line("http", ` status=${fault.status}`);
  const { error } = fault;
  const detail = ` detail=${describeCodeSendError(error)}`;
  // The account mirror is a store as well: its lookup fails as a query error.
  if (step === "store" || error instanceof DrizzleQueryError)
    return line("store", detail);
  if (deadlinePassed || error instanceof IdpDeadlineError)
    return line("deadline");
  // A 2xx whose body is not JSON carries no code either.
  if (step === "issue" && error instanceof SyntaxError)
    return line("no_code", detail);
  return line("network", detail);
}

/**
 * {@link describeSyncFailure} on one line, narrowed for a code path: a JSON
 * parse error quotes the body, which may hold the code, so only its name is
 * told; a refused header quotes the service token; a long digit run may be a
 * user id or a code. `fetch` puts the reason
 * (`ECONNREFUSED`) in the cause.
 */
function describeCodeSendError(error: unknown): string {
  if (error instanceof SyntaxError) return error.name;
  const cause = (error as { cause?: { code?: unknown } } | null | undefined)
    ?.cause?.code;
  const text = describeSyncFailure(error);
  return (
    typeof cause === "string" && !text.includes(cause)
      ? `${text} ${cause}`
      : text
  )
    .replace(/Bearer .*/s, "<redacted>")
    .replace(/\d{6,}/g, "<redacted>")
    .replace(/\s+/g, " ");
}

/** Zitadel project-roles claim key (design §3, ADR-0001 §6 — `roles[]`). */
const ZITADEL_PROJECT_ROLES_CLAIM = "urn:zitadel:iam:org:project:roles";

export const DEFAULT_OIDC_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  ZITADEL_PROJECT_ROLES_CLAIM,
];

/** The OIDC token-endpoint response shape (the subset the BFF reads). */
interface OidcTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
}

/**
 * Decode a JWT payload **without verifying the signature** — Zitadel signs the
 * id_token and the BFF trusts the channel (the token came straight from the
 * configured token endpoint over the trusted hop, design §2; `apps/api` signs
 * and verifies nothing). Returns `{}` on any malformed input so claim parsing
 * degrades to empty rather than throwing.
 */
function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1];
  if (!part) return {};
  try {
    return JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Parse the principal claims (design §3, EARS-8) from an OIDC id_token: `sub`,
 * the Zitadel project-roles claim → `roles[]`, and `amr` → `mfa`. The roles
 * claim is a map `{ roleKey: { orgId: orgDomain } }`; we surface the role keys.
 *
 * `mfa` is derived from the RFC 8176 dedicated multi-factor reference `"mfa"`
 * alone — NOT from the presence of any single second-factor method name. The
 * passwordless email-OTP (EARS-6) and SMS-OTP (EARS-7) logins are *single*
 * factor and emit `amr:["otp"]`; treating that as `mfa:true` would fail-open
 * the future `role → mfa_required` seam (design §7) whose verdict
 * `SessionService.establish` persists.
 */
function parseIdpClaims(idToken: string): IdpClaims {
  const payload = decodeJwtPayload(idToken);
  const sub =
    typeof payload["sub"] === "string" ? (payload["sub"] as string) : "";
  const rolesClaim = payload[ZITADEL_PROJECT_ROLES_CLAIM];
  const roles =
    rolesClaim && typeof rolesClaim === "object" && !Array.isArray(rolesClaim)
      ? Object.keys(rolesClaim as Record<string, unknown>)
      : [];
  const amr = payload["amr"];
  const mfa = Array.isArray(amr) && amr.includes("mfa");
  return { sub, roles, mfa };
}

/**
 * Real Zitadel adapter for the {@link IdpClient} port (design §2).
 *
 * It speaks the Zitadel **User v2 / Session v2 APIs** plus the **OIDC**
 * authorize/token endpoints — `apps/api` reimplements no auth primitive
 * (Constraints; AGPL §13 discipline: integrate via API only, never patch
 * Zitadel). It is bound by the {@link IdpModule} factory **only when a service
 * token is configured**; with the dev-stand's empty `IDP_CLIENT_SECRET` the
 * {@link FakeIdpClient} is used instead, so this adapter's HTTP paths are
 * exercised by integration runs that point at a real Zitadel (skipped in the
 * shared CI unit job — `IDP_ISSUER` is not in turbo `passThroughEnv`), not by
 * the default `api-e2e` job. Every failure path resolves fail-closed
 * (enumeration-safe / never an open gate, ADR-0001 §7). The session→token
 * exchange (EARS-8) and refresh rotation (EARS-9) additionally require the OIDC
 * **application** config (`clientId` / `redirectUri`); absent it those two paths
 * fail closed while the rest of the surface still works.
 */
export class ZitadelIdpClient implements IdpClient {
  private readonly logger = new Logger(ZitadelIdpClient.name);
  private readonly fetchImpl: BoundedFetch;
  /**
   * No limit of ours (#4883), only for two writes: the code check of
   * {@link verifyEmail} and the password write of {@link completePasswordReset}.
   * They cannot be undone, and cut off, their outcome would be unknown.
   */
  private readonly unboundedFetch: FetchLike;
  private readonly limits: IdpCallLimits;

  /**
   * Shared store for the live OTP-login challenges captured between the two
   * SEPARATE HTTP requests the OTP-login flow spans, keyed by the lowercased
   * `identifier` (#410). The {@link IdpClient} port passes ONLY `identifier` to
   * both `requestEmailOtp`/`requestSmsOtp` (request #1 — arms the challenge,
   * returns `void` for enumeration-safety) and the matching `loginWith*Otp`
   * (request #2 — verifies the code) — no Zitadel session handle crosses the
   * port between them (#143 threads the CHECKED-session token on the
   * {@link IdpSession} handle, but that is a within-one-request hand-off; a
   * cross-request handle would leak an existence oracle, EARS-6/7/16) — so the
   * BFF carries the server-side session (`sessionId` + the still-unchecked
   * `sessionToken`) between the two calls itself. Unlike the pre-#410 instance
   * `Map`, the store is instance-agnostic: bound by {@link IdpModule} to Redis
   * when `REDIS_URL` is configured (scale-out — request #1 and #2 may land on
   * different api instances), else the in-memory fake (the single-instance
   * dev/CI default, behaviorally identical to the old Map). Semantics are
   * unchanged: armed on the request hop, consumed single-use on a SUCCESSFUL
   * verify only — Zitadel alone owns code expiry, attempt limits, and lockout
   * (EARS-15); the Redis TTL is a garbage-collection bound, never the expiry
   * authority.
   */
  private readonly otpChallengeStore: OtpChallengeStore;

  /**
   * #203: the resolved org id the resource API (`CreateUser` /
   * `CreateAuthorization`) needs in the request body. Seeded from
   * `config.orgId` when configured; otherwise resolved once on first need from
   * the service account's own org and memoised here (a single in-flight promise
   * so concurrent first-calls share one round-trip). See {@link resolveOrgId}.
   */
  private orgIdPromise: Promise<string> | undefined;

  constructor(
    private readonly config: ZitadelConfig,
    otpChallengeStore?: OtpChallengeStore,
  ) {
    this.limits = config.limits ?? IDP_CALL_LIMITS;
    this.unboundedFetch = config.fetchImpl ?? (globalThis.fetch as FetchLike);
    this.fetchImpl = boundedFetch(this.unboundedFetch, {
      dependency: "idp",
      limitMs: this.limits.callMs,
      onDeadline: (step, limitMs) => new IdpDeadlineError(step, limitMs),
    });
    // Default to a private in-memory store — the exact pre-#410 instance-Map
    // behavior — so direct construction (unit specs) needs no wiring; the
    // module binding always passes the shared store explicitly.
    this.otpChallengeStore =
      otpChallengeStore ?? new InMemoryOtpChallengeStore();
  }

  /**
   * #203: resolve the Zitadel org id the resource API requires in the body of
   * `CreateUser` / `CreateAuthorization`. Prefers the explicitly-configured
   * `config.orgId`; otherwise asks the instance for the service account's own org
   * (`GET /management/v1/orgs/me` → `{ org: { id } }`, proven live) and caches it.
   * The lookup is memoised in a single shared promise so the first concurrent
   * creates issue ONE round-trip. Throws {@link IdpUnavailableError} if the org
   * cannot be resolved (no configured id and the lookup failed) — a create that
   * cannot name its org must fail closed as "unavailable", never a bare 500.
   */
  private resolveOrgId(): Promise<string> {
    if (this.config.orgId) return Promise.resolve(this.config.orgId);
    if (!this.orgIdPromise) {
      this.orgIdPromise = (async () => {
        let res;
        try {
          res = await this.fetchImpl(this.url("/management/v1/orgs/me"), {
            method: "GET",
            headers: this.headers(),
          });
        } catch (err) {
          throw new IdpUnavailableError(
            `zitadel orgs/me unreachable: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        if (!res.ok) {
          throw new IdpUnavailableError(
            `zitadel orgs/me failed: HTTP ${res.status}`,
          );
        }
        const data = (await res.json()) as { org?: { id?: string } };
        const id = data.org?.id;
        if (!id) {
          throw new IdpUnavailableError("zitadel orgs/me returned no org id");
        }
        return id;
      })().catch((err: unknown) => {
        // Do not cache a failed resolution — a transient outage must not poison
        // every later create; clear the memo so the next call retries.
        this.orgIdPromise = undefined;
        throw err;
      });
    }
    return this.orgIdPromise;
  }

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.config.serviceToken}`,
      "content-type": "application/json",
    };
  }

  private url(path: string): string {
    return `${this.config.baseUrl.replace(/\/$/, "")}${path}`;
  }

  async createUser(input: CreateUserInput): Promise<CreatedUser> {
    // #203: the CURRENT resource API `CreateUser` — `POST /v2/users/new` — which
    // REPLACES the deprecated `AddHumanUser` (`POST /v2/users/human`). A duplicate
    // identifier still returns 409 (proven live: `Пользователь уже существует
    // (V3-DKcYh)`), the enumeration-safety hinge: surface it as `alreadyExisted`,
    // not a throw.
    //
    // CreateUser wire-shape deltas vs AddHumanUser (all proven live against the
    // v4.15 dev-stand, #203):
    //   • `organizationId` is a REQUIRED top-level body field — AddHumanUser
    //     inferred the org from the service token; CreateUser does not (omitting
    //     it 400s `invalid CreateUserRequest.OrganizationId`). Resolved via
    //     {@link resolveOrgId} (configured `IDP_ORG_ID`, else the service
    //     account's own org).
    //   • the human fields nest under a `human` object (`human.profile`,
    //     `human.email`, `human.phone`, `human.password`) — AddHumanUser had them
    //     at the top level.
    //   • the new-user id is returned as `id` (not `userId`).
    //   • the email auto-send-suppression directive is unchanged: `returnCode: {}`
    //     under `human.email` still suppresses the auto-send (the code is echoed
    //     in the response as `emailCode` instead — proven live), preserving the
    //     #153 single-delivered-code invariant below.
    //
    // The `profile` placeholder (#145): self-service registration (EARS-1/2)
    // collects NO name, but CreateUser REQUIRES non-empty givenName/familyName
    // (proto min_len 1) — so we send a minimal placeholder: `givenName` = the
    // email local-part (or `"doctor"`) and a fixed `familyName` = `"guest"`
    // (the `doctor_guest` role, ADR-0001 §1). The placeholder is never read
    // back or mirrored, BUT it is NOT invisible: without an explicit
    // `displayName` Zitadel computes `"givenName familyName"` (e.g. "a guest")
    // and renders it via `{{.DisplayName}}` in its bundled notification-email
    // greetings and in the console (#878). We therefore set `displayName`
    // EXPLICITLY to the identifier the user registered with — the only
    // truthful display value we hold at creation. The product-side display
    // name stays a separate, JIT-collected mirror value (006 EARS-14) and is
    // never pushed to Zitadel.
    //
    // 044 EARS-4 — the passwordless variant. A surface that DID collect a name
    // (the public congress intake) sends it in `profile` and the placeholders
    // above do not apply: `givenName`/`familyName` are the submitted first name
    // and surname, and `displayName` is the person's name rather than their
    // email. Its `credential: "none"` also means the body carries NO
    // `human.password` member at all — omitted, not empty, because
    // `{ password: "" }` is still a credential Zitadel would store. Proven live
    // against the dev-stand (2026-09-21): CreateUser answers 200 with
    // `USER_STATE_ACTIVE` for a credential-less human. A passwordless create
    // WITHOUT a profile (043 EARS-5: an imported person known by e-mail only)
    // takes the no-name placeholders above, exactly as `register` does.
    const submittedProfile =
      input.credential === "none" ? input.profile : undefined;
    const givenName =
      submittedProfile?.givenName ??
      (input.email ? (input.email.split("@")[0] ?? "doctor") : "doctor");
    const familyName = submittedProfile?.familyName ?? "guest";
    const displayName = submittedProfile
      ? (submittedProfile.displayName ??
        `${submittedProfile.givenName} ${submittedProfile.familyName}`)
      : (input.email ?? input.phone);
    const human: Record<string, unknown> = {
      profile: {
        givenName,
        familyName,
        ...(displayName ? { displayName } : {}),
      },
    };
    if (input.credential !== "none") {
      human["password"] = { password: input.password };
    }
    // Live wire-shape (#153, carried onto CreateUser): a bare `email: { email }`
    // (no verification directive) makes Zitadel AUTO-SEND a verification code on
    // creation. The BFF then sends its OWN code via `requestEmailVerification`
    // (design §4), so the registrant would receive TWO emails with TWO different
    // codes — and the auto-sent first code is immediately INVALIDATED by the
    // second, leaving a registrant who opens the earlier mail with a dead code.
    // `returnCode: {}` suppresses the auto-send (the code is echoed in the create
    // RESPONSE as `emailCode` instead — server-side only, never surfaced),
    // leaving the BFF's single deliberate `requestEmailVerification` as the ONE
    // delivered code. Confirmed live on CreateUser: `returnCode: {}` ⇒ the
    // response carries `emailCode` and Mailpit receives no auto-send. Same
    // directive on the phone object for the symmetric phone case.
    // 047 EARS-5: an administrator-vouched staff address is created verified
    // and generates no code; every other create proves the address by a code.
    const emailVerified =
      input.credential === "none" && input.emailVerified === true;
    if (input.email) {
      human["email"] = emailVerified
        ? { email: input.email, isVerified: true }
        : { email: input.email, returnCode: {} };
    }
    if (input.phone) human["phone"] = { phone: input.phone, returnCode: {} };

    let orgId: string;
    try {
      orgId = await this.resolveOrgId();
    } catch (err) {
      // The org could not be resolved (no configured id and the lookup failed) —
      // fail closed as "unavailable", never a bare 500 (#202). `resolveOrgId`
      // already throws {@link IdpUnavailableError}; re-throw as-is.
      if (err instanceof IdpUnavailableError) throw err;
      throw new IdpUnavailableError(
        `zitadel createUser could not resolve org: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const body: Record<string, unknown> = {
      organizationId: orgId,
      human,
    };
    // Set `username` to the email/phone for a stable, human-readable login name
    // (CreateUser's `username` is optional and defaults to the user id otherwise);
    // matches what AddHumanUser derived implicitly and keeps `loginNames` aligned
    // with the identifier the user registers with.
    if (input.email) body["username"] = input.email;
    else if (input.phone) body["username"] = input.phone;

    let res;
    try {
      res = await this.fetchImpl(
        this.url("/v2/users/new"),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify(body),
        },
        this.limits.longMs,
      );
    } catch (err) {
      // A network/transport failure (fetch rejects) is an infra fault, not a
      // deterministic rejection — surface it as {@link IdpUnavailableError} so the
      // service answers a 503, never a bare 500 (#202).
      throw new IdpUnavailableError(
        `zitadel createUser unreachable: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (res.status === 409) {
      // The identifier is already taken. {@link CreatedUser.sub} means "the
      // subject that owns this identifier" on BOTH paths, so the duplicate is
      // resolved to that subject here rather than handed back as an empty
      // string: 044 EARS-6 attaches a congress registration to exactly this
      // account, and a caller that received "" could only either refuse (a
      // status oracle on "does this address exist?") or write a phantom mirror
      // row. {@link resolveUserId} fails closed — a non-2xx or empty search
      // result is `null` — and so does a transport failure here: the sub stays
      // empty, which is the honest "the IdP could not tell us" the caller must
      // map to an outage, never to a guess.
      const identifier = input.email ?? input.phone;
      let existing: string | null = null;
      if (identifier) {
        try {
          existing = await this.resolveUserId(identifier);
        } catch {
          existing = null;
        }
      }
      return { sub: existing ?? "", alreadyExisted: true };
    }
    if (!res.ok) {
      // #147 residual race: the BFF creation schema mirrors the deployed Zitadel
      // default complexity policy as a baseline, so a baseline-violating password
      // is rejected at the DTO layer before this call. If a *stricter* live policy
      // rejects the password here it is a 400 whose body names the password/policy
      // — surface it as the typed {@link IdpPasswordPolicyError} so the service can
      // answer with a generic, non-enumerating "weak password" 422 (never a 500,
      // never an existence oracle; a duplicate is the 409 handled above).
      if (res.status === 400 && (await this.isPasswordPolicyRejection(res))) {
        throw new IdpPasswordPolicyError(
          "zitadel createUser rejected the password (policy)",
        );
      }
      // #202 error taxonomy: a deterministic 4xx `invalid_argument` (any other bad
      // request the IdP refuses before creating anything — e.g. the removed
      // phone-only/no-email shape, which on CreateUser 400s `invalid
      // CreateUserRequest.Human: ... invalid CreateUserRequest_Human.Email: value
      // is required`) maps to the generic, enumeration-safe failure (a 4xx, NOT a
      // 500, NOT an existence oracle). A genuine infra fault (5xx) maps to a 503
      // "unavailable". This is what guarantees a deterministic IdP rejection never
      // surfaces as a bare 500.
      if (res.status >= 400 && res.status < 500) {
        throw new IdpInvalidArgumentError(
          `zitadel createUser rejected the request: HTTP ${res.status}`,
          res.status,
        );
      }
      throw new IdpUnavailableError(
        `zitadel createUser failed: HTTP ${res.status}`,
      );
    }
    // #203: CreateUser returns the new id as `id` (CreateUserResponse), NOT the
    // `userId` AddHumanUser returned. Proven live: a successful create responds
    // `{ id, creationDate, emailCode }`.
    // #1128: the `returnCode` oneof on the create body (see `human.email` above)
    // makes Zitadel ECHO the create-time verification code as `emailCode` in this
    // response instead of auto-sending it. Capture it so registration delivers
    // THIS single code (never logged, EARS-30) rather than generating a second
    // one via a follow-up `/email/resend`. `extractReturnedCode` reads the
    // documented `verificationCode` field or the CreateUser `emailCode` alias.
    const data = (await res.json()) as { id?: string };
    return {
      sub: data.id ?? "",
      alreadyExisted: false,
      verificationCode: ZitadelIdpClient.extractReturnedCode(data),
    };
  }

  /**
   * Inspect a `createUser` 400 body to decide whether it is a password-policy
   * rejection (#147). Zitadel's error envelope carries a stable, machine-readable
   * error `id` (e.g. `COMMA-HuJf6`) plus a human `message`. We match PRIMARILY on
   * the language-independent `COMMA-` id prefix, because the live dev-stand now
   * answers in **Russian** (#195 localised the notification/error texts to RU):
   * every password-complexity rejection carries `COMMA-…` regardless of UI
   * language, while the human message no longer contains the English tokens
   * "password"/"complexity" (proven live on CreateUser, #203: a short password
   * 400s `Пароль слишком короткий (COMMA-HuJf6)`, an upper-case-missing one
   * `Пароль должен содержать верхний регистр (COMMA-VoaRj)`, etc.). The English
   * tokens are kept as a fallback for an English-configured instance. We FAIL
   * CLOSED to `false` (an unreadable body, or a non-password 400 such as the
   * invalid-email 400 which carries no `COMMA-` id, is treated as a non-password
   * fault → the generic enumeration-safe path) so we never mislabel an unknown
   * 400 as "weak password". The signal only ever *narrows* one specific 400 into
   * the enumeration-safe client error; it never widens a server fault.
   */
  private async isPasswordPolicyRejection(res: {
    json: () => Promise<unknown>;
  }): Promise<boolean> {
    try {
      const body = await res.json();
      const text = JSON.stringify(body);
      // Zitadel's password-complexity command errors share the `COMMA-` id
      // namespace — the stable, locale-independent signal.
      if (text.includes("COMMA-")) return true;
      const lower = text.toLowerCase();
      return lower.includes("password") || lower.includes("complexity");
    } catch {
      return false;
    }
  }

  /**
   * ADR-0016 design §2.22: the message-log row of an SMS code. Zitadel sends it
   * natively and reports no result here, so the row says `queued` and stays so.
   */
  private logSmsRequested(sub: string, template: SmsTemplate): void {
    recordMessage(this.config.messageLog, {
      account: { idpSubject: sub },
      channel: "sms",
      template,
      status: "queued",
    });
  }

  /**
   * #910/#1045 (EARS-29): the mailer the verify/reset hops deliver through, or
   * a loud failure — a hop that already obtained a code but has nowhere to
   * deliver it must surface, never silently drop the registrant's only code.
   * The thrown message carries config context only, never the code (EARS-30).
   */
  private requireMailer(): Mailer {
    if (!this.config.mailer) {
      throw new Error(
        "zitadel adapter has no BFF mailer bound — cannot deliver the one-time code (EARS-29; IdpModule wires MAILER)",
      );
    }
    return this.config.mailer;
  }

  /**
   * #910/#1045 (EARS-29): read the `returnCode`-echoed one-time code off a
   * 2xx send-hop response. `verificationCode` is the documented
   * `SendEmailCode`/`PasswordReset` response field; `emailCode` is kept as a
   * defensive alias (the CreateUser response proven live echoes the create-time
   * code under that name, #203). The parsed object is consumed here and never
   * logged or re-serialized (EARS-30).
   */
  private static extractReturnedCode(data: unknown): string | undefined {
    const d = data as { verificationCode?: string; emailCode?: string };
    return d.verificationCode ?? d.emailCode;
  }

  /**
   * Fallback code source for {@link requestEmailVerification} (#1128): regenerate
   * a verification code via the resend hop when the caller holds no create-time
   * code. Live wire-shape delta (#148, vs Zitadel v4.15): the code **resend** is
   * `POST /v2/users/{id}/email/resend` — the merged code's `/email/_send_code`
   * 404s against the live instance. The body is the Zitadel
   * `SendEmailVerificationCode` oneof `returnCode` (#910, EARS-29): Zitadel
   * generates/stores/expires/attempt-counts the code but SENDS NOTHING — it
   * RETURNS the code, which the BFF mailer then dispatches. Fails closed + loudly
   * on a non-2xx or a code-less 2xx (a silent success would leave the registrant
   * code-less forever). The returned code is never logged (EARS-30).
   */
  private async resendEmailCode(
    sub: string,
    signal: AbortSignal,
  ): Promise<string> {
    const res = await this.fetchImpl(
      this.url(`/v2/users/${sub}/email/resend`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ returnCode: {} }),
        signal,
      },
    );
    // Surface a failed send instead of silently looking like success
    // (consistent with createUser); the caller decides the user-facing message.
    if (!res.ok) {
      throw new Error(`zitadel email send_code failed: HTTP ${res.status}`);
    }
    const code = ZitadelIdpClient.extractReturnedCode(await res.json());
    if (!code) {
      throw new Error(
        "zitadel email send_code returned no verification code (returnCode oneof)",
      );
    }
    return code;
  }

  async requestEmailVerification(
    sub: string,
    email?: string,
    code?: string,
  ): Promise<void> {
    return this.withEmailRequestDeadline((signal) =>
      this.deliverEmailVerification(sub, email, code, signal),
    );
  }

  /** Five seconds for native lookup/code issuance, including response bodies.
   * SMTP/fallback then use their own existing 15s/10s resource-owned deadlines.
   * Abort cancels native I/O; no Promise.race leaves an orphan request running.
   */
  private async withEmailRequestDeadline<T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      return await operation(controller.signal);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  private async deliverEmailVerification(
    sub: string,
    email: string | undefined,
    code: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    // #1128 single-code registration: the create-time code echoed by CreateUser
    // is delivered DIRECTLY — no `/email/resend`, which would generate a SECOND
    // code and invalidate the create-time one before the registrant reads it.
    // A code-less create response (the implicit retry seam) FALLS BACK to the
    // resend hop, which regenerates and returns a fresh code. Either way the
    // code lives only in this local for the in-flight send (EARS-30).
    const codeToSend = code ?? (await this.resendEmailCode(sub, signal));
    // The EARS-1/3 cascade always passes the registrant's email; a legacy
    // caller without one falls back to the IdP's stored address for the sub.
    const to = email ?? (await this.getUser(sub, signal))?.email;
    if (!to) {
      throw new Error(
        "zitadel email send_code: no destination email for sub — cannot deliver the verification code",
      );
    }
    try {
      await this.requireMailer().sendVerificationCodeEmail(
        { email: to, account: { idpSubject: sub } },
        codeToSend,
      );
    } catch {
      // EARS-31 fail-closed tail (#1046): a mailer relay failure (both
      // channels down) is already logged + metric'd + GlitchTip'd with the
      // provider response codes by the transport layer (EARS-32) — swallow it
      // here so the registration cascade's enumeration-safe response stays
      // unchanged (EARS-16: a mailer outage is never an oracle and never a
      // 500). User recovery is the EARS-25 resend; the swallow also
      // guarantees the transiting code cannot leak via a thrown error
      // (EARS-30).
    }
  }

  async requestPhoneVerification(sub: string): Promise<void> {
    // Same #148 wire-shape delta as the email send, on the analogous phone hop:
    // `POST /v2/users/{id}/phone/resend` with the `{ sendCode: {} }` oneof (the
    // old `/phone/_send_code` is the same 404 bug class). `sendCode` routes the
    // code through the configured SMS notifier. Path-aligned by parity with the
    // email fix; the dev-stand has no SMS provider, so this hop is not live-
    // verified here (no Mailpit equivalent for SMS) — flagged on #148.
    const res = await this.fetchImpl(
      this.url(`/v2/users/${sub}/phone/resend`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ sendCode: {} }),
      },
    );
    if (!res.ok) {
      throw new Error(`zitadel phone send_code failed: HTTP ${res.status}`);
    }
    this.logSmsRequested(sub, "phone-confirmation-code-sms.v1");
  }

  async setPhone(
    sub: string,
    phone: string,
    delivery: "sms" | "none",
  ): Promise<void> {
    // 003 EARS-47 (design -> research a1): SetPhone replaces the stored phone
    // at once, unverified, and creates a VERIFY_PHONE_CODE; `sendCode` hands it
    // to the SMS notifier, `returnCode` keeps it inside Zitadel's response,
    // which is dropped unread here.
    let res: { ok: boolean; status: number };
    try {
      res = await this.fetchImpl(this.url(`/v2/users/${sub}/phone`), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(
          delivery === "sms"
            ? { phone, sendCode: {} }
            : { phone, returnCode: {} },
        ),
      });
    } catch (err) {
      throw new IdpUnavailableError(
        `zitadel set phone failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel set phone failed: HTTP ${res.status}`,
      );
    }
    if (delivery === "sms")
      this.logSmsRequested(sub, "phone-confirmation-code-sms.v1");
  }

  async deleteUser(sub: string): Promise<void> {
    // #4894: Zitadel v2 DeleteUser — `DELETE /v2/users/{id}`. Unlike
    // removePhone a 404 is no success: the caller deletes a user it knows was
    // made, so "not found" is a refusal; only the caller, with a read by id
    // that agrees, may take it as an earlier delete.
    let res: { ok: boolean; status: number };
    try {
      res = await this.fetchImpl(
        this.url(`/v2/users/${encodeURIComponent(sub)}`),
        { method: "DELETE", headers: this.headers() },
      );
    } catch (err) {
      throw new IdpUnavailableError(
        `zitadel delete user unreachable: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (res.ok) return;
    if (res.status >= 400 && res.status < 500)
      throw new IdpInvalidArgumentError(
        `zitadel delete user refused: HTTP ${res.status}`,
        res.status,
      );
    throw new IdpUnavailableError(
      `zitadel delete user failed: HTTP ${res.status}`,
    );
  }

  async removePhone(sub: string): Promise<void> {
    // 003 EARS-48/51: Zitadel v2 RemovePhone — `DELETE /v2/users/{id}/phone`.
    // A user without a phone answers 400, a user that does not exist 404, both
    // «phone not found» under one error id (nothing to remove): the desired
    // state already holds, so it is a success. Any other refusal is a failure.
    let res: Awaited<ReturnType<BoundedFetch>>;
    try {
      res = await this.fetchImpl(this.url(`/v2/users/${sub}/phone`), {
        method: "DELETE",
        headers: this.headers(),
      });
    } catch (err) {
      throw new IdpUnavailableError(
        `zitadel remove phone failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        details?: { id?: string }[];
      } | null;
      if (body?.details?.some((d) => d.id === PHONE_NOT_FOUND)) return;
      throw new IdpUnavailableError(
        `zitadel remove phone failed: HTTP ${res.status}`,
      );
    }
  }

  async verifyEmail(sub: string, code: string): Promise<boolean> {
    // Live wire-shape delta (#148, same bug class as the send): the verify hop
    // is `POST /v2/users/{id}/email/verify` — the merged `/email/_verify` also
    // 404s against Zitadel v4.15 (proven on the dev-stand). #148 is scoped to
    // the send, but the verify path is corrected in the same change because the
    // round-trip the live test asserts (send → fetch code from Mailpit → verify)
    // is otherwise unprovable; the identical custom-verb→REST-verb rename applies.
    const res = await this.unboundedFetch(
      this.url(`/v2/users/${sub}/email/verify`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ verificationCode: code }),
      },
    );
    return res.ok;
  }

  async markEmailVerified(sub: string): Promise<boolean> {
    // EARS-35 (#1131): the code-less proof-of-mailbox flip a completed password
    // reset earns (the reset code was delivered to that email and the caller
    // returned it). Read current state first so the flip is idempotent — an
    // already-verified account (or one with no email) is a `false` no-op, which is
    // what keeps the caller from emitting a duplicate `auth.account.verified` row.
    //
    // Wire shape (PROVEN LIVE against the v4.15 dev-stand, #1131): SetEmail
    // (`POST /v2/users/{id}/email` with `isVerified:true`) is REJECTED for the
    // account's current address — Zitadel 400s `COMMAND-Uch5e "Электронная почта
    // не изменена"` (email not changed), so that oneof only applies to an actual
    // address change. Instead flip via the two already-#148-proven hops: generate
    // a fresh code with `returnCode` (Zitadel sends nothing — it returns the code)
    // and immediately verify it BFF-side (`/email/verify`). The code lives in a
    // local for the in-flight verify only, never logged or persisted (EARS-30).
    //
    // 003 EARS-35: preserve the adapter's boolean, no-throw contract by resolving
    // `false` when verification cannot be completed, including non-2xx responses,
    // missing response data, and network faults.
    try {
      const user = await this.getUserOrThrow(sub);
      if (!user?.email || user.emailVerified) return false;
      const res = await this.fetchImpl(
        this.url(`/v2/users/${sub}/email/resend`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ returnCode: {} }),
        },
      );
      if (!res.ok) return false;
      const code = ZitadelIdpClient.extractReturnedCode(await res.json());
      if (!code) return false;
      return await this.verifyEmail(sub, code);
    } catch {
      return false;
    }
  }

  async verifyPhone(sub: string, code: string): Promise<boolean> {
    // #148 wire-shape delta on the phone verify hop, by parity with email:
    // `POST /v2/users/{id}/phone/verify` (the old `/phone/_verify` is the same
    // 404 bug class). Not live-verified (no SMS provider on the dev-stand).
    const res = await this.fetchImpl(
      this.url(`/v2/users/${sub}/phone/verify`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ verificationCode: code }),
      },
    );
    return res.ok;
  }

  async passwordLogin(
    identifier: string,
    password: string,
  ): Promise<PasswordLoginResult> {
    // Zitadel Session v2: POST /v2/sessions with a user + password check. A
    // failed check (unknown loginName / wrong password) is a non-2xx — resolve
    // it to `rejected` so the caller stays enumeration-safe (EARS-16); the
    // password lockout is off, guessing is throttled (003 EARS-15). The session
    // that comes back has already passed its check (design §3).
    const userCheck = await this.signInUserCheck(
      normalizeSignInIdentifier(identifier),
    );
    if (!userCheck) return { outcome: "rejected" };
    const res = await this.fetchImpl(this.url("/v2/sessions"), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        checks: {
          user: userCheck,
          password: { password },
        },
      }),
    });
    if (!res.ok) return { outcome: "rejected" };
    const data = (await res.json()) as {
      sessionId?: string;
      sessionToken?: string;
      factors?: { user?: { id?: string } };
    };
    const zitadelSessionId = data.sessionId;
    if (!zitadelSessionId) return { outcome: "rejected" };
    // Live wire-shape delta (#145, vs Zitadel v4.15): the `POST /v2/sessions`
    // RESPONSE carries only `sessionId`/`sessionToken` — it does NOT echo the
    // `factors` object (that was assumed by the merged #86/#122 code). The
    // checked user's id (our `sub`) lives on the session resource, read via a
    // follow-up `GET /v2/sessions/{id}`. We prefer the POST body when present
    // (kept for the unit fake) and fall back to the GET for the real instance.
    let sub = data.factors?.user?.id;
    if (!sub) sub = await this.fetchSessionUserId(zitadelSessionId);
    if (!sub) return { outcome: "rejected" };
    // Thread the checked-session token through the port handle (#143): it rides
    // the returned {@link IdpSession} straight into the downstream OIDC exchange,
    // instead of a hidden per-adapter cache. A missing token yields an empty
    // string here, which `exchangeSessionForTokens` then fails closed on.
    return {
      outcome: "authenticated",
      session: {
        zitadelSessionId,
        sub,
        sessionToken: data.sessionToken ?? "",
      },
    };
  }

  /**
   * Read the checked user's id (`factors.user.id`) off an existing session via
   * `GET /v2/sessions/{id}` — needed because the `POST /v2/sessions` response
   * omits `factors` on the live Zitadel v4 (#145). Returns `null` on any non-2xx
   * so `passwordLogin` stays enumeration-safe (falls through to `rejected`).
   */
  private async fetchSessionUserId(
    zitadelSessionId: string,
  ): Promise<string | undefined> {
    const res = await this.fetchImpl(
      this.url(`/v2/sessions/${zitadelSessionId}`),
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      session?: { factors?: { user?: { id?: string } } };
    };
    return data.session?.factors?.user?.id;
  }

  /**
   * 011 EARS-3: `DELETE /v2/sessions/{id}` — drop a checked session the BFF
   * decided not to honour. The Session v2 delete is authorized by the session's
   * own `sessionToken` (the same proof-of-check the OIDC exchange presents), so
   * the whole port handle is taken rather than a bare id.
   *
   * Fail-soft by contract: a non-2xx or a transport error is swallowed, because
   * the caller has already resolved to the uniform refusal and must answer
   * identically (and in the same time envelope) whether or not the IdP-side
   * cleanup succeeded (EARS-16). The session it failed to delete expires on
   * Zitadel's own session lifetime.
   */
  async terminateSession(session: IdpSession): Promise<void> {
    const { zitadelSessionId, sessionToken } = session;
    if (!zitadelSessionId || !sessionToken) return;
    try {
      await this.fetchImpl(this.url(`/v2/sessions/${zitadelSessionId}`), {
        method: "DELETE",
        headers: this.headers(),
        body: JSON.stringify({ sessionToken }),
      });
    } catch {
      // Cleanup is best-effort — never a second failure mode on a refusal path.
    }
  }

  /** OIDC-application config the token/refresh grants require, or throw if absent. */
  private requireOidcApp(): {
    clientId: string;
    redirectUri: string;
  } {
    if (!this.config.clientId || !this.config.redirectUri) {
      throw new Error(
        "zitadel OIDC application config (IDP_CLIENT_ID / redirect URI) is not set; cannot complete the token exchange (design §3, §11)",
      );
    }
    return {
      clientId: this.config.clientId,
      redirectUri: this.config.redirectUri,
    };
  }

  /**
   * Form-encode the confidential-client token-endpoint auth. Zitadel accepts
   * `client_secret_post`; the secret is optional only for a public/PKCE client
   * (not the v1 BFF, which is confidential).
   */
  private tokenAuthParams(): Record<string, string> {
    const params: Record<string, string> = {
      client_id: this.config.clientId ?? "",
    };
    if (this.config.clientSecret)
      params["client_secret"] = this.config.clientSecret;
    return params;
  }

  /** Read a `Location`/`location` header from either a Headers object or a plain map. */
  private readLocation(res: {
    headers?: { get?(name: string): string | null } | Record<string, string>;
  }): string | null {
    const h = res.headers;
    if (!h) return null;
    if (typeof (h as { get?: unknown }).get === "function") {
      return (h as { get(name: string): string | null }).get("location");
    }
    const map = h as Record<string, string>;
    return map["location"] ?? map["Location"] ?? null;
  }

  /**
   * EARS-8 (design §3): turn a checked Zitadel session into OIDC tokens via the
   * authorize-with-session → code → token-endpoint dance.
   *
   * 1. `GET /oauth/v2/authorize` (redirect=manual) → a 302 whose `Location`
   *    carries the `authRequest` id (the pending OIDC auth request).
   * 2. `POST /v2/oidc/auth_requests/{id}` `{ session: { sessionId, sessionToken } }`
   *    links the checked session and returns a `callbackUrl` carrying the `code`.
   * 3. `POST /oauth/v2/token` (authorization_code grant) → access + rotating
   *    refresh + id_token; claims (`sub`, `roles[]`, `mfa`) are parsed from the
   *    id_token.
   *
   * Fails closed (throws, mints nothing) on any missing config, missing session
   * token, or non-2xx — never an open gate (ADR-0001 §7).
   *
   * #143: the checked-session token now arrives on the {@link IdpSession} handle
   * (`session.sessionToken`) rather than a hidden per-adapter cache — the token is
   * threaded explicitly end-to-end and consumed here, single-use, in the same
   * request as the login.
   */
  async exchangeSessionForTokens(session: IdpSession): Promise<IdpTokens> {
    const { clientId, redirectUri } = this.requireOidcApp();
    const { zitadelSessionId, sessionToken } = session;
    if (!sessionToken) {
      // Fail closed exactly as before: an empty/absent proof-of-check token
      // cannot link the OIDC auth request, so we mint nothing (ADR-0001 §7).
      throw new Error(
        "no checked-session token on the session handle; cannot complete the OIDC exchange",
      );
    }

    // 1. Start the OIDC auth request; read (do not follow) the redirect.
    const scopes = (this.config.scopes ?? DEFAULT_OIDC_SCOPES).join(" ");
    const authorizeQuery = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes,
      prompt: "none",
    });
    const authorizeRes = await this.fetchImpl(
      this.url(`/oauth/v2/authorize?${authorizeQuery.toString()}`),
      { method: "GET", headers: this.headers(), redirect: "manual" },
    );
    const location = this.readLocation(authorizeRes);
    // Live wire-shape delta (#145, vs Zitadel v4.15): the authorize 302
    // redirects to the login-UI page carrying `authRequestID` (capital `ID`,
    // e.g. `/ui/login/login?authRequestID=<id>`), not the lowercase
    // `authRequest` the merged #122 code parsed. Read both (the canonical live
    // `authRequestID` first, `authRequest` kept for back-compat / the fake).
    const locationParams = location
      ? new URLSearchParams(location.split("?")[1] ?? "")
      : null;
    const authRequestId =
      locationParams?.get("authRequestID") ??
      locationParams?.get("authRequest") ??
      null;
    if (!authRequestId) {
      throw new Error("zitadel authorize did not yield an authRequest id");
    }

    // 2. Link the checked session → callbackUrl with the code.
    const linkRes = await this.fetchImpl(
      this.url(`/v2/oidc/auth_requests/${authRequestId}`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          session: { sessionId: zitadelSessionId, sessionToken },
        }),
      },
    );
    if (!linkRes.ok) {
      throw new Error(
        `zitadel auth_request link failed: HTTP ${linkRes.status}`,
      );
    }
    const linkData = (await linkRes.json()) as { callbackUrl?: string };
    const code = linkData.callbackUrl
      ? new URLSearchParams(linkData.callbackUrl.split("?")[1] ?? "").get(
          "code",
        )
      : null;
    if (!code) {
      throw new Error("zitadel auth_request callback carried no code");
    }

    // 3. Exchange the code for tokens.
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      ...this.tokenAuthParams(),
    });
    const tokenRes = await this.fetchImpl(this.url("/oauth/v2/token"), {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.config.serviceToken}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: tokenBody.toString(),
    });
    if (!tokenRes.ok) {
      throw new Error(`zitadel token endpoint failed: HTTP ${tokenRes.status}`);
    }
    const data = (await tokenRes.json()) as OidcTokenResponse;
    if (!data.access_token || !data.refresh_token) {
      throw new Error("zitadel token response missing access/refresh token");
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresInSeconds: data.expires_in ?? 0,
      claims: parseIdpClaims(data.id_token ?? ""),
    };
  }

  /**
   * The Session v2 `user` check for a sign-in identifier: an email by its
   * login name, a phone only as the account it signs in ({@link phoneAccount})
   * — `null` when there is none, so the caller rejects without a session hop.
   */
  private async signInUserCheck(
    identifier: string,
  ): Promise<{ loginName: string } | { userId: string } | null> {
    if (!isPhoneIdentifier(identifier)) return { loginName: identifier };
    const account = await this.phoneAccount(identifier);
    return typeof account === "string" ? null : { userId: account.userId };
  }

  /**
   * 003 EARS-5/7/53/58: the one answer to «whom does this phone sign in», for a
   * password, an SMS code and a reset alike: the account that holds `phone`
   * confirmed and whose e-mail is confirmed. The mirror names it and the IdP
   * user, read by id, has to agree, because either can be behind the other (a
   * failed displacement write, a console change). Otherwise the reason, as the
   * {@link SmsSendOutcome} it means for a send; without a directory wired no
   * phone is an account's. Throws only when the IdP gave no answer in time.
   */
  private async phoneAccount(
    phone: string,
    onFault?: CodeSendFaultSink,
  ): Promise<
    | { userId: string; email: string | undefined }
    | Exclude<SmsSendOutcome, "sent">
  > {
    if (!this.config.confirmedPhones || namesNoAccount(phone))
      return "unconfirmed";
    const holder = await this.config.confirmedPhones.accountFor(phone);
    if (!holder) return "unconfirmed";
    if (!holder.emailVerified) return "email_unverified";
    let user: IdpUser | null;
    try {
      user = await this.getUserOrThrow(holder.sub);
    } catch (error) {
      if (isDeadlineFailure(error)) throw error;
      onFault?.(
        error instanceof UserReadRefused ? { status: error.status } : { error },
      );
      return "failed";
    }
    if (user?.phone !== phone || !user.phoneVerified) return "unconfirmed";
    if (!user.emailVerified) return "email_unverified";
    return { userId: user.sub, email: user.email };
  }

  /**
   * Resolve an identifier (email or phone) to a Zitadel `userId`, or `null` if no
   * user matches. Uses the User v2 search on the matching channel
   * ({@link identifierQuery} — email matched case-insensitively). Fails closed — any non-2xx or empty result is `null`.
   */
  private async resolveUserId(identifier: string): Promise<string | null> {
    if (namesNoAccount(identifier)) return null;
    const query = identifierQuery(identifier);
    const res = await this.fetchImpl(this.url("/v2/users"), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ queries: [query] }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: Array<{ userId?: string }> };
    return data.result?.[0]?.userId ?? null;
  }

  /**
   * Resolve an identifier (email or phone) to a Zitadel user's `{ userId,
   * emailVerified, email }`, or `null` if no user matches (003 EARS-41,
   * #3525). Mirror first: for an email identifier the `users` mirror
   * ({@link RegisteredEmailDirectory}, written by registration before the
   * code is mailed) names the subject, which is read by id
   * (`GET /v2/users/{id}`, see {@link registeredEmailUser}) — so a code
   * submitted or a resend requested right after sign-up never depends on the
   * eventually consistent user search. A phone identifier is answered by
   * {@link phoneAccount}. The User v2 search (`POST /v2/users`)
   * answers only the fallback cases: no directory bound, a mirror miss, a mirror lookup failure, a failed GET by id, or an id or
   * address mismatch between the mirror row and the IdP user. The verified
   * flag lets {@link resendEmailVerification} skip an already-verified
   * registrant; the address is the delivery destination the `returnCode` hops
   * need (EARS-29 — a phone-keyed reset still emails the stored address).
   * Fails closed — any non-2xx or empty result is `null` — so the callers stay
   * enumeration-safe (an unknown identifier looks like a hiccup). `onFault`
   * hears, at most once, of a fault behind a `null`; an account that does not
   * exist is not one, and neither is a mirror fault the search made up for.
   */
  private async resolveUserVerification(
    identifier: string,
    signal?: AbortSignal,
    onFault?: CodeSendFaultSink,
  ): Promise<{
    userId: string;
    emailVerified: boolean;
    email: string | undefined;
  } | null> {
    if (namesNoAccount(identifier)) return null;
    if (isPhoneIdentifier(identifier)) {
      const account = await this.phoneAccount(identifier, onFault);
      return typeof account === "string"
        ? null
        : { ...account, emailVerified: true };
    }
    // 003 EARS-41 (#3525): the User v2 search reads an asynchronously updated
    // projection, which may not yet hold a user created a second ago — a code
    // entered (or a resend clicked) right after sign-up would then be refused.
    // The mirror row is written before the code is mailed, so it names the
    // subject first, and the subject is read by id (`GET /v2/users/{id}`,
    // which brings its projection up to date before answering). The search
    // stays only for a mirror miss — an account created outside our
    // registration (console, import) has no mirror row until a sweep heals it.
    const mirrorFaults: CodeSendFault[] = [];
    const directory = this.config.registeredEmails;
    if (directory) {
      const registered = await this.registeredEmailUser(
        directory,
        identifier,
        signal,
        (fault) => mirrorFaults.push(fault),
      );
      if (registered) return registered;
    }
    const res = await this.fetchImpl(this.url("/v2/users"), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ queries: [identifierQuery(identifier)] }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      onFault?.(faultToReport(mirrorFaults[0], { status: res.status }));
      return null;
    }
    const data = (await res.json()) as {
      result?: Array<{
        userId?: string;
        human?: { email?: { email?: string; isVerified?: boolean } };
      }>;
    };
    const hit = data.result?.[0];
    if (!hit?.userId) {
      if (mirrorFaults[0]) onFault?.(mirrorFaults[0]);
      return null;
    }
    return {
      userId: hit.userId,
      emailVerified: hit.human?.email?.isVerified ?? false,
      email: hit.human?.email?.email,
    };
  }

  /**
   * 003 EARS-41 (#3525): the mirror-registered account of an email identifier,
   * read by id, or `null` (a mirror miss, any fault, or
   * an IdP address that is not this identifier — a stale row never names
   * another account). `null` sends the caller to the IdP search. `onFault`
   * hears of a fault; a 404 (the mirror still names a removed user) is a miss.
   */
  private async registeredEmailUser(
    directory: RegisteredEmailDirectory,
    identifier: string,
    signal: AbortSignal | undefined,
    onFault: CodeSendFaultSink,
  ): Promise<{
    userId: string;
    emailVerified: boolean;
    email: string | undefined;
  } | null> {
    try {
      const sub = await directory.subjectFor(identifier);
      if (!sub) return null;
      const res = await this.fetchImpl(
        this.url(`/v2/users/${encodeURIComponent(sub)}`),
        {
          method: "GET",
          headers: this.headers(),
          ...(signal ? { signal } : {}),
        },
      );
      if (!res.ok) {
        if (res.status !== 404) onFault({ status: res.status });
        return null;
      }
      const data = (await res.json()) as {
        user?: {
          userId?: string;
          human?: { email?: { email?: string; isVerified?: boolean } };
        };
      };
      const email = data.user?.human?.email?.email;
      if (
        data.user?.userId !== sub ||
        email?.toLowerCase() !== identifier.toLowerCase()
      ) {
        return null;
      }
      return {
        userId: sub,
        emailVerified: data.user.human?.email?.isVerified ?? false,
        email,
      };
    } catch (error) {
      onFault({ error });
      return null;
    }
  }

  /** One {@link codeSendFailureLine} for a code that did not go out (#4819). */
  private logCodeNotSent(
    flow: CodeSendFlow,
    step: CodeSendStep,
    fault: CodeSendFault,
    signal?: AbortSignal,
  ): void {
    this.logger.error(
      codeSendFailureLine(flow, step, fault, signal?.aborted ?? false),
    );
  }

  async resendEmailVerification(identifier: string): Promise<boolean> {
    return this.withEmailRequestDeadline((signal) =>
      this.deliverResentEmailVerification(identifier, signal),
    );
  }

  private async deliverResentEmailVerification(
    identifier: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    // 003 EARS-25 (amended): re-issue, enumeration-safely, the code that fits
    // the account state — the verification code for an unverified account, the
    // login code for a verified one (a re-registrant onto a verified address
    // reaches the same code step and its resend). Mirror `requestPasswordReset`'s
    // discipline — resolve the identifier internally and NEVER throw or branch on
    // existence so the caller's ack/timing is not an oracle (EARS-16). An unknown
    // identifier or any provider hiccup is a silent no-op. The boolean is a
    // server-side ledger decision (whether an `otp.sent` row is owed), never
    // reflected into the response.
    let step: CodeSendStep | null = "lookup";
    try {
      const user = await this.resolveUserVerification(
        identifier,
        signal,
        (fault) =>
          this.logCodeNotSent("email_verification", "lookup", fault, signal),
      );
      if (!user) return false;
      // Verified: arm a fresh `otp_email` login challenge (EARS-6) and mail its
      // code in the sign-in mail; `true` only when the challenge was armed.
      if (user.emailVerified) {
        return await this.requestOtpChallenge(identifier, "otpEmail");
      }
      // The same `returnCode` hop the EARS-1/3 cascade uses (#910, EARS-29):
      // Zitadel re-issues + returns the fresh code (invalidating the previous
      // one) and sends nothing; the BFF mailer delivers the same §13.3
      // artifact. A failed hop, a code-less 2xx, or a failed mailer dispatch
      // all mean no code was delivered, so no ledger row is owed: report
      // `false` rather than throw (the caller's response stays identical).
      step = "issue";
      const res = await this.fetchImpl(
        this.url(`/v2/users/${user.userId}/email/resend`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ returnCode: {} }),
          signal,
        },
      );
      if (!res.ok) {
        this.logCodeNotSent("email_verification", step, { status: res.status });
        return false;
      }
      // EARS-30: in-memory for the in-flight send only; never logged/persisted.
      const code = ZitadelIdpClient.extractReturnedCode(await res.json());
      if (!code) {
        this.logCodeNotSent("email_verification", step, "no_code");
        return false;
      }
      step = null;
      const to = user.email ?? identifier;
      await this.requireMailer().sendVerificationCodeEmail(
        { email: to, account: { idpSubject: user.userId } },
        code,
      );
      return true;
    } catch (error) {
      if (step)
        this.logCodeNotSent("email_verification", step, { error }, signal);
      // A thrown fetch or mailer failure (network hiccup, SMTP outage) is
      // indistinguishable from success to the caller — swallow it, exactly like
      // `requestPasswordReset`'s catch, and report no send so no ledger row is
      // written. The swallow also guarantees the code cannot leak via an error.
      return false;
    }
  }

  async requestPasswordReset(identifier: string): Promise<void> {
    return this.withEmailRequestDeadline((signal) =>
      this.deliverPasswordReset(identifier, signal),
    );
  }

  private async deliverPasswordReset(
    identifier: string,
    signal: AbortSignal,
  ): Promise<void> {
    // Zitadel User v2: POST /v2/users/{userId}/password_reset with the
    // `PasswordResetRequest` oneof `returnCode` (#910, EARS-11/29): Zitadel
    // generates/stores/expires/verifies the reset code but SENDS NOTHING — the
    // BFF mailer delivers the §13.4 branded, Russian, code-only, fully
    // link-free artifact to the user's stored email. The former
    // `sendLink.urlTemplate` hop (#880) is retired: a Zitadel-rendered reset
    // mail no longer exists for this product. Every step is best-effort and
    // swallowed: an unknown identifier, a provider error, a code-less 2xx, or
    // a mailer failure must produce the IDENTICAL outcome as success so the
    // BFF response is not an existence oracle (EARS-11/16) — and the swallow
    // guarantees the transiting code cannot leak via a thrown error (EARS-30).
    let step: CodeSendStep | null = "lookup";
    try {
      const user = await this.resolveUserVerification(
        identifier,
        signal,
        (fault) =>
          this.logCodeNotSent("password_reset", "lookup", fault, signal),
      );
      if (!user) return;
      step = "issue";
      const res = await this.fetchImpl(
        this.url(`/v2/users/${user.userId}/password_reset`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ returnCode: {} }),
          signal,
        },
      );
      if (!res.ok) {
        this.logCodeNotSent("password_reset", step, { status: res.status });
        return;
      }
      // EARS-30: in-memory for the in-flight send only; never logged/persisted.
      const code = ZitadelIdpClient.extractReturnedCode(await res.json());
      if (!code) {
        this.logCodeNotSent("password_reset", step, "no_code");
        return;
      }
      step = null;
      // Delivery goes to the user's STORED address (a phone-keyed reset still
      // emails the account email); fall back to an email-shaped identifier.
      const to = user.email ?? (identifier.includes("@") ? identifier : null);
      if (!to) return;
      await this.requireMailer().sendPasswordResetCodeEmail(
        { email: to, account: { idpSubject: user.userId } },
        code,
      );
    } catch (error) {
      // Swallowed by design — see the contract note above.
      if (step) this.logCodeNotSent("password_reset", step, { error }, signal);
    }
  }

  async requestSmsPasswordReset(phone: string): Promise<SmsSendOutcome> {
    // 003 EARS-53 (design → Password reset by SMS). {@link phoneAccount} reads
    // the IdP user immediately before the send, because Zitadel texts the reset
    // code to the user's LAST phone whether or not it is verified. Only an
    // account whose email is verified is sent to: the completion resolves an
    // email and a phone identifier to the same user and the same per-user code,
    // so an SMS code on an unproven mailbox would let EARS-35 verify it. The send is
    // the `sendLink` medium with `NOTIFICATION_TYPE_SMS`: Zitadel generates the
    // code (`PASSWORD_RESET_CODE`), renders the `passwordreset` message text
    // and hands it to the active SMS provider; the code is not returned, so it
    // never transits the BFF (EARS-30). Never throws (EARS-16).
    let step: CodeSendStep = "lookup";
    try {
      const account = await this.phoneAccount(phone, (fault) =>
        this.logCodeNotSent("password_reset_sms", "lookup", fault),
      );
      if (typeof account === "string") return account;
      const sub = account.userId;
      step = "issue";
      const res = await this.fetchImpl(
        this.url(`/v2/users/${sub}/password_reset`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({
            sendLink: { notificationType: "NOTIFICATION_TYPE_SMS" },
          }),
        },
      );
      if (res.ok) {
        this.logSmsRequested(sub, "password-reset-code-sms.v1");
        return "sent";
      }
      this.logCodeNotSent("password_reset_sms", step, { status: res.status });
      return "failed";
    } catch (error) {
      this.logCodeNotSent("password_reset_sms", step, { error });
      return "failed";
    }
  }

  async completePasswordReset(
    identifier: string,
    code: string,
    newPassword: string,
    beforeFirst: BeforeFirstConfirmation,
  ): Promise<PasswordResetSubmission | null> {
    // Zitadel User v2: POST /v2/users/{userId}/password with the verificationCode
    // from the reset flow sets the new password. A non-2xx (bad/expired code) or
    // an unknown identifier both resolve to `null` — indistinguishable, generic
    // (EARS-16). The IdP owns the password and the code check (design §2).
    // The e-mail state is the one from before the password is set (EARS-35).
    const user = await this.resolveUserVerification(identifier);
    if (!user) return null;
    const { userId } = user;
    if (!user.emailVerified && !(await beforeFirst(userId))) return null;
    const res = await this.unboundedFetch(
      this.url(`/v2/users/${userId}/password`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          newPassword: { password: newPassword },
          verificationCode: code,
        }),
      },
    );
    if (!res.ok) return null;
    // From here on the password has changed: whatever the session step does, the
    // caller learns the subject and ends its older sessions (#4883).
    return {
      sub: userId,
      emailWasVerified: user.emailVerified,
      session: await this.sessionAfterReset(
        identifier,
        userId,
        newPassword,
      ).catch(() => null),
    };
  }

  private async sessionAfterReset(
    identifier: string,
    userId: string,
    newPassword: string,
  ): Promise<IdpSession | null> {
    // #221: auto-login after reset — create a CHECKED session for the subject by
    // running the same password check `passwordLogin` does, now with the
    // just-set password. `POST /v2/sessions` with a `user` + `password` check
    // returns `sessionId` + `sessionToken`; #143 threads that token through the
    // returned {@link IdpSession} handle (no adapter cache) so the BFF mints a
    // fresh session via the shared establishment hop. `null` only if no session
    // could be checked.
    const sessionRes = await this.fetchImpl(this.url("/v2/sessions"), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        checks: {
          user: isPhoneIdentifier(identifier)
            ? { userId }
            : { loginName: identifier },
          password: { password: newPassword },
        },
      }),
    });
    if (!sessionRes.ok) return null;
    const data = (await sessionRes.json()) as {
      sessionId?: string;
      sessionToken?: string;
      factors?: { user?: { id?: string } };
    };
    const zitadelSessionId = data.sessionId;
    if (!zitadelSessionId) return null;
    let sub = data.factors?.user?.id;
    if (!sub) sub = await this.fetchSessionUserId(zitadelSessionId);
    if (!sub) return null;
    return { zitadelSessionId, sub, sessionToken: data.sessionToken ?? "" };
  }

  // ── Passwordless login OTP (EARS-6/7) — design §3, §6; live-wired #153 ──
  // Zitadel login OTP is Session v2: create a session with a `user` check and an
  // `otpEmail`/`otpSms` challenge (email returns the code to the BFF mailer;
  // SMS uses the native notifier),
  // then update the same session with the submitted code, then exchange the
  // checked session for tokens (the shared `exchangeSessionForTokens` hop). The
  // challenge is bound to a server-side session carried between the request and
  // verify calls (two distinct HTTP requests) via the shared
  // `otpChallengeStore` (#410 — Redis-backed under scale-out) after #143 folded
  // `sessionTokens` into the port handle; the adapter itself keeps no
  // cross-request state.
  //
  // Wire-shape risk note (same class as #122 → corrected by #145/#148 live): the
  // exact Session-v2 field names/paths below are PINNED DETERMINISTICALLY BY THE
  // UNIT SPEC but AWAIT LIVE CONFIRMATION against the dev-stand — a follow-up may
  // adjust the precise shape (the accepted #122→#145/#148 precedent). Fail-closed
  // discipline holds throughout: request* never throws (enumeration-safe),
  // loginWith* returns null on any miss.

  /**
   * Ensure the user carries the email/SMS one-time-code factor the `otpEmail`/
   * `otpSms` session challenge requires. Live wire-shape delta (#153, vs Zitadel
   * v4.15): a `POST /v2/sessions` `otpEmail` challenge on a user who has only a
   * password rejects with `COMMAND-JKLJ3 "Multifactor OTP (OneTimePassword) isn't
   * ready"` — the challenge presupposes the factor is registered. Registering it
   * is `POST /v2/users/{id}/{otp_email|otp_sms}`; a 409 means it already exists,
   * which is the converged state we want (idempotent). Enumeration-safe by
   * inheritance: any non-2xx other than 409 is left for the create hop to handle
   * (it will then no-op), and the caller still resolves void.
   */
  private async ensureOtpFactor(
    userId: string,
    challenge: "otpEmail" | "otpSms",
  ): Promise<{ status: number }> {
    const factor = challenge === "otpEmail" ? "otp_email" : "otp_sms";
    const { status } = await this.fetchImpl(
      this.url(`/v2/users/${userId}/${factor}`),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({}),
      },
    );
    // 2xx (just registered) and 409 (already present) are both the desired
    // converged state; any other status simply leaves the factor unregistered and
    // the following challenge create no-ops — still enumeration-safe. The status
    // goes back so that the refusal it causes is logged by its cause.
    return { status };
  }

  /** The `otpEmail`/`otpSms` challenge oneof Zitadel's `POST /v2/sessions` accepts. */
  private async requestOtpChallenge(
    identifier: string,
    challenge: "otpEmail" | "otpSms",
    deliver?: (to: MailRecipient, code: string) => Promise<void>,
  ): Promise<boolean> {
    return (
      (await this.armOtpChallenge(identifier, challenge, deliver)) === "armed"
    );
  }

  /**
   * {@link requestOtpChallenge} with the reason a challenge was not armed, as
   * the {@link SmsSendOutcome} the SMS path needs for 003 EARS-56:
   * `unconfirmed` when the identifier names no account, `email_unverified` when
   * its phone signs nobody in yet ({@link phoneAccount}), `failed` for any
   * provider or store fault.
   */
  private async armOtpChallenge(
    identifier: string,
    challenge: "otpEmail" | "otpSms",
    deliver?: (to: MailRecipient, code: string) => Promise<void>,
  ): Promise<"armed" | Exclude<SmsSendOutcome, "sent">> {
    // Enumeration-safe like `requestPasswordReset`: an unknown identifier (no
    // user) is a silent no-op, and ANY provider error still resolves — the
    // caller's acknowledgement must never become an existence/health oracle
    // (EARS-6/7/16). A code is sent only if the user exists, but the caller can't
    // tell which. Resolves `true` only when a challenge was armed (a code was
    // issued) — a server-side ledger decision, never reflected to a client.
    const flow = challenge === "otpEmail" ? "login_email" : "login_sms";
    const onLookupFault: CodeSendFaultSink = (fault) =>
      this.logCodeNotSent(flow, "lookup", fault);
    let step: CodeSendStep | null = "lookup";
    try {
      const user =
        challenge === "otpEmail"
          ? ((await this.resolveUserVerification(
              identifier,
              undefined,
              onLookupFault,
            )) ?? "unconfirmed")
          : await this.phoneAccount(identifier, onLookupFault);
      if (typeof user === "string") return user;
      const { userId } = user;
      step = "issue";
      const factor = await this.ensureOtpFactor(userId, challenge);
      // 003 EARS-6/29: the email code returns to the BFF mailer (Zitadel sends
      // nothing); SMS keeps its native notifier and unchanged challenge.
      const challengeBody = challenge === "otpEmail" ? { returnCode: {} } : {};
      const res = await this.fetchImpl(this.url("/v2/sessions"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          checks: { user: { userId } },
          challenges: { [challenge]: challengeBody },
        }),
      });
      if (!res.ok) {
        this.logCodeNotSent(
          flow,
          step,
          faultToReport(factor, { status: res.status }),
        );
        return "failed";
      }
      const data = (await res.json()) as {
        sessionId?: string;
        sessionToken?: string;
        challenges?: { otpEmail?: string };
      };
      const code = data.challenges?.otpEmail;
      if (
        !data.sessionId ||
        !data.sessionToken ||
        (challenge === "otpEmail" && (typeof code !== "string" || !code))
      ) {
        this.logCodeNotSent(flow, step, "no_code");
        return "failed";
      }
      // A store write failure (e.g. Redis blip) falls into the enclosing catch
      // below — still `failed`, enumeration-safe (a store outage must not become a
      // health oracle either).
      step = "store";
      await this.otpChallengeStore.set(identifier.toLowerCase(), {
        sessionId: data.sessionId,
        sessionToken: data.sessionToken,
        sub: userId,
      });
      step = null;
      if (challenge === "otpEmail") {
        // Off the acknowledgement path: SMTP latency/failure is not an oracle.
        // Transport diagnostics already scrub secrets; never log the code here.
        const to: MailRecipient = {
          email: user.email ?? identifier,
          account: { idpSubject: userId },
        };
        const send =
          deliver ??
          ((addr: MailRecipient, c: string) =>
            this.requireMailer().sendLoginCodeEmail(addr, c));
        void send(to, code!).catch(() => {});
      } else {
        this.logSmsRequested(userId, "login-code-sms.v1");
      }
      return "armed";
    } catch (error) {
      if (step) this.logCodeNotSent(flow, step, { error });
      // A thrown fetch (network hiccup) is indistinguishable from success to the
      // caller — swallow it, exactly like `requestPasswordReset`'s `.catch`.
      return "failed";
    }
  }

  /**
   * Verify a login OTP against the cached challenge for `identifier` and, on
   * success, hand the now-checked session to the OIDC exchange. Returns the
   * checked {@link IdpSession} or `null` on any miss (no live challenge /
   * wrong-or-expired code), all indistinguishable (EARS-16). With `sub` given, a
   * challenge made for another account is dropped before the code is checked.
   */
  private async loginWithOtpChallenge(
    identifier: string,
    code: string,
    check: "otpEmail" | "otpSms",
    sub?: string,
  ): Promise<IdpSession | null> {
    const key = identifier.toLowerCase();
    const challenge = await this.otpChallengeStore.get(key);
    // No prior `request*Otp` for this identifier (or an unknown identifier, which
    // armed nothing) → null, indistinguishable from a wrong code (EARS-16).
    if (!challenge) return null;
    if (sub !== undefined && challenge.sub !== sub) {
      await this.otpChallengeStore.delete(key);
      return null;
    }
    // Verify the code by updating the session: `PATCH /v2/sessions/{sessionId}`
    // body `{ sessionToken, checks: { otpEmail: { code } } }` (SMS: `{ otpSms: {
    // code } }`). Live wire-shape delta (#153, vs Zitadel v4.15): the session
    // *update* verb is PATCH, not POST — a POST to an existing session resource
    // returns `405 Method Not Allowed` (proven on the dev-stand), so a real OTP
    // code never verified. A non-2xx (wrong/expired code) resolves to null
    // (EARS-16); a 2xx returns a FRESH `sessionToken` proving the session passed
    // its OTP check.
    const res = await this.fetchImpl(
      this.url(`/v2/sessions/${challenge.sessionId}`),
      {
        method: "PATCH",
        headers: this.headers(),
        body: JSON.stringify({
          sessionToken: challenge.sessionToken,
          checks: { [check]: { code } },
        }),
      },
    );
    // Drop the challenge ONLY on a successful verify (single-use, mirroring the
    // fake's `loginWith*Otp`). On a failure we KEEP the cached challenge so the
    // user can retry the SAME already-delivered code against the SAME Zitadel
    // session: Zitadel natively owns the attempt-limit, lockout, and code expiry
    // (never reimplement an IdP primitive, EARS-15), so dropping our cache after
    // one wrong digit would re-implement an attempt-limit the IdP already enforces.
    // It would also force a brand-new `requestSmsOtp` per typo, burning a paid SMS
    // send and the EARS-14 toll-fraud budget on every mistake; keeping the
    // challenge lets the retry reuse the already-sent code for free.
    if (!res.ok) return null;
    await this.otpChallengeStore.delete(key);
    const data = (await res.json()) as { sessionToken?: string };
    // Thread the CHECKED-session token through the returned {@link IdpSession}
    // handle (#143) so the downstream `exchangeSessionForTokens(session)` reads it
    // off the handle — no adapter cache. Prefer the fresh token the verify hop
    // re-issues; fall back to the challenge token if the live response omits it
    // (awaiting-live-confirmation — the update may not re-issue a token).
    return {
      zitadelSessionId: challenge.sessionId,
      sub: challenge.sub,
      sessionToken: data.sessionToken ?? challenge.sessionToken,
    };
  }

  async requestEmailOtp(identifier: string): Promise<void> {
    await this.requestOtpChallenge(identifier, "otpEmail");
  }

  async requestEmailLoginCode(
    identifier: string,
    trigger: EmailCodeTrigger = "sign-in",
  ): Promise<EmailLoginOutcome> {
    // EARS-34 (#1131): the email login-code request, branch-aware and
    // enumeration-safe. Resolve the identifier → `sub` + verification state via
    // the same `resolveUserVerification` hop `resendEmailVerification` uses; NEVER
    // throw or branch on existence in a client-visible way (the caller's
    // ack/timing must not become an oracle, EARS-16). Three server-side branches:
    //   • unknown identifier / provider hiccup → silent no-op → "none";
    //   • VERIFIED → arm the `otp_email` login challenge unchanged (EARS-6) →
    //     "challenge";
    //   • existing-UNVERIFIED → re-issue the verify-to-sign-in code (the same
    //     `returnCode` `/email/resend` hop as EARS-25) and dispatch the branded
    //     §13.3 mail FIRE-AND-FORGET off the response path (EARS-29) → "verification".
    // Zitadel arms an `otp_email` LOGIN challenge only for a verified email, so
    // routing the unverified branch to recovery-by-mail (never the challenge) is
    // what closes the historic silent dead-end without any Zitadel-side change
    // (option C rejected, #1131).
    let step: CodeSendStep | null = "lookup";
    try {
      const user = await this.resolveUserVerification(
        identifier,
        undefined,
        (fault) => this.logCodeNotSent("login_email", "lookup", fault),
      );
      if (!user) return "none";
      if (user.emailVerified) {
        // 003 EARS-23: the re-registration mail tells a verified password holder
        // the password is unchanged. An unreadable method list says so too —
        // the mail never promises to save a password the submit may ignore.
        const deliver =
          trigger === "re-registration"
            ? async (to: MailRecipient, code: string) => {
                const passwordKept =
                  (await this.hasPassword(user.userId).catch(() => null)) ??
                  true;
                await this.requireMailer().sendReRegistrationCodeEmail(
                  to,
                  code,
                  { lifetime: "5m", passwordKept },
                );
              }
            : undefined;
        await this.requestOtpChallenge(identifier, "otpEmail", deliver);
        return "challenge";
      }
      // Existing but unverified: obtain the fresh code via `returnCode` (Zitadel
      // generates/stores/expires it and SENDS NOTHING) exactly like
      // `resendEmailVerification`, then hand it to the BFF mailer.
      step = "issue";
      const res = await this.fetchImpl(
        this.url(`/v2/users/${user.userId}/email/resend`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ returnCode: {} }),
        },
      );
      // A failed hop or a code-less 2xx means no code was issued → no ledger row
      // is owed → "none" (still the uniform ack to the caller).
      if (!res.ok) {
        this.logCodeNotSent("login_email", step, { status: res.status });
        return "none";
      }
      // EARS-30: in-memory for the in-flight send only; never logged/persisted.
      const code = ZitadelIdpClient.extractReturnedCode(await res.json());
      if (!code) {
        this.logCodeNotSent("login_email", step, "no_code");
        return "none";
      }
      step = null;
      const to: MailRecipient = {
        email: user.email ?? identifier,
        account: { idpSubject: user.userId },
      };
      // Fire-and-forget OFF the response path (mirroring the EARS-23 notice): SMTP
      // latency, a failover hop, or a total mailer outage (EARS-31) must never
      // differentiate the response or turn into a 500. The code WAS issued above,
      // so the outcome ("verification") — and thus the caller's `otp.sent` ledger
      // row — is decided independently of the send's success (EARS-16/18/30).
      // 003 EARS-34/23 (design §13.5): the verification code travels in the
      // sign-in (or re-registration) mail, stating its 1-hour lifetime.
      const mailer = this.requireMailer();
      const send =
        trigger === "re-registration"
          ? mailer.sendReRegistrationCodeEmail(to, code, {
              lifetime: "1h",
              passwordKept: false,
            })
          : mailer.sendLoginCodeEmail(to, code, "1h");
      void send.catch(() => {
        // Swallowed by design — the transport layer already logs + metrics the
        // provider failure (EARS-32); nothing here alters the response.
      });
      return "verification";
    } catch (error) {
      if (step) this.logCodeNotSent("login_email", step, { error });
      // A thrown fetch (network hiccup) is indistinguishable from success to the
      // caller — swallow it, exactly like `requestOtpChallenge`'s `.catch`, and
      // report no code issued so no ledger row is written.
      return "none";
    }
  }

  loginWithEmailOtp(
    identifier: string,
    code: string,
  ): Promise<IdpSession | null> {
    return this.loginWithOtpChallenge(identifier, code, "otpEmail");
  }

  async submitEmailCode(
    identifier: string,
    code: string,
    beforeFirst: BeforeFirstConfirmation,
    registration?: EmailCodeRegistration,
  ): Promise<EmailCodeSubmission | null> {
    let user: Awaited<ReturnType<typeof this.resolveUserVerification>>;
    try {
      user = await this.resolveUserVerification(identifier);
    } catch (error) {
      // #4883: no answer in time is not a wrong code.
      if (isDeadlineFailure(error)) throw error;
      return null;
    }
    if (!user) return null;
    // Outside the `try` below: its rejection is not a wrong code either.
    if (!user.emailVerified && !(await beforeFirst(user.userId))) return null;
    try {
      if (user.emailVerified) {
        const session = await this.loginWithOtpChallenge(
          identifier,
          code,
          "otpEmail",
        );
        if (!session) return null;
        // 003 EARS-23: set the submitted password only when the account has
        // none; fail-soft — an accepted code never turns into a failure.
        if (registration && "password" in registration) {
          try {
            if ((await this.hasPassword(user.userId)) === false) {
              await this.setPassword(user.userId, registration.password);
            }
          } catch {
            // The session already stands; the owner can set a password later
            // through reset (003 EARS-11/12).
          }
        }
        return { sub: session.sub, verifiedNow: false, session };
      }

      // Unverified (003 EARS-41). Read the credential state BEFORE the code is
      // consumed, so a provider fault leaves the account untouched.
      const submitted =
        registration && "password" in registration
          ? registration.password
          : undefined;
      // The sign-in host's warm proof keeps the pre-verification password of
      // exactly the account its form state recorded as created there.
      const keep =
        registration !== undefined &&
        "keepPasswordOf" in registration &&
        registration.keepPasswordOf === user.userId;
      let invalidate = false;
      if (submitted === undefined && !keep) {
        const has = await this.hasPassword(user.userId);
        if (has === null) return null;
        invalidate = has;
      }
      if (!(await this.verifyEmail(user.userId, code))) return null;
      // Lead security decision (003 EARS-41): no pre-verification password
      // survives the first accepted code. Zitadel v4.15 serves no password
      // removal (DELETE on the password resource is 405, proven live #2556), so
      // invalidation is SetPassword with a random, never-recorded value.
      const verified = { sub: user.userId, verifiedNow: true };
      if (submitted !== undefined || invalidate) {
        const outcome = await this.replacePreVerificationPassword(
          user.userId,
          submitted,
        );
        if (outcome === "failed")
          return { ...verified, session: null, passwordOwed: true };
      }
      try {
        const session = await this.armAndCompleteEmailOtpSession(user.userId);
        return { ...verified, session };
      } catch {
        // #4883: the address is verified already, so the caller must still flip
        // the mirror and revoke (EARS-41) before it answers as unavailable.
        return { ...verified, session: null, unanswered: true };
      }
    } catch (error) {
      // #4883: no answer in time is not a wrong code.
      if (isDeadlineFailure(error)) throw error;
      return null;
    }
  }

  async replacePassword(
    sub: string,
    submitted?: string,
  ): Promise<PasswordReplacement> {
    if (submitted === undefined) {
      const has = await this.hasPassword(sub).catch(() => null);
      if (has === false) return "replaced";
      if (has === null) {
        this.logger.error(
          `003 EARS-41: the password of Zitadel user ${sub} could not be read while its e-mail confirmation was being finished; no session was issued`,
        );
        return "failed";
      }
    }
    return this.replacePreVerificationPassword(sub, submitted);
  }

  /**
   * `true`/`false` when Zitadel lists (or does not list) a password method for
   * the user; `null` when the list could not be read. Throws when the IdP gave
   * no answer in time (#4883).
   */
  private async hasPassword(userId: string): Promise<boolean | null> {
    try {
      const res = await this.fetchImpl(
        this.url(`/v2/users/${userId}/authentication_methods`),
        { method: "GET", headers: this.headers() },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { authMethodTypes?: string[] };
      return (data.authMethodTypes ?? []).includes(
        "AUTHENTICATION_METHOD_TYPE_PASSWORD",
      );
    } catch (error) {
      if (isDeadlineFailure(error)) throw error;
      return null;
    }
  }

  /**
   * 003 EARS-41, after the code has already flipped the address to verified:
   * replace the pre-verification password, failing closed. The flip cannot be
   * undone (SetEmail on the current address is rejected, proven live #1131), so
   * the replacement is retried: the submitted password twice, then a random,
   * never-recorded value twice — a password can always be set later through
   * reset (EARS-11/12). `failed` only when every attempt failed: the caller then
   * issues no session and leaves the confirmation unfinished, so the next
   * accepted code or reset replaces it; the error log names the account.
   */
  private async replacePreVerificationPassword(
    userId: string,
    submitted: string | undefined,
  ): Promise<PasswordReplacement> {
    const attempts = [
      ...(submitted === undefined ? [] : [submitted, submitted]),
      ZitadelIdpClient.unrecordedPassword(),
      ZitadelIdpClient.unrecordedPassword(),
    ];
    for (const password of attempts) {
      try {
        if (await this.setPassword(userId, password)) return "replaced";
      } catch {
        // A network fault is one more failed attempt.
      }
    }
    this.logger.error(
      `003 EARS-41: the pre-verification password of Zitadel user ${userId} could not be replaced after its first email verification; no session was issued — the next accepted code or completed reset replaces it`,
    );
    return "failed";
  }

  /** Management SetPassword (no current password, no code) — `true` on 2xx. */
  private async setPassword(
    userId: string,
    password: string,
  ): Promise<boolean> {
    const res = await this.fetchImpl(this.url(`/v2/users/${userId}/password`), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        newPassword: { password, changeRequired: false },
      }),
    });
    return res.ok;
  }

  /**
   * A password nobody holds: 32 random bytes plus one character of each class
   * the Zitadel default complexity policy requires.
   */
  private static unrecordedPassword(): string {
    return `${randomBytes(32).toString("base64url")}aA1!`;
  }

  /**
   * 003 EARS-41 (design amendment): establish the session of a just-verified
   * address — arm `otp_email` with `returnCode` (no delivery) and complete the
   * check at once with the returned code, held in a local only (EARS-30).
   */
  private async armAndCompleteEmailOtpSession(
    userId: string,
  ): Promise<IdpSession | null> {
    await this.ensureOtpFactor(userId, "otpEmail");
    const res = await this.fetchImpl(this.url("/v2/sessions"), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        checks: { user: { userId } },
        challenges: { otpEmail: { returnCode: {} } },
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      sessionId?: string;
      sessionToken?: string;
      challenges?: { otpEmail?: string };
    };
    const returned = data.challenges?.otpEmail;
    if (!data.sessionId || !data.sessionToken || !returned) return null;
    const checked = await this.fetchImpl(
      this.url(`/v2/sessions/${data.sessionId}`),
      {
        method: "PATCH",
        headers: this.headers(),
        body: JSON.stringify({
          sessionToken: data.sessionToken,
          checks: { otpEmail: { code: returned } },
        }),
      },
    );
    if (!checked.ok) return null;
    const after = (await checked.json()) as { sessionToken?: string };
    return {
      zitadelSessionId: data.sessionId,
      sub: userId,
      sessionToken: after.sessionToken ?? data.sessionToken,
    };
  }

  async requestSmsOtp(identifier: string): Promise<SmsSendOutcome> {
    // The EARS-14 SMS toll-fraud budget is gated by the CALLER before this hop —
    // a refused send never reaches here, so this method always attempts the
    // native send (no budget logic here, by contract). A phone no account holds
    // confirmed arms nothing (003 EARS-58) and is reported for EARS-56.
    const armed = await this.armOtpChallenge(identifier, "otpSms");
    return armed === "armed" ? "sent" : armed;
  }

  async loginWithSmsOtp(
    identifier: string,
    code: string,
  ): Promise<IdpSession | null> {
    // The phone has to sign the account in now, not only when the code was
    // sent, and it has to be the account the code was sent for (003 EARS-7/58).
    const account = await this.phoneAccount(identifier);
    if (typeof account === "string") return null;
    return this.loginWithOtpChallenge(
      identifier,
      code,
      "otpSms",
      account.userId,
    );
  }

  /**
   * #157/#203: authorize `sub` for the project role `roleKey` via the CURRENT
   * resource API — the v2 **AuthorizationService.CreateAuthorization** (Zitadel's
   * "Role Assignment", which REPLACES the deprecated management-v1 user-grant
   * `POST /management/v1/users/{sub}/grants`). The deprecated v1 RPC and its whole
   * management-v1 user surface are marked `deprecated = true` in the v4.15 proto;
   * the GA v2 replacement is live and functional on the dev-stand (proven #203:
   * a CreateAuthorization for a fresh user returns `{ id, creationDate }` HTTP 200,
   * and the subsequent v1 grant then 409s "already exists" — confirming the v2
   * call genuinely created the assignment).
   *
   * Wire note (#203): in v4.15.0 the GA AuthorizationService is reachable via its
   * connect/gRPC-transcoded URL `POST
   * /zitadel.authorization.v2.AuthorizationService/CreateAuthorization` — the
   * clean `/v2/authorizations` REST alias is NOT yet served by this version's
   * gateway (it 404s, proven live). We call the GA RPC path it actually serves; a
   * later Zitadel may add the REST alias, at which point this URL can be swapped
   * with no body/semantics change. The body is `{ userId, projectId,
   * organizationId, roleKeys: [roleKey] }` — note the v2 RPC requires
   * `organizationId` (resolved via {@link resolveOrgId}), which the v1 grant
   * inferred from the token.
   *
   * This is the authz source of truth the guard reads: Zitadel asserts
   * `urn:zitadel:iam:org:project:roles` in the OIDC token ONLY for roles the
   * subject was granted here (ADR-0001 — the `users.role` mirror is a downstream
   * projection, not an authz authority). Without this grant the token's roles
   * claim is empty and the `doctor_guest`-requiring `AuthzGuard` 403s.
   *
   * **Idempotent:** Zitadel returns 409 / `ALREADY_EXISTS` ("User grant already
   * exists") when the assignment is present — treated as SUCCESS so the account
   * sync (EARS-19) and the mirror self-heal can re-grant without error.
   * Any OTHER non-2xx is a real failure → throw (a transient fault is loud; the
   * account sync is the idempotent backstop that re-grants). Absent `projectId`
   * fails closed, consistent with the other OIDC-config-gated paths.
   */
  async grantProjectRole(
    sub: string,
    roleKey: string | readonly string[],
  ): Promise<void> {
    const roleKeys = typeof roleKey === "string" ? [roleKey] : [...roleKey];
    if (!this.config.projectId) {
      throw new Error(
        "zitadel project config (IDP_PROJECT_ID) is not set; cannot grant the project role (design §3/§5, #157)",
      );
    }
    const orgId = await this.resolveOrgId();
    const res = await this.fetchImpl(
      this.url(
        "/zitadel.authorization.v2.AuthorizationService/CreateAuthorization",
      ),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          userId: sub,
          projectId: this.config.projectId,
          organizationId: orgId,
          roleKeys,
        }),
      },
    );
    // Idempotency: an already-existing assignment is the converged state, not a
    // failure — Zitadel signals it with 409 (ALREADY_EXISTS). Resolve.
    if (res.ok || res.status === 409) return;
    throw new Error(`zitadel grant project role failed: HTTP ${res.status}`);
  }

  /**
   * 011 EARS-13: the project roles `sub` holds, read through the management-v1
   * **user-grant search** RPC (`POST /management/v1/users/grants/_search` with a
   * `userIdQuery`), scoped to this deployment's org and filtered to its project.
   *
   * Zitadel keeps at most ONE grant per user+project, carrying a `roleKeys`
   * array — so the project's grant, if present, is the whole answer. Grants for
   * other projects in the same org are filtered out: a role key that means
   * "admin" somewhere else must not be readable as `platform_admin` here.
   *
   * **Wire shape proven live (#1194, v4.15 dev-stand).** The docblock is not an
   * assumption — the RPC was probed against the stand's Zitadel before this
   * shipped, because the dangerous branch here is the QUIET one: a 200 carrying a
   * different shape (another result key, or `projectId` absent from the
   * projection) yields `[]`, `requiresMfa([])` is false, and the LD-2 recovery
   * route goes silently dead behind a uniform 401 — indistinguishable from a
   * policy refusal. That is the #1208 class of failure (an unproven Zitadel route
   * assumption that shipped and composed into an admin-MFA bypass). Recorded
   * results:
   *   • `POST /management/v1/users/grants/_search` + `{ queries: [{ userIdQuery:
   *     { userId } }] }` → **200**, `{ details, result: [{ id, roleKeys, state,
   *     userId, orgId, projectId, … }] }`; a multi-role holder came back as
   *     `roleKeys: ["doctor_guest", "platform_admin"]`, so the flattening below
   *     is over the real shape.
   *   • `x-zitadel-orgid` is accepted on this hop → **200** (see the org note).
   * The shape is additionally pinned by `zitadel.idp.spec.ts` → «getProjectRoles
   * wire shape», so a future Zitadel that answers 200 with a renamed key fails a
   * test rather than silently emptying the role set.
   *
   * **Org scoping is explicit, matching {@link grantProjectRole}.** The write
   * sends `organizationId` from {@link resolveOrgId}; without the matching
   * `x-zitadel-orgid` here the search would fall back to the service token's own
   * org, so a deployment whose `IDP_ORG_ID` names a different org would WRITE the
   * grant to org A and READ roles from org B — `[]`, and a permanently refused
   * recovery route. Symmetric scoping removes that failure mode entirely.
   *
   * **Why the deprecated management-v1 surface.** #203 records management-v1 as
   * deprecated wholesale in the v4.15 proto, which is why the *write* moved to
   * `zitadel.authorization.v2.AuthorizationService/CreateAuthorization`. Its read
   * counterpart `ListAuthorizations` IS routed on this instance (it answers a
   * `400 invalid_argument`, not a 404) but rejected every
   * `AuthorizationsSearchFilter` field name probed in #1194 — so migrating the
   * read needs a proto-verified filter shape and its own live proof, which is
   * more than this slice can honestly carry. Until then this joins the other
   * management-v1 reads already in the adapter ({@link hasTotpFactor},
   * {@link resolveOrgId}) under one tracked migration (`DEBT.md`, 2026-08-11).
   *
   * **Fails loudly, never open.** Any non-2xx, transport fault, absent project
   * config, or failed org resolution throws {@link IdpUnavailableError} (→ 503).
   * The caller refuses when the roles do not qualify, so a swallowed fault
   * returning `[]` would present an outage as a policy refusal — and would do it
   * on the recovery path an operator reaches for precisely when things are
   * already broken.
   */
  async getProjectRoles(sub: string): Promise<string[]> {
    const grants = await this.searchProjectGrants([
      { userIdQuery: { userId: sub } },
    ]);
    return grants.flatMap((grant) => grant.roleKeys ?? []);
  }

  /**
   * 047 EARS-4: this project's grant of `sub` with its id — the same user-grant
   * search {@link getProjectRoles} reads (wire shape proven live in #1194:
   * `result[].id` is the grant id, `roleKeys` its keys), returning the id the
   * grant update addresses. Zitadel keeps one grant per user and project, so the
   * first project-scoped hit is the whole answer.
   */
  async getProjectGrant(sub: string): Promise<IdpProjectGrant | null> {
    const grants = await this.searchProjectGrants([
      { userIdQuery: { userId: sub } },
    ]);
    const grant = grants[0];
    if (!grant) return null;
    if (!grant.id) {
      throw new IdpUnavailableError(
        "zitadel user-grant read returned a grant without an id",
      );
    }
    return { grantId: grant.id, roleKeys: grant.roleKeys ?? [] };
  }

  /**
   * 047 EARS-4/7: rewrite the role keys of an existing user grant —
   * `PUT /management/v1/users/{userId}/grants/{grantId}` with `{ roleKeys }`,
   * the full set (Zitadel replaces it). This is the call the admin-onboarding
   * runbook uses on prod; a CreateAuthorization for a user who already holds a
   * grant answers `409` (stage, 2026-10-13). Org-scoped like the grant search,
   * so the write lands on the grant the read found. Fails loudly.
   */
  async updateProjectGrantRoles(
    sub: string,
    grantId: string,
    roleKeys: readonly string[],
  ): Promise<void> {
    const orgId = await this.resolveOrgId();
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(
          `/management/v1/users/${encodeURIComponent(sub)}/grants/${encodeURIComponent(grantId)}`,
        ),
        {
          method: "PUT",
          headers: { ...this.headers(), "x-zitadel-orgid": orgId },
          body: JSON.stringify({ roleKeys: [...roleKeys] }),
        },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel user-grant update failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel user-grant update failed: HTTP ${res.status}`,
      );
    }
  }

  /**
   * 047 EARS-7: Remove User Grant —
   * `DELETE /management/v1/users/{userId}/grants/{grantId}`, org-scoped like the
   * update. Used when the revoked role is the grant's last role key. A `404`
   * means the grant is already gone (a repeated revocation) and counts as done;
   * any other non-2xx fails loudly.
   */
  async removeProjectGrant(sub: string, grantId: string): Promise<void> {
    const orgId = await this.resolveOrgId();
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(
          `/management/v1/users/${encodeURIComponent(sub)}/grants/${encodeURIComponent(grantId)}`,
        ),
        {
          method: "DELETE",
          headers: { ...this.headers(), "x-zitadel-orgid": orgId },
        },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel user-grant remove failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok && res.status !== 404) {
      throw new IdpUnavailableError(
        `zitadel user-grant remove failed: HTTP ${res.status}`,
      );
    }
  }

  /**
   * 047 EARS-2: every grant on this project carrying one of `roleKeys`. One
   * user-grant search per role key — `projectIdQuery` AND `roleKeyQuery`
   * (`TEXT_QUERY_METHOD_EQUALS`) — rather than one project-wide search, which
   * would page through every `doctor_guest` grant of the participant
   * population. Hits are merged by grant id (a person holding two staff roles
   * is one grant). The holder's `email` / `displayName` ride the management-v1
   * grant projection and fill the list when the `users` mirror lacks a row.
   */
  async listProjectGrantsWithRoles(
    roleKeys: readonly string[],
  ): Promise<IdpProjectGrantHolder[]> {
    const byId = new Map<string, IdpProjectGrantHolder>();
    for (const roleKey of roleKeys) {
      const grants = await this.searchProjectGrants(
        [
          { projectIdQuery: { projectId: this.config.projectId } },
          { roleKeyQuery: { roleKey, method: "TEXT_QUERY_METHOD_EQUALS" } },
        ],
        USER_GRANT_SEARCH_LIMIT,
      );
      for (const grant of grants) {
        if (!grant.id || !grant.userId) {
          throw new IdpUnavailableError(
            "zitadel user-grant search returned a grant without an id or user",
          );
        }
        byId.set(grant.id, {
          grantId: grant.id,
          sub: grant.userId,
          roleKeys: grant.roleKeys ?? [],
          email: grant.email || undefined,
          displayName: grant.displayName || undefined,
        });
      }
    }
    return [...byId.values()];
  }

  /**
   * The management-v1 user-grant search every grant read shares
   * (`POST /management/v1/users/grants/_search`, org-scoped by
   * `x-zitadel-orgid`), filtered to this deployment's project. Wire shape and
   * the reasons for the org header and for staying on management-v1:
   * {@link getProjectRoles}. With a `limit` it reads page after page (`offset`),
   * so a role held by more people than one page is read whole (047 EARS-2 lists
   * every holder). Every fault throws {@link IdpUnavailableError}.
   *
   * This search accepts no sort order, so a pass over the pages may repeat some
   * grants and skip others. Passes are merged by grant id until they hold as many
   * grants as the first page reported (fewer if the total has dropped since), and
   * a list still short of that throws (#4447). A grant created after the read
   * began is a bonus, never required: it can land behind the cursor of every
   * pass. What the count cannot show: a deletion that moves an older grant across
   * a page edge unread, while a new or a since-deleted grant fills its place.
   * The sweep then grants a role its holder already has, which Zitadel answers
   * with a 409 that {@link grantProjectRole} reads as done. A list of one page
   * (the staff roles behind the staff list, the last-superadmin check and the
   * application notices) is one statement with its own total and has no edge.
   */
  private async searchProjectGrants(
    queries: Record<string, unknown>[],
    limit?: number,
  ): Promise<ZitadelUserGrant[]> {
    if (!this.config.projectId) {
      throw new IdpUnavailableError(
        "zitadel project config (IDP_PROJECT_ID) is not set; cannot read the project roles",
      );
    }
    // Throws `IdpUnavailableError` on its own failure paths, so the fail-loud
    // contract holds across the org hop too.
    const orgId = await this.resolveOrgId();
    if (limit === undefined) {
      return this.ownProjectGrants(
        (await this.searchUserGrantsPage(orgId, { queries })).grants,
      );
    }
    const byId = new Map<string, ZitadelUserGrant>();
    let total: number | undefined;
    let required: number | undefined;
    for (let pass = 1; pass <= USER_GRANT_SEARCH_PASSES; pass += 1) {
      let offset = 0;
      for (let request = 1; ; request += 1) {
        if (request > pageBudget(total, limit)) {
          throw new IdpUnavailableError(
            `zitadel user-grant search incomplete: stopped after ${request - 1} pages (#4447)`,
          );
        }
        const page = await this.searchUserGrantsPage(
          orgId,
          { query: { offset, limit }, queries },
          this.limits.longMs,
        );
        total = page.total ?? total;
        if (total !== undefined) required = Math.min(required ?? total, total);
        for (const grant of page.grants) {
          if (!grant.id) {
            throw new IdpUnavailableError(
              "zitadel user-grant search returned a grant without an id",
            );
          }
          byId.set(grant.id, grant);
        }
        offset += page.grants.length;
        if (
          page.grants.length === 0 ||
          (total === undefined ? page.grants.length < limit : offset >= total)
        ) {
          break;
        }
      }
      if (required === undefined || byId.size >= required) {
        return this.ownProjectGrants([...byId.values()]);
      }
    }
    throw new IdpUnavailableError(
      `zitadel user-grant search incomplete: ${byId.size} of ${required} grants (#4447)`,
    );
  }

  private ownProjectGrants(grants: ZitadelUserGrant[]): ZitadelUserGrant[] {
    return grants.filter((grant) => grant.projectId === this.config.projectId);
  }

  /** One page of the user-grant search, unfiltered. */
  private async searchUserGrantsPage(
    orgId: string,
    body: Record<string, unknown>,
    limitMs = this.limits.callMs,
  ): Promise<{ grants: ZitadelUserGrant[]; total: number | undefined }> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url("/management/v1/users/grants/_search"),
        {
          method: "POST",
          headers: { ...this.headers(), "x-zitadel-orgid": orgId },
          body: JSON.stringify(body),
        },
        limitMs,
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel user-grant read failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel user-grant read failed: HTTP ${res.status}`,
      );
    }
    const data = (await res.json()) as {
      details?: SearchDetails;
      result?: ZitadelUserGrant[];
    };
    return { grants: data.result ?? [], total: reportedTotal(data.details) };
  }

  /**
   * 047 EARS-4: the subject holding `email`, through the User v2 search of
   * {@link resolveUserId} — but failing LOUDLY, because the
   * caller creates an account on `null` and an outage read as «nobody» would
   * create a second account for an existing person. Zitadel does not keep
   * emails unique across users, so more than one account on the address is
   * {@link IdpAmbiguousEmailError} — never the first hit (047 EARS-3).
   */
  async findUserByEmail(email: string): Promise<string | null> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(this.url("/v2/users"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ queries: [identifierQuery(email)] }),
      });
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel user search failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel user search failed: HTTP ${res.status}`,
      );
    }
    const data = (await res.json()) as { result?: Array<{ userId?: string }> };
    const subs = new Set(
      (data.result ?? [])
        .map((user) => user.userId)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    );
    if (subs.size > 1) throw new IdpAmbiguousEmailError();
    const [sub] = subs;
    return sub ?? null;
  }

  /** 047 EARS-6: {@link hasPassword}, failing loudly instead of to `null`. */
  async userHasPassword(sub: string): Promise<boolean> {
    const held = await this.hasPassword(sub);
    if (held === null) {
      throw new IdpUnavailableError(
        "zitadel authentication-methods read failed",
      );
    }
    return held;
  }

  /**
   * 047 EARS-6: SetPassword without a forced change ({@link setPassword}),
   * failing loudly. Neither the password nor the response body is logged.
   */
  async setUserPassword(sub: string, password: string): Promise<void> {
    let ok: boolean;
    try {
      ok = await this.setPassword(sub, password);
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel set password failed: ${(cause as Error).message}`,
      );
    }
    if (!ok) throw new IdpUnavailableError("zitadel set password failed");
  }

  /**
   * #1304: live authority revalidation for a token-free admin session.
   *
   * Three service-authenticated reads, in refusal order — each one able to end
   * the check, none of them able to turn a provider fault into a denial:
   *
   * 1. `GET /v2/sessions/{id}` — is the wrapped Zitadel session still there, and
   *    is it still the session of THIS `sub`? A 404 is the one non-2xx that means
   *    "the credential is gone" (the resource genuinely does not exist); every
   *    other non-2xx — including a 401/403 on the SERVICE token, a 429, a 5xx —
   *    means we could not find out, which is `unavailable`. An expired
   *    `expirationDate` is `inactive` even on a 200, because Zitadel keeps the
   *    resource readable past its expiry.
   * 2. User v2 search on the sub — is the ACCOUNT still active? A disabled or
   *    deleted admin must not ride an unexpired session. Unlike
   *    {@link getUser} (which fails SOFT to `null` for the mirror self-heal),
   *    a fault here is `unavailable`: the whole contract of this method is that
   *    "we could not check" is never "you are not allowed".
   * 3. {@link getProjectRoles} — does `sub` still hold `requiredRole`? It throws
   *    {@link IdpUnavailableError} on every fault (including the missing
   *    `IDP_PROJECT_ID` config), which is folded into `unavailable` here.
   *
   * Nothing is written and no user token is obtained, so the 011 token-free
   * boundary is untouched: the session record gains no new credential.
   */
  async revalidateAdminAuthority(
    input: RevalidateAdminAuthorityInput,
  ): Promise<AdminAuthorityVerdict> {
    const { zitadelSessionId, sub, requiredRole } = input;
    if (!zitadelSessionId || !sub) {
      // A record that names no session or no subject cannot be revalidated. It
      // is a broken credential, not an outage — refuse as `inactive`.
      return { outcome: "inactive", reason: "session_gone" };
    }

    // 1. The wrapped Zitadel session.
    let sessionRes: Awaited<ReturnType<FetchLike>>;
    try {
      sessionRes = await this.fetchImpl(
        this.url(`/v2/sessions/${zitadelSessionId}`),
        { method: "GET", headers: this.headers() },
      );
    } catch (cause) {
      return {
        outcome: "unavailable",
        reason: `session read unreachable: ${(cause as Error).message}`,
      };
    }
    if (sessionRes.status === 404) {
      return { outcome: "inactive", reason: "session_gone" };
    }
    if (!sessionRes.ok) {
      return {
        outcome: "unavailable",
        reason: `session read failed: HTTP ${sessionRes.status}`,
      };
    }
    let sessionData: {
      session?: {
        expirationDate?: string;
        factors?: { user?: { id?: string } };
      };
    };
    try {
      sessionData = (await sessionRes.json()) as typeof sessionData;
    } catch (cause) {
      return {
        outcome: "unavailable",
        reason: `session read returned malformed data: ${(cause as Error).message}`,
      };
    }
    const sessionSub = sessionData.session?.factors?.user?.id;
    if (!sessionSub) {
      // A 200 that names no checked user is a shape we cannot reason about —
      // "malformed provider data" is explicitly an availability fault (#1304),
      // never grounds to refuse a credential.
      return {
        outcome: "unavailable",
        reason: "session read carried no checked user id",
      };
    }
    if (sessionSub !== sub) {
      return { outcome: "inactive", reason: "session_subject_mismatch" };
    }
    const expiry = sessionData.session?.expirationDate;
    if (expiry) {
      const expiresAtMs = Date.parse(expiry);
      if (Number.isNaN(expiresAtMs)) {
        return {
          outcome: "unavailable",
          reason: "session expirationDate is not a parseable timestamp",
        };
      }
      if (expiresAtMs <= Date.now()) {
        return { outcome: "inactive", reason: "session_gone" };
      }
    }

    // 2. The account behind the session.
    let userRes: Awaited<ReturnType<FetchLike>>;
    try {
      userRes = await this.fetchImpl(this.url("/v2/users"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          queries: [{ inUserIdsQuery: { userIds: [sub] } }],
        }),
      });
    } catch (cause) {
      return {
        outcome: "unavailable",
        reason: `user read unreachable: ${(cause as Error).message}`,
      };
    }
    if (!userRes.ok) {
      return {
        outcome: "unavailable",
        reason: `user read failed: HTTP ${userRes.status}`,
      };
    }
    let userData: { result?: Array<{ userId?: string; state?: string }> };
    try {
      userData = (await userRes.json()) as typeof userData;
    } catch (cause) {
      return {
        outcome: "unavailable",
        reason: `user read returned malformed data: ${(cause as Error).message}`,
      };
    }
    const hit = userData.result?.[0];
    if (!hit?.userId) {
      // The search succeeded and the subject is not there — the account is gone.
      return { outcome: "inactive", reason: "account_inactive" };
    }
    if (hit.state != null && hit.state !== "USER_STATE_ACTIVE") {
      return { outcome: "inactive", reason: "account_inactive" };
    }

    // 3. The live project-role grant.
    let roles: string[];
    try {
      roles = await this.getProjectRoles(sub);
    } catch (cause) {
      return {
        outcome: "unavailable",
        reason: `role read failed: ${(cause as Error).message}`,
      };
    }
    if (!roles.includes(requiredRole)) {
      return { outcome: "role_revoked", roles };
    }
    return { outcome: "active", sub, roles };
  }

  /**
   * 011 EARS-3: does `sub` hold a **registered (ready)** TOTP factor?
   *
   * Reads Zitadel's per-user authentication factors via the management-v1
   * **search** RPC — `POST /management/v1/users/{id}/auth_factors/_search`
   * (`ListHumanAuthFactors`) — and looks for an `otp` entry in state
   * `AUTH_FACTOR_STATE_READY`. The plain `GET …/auth_factors` is NOT routed by
   * the deployed Zitadel: it answers **404 for every user**, enrolled or not
   * (proven live on the stand, #1208), so only the `_search` hop can distinguish
   * "no factor" from "not a route". A factor that exists but is only
   * **provisional** (`…_NOT_READY` — enrollment started, first code never
   * verified) resolves `false`: an unverified enrollment is not a usable second
   * factor, and calling it one would route a half-enrolled admin into a challenge
   * they cannot pass. The in-repo fake mirrors exactly this — no state other than
   * "registered" answers `true` (011 Constraints: the fake is never more
   * permissive than the real adapter).
   *
   * **Fails loudly, never open — including on 404.** EVERY non-2xx throws
   * {@link IdpUnavailableError} → 503. With the search RPC an absent factor is
   * an empty `result[]`, never a 404, so a 404 here means the route is gone or
   * the token cannot reach it — a fault. Swallowing it as `false` is exactly the
   * #1208 defect: an ENROLLED admin was re-routed into `mfa_pending_enrollment`
   * on every login, and that false negative composes with the enrollment
   * endpoints into an admin-MFA bypass (a password-only caller replacing the
   * victim's factor — PR #1207 Mode (a), round 3). This method never creates,
   * verifies, or removes a factor — that seam lands with the
   * enrollment/challenge handlers (011 design §7).
   */
  async hasTotpFactor(sub: string): Promise<boolean> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(
          `/management/v1/users/${encodeURIComponent(sub)}/auth_factors/_search`,
        ),
        { method: "POST", headers: this.headers(), body: JSON.stringify({}) },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel auth-factor read failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel auth-factor read failed: HTTP ${res.status}`,
      );
    }
    const data = (await res.json()) as {
      result?: Array<{ otp?: { state?: string }; state?: string }>;
    };
    return (data.result ?? []).some(
      (factor) =>
        factor.otp !== undefined &&
        (factor.otp.state ?? factor.state) === "AUTH_FACTOR_STATE_READY",
    );
  }

  /**
   * 011 EARS-5: register a **provisional** TOTP factor for `sub`.
   *
   * `POST /v2/users/{id}/totp` is Zitadel's User-v2 TOTP registration: it mints
   * the shared secret and answers with both forms — the `uri`
   * (`otpauth://totp/…`, the QR payload) and the bare base32 `secret` for manual
   * transcription. The factor stays `AUTH_FACTOR_STATE_NOT_READY` until
   * {@link verifyTotpRegistration} confirms the first code, so
   * {@link hasTotpFactor} keeps answering `false` for it.
   *
   * Zitadel replaces any existing provisional registration on a repeat call,
   * which is exactly the port contract (a re-start yields a NEW secret rather
   * than re-reading the old one) and is what makes the one-time offer honest.
   *
   * **Fails loudly** — a non-2xx throws {@link IdpUnavailableError} → 503 rather
   * than resolving an empty offer, because a screen rendering a blank QR would
   * strand the operator inside a gate they cannot leave.
   */
  async startTotpRegistration(sub: string): Promise<TotpRegistration> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(`/v2/users/${encodeURIComponent(sub)}/totp`),
        { method: "POST", headers: this.headers(), body: JSON.stringify({}) },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp registration failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel totp registration failed: HTTP ${res.status}`,
      );
    }
    const data = (await res.json()) as { uri?: string; secret?: string };
    if (!data.uri || !data.secret) {
      throw new IdpUnavailableError(
        "zitadel totp registration returned no uri/secret",
      );
    }
    return { uri: data.uri, secret: data.secret };
  }

  /**
   * 011 EARS-5: verify the first code against the provisional factor
   * (`POST /v2/users/{id}/totp/verify`); a 2xx promotes it to
   * `AUTH_FACTOR_STATE_READY`.
   *
   * **Resolves `false` rather than throwing on every rejection** — wrong code,
   * expired window, replayed code, no provisional factor — because the caller
   * must answer all of them with one uniform failure (EARS-7) in constant time.
   * Letting a 400 escape as an exception here would turn an HTTP status into the
   * enumeration oracle the uniform-failure rule exists to deny. A genuine
   * transport fault still throws {@link IdpUnavailableError}: an outage is not a
   * wrong code, and reporting it as one would tell an operator their correct code
   * is bad.
   */
  async verifyTotpRegistration(sub: string, code: string): Promise<boolean> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(`/v2/users/${encodeURIComponent(sub)}/totp/verify`),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ code }),
        },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp verify failed: ${(cause as Error).message}`,
      );
    }
    if (res.ok) return true;
    // 4xx = the code (or the factor) was refused — a client-truth outcome the
    // caller collapses into its uniform failure. 5xx = the IdP is broken.
    if (res.status >= 500) {
      throw new IdpUnavailableError(
        `zitadel totp verify failed: HTTP ${res.status}`,
      );
    }
    return false;
  }

  /**
   * 011 EARS-6: the login-time TOTP check — `PATCH /v2/sessions/{id}` (Session v2
   * `SetSession`) carrying `checks.totp.code` and the session's own
   * `sessionToken` as the authorization for updating THAT session, exactly as the
   * `DELETE` above does.
   *
   * **Session v2, not the User v2 TOTP verify.** The registration verify
   * (`/v2/users/{id}/totp/verify`) confirms a provisional factor; it records
   * nothing on the in-flight session. The challenge has to record the factor
   * check ON the session, because that check is what the OIDC exchange then
   * reflects as `amr` → the `mfa` claim (design §7). This is also why the route
   * family is `/v2/sessions/…`, which the deployed instance routes correctly —
   * the #1208/#1209 404 hazard is a **management-v1 GET** problem (worked around
   * by the `_search` POST in {@link hasTotpFactor}); the Session v2 verbs are
   * already proven live here by `passwordLogin` (POST), `fetchSessionUserId`
   * (GET) and `terminateSession` (DELETE).
   *
   * **The rotated token is the return value.** Zitadel documents SetSession as
   * "a new session token will be returned; the previous token will be
   * invalidated". Resolving a bare `true` would leave the caller holding a dead
   * handle and fail its later token exchange — surfacing a *correct* code as a
   * failure. A 2xx with no token is therefore a fault, not a success.
   *
   * Refusals resolve `null`; only a 5xx or a transport fault throws
   * {@link IdpUnavailableError} — the same split `verifyTotpRegistration` makes,
   * for the same enumeration-safety reason.
   */
  async checkTotpFactor(
    session: IdpSession,
    code: string,
  ): Promise<IdpSession | null> {
    const { zitadelSessionId, sessionToken } = session;
    // A handle with no proof-of-check cannot authorize a session update. Fail
    // CLOSED (a refusal), never fall through to an unauthenticated PATCH.
    if (!zitadelSessionId || !sessionToken) return null;
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(`/v2/sessions/${encodeURIComponent(zitadelSessionId)}`),
        {
          method: "PATCH",
          headers: this.headers(),
          body: JSON.stringify({ sessionToken, checks: { totp: { code } } }),
        },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp challenge failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      if (res.status >= 500) {
        throw new IdpUnavailableError(
          `zitadel totp challenge failed: HTTP ${res.status}`,
        );
      }
      return null;
    }
    const data = (await res.json()) as { sessionToken?: string };
    if (!data.sessionToken) {
      throw new IdpUnavailableError(
        "zitadel totp challenge returned no rotated session token",
      );
    }
    return { ...session, sessionToken: data.sessionToken };
  }

  /**
   * 011 EARS-13: the standalone possession proof — `POST /v2/sessions` carrying a
   * `user` + `totp` check pair, then an immediate `DELETE` of whatever it created.
   *
   * **Why a session at all.** Zitadel records a TOTP check ON a session; there is
   * no "verify this registered factor in isolation" RPC. The registration verify
   * (`/v2/users/{id}/totp/verify`) is not a substitute — it confirms a
   * *provisional* factor, so pointing it at a registered one is a re-registration,
   * not a check. And {@link checkTotpFactor} cannot be reused here because its
   * authorization is the session's own `sessionToken`, which the admin session
   * record deliberately does not hold (011 design §8: no IdP token at rest). So
   * the check creates the minimal session that can carry it and disposes of it in
   * the same breath: the caller is proving possession, not logging in, and a
   * surviving session would be a live credential minted by a removal request.
   *
   * The disposal is **fail-soft** (as {@link terminateSession} is): a session we
   * failed to delete expires on Zitadel's own lifetime, and turning that into a
   * second failure mode would report a correct code as a fault.
   *
   * **A 2xx is not the answer — the recorded factor check is.** The create's own
   * status only says the request was accepted, and the `POST /v2/sessions`
   * response body carries `sessionId`/`sessionToken` and does **not** echo
   * `factors` (the live v4 wire-shape delta #145 already documents for
   * `passwordLogin`). So this reads the session back and requires a `totp` factor
   * with a `verifiedAt` on it, for the expected subject. Resolving a bare `true`
   * on any 2xx would mean a drifted request shape — a renamed check field, a body
   * Zitadel accepts and ignores — silently admitting ANY six digits on the route
   * that removes another admin's second factor, and no fake-backed suite could
   * ever see it: the fake verifies the code for real, so only the wire is at risk.
   *
   * Refusals resolve `false` — a wrong / expired / replayed code is a 4xx from
   * the create, or a session whose `totp` factor is unverified. A **404** is not
   * treated as a refusal: Zitadel refuses a bad code with 400/401, never by
   * un-routing the endpoint, so a 404 means the session API moved — and reporting
   * that as "your code is wrong" is the #1208 failure shape (an outage reported as
   * a credential verdict). It throws, as do 5xx, a transport fault, and any
   * failure of the read-back itself.
   */
  async checkTotpCode(sub: string, code: string): Promise<boolean> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(this.url("/v2/sessions"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          checks: { user: { userId: sub }, totp: { code } },
        }),
      });
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp possession check failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      if (res.status >= 500 || res.status === 404) {
        throw new IdpUnavailableError(
          `zitadel totp possession check failed: HTTP ${res.status}`,
        );
      }
      return false;
    }
    const data = (await res.json()) as {
      sessionId?: string;
      sessionToken?: string;
    };
    // A 2xx with no session is a wire-shape fault, not a verdict: there is
    // nothing to read the factor check off, so it fails LOUD rather than
    // guessing in either direction.
    if (!data.sessionId) {
      throw new IdpUnavailableError(
        "zitadel totp possession check returned no session id",
      );
    }
    try {
      return await this.totpFactorVerifiedOn(data.sessionId, sub);
    } finally {
      // Dispose of the proof session immediately, on every exit including the
      // throwing one — it exists for the duration of one check and must never
      // become a credential the caller could reuse.
      await this.terminateSession({
        zitadelSessionId: data.sessionId,
        sub,
        sessionToken: data.sessionToken ?? "",
      });
    }
  }

  /**
   * Read a session back (`GET /v2/sessions/{id}`) and answer whether it records a
   * **passed** TOTP check for `sub` — the evidence half of
   * {@link checkTotpCode}.
   *
   * The subject is re-asserted alongside the factor: the caller is proving that
   * THIS operator holds the factor, so a session checked for somebody else is
   * `false` regardless of its `totp` state.
   *
   * A failure to read is a fault, never a refusal ({@link IdpUnavailableError} →
   * 503). We could not observe the check, and answering `false` would tell an
   * operator their correct code was wrong — the #1208 rule that an outage is not
   * a credential verdict.
   */
  private async totpFactorVerifiedOn(
    zitadelSessionId: string,
    sub: string,
  ): Promise<boolean> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(`/v2/sessions/${encodeURIComponent(zitadelSessionId)}`),
        { method: "GET", headers: this.headers() },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp possession read-back failed: ${(cause as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new IdpUnavailableError(
        `zitadel totp possession read-back failed: HTTP ${res.status}`,
      );
    }
    const data = (await res.json()) as {
      session?: {
        factors?: {
          user?: { id?: string };
          totp?: { verifiedAt?: string };
        };
      };
    };
    const factors = data.session?.factors;
    if (factors?.user?.id !== sub) return false;
    return Boolean(factors.totp?.verifiedAt);
  }

  /**
   * 011 EARS-13: remove the registered TOTP factor — management-v1
   * `DELETE /management/v1/users/{id}/auth_factors/otp`
   * (`RemoveHumanAuthFactorOTP`), the same `…/auth_factors` family
   * {@link hasTotpFactor} reads.
   *
   * **The DELETE's own status is never the answer — the `_search` read is.**
   * This is the same route family the deployed Zitadel proved it does not route:
   * a plain `…/auth_factors` verb answers **404 for every user**, enrolled or not
   * (#1208), which is precisely why {@link hasTotpFactor} had to move to the
   * `_search` POST. Reading a 404 here as "already converged" would therefore be
   * the #1208 defect in its most damaging form: on an instance where this verb is
   * unrouted the call removes NOTHING, `applyFactorRemoval` still appends
   * `auth.mfa.reset`, the endpoint answers `200 {status:"removed"}` — and the
   * ledger asserts a recovery that never happened while the locked-out operator
   * stays locked out. Silent, and worse than an outage.
   *
   * So this method resolves on **proven absence**, not on a status: whatever the
   * DELETE reports, the factor set is re-read through the one hop this repo has
   * proven routes, and a factor still standing throws
   * {@link IdpUnavailableError} → 503 **before** any audit row is written. A
   * genuine 5xx / transport fault still throws directly; a 404 is neither trusted
   * nor rejected on its own, because on this instance it cannot distinguish "no
   * factor to remove" from "no route to remove it with".
   *
   * **Idempotence survives, and so does enumeration-safety.** A subject who held
   * no factor converges (the read says absent) and the caller still gets the
   * uniform `{status:"removed"}` — the response never discloses whether a factor
   * existed, so no `platform_admin` can probe which peers hold one. The
   * confirmation is server-side only.
   */
  async removeTotpFactor(sub: string): Promise<void> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(
        this.url(
          `/management/v1/users/${encodeURIComponent(sub)}/auth_factors/otp`,
        ),
        { method: "DELETE", headers: this.headers() },
      );
    } catch (cause) {
      throw new IdpUnavailableError(
        `zitadel totp factor removal failed: ${(cause as Error).message}`,
      );
    }
    // A 404 falls through to the convergence read rather than throwing here: on
    // this instance it is ambiguous (absent factor vs unrouted verb), and the
    // read resolves the ambiguity with evidence. Every other non-2xx is an
    // unambiguous fault.
    if (!res.ok && res.status !== 404) {
      throw new IdpUnavailableError(
        `zitadel totp factor removal failed: HTTP ${res.status}`,
      );
    }
    // The convergence check, through the proven `_search` hop. It throws on any
    // fault of its own (#1208 discipline), so an unverifiable removal is a 503
    // too — this method never resolves on an assumption.
    if (await this.hasTotpFactor(sub)) {
      throw new IdpUnavailableError(
        `zitadel totp factor removal did not converge: the factor is still registered after HTTP ${res.status}`,
      );
    }
  }

  /**
   * Enumerate EVERY Zitadel user for the reconcile sweep (EARS-19). Since #753
   * the sweep soft-deletes a mirror row whose sub is **absent** from this set, so
   * completeness and trustworthiness are load-bearing:
   *
   * - **Whole or an error (#4447).** It pages until the reported `totalResult`
   *   is covered, and throws when the page budget ({@link pageBudget}) runs out
   *   first or when fewer distinct users than that total were seen. A partial
   *   list is never returned: the sweep would soft-delete everyone outside it.
   * - **Stable under change.** Ascending by user id, the unique order Zitadel
   *   applies when no `sortingColumn` is named (its creation-date column has
   *   ties), so a user created meanwhile lands at the end. Each page starts on
   *   the last ten rows of the previous one, which absorbs a few deletions per
   *   page; a page holding nobody already seen means more of them moved the rows,
   *   and the reader steps back rather than skip.
   * - **Throws on failure.** A non-2xx (an outage, an auth blip) THROWS rather
   *   than returning `[]` — an enumeration failure must never read as "Zitadel
   *   has zero users", which would otherwise wipe the whole mirror. The sweep is
   *   fail-soft at the scheduler/CLI (a thrown sweep is caught + retried), so a
   *   transient failure defers the sweep instead of corrupting the mirror.
   */
  async listUsers(): Promise<IdpUser[]> {
    const PAGE_LIMIT = USER_SEARCH_LIMIT;
    const PAGE_OVERLAP = 10;
    const bySub = new Map<string, IdpUser>();
    let total: number | undefined;
    let offset = 0;

    for (let request = 1; ; request += 1) {
      if (request > pageBudget(total, PAGE_LIMIT - PAGE_OVERLAP)) {
        throw new Error(
          `zitadel listUsers incomplete: stopped after ${request - 1} pages with ${bySub.size} of ${total ?? "an unreported number of"} users (#4447)`,
        );
      }
      const res = await this.fetchImpl(
        this.url("/v2/users"),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({
            query: { offset: String(offset), limit: PAGE_LIMIT, asc: true },
          }),
        },
        this.limits.longMs,
      );
      if (!res.ok) {
        throw new Error(
          `zitadel listUsers failed: HTTP ${res.status} (enumeration must not be read as an empty user set — #753)`,
        );
      }
      const data = (await res.json()) as {
        details?: SearchDetails;
        result?: ZitadelUser[];
      };
      const rows = data.result ?? [];
      total = reportedTotal(data.details) ?? total;
      if (offset > 0 && !rows.some((u) => bySub.has(u.userId ?? ""))) {
        offset = Math.max(0, offset - PAGE_LIMIT);
        continue;
      }
      for (const u of rows) {
        const user = foundUser(u);
        bySub.set(user.sub, user);
      }
      const end = offset + rows.length;
      if (total === undefined ? rows.length < PAGE_LIMIT : end >= total) break;
      offset = Math.max(0, end - PAGE_OVERLAP);
    }

    if (total !== undefined && bySub.size < total) {
      throw new Error(
        `zitadel listUsers incomplete: ${bySub.size} of ${total} users (#4447)`,
      );
    }
    return [...bySub.values()];
  }

  async listUsersBySub(subs: readonly string[]): Promise<IdpUser[]> {
    const res = await this.fetchImpl(
      this.url("/v2/users"),
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          query: { limit: USER_SEARCH_LIMIT },
          queries: [{ inUserIdsQuery: { userIds: [...subs] } }],
        }),
      },
      this.limits.longMs,
    );
    if (!res.ok) {
      throw new Error(`zitadel user search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { result?: ZitadelUser[] };
    return (data.result ?? []).map(foundUser);
  }

  /**
   * EARS-19: Zitadel's event log (admin `ListEvents`), ascending by time. Both
   * bounds of `range` are exclusive and an event's own `sequence` counts per
   * user, so time is the only cursor: each page starts 1 ms before the last event
   * of the previous one, which reads that moment again rather than skip an event
   * that shares it. A full page that ends where it started cannot be passed this
   * way, and throws.
   */
  async listUserChanges(since: Date, until: Date): Promise<IdpUserChange[]> {
    const bySub = new Map<string, IdpUserChange>();
    let from = since.getTime();
    for (;;) {
      const res = await this.fetchImpl(
        this.url("/admin/v1/events/_search"),
        {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({
            asc: true,
            limit: EVENT_SEARCH_LIMIT,
            range: {
              since: new Date(from - 1).toISOString(),
              until: until.toISOString(),
            },
            aggregateTypes: ["user"],
            eventTypes: [...USER_CHANGE_EVENTS, USER_REMOVED_EVENT],
          }),
        },
        this.limits.longMs,
      );
      if (!res.ok) {
        throw new Error(`zitadel event search failed: HTTP ${res.status}`);
      }
      const { events = [] } = (await res.json()) as { events?: ZitadelEvent[] };
      let last = from;
      for (const event of events) {
        const sub = event.aggregate?.id;
        const type = event.type?.type;
        last = Date.parse(event.creationDate ?? "");
        if (!sub || !type || Number.isNaN(last)) {
          throw new Error(
            "zitadel event search returned an event without a user, type or date",
          );
        }
        bySub.set(sub, {
          sub,
          removed:
            type === USER_REMOVED_EVENT || (bySub.get(sub)?.removed ?? false),
        });
      }
      if (events.length < EVENT_SEARCH_LIMIT) return [...bySub.values()];
      if (last <= from) {
        throw new Error(
          `zitadel event search cannot advance: ${events.length} events within a millisecond of ${new Date(from).toISOString()}`,
        );
      }
      from = last;
    }
  }

  async getUser(
    sub: string,
    signal?: AbortSignal,
    onFault?: CodeSendFaultSink,
  ): Promise<IdpUser | null> {
    // EARS-26 (#709): targeted per-sub read for the read-path mirror self-heal.
    // Same User v2 search surface `listUsers` parses, narrowed to one sub via
    // `inUserIdsQuery` so the heal never enumerates the directory. Fails soft —
    // any non-2xx, network fault, or empty result resolves `null` (the heal
    // no-ops; a flaky IdP must not 500 a valid authenticated read).
    try {
      const res = await this.fetchImpl(this.url("/v2/users"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          queries: [{ inUserIdsQuery: { userIds: [sub] } }],
        }),
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) {
        onFault?.({ status: res.status });
        return null;
      }
      const data = (await res.json()) as {
        result?: Array<{
          userId?: string;
          state?: string;
          human?: {
            email?: { email?: string; isVerified?: boolean };
            phone?: { phone?: string; isVerified?: boolean };
          };
        }>;
      };
      const hit = data.result?.[0];
      if (!hit?.userId) return null;
      return {
        sub: hit.userId,
        email: hit.human?.email?.email,
        phone: hit.human?.phone?.phone,
        emailVerified: hit.human?.email?.isVerified ?? false,
        phoneVerified: hit.human?.phone?.isVerified ?? false,
        active: hit.state == null ? true : hit.state === "USER_STATE_ACTIVE",
      };
    } catch (error) {
      onFault?.({ error });
      return null;
    }
  }

  async getUserOrThrow(sub: string): Promise<IdpUser | null> {
    // #4757: the read by id, not the search {@link getUser} uses — a search
    // answers from a list that can lag behind a confirmation just made.
    const res = await this.fetchImpl(
      this.url(`/v2/users/${encodeURIComponent(sub)}`),
      { method: "GET", headers: this.headers() },
    );
    const body = (await res.json().catch(() => null)) as {
      code?: number;
      user?: {
        userId?: string;
        state?: string;
        human?: {
          email?: { email?: string; isVerified?: boolean };
          phone?: { phone?: string; isVerified?: boolean };
        };
      };
    } | null;
    // Only Zitadel's own "not found" (gRPC code 5) says the user does not exist;
    // a 404 from anything in between says nothing about the user.
    if (res.status === 404 && body?.code === 5) return null;
    if (!res.ok) {
      throw new UserReadRefused(res.status);
    }
    const user = body?.user;
    if (user?.userId !== sub || !user.state) {
      throw new Error("zitadel user read returned no such user or no state");
    }
    return {
      sub,
      email: user.human?.email?.email,
      phone: user.human?.phone?.phone,
      emailVerified: user.human?.email?.isVerified ?? false,
      phoneVerified: user.human?.phone?.isVerified ?? false,
      active: user.state === "USER_STATE_ACTIVE",
    };
  }
}

/**
 * The User v2 search (`POST /v2/users`) query for an identifier: a phone
 * (`+`-prefixed) matches its number exactly; an email matches the stored
 * address case-insensitively. Zitadel's `EmailQuery` defaults to a
 * case-SENSITIVE `EQUALS`, while an email address is case-insensitive in
 * practice — without the explicit method a different-case address misses the
 * existing account (#2642: Congress sign-up 503'd, sign-in-by-code and reset
 * silently found nobody), breaking the enumeration-safe "existing account"
 * branch (003 EARS-16, 044 EARS-7).
 */

/** Zitadel's default maximum page of a user search. */
const USER_SEARCH_LIMIT = 1000;

/** Zitadel's cap on one event search. */
const EVENT_SEARCH_LIMIT = 1000;

const USER_REMOVED_EVENT = "user.removed";

/**
 * The other events that change what the mirror holds: the ones Zitadel's own user
 * projection reads for email, phone and state (`internal/query/projection/user.go`,
 * v4.17.3). The filter matches exactly, so a misspelt type is silently never
 * returned.
 */
const USER_CHANGE_EVENTS = [
  "user.human.added",
  "user.human.selfregistered",
  "user.human.initialization.code.added",
  "user.human.initialization.check.succeeded",
  "user.human.email.changed",
  "user.human.email.verified",
  "user.human.phone.changed",
  "user.human.phone.verified",
  "user.human.phone.removed",
  "user.deactivated",
  "user.reactivated",
  "user.locked",
  "user.unlocked",
];

/** One event of the admin event search. */
interface ZitadelEvent {
  aggregate?: { id?: string };
  type?: { type?: string };
  creationDate?: string;
}

/** One user of a User v2 search. */
interface ZitadelUser {
  userId?: string;
  state?: string;
  human?: {
    email?: { email?: string; isVerified?: boolean };
    phone?: { phone?: string; isVerified?: boolean };
  };
}

function foundUser(user: ZitadelUser): IdpUser {
  if (!user.userId) {
    throw new Error("zitadel user search returned a user without an id");
  }
  return {
    sub: user.userId,
    email: user.human?.email?.email,
    phone: user.human?.phone?.phone,
    emailVerified: user.human?.email?.isVerified ?? false,
    phoneVerified: user.human?.phone?.isVerified ?? false,
    // #753: default `true` when `state` is absent (backward-safe); only an
    // explicit non-active state marks the user inactive.
    active: user.state == null ? true : user.state === "USER_STATE_ACTIVE",
  };
}

/** The page size of a paged user-grant search ({@link ZitadelIdpClient.searchProjectGrants} reads every page). */
const USER_GRANT_SEARCH_LIMIT = 1000;

/** How many passes a paged user-grant search takes to reach its total. */
const USER_GRANT_SEARCH_PASSES = 3;

/** The page budget of an enumeration whose response reports no total. */
const PAGES_WITHOUT_TOTAL = 1000;

/** Zitadel's error id of «phone not found», proven live against v4.15 (#5034). */
const PHONE_NOT_FOUND = "COMMAND-ieJ2e";

/** The `details` block of a Zitadel search response (an uint64 arrives as a string). */
interface SearchDetails {
  totalResult?: string | number;
}

/**
 * The population a search reports, or `undefined` when it reports none: Zitadel
 * counts per returned row, so a page past the end carries no count.
 */
function reportedTotal(details: SearchDetails | undefined): number | undefined {
  const total = Number(details?.totalResult);
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

/**
 * #4447: how many pages an enumeration may read before it counts as a runaway.
 * It follows the population (twice the pages the latest reported total needs,
 * for rows that move while it is read), so no directory size is out of reach.
 */
function pageBudget(total: number | undefined, rowsPerPage: number): number {
  return total === undefined
    ? PAGES_WITHOUT_TOTAL
    : 2 * Math.ceil(total / rowsPerPage) + 10;
}

/** One management-v1 user grant as the grant search returns it (#1194, 047). */
interface ZitadelUserGrant {
  id?: string;
  userId?: string;
  projectId?: string;
  roleKeys?: string[];
  email?: string;
  displayName?: string;
}

function identifierQuery(identifier: string):
  | { phoneQuery: { number: string } }
  | {
      emailQuery: {
        emailAddress: string;
        method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE";
      };
    } {
  return identifier.startsWith("+")
    ? { phoneQuery: { number: identifier } }
    : {
        emailQuery: {
          emailAddress: identifier,
          method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
        },
      };
}
