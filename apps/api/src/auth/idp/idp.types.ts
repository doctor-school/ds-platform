/**
 * IdP port (design §1, §2 — the native-vs-custom boundary).
 *
 * Every credential operation — user creation, OTP send/verify, password — is
 * **native Zitadel**, consumed through this interface and never reimplemented in
 * `apps/api` (Constraints; ADR-0001 §8). The BFF depends on this port, not on a
 * concrete Zitadel SDK, so (a) the domain logic (registration cascade, mirror
 * sync, verification) is unit-testable against an in-memory fake with a real
 * Postgres, and (b) a Zitadel API/version change is absorbed in one adapter.
 *
 * F1 (#85) needs the create + verify + list surface below; later iterations
 * (F2 session, F3 OTP login, F5 reset) extend the same port.
 */

/**
 * The IdP rejected the supplied password as too weak for its configured policy
 * (#147). The {@link IdpClient.createUser} contract maps a duplicate identifier
 * to `alreadyExisted` and treats every other failure as an opaque throw — but a
 * password-policy rejection is special: it is the residual race where the BFF
 * creation schema (which mirrors the deployed Zitadel default policy as a
 * baseline) passed, yet the *live* Zitadel is configured stricter than that
 * baseline and 400s inside `createUser`. The service catches THIS type and maps
 * it to a generic, non-enumerating "weak password" client error (422) — never a
 * 500, and identical regardless of whether the account exists. Zitadel v4.15
 * validates password complexity BEFORE the duplicate/uniqueness check (verified
 * live against the dev-stand: a second `createUser` on an existing email with a
 * policy-violating password returns 400 "Password must contain upper case", NOT
 * 409), so `existing+weak` and `new+weak` both 400 → this throw → the same 422,
 * and a *valid* duplicate is the 409 → `alreadyExisted` path that never reaches
 * here. No branch correlates with existence (no oracle). Any OTHER non-2xx from
 * `createUser` stays an opaque `Error` (a real server fault → 500), so this type
 * is the only password-correlated signal that crosses the port.
 */
export class IdpPasswordPolicyError extends Error {
  constructor(message = "password rejected by IdP policy") {
    super(message);
    this.name = "IdpPasswordPolicyError";
  }
}

/**
 * The IdP **deterministically** rejected the create request as
 * `invalid_argument` (#202) — a malformed / unacceptable request the IdP refuses
 * BEFORE creating anything, for any caller, every time (not an infra fault and
 * not existence-correlated). The canonical case is a create with no email:
 * Zitadel hard-requires an email on human-user creation (invariant across
 * `AddHumanUser` v1/v2 and `CreateUser` `/v2/users/new`), so a phone-only create
 * 400s `invalid AddHumanUserRequest.Email: value is required`. The service maps
 * this to the generic, enumeration-safe failure (a 4xx, NOT a 500 and NOT an
 * existence oracle, EARS-16) — the same taxonomy precedent as
 * {@link IdpPasswordPolicyError}. A duplicate identifier is NOT this error (it is
 * the 409 → `alreadyExisted` hinge); a password-policy 400 is NOT this error (it
 * is the more-specific {@link IdpPasswordPolicyError} → 422). This is the
 * residual "deterministic 4xx that is neither" so it can never surface as a 500.
 */
export class IdpInvalidArgumentError extends Error {
  /** `status` — the IdP's HTTP status, where the adapter has one. */
  constructor(
    message = "IdP rejected the request (invalid argument)",
    readonly status?: number,
  ) {
    super(message);
    this.name = "IdpInvalidArgumentError";
  }
}

/**
 * 047 EARS-3 — more than one IdP account holds the email an administrator's
 * read looked up. The IdP does not enforce email uniqueness across users, so
 * picking one would act on whichever came first; the caller refuses instead
 * (`STAFF_GRANT_EMAIL_AMBIGUOUS`) with nothing changed.
 */
export class IdpAmbiguousEmailError extends Error {
  constructor(message = "more than one IdP account holds this email") {
    super(message);
    this.name = "IdpAmbiguousEmailError";
  }
}

/**
 * The IdP could not be reached or returned a genuine **infra fault** (5xx /
 * network) (#202) — transient and not the caller's fault. The service maps this
 * to a 503 "service temporarily unavailable" (the project's actionable-errors
 * rule: 5xx/net → "unavailable"), distinct from a deterministic 4xx
 * ({@link IdpInvalidArgumentError} → generic 4xx) so a real outage is reported
 * honestly rather than masqueraded as a client error — while still never a bare,
 * unhandled 500.
 */
export class IdpUnavailableError extends Error {
  constructor(message = "IdP is temporarily unavailable") {
    super(message);
    this.name = "IdpUnavailableError";
  }
}

/** #4883: the IdP did not answer within the limit of the call; the outcome is unknown. */
export class IdpDeadlineError extends IdpUnavailableError {
  constructor(step: string, limitMs: number) {
    super(`IdP gave no answer within ${limitMs} ms: ${step}`);
    this.name = "IdpDeadlineError";
  }
}

/** #4883: the limits of one IdP call, in milliseconds; tests inject short ones. */
export interface IdpCallLimits {
  readonly callMs: number;
  /** For a user creation and the bulk reads of the account sync. */
  readonly longMs: number;
}

/**
 * The stage IdP was measured answering successfully after up to 19 s; the Next
 * rewrite of `/v1` on every web host gives up after 30 s (its default
 * `proxyTimeout`) and answers 500.
 */
export const IDP_CALL_LIMITS: IdpCallLimits = {
  callMs: 20_000,
  longMs: 60_000,
};

/** The identifiers every create carries, whatever its credential mode. */
interface CreateUserIdentity {
  email?: string | undefined;
  phone?: string | undefined;
}

/**
 * 044 EARS-4 — the real name the submitter typed, sent to the IdP in place of
 * the 003 registration placeholders.
 *
 * Sent on the passwordless path and only there: 003 self-service
 * registration collects no name at all (hence `givenName` = the email local-part
 * and `familyName` = `"guest"`), while a surface that DID ask for a name must
 * not throw it away and let the IdP display "participant guest".
 */
export interface CreateUserProfile {
  givenName: string;
  familyName: string;
  /**
   * 047 EARS-5 — the display name exactly as the administrator typed the ФИО.
   * Absent ⇒ the adapter composes `givenName familyName` (044 EARS-4).
   */
  displayName?: string | undefined;
}

/** 003 — create a user who chose a password on the registration form. */
export interface CreateUserWithPasswordInput extends CreateUserIdentity {
  credential?: "password" | undefined;
  /** The BFF forwards this to Zitadel; it never stores or hashes it (design §2). */
  password: string;
}

/**
 * 044 EARS-4 — create a user who has NO credential and never chose one.
 *
 * `credential: "none"` is an explicit, mandatory discriminator rather than an
 * optional `password`: with a merely optional field, a caller that simply forgot
 * to pass the password would silently create a credential-less account, which is
 * the one mistake this port must make impossible. Stating the intent also makes
 * the adapter's contract unambiguous — OMIT `human.password` from the wire body
 * entirely (an empty-string password is still a credential).
 *
 * Such an account signs in through the platform's code-based flows only; it is
 * the shape the public congress intake creates.
 */
export interface CreateUserPasswordlessInput extends CreateUserIdentity {
  credential: "none";
  /**
   * The submitted name — a surface that asked for one passes it, so the IdP
   * gets the real one. Absent (043 EARS-5: an imported person the export knows
   * by e-mail only) ⇒ the adapter's no-name placeholder profile, as `register`.
   */
  profile?: CreateUserProfile | undefined;
  /**
   * 047 EARS-5 — create the email already VERIFIED (`isVerified: true`, no
   * verification code generated). Only a platform administrator granting a
   * staff role vouches for an address this way; every self-service and intake
   * create leaves it unset and the address is proven by a code.
   */
  emailVerified?: true | undefined;
}

/** Input to create a Zitadel user with a single primary identifier. */
export type CreateUserInput =
  CreateUserWithPasswordInput | CreateUserPasswordlessInput;

/**
 * Result of a create attempt. `alreadyExisted` is the enumeration-safety hinge
 * (EARS-1/16): a duplicate identifier resolves here, not to an error the caller
 * could turn into a distinguishable response. On the duplicate path `sub` may be
 * empty — the caller does not create a mirror row or send a code, it only needs
 * to know it must respond identically to the success path.
 */
export interface CreatedUser {
  /**
   * The subject that OWNS the identifier — on both paths. When the account was
   * created it is the new subject; when {@link alreadyExisted} is `true` it is
   * the subject the IdP already holds for that email/phone, resolved by the
   * adapter (044 EARS-6 attaches to exactly this account, keyed on the IdP's
   * identity rather than on a second, differently-keyed lookup by email).
   *
   * Empty ONLY when the identifier already existed and the IdP could not
   * resolve which subject holds it — a fail-closed "unknown", never a guess. A
   * caller that keys a write on this value must treat `""` as an outage
   * (generic 503), not as a subject; the register door (003 EARS-16) does not
   * read it on the `alreadyExisted` path at all.
   */
  sub: string;
  alreadyExisted: boolean;
  /**
   * The create-time email verification code Zitadel generates and echoes in the
   * CreateUser response (`emailCode`) when the request carries the `returnCode`
   * oneof (#1128). Registration delivers THIS code via the BFF mailer instead of
   * generating a second one through a follow-up `/email/resend` hop — a single
   * code, never invalidated by a second generation before the registrant reads
   * it. Server-side only (never logged or surfaced, EARS-30). Absent on the
   * `alreadyExisted` path (no account, no code) and on any create response that
   * does not echo a code — the caller then falls back to the resend hop. The
   * real adapter reads it off the CreateUser response; the fake returns its
   * {@link FAKE_VALID_CODE}.
   */
  verificationCode?: string | undefined;
}

/** The account a confirmed phone belongs to, and whether its e-mail is confirmed. */
export interface ConfirmedPhoneAccount {
  sub: string;
  emailVerified: boolean;
}

/**
 * 003 EARS-58: the account that holds `phone` as its CONFIRMED phone (the
 * `users` mirror's `phone` with `phone_verified`), or `null`. Every phone
 * identifier the adapters resolve for sign-in or reset goes through this,
 * never through the IdP's own phone search, which also matches unverified
 * numbers.
 */
export interface ConfirmedPhoneDirectory {
  accountFor(phone: string): Promise<ConfirmedPhoneAccount | null>;
}

/**
 * 003 EARS-41 (#3525): the account registered under `email` in the `users`
 * mirror (matched case-insensitively, as the mirror column is `citext`), or
 * `null`. Registration writes the row synchronously, before its code is
 * mailed, so an email-code check resolves its subject here instead of through
 * the IdP's user search, whose projection lags a just-created user.
 */
export interface RegisteredEmailDirectory {
  subjectFor(email: string): Promise<string | null>;
}

/**
 * A phone identifier is `+`-prefixed E.164 (the sign-in identifier mask,
 * 003 EARS-22); anything else is an email. The one split every sign-in and
 * reset path makes.
 */
export function isPhoneIdentifier(identifier: string): boolean {
  return identifier.startsWith("+");
}

/**
 * The one spelling of a submitted sign-in identifier: trimmed, Unicode NFKC
 * (full-width and compatibility forms fold to their plain characters) and
 * lower-cased. The password check looks the account up under it, and the
 * EARS-13 per-user window keys on it, so a variant spelling of one address
 * reaches the same account and spends the same budget (003 EARS-13/15).
 */
export function normalizeSignInIdentifier(identifier: string): string {
  return identifier.trim().normalize("NFKC").toLowerCase();
}

/**
 * The outcome of an SMS send the BFF asked the IdP for (003 EARS-7/53):
 * `sent` — the IdP accepted it; `unconfirmed` — the phone is not a confirmed
 * account phone (EARS-58), nothing was sent, EARS-56 counts it;
 * `email_unverified` — the phone is a confirmed account phone but the account's
 * e-mail is not confirmed, so it signs nobody in and nothing was sent; the
 * number IS confirmed, so EARS-56 does not count it; `failed` — a provider
 * fault, nothing known to be sent. Never reflected to a client.
 */
export type SmsSendOutcome =
  "sent" | "unconfirmed" | "email_unverified" | "failed";

/** 047 — one user's grant on this project: its id and role keys. */
export interface IdpProjectGrant {
  grantId: string;
  roleKeys: string[];
}

/** 047 EARS-2 — a project grant as the staff list reads it, with the holder. */
export interface IdpProjectGrantHolder extends IdpProjectGrant {
  sub: string;
  email?: string | undefined;
  displayName?: string | undefined;
}

/** One account named by the IdP's change log (EARS-19). */
export interface IdpUserChange {
  sub: string;
  /** Whether one of the changes is its deletion. */
  removed: boolean;
}

/** A Zitadel user as seen by the account sync (EARS-19). */
export interface IdpUser {
  sub: string;
  email?: string | undefined;
  phone?: string | undefined;
  emailVerified: boolean;
  phoneVerified: boolean;
  /**
   * Whether Zitadel reports the account **active** (EARS-19 reconcile depth,
   * #753). The real adapter derives it from the User v2 `state`
   * (`USER_STATE_ACTIVE`), defaulting `true` when `state` is absent so an older
   * wire shape stays backward-safe. The reconcile sweep soft-deletes the mirror
   * row of a present-but-inactive user (and skips its `doctor_guest` re-grant);
   * a user that reappears `active` is reactivated.
   */
  active: boolean;
}

/**
 * A Zitadel session that has passed its required check (design §3, EARS-5/8).
 * `passwordLogin` returns one on a successful password check; the BFF then trades
 * it for tokens via {@link IdpClient.exchangeSessionForTokens}.
 */
export interface IdpSession {
  /** Opaque Zitadel session id, bound to the BFF session record (design §3). */
  zitadelSessionId: string;
  sub: string;
  /**
   * The **checked-session bearer token** Zitadel returned alongside the
   * `zitadelSessionId` (#143). It is the proof-of-check the OIDC authorize→token
   * dance presents when linking the session to the auth request
   * ({@link IdpClient.exchangeSessionForTokens}). Server-side only (it never
   * crosses an HTTP boundary — no `@ds/schemas` shape carries it) and **single-use
   * for the OIDC exchange**: `establish` consumes it synchronously in the same
   * request as the login, so it is threaded through this handle rather than cached
   * in adapter state or persisted in the session record. Before #143 the real
   * adapter kept it in a hidden per-adapter `Map` keyed by `zitadelSessionId`;
   * folding it into this explicit port field removes that hidden singleton state.
   */
  sessionToken: string;
}

/**
 * Outcome of a password check (EARS-5/18). The BFF stays enumeration-safe by
 * collapsing every non-success to the same generic 401 (EARS-16) at the
 * controller:
 * - `authenticated` — checked session to trade for tokens.
 * - `rejected` — unknown identifier or wrong password (indistinguishable).
 * No lockout verdict exists: the password lockout is off (003 EARS-15).
 */
export type PasswordLoginResult =
  { outcome: "authenticated"; session: IdpSession } | { outcome: "rejected" };

/**
 * The principal claims Zitadel asserts for the authenticated subject. These are
 * the identity claims the BFF mirrors into its session record and surfaces via
 * the session-read route; the full signed JWT (adding `sid, iat, exp, jti`) is
 * Zitadel's — `apps/api` signs nothing (Constraints, design §2).
 */
export interface IdpClaims {
  sub: string;
  roles: string[];
  mfa: boolean;
}

/**
 * Result of the OIDC exchange (design §3, EARS-8): the short-lived access JWT,
 * the opaque rotating refresh token (stored server-side, never sent to the
 * browser), the access-token lifetime, and the parsed principal claims.
 */
export interface IdpTokens {
  accessToken: string;
  refreshToken: string;
  /**
   * The **access-token** lifetime (≈15 min, ADR-0001 §6) — NOT the session/cookie
   * lifetime. The web session lives as long as the refresh token (30 d), so the
   * cookie `Max-Age` and the store TTL are driven by that, not by this value
   * (which F4/EARS-9 uses to decide when to rotate). Do not wire it to the cookie.
   */
  expiresInSeconds: number;
  claims: IdpClaims;
}

/**
 * EARS-34 (#1131): the server-side branch an email login-code request resolved to
 * — a decision the caller reflects into the `otp.sent` ledger (a code was issued
 * for `challenge`/`verification`, none for `none`) but NEVER into the client
 * response (the three acks are byte-identical, EARS-16). Not an existence oracle:
 * the value is consumed only server-side.
 * - `challenge` — an existing, email-VERIFIED account: the `otp_email` login
 *   challenge was armed as usual (EARS-6).
 * - `verification` — an existing but email-UNVERIFIED account: the verify-to-
 *   sign-in code was issued and the branded §13.3 mail dispatched out-of-band
 *   (Zitadel never sends a login code to an unverified email), NO login challenge.
 * - `none` — a nonexistent identifier or any provider hiccup: a silent no-op.
 */
export type EmailLoginOutcome = "challenge" | "verification" | "none";

/**
 * Which surface asked for an email code (003 EARS-34 / EARS-23). The code kind
 * is decided by the account state either way; the trigger only picks the mail
 * copy — a sign-in code mail, or the re-registration mail that also says the
 * address is already registered.
 */
export type EmailCodeTrigger = "sign-in" | "re-registration";

/**
 * 003 EARS-41: the registration values a code step submits with the code. Only
 * the password reaches the IdP; consent is the BFF's own record.
 */
/**
 * 003 EARS-41 — what the warm registration code step carries: the in-tab
 * password the registration typed (classic `/verify`), or — on the sign-in
 * host, whose full page loads carry no in-tab value — the account the host's
 * form state proves this browser created (`keepPasswordOf`): its
 * pre-verification password is then kept, for exactly that account.
 */
export type EmailCodeRegistration =
  { password: string } | { keepPasswordOf: string };

/**
 * 003 EARS-41: the outcome of an accepted email code.
 *
 * `verifiedNow` is true when this submission flipped the address from
 * unverified to verified at the IdP, so the caller mirrors the flip and writes
 * the one `auth.account.verified` row. `session` is `null` only when the flip
 * happened but the session could not be established — the caller still owes
 * the mirror flip and then answers with the generic failure, or, when
 * `unanswered` says the IdP gave no answer in time, as unavailable (#4883).
 * `passwordOwed`: the flip happened and the pre-verification password could not
 * be replaced, so the confirmation is not finished.
 */
export interface EmailCodeSubmission {
  sub: string;
  verifiedNow: boolean;
  session: IdpSession | null;
  unanswered?: true;
  passwordOwed?: true;
}

/**
 * 003 EARS-41: what the caller does for the account `sub` before the IdP is
 * asked to confirm its e-mail for the first time. `false` answers as a refused
 * code does, a rejection is passed on; either way the code is not submitted and
 * the address stays unconfirmed.
 */
export type BeforeFirstConfirmation = (sub: string) => Promise<boolean>;

/** Whether the earlier password of an account is gone (003 EARS-41). */
export type PasswordReplacement = "replaced" | "failed";

/**
 * 003 EARS-12: the IdP accepted the new password of `sub`, so the caller must
 * end the older sessions. `session` is `null` when no checked session could be
 * made; the caller then answers as unavailable (#4883).
 */
export interface PasswordResetSubmission {
  sub: string;
  /**
   * Whether the account's e-mail was confirmed before this reset. When it was
   * not, the reset is its first confirmation (003 EARS-35).
   */
  emailWasVerified: boolean;
  session: IdpSession | null;
}

/**
 * #1304: the roles a high-stakes admin mutation may be revalidated against.
 *
 * Deliberately a closed set rather than the whole {@link Role} vocabulary: live
 * revalidation is the *high-stakes* instrument (a taxonomy mutation, an ADR-0009
 * erasure-plan approval, the 044 desk registration), and widening it to every
 * role would turn an IdP round-trip into an ambient cost on ordinary reads.
 * `event-registrar` is here because the 044 desk registration (EARS-35) is a
 * WRITE that role reaches: a registrar acting there is revalidated against the
 * grant it acts under, not against a `platform_admin` it never held.
 * `congress-program-committee` joins for the same reason: the 046 committee
 * status change (EARS-28) is a write that role reaches (ADR-0001 A1).
 */
export type AdminAuthorityRole =
  | "platform_admin"
  | "pd_officer"
  | "event-registrar"
  | "congress-program-committee"
  // 049 (ADR-0001 A4): the «Доступы» rows are `[superadmin]` live rows, and the
  // broadcast director reaches live event writes under its own grant.
  | "superadmin"
  | "broadcast_director"
  // 024 EARS-30: the learning rules editor reaches published-course rules,
  // the platform layer and the presets under its own grant.
  | "learning_rules_editor";

/** Input to {@link IdpClient.revalidateAdminAuthority} (#1304). */
export interface RevalidateAdminAuthorityInput {
  /** The Zitadel session the admin session record wraps (011 design §8). */
  zitadelSessionId: string;
  /** The IdP subject the admin session was established for. */
  sub: string;
  /** The role the caller must STILL hold at the IdP for this request. */
  requiredRole: AdminAuthorityRole;
}

/**
 * #1304: the verdict of a live authority revalidation. Four outcomes, never a
 * throw — the whole point of the port method is that the caller can distinguish
 * "this credential is gone" from "the provider could not tell us", so a Zitadel
 * outage becomes a 503 rather than a false 401.
 *
 * - `active` — the Zitadel session is live, still bound to `sub`, the account is
 *   active, and `sub` still holds `requiredRole` **right now** (`roles` carries
 *   the freshly-read project roles, so the caller may refresh its projection).
 * - `inactive` — the credential itself no longer stands: the session is gone or
 *   expired, it belongs to another subject, or the account is disabled. The
 *   caller answers 401 `ADMIN_SESSION_REQUIRED`.
 * - `role_revoked` — the session is fine but the grant is gone: `sub` no longer
 *   holds `requiredRole` (`roles` is what it DOES hold). The caller answers 403.
 * - `unavailable` — nothing could be established. Every transport error, timeout,
 *   429, 5xx, service-auth failure (401/403 on the SERVICE token), missing config
 *   and malformed provider payload lands here, so a provider fault can never be
 *   reported as a credential denial (#1304 AC). The caller answers 503
 *   `IDP_REVALIDATION_UNAVAILABLE`.
 */
export type AdminAuthorityVerdict =
  | { outcome: "active"; sub: string; roles: string[] }
  | {
      outcome: "inactive";
      reason: "session_gone" | "session_subject_mismatch" | "account_inactive";
    }
  | { outcome: "role_revoked"; roles: string[] }
  | { outcome: "unavailable"; reason: string };

export interface IdpClient {
  /** Create a user; a duplicate identifier returns `alreadyExisted: true`, not a throw. */
  createUser(input: CreateUserInput): Promise<CreatedUser>;
  /**
   * #4894: delete one user at the IdP, for the people import's repair of an
   * account the IdP made and never lists. Every refusal throws, a user the IdP
   * does not know included: the caller reports it, it never reads it as done.
   * A 4xx is {@link IdpInvalidArgumentError} with its status, anything else
   * {@link IdpUnavailableError}.
   */
  deleteUser(sub: string): Promise<void>;
  /**
   * #1304: re-establish, against the LIVE IdP, that the principal behind a
   * token-free admin session is still who and what the session record claims —
   * the session is still live and bound to `sub`, the account is still active,
   * and `sub` still holds `requiredRole`.
   *
   * **Why it exists.** ADR-0001 §10 wants high-stakes admin actions validated
   * against the live IdP, but feature 011 deliberately discards the access and
   * refresh tokens when `__Host-ds_admin_session` is established (011 design §8 —
   * the record holds no IdP token material). There was therefore no way to ask
   * the IdP anything about an established admin session. This method closes that
   * seam WITHOUT reopening the token-at-rest boundary: it reads the session and
   * the project-role grant with the adapter's **service** credential, so nothing
   * new is stored anywhere. A caller that needed a user token to answer this
   * question would be contradicting the shipped design.
   *
   * **Never throws.** Unlike {@link getProjectRoles} (which throws
   * {@link IdpUnavailableError}), every failure is folded into the
   * `unavailable` variant of {@link AdminAuthorityVerdict}. That is the load-
   * bearing property: the caller refuses on `inactive`/`role_revoked` and reports
   * an OUTAGE on `unavailable`, and a `throw` would invite a `catch` that
   * collapses the two back into one refusal.
   */
  revalidateAdminAuthority(
    input: RevalidateAdminAuthorityInput,
  ): Promise<AdminAuthorityVerdict>;
  /**
   * Deliver a Zitadel `otp_email` verification code (EARS-1/29). `email` (#904)
   * is the destination the BFF mailer sends to; omit it and the adapter falls
   * back to the IdP's stored address for `sub`.
   *
   * `code` (#1128) is the create-time code already obtained from the CreateUser
   * response ({@link CreatedUser.verificationCode}): when present it is mailed
   * DIRECTLY, with no `/email/resend` hop — so registration delivers the single
   * create-time code rather than generating (and mailing) a second one that would
   * invalidate the first. When `code` is absent the adapter FALLS BACK to the
   * resend hop, which regenerates a fresh code and delivers it (the implicit
   * retry seam for a create response that echoed no code). Either way the code
   * lives only in-flight — never logged, persisted, or re-serialized (EARS-30).
   */
  requestEmailVerification(
    sub: string,
    email?: string,
    code?: string,
  ): Promise<void>;
  /**
   * 003 EARS-25 (amended): re-issue, for an `identifier` (the email) and
   * **enumeration-safely**, the code that fits the account state — the email
   * verification code for an unverified account, a fresh `otp_email` login
   * challenge (sign-in mail) for a verified one. Unlike
   * {@link requestEmailVerification} (which takes a resolved `sub` from the
   * EARS-1 cascade, where the BFF just created the user), this is keyed by the
   * raw identifier the resend endpoint receives — the port has no other targeted
   * identifier→sub lookup (`listUsers` is the reconcile-sweep enumerator, not a
   * per-request lookup), so resolution lives here, in the **same** enumeration-
   * safe wrapper as {@link requestPasswordReset} / {@link requestEmailOtp}: it
   * resolves the identifier → `sub` without disclosing existence and re-issues a
   * code for any existing account. Resolves to `true` when a code was actually
   * issued (so the caller appends the `otp.sent` ledger row, EARS-18) and `false`
   * on every no-op path — an unknown identifier or any provider hiccup. It
   * **never throws or branches**
   * on existence, so the caller's acknowledgement and timing cannot become an
   * existence oracle (EARS-16); the returned boolean is a server-side ledger
   * decision the caller never reflects into the response.
   */
  resendEmailVerification(identifier: string): Promise<boolean>;
  /**
   * Re-send the phone confirmation code for the number the IdP user already
   * holds unverified (003 EARS-47 resend). Throws on a non-2xx.
   */
  requestPhoneVerification(sub: string): Promise<void>;
  /**
   * 003 EARS-47: set `phone` on the IdP user as an UNVERIFIED human phone and
   * have the IdP generate a confirmation code. `delivery: "sms"` hands the
   * code to the IdP's SMS notifier; `"none"` stores the number and sends
   * nothing (the EARS-33 synthetic-recipient suppression). Throws
   * {@link IdpUnavailableError} on any IdP failure.
   */
  setPhone(sub: string, phone: string, delivery: "sms" | "none"): Promise<void>;
  /**
   * 003 EARS-48/51: drop the IdP user's phone, verified or awaiting its code.
   * Used where the requester's own view must equal a displacement without the
   * requested number ever being written (EARS-51), and by the loser of a
   * confirmation race so the IdP never holds a verified number the mirror
   * refused (EARS-48). An already phone-less user is a success. Throws
   * {@link IdpUnavailableError} on any other IdP failure.
   */
  removePhone(sub: string): Promise<void>;
  /** Verify an email OTP code via Zitadel `otp_email` (EARS-3); `false` = invalid/expired. */
  verifyEmail(sub: string, code: string): Promise<boolean>;
  /**
   * EARS-35 (#1131): mark the account's email **verified** at the IdP WITHOUT a
   * code — the proof-of-mailbox-ownership flip a completed password reset earns
   * (the reset code was delivered to that email and the caller returned it, so
   * mailbox control is already proven). Unlike {@link verifyEmail} (which checks
   * a user-supplied code), this is the BFF-side management flip over the resolved
   * `sub` (Zitadel `SetEmail`/verify). **Idempotent:** an already-verified account
   * (or one with no email) is a no-op. Resolves `true` only when it actually
   * changed state (unverified → verified), so the caller emits the terminal
   * `auth.account.verified` row and mirrors the flip ONLY on a real change — no
   * duplicate row on a re-run. Fails soft: any provider hiccup resolves `false`
   * (nothing flipped) rather than throwing, so a proven reset never 500s on the
   * flip tail.
   */
  markEmailVerified(sub: string): Promise<boolean>;
  /** Verify an SMS OTP code via Zitadel `otp_sms` (EARS-4); `false` = invalid/expired. */
  verifyPhone(sub: string, code: string): Promise<boolean>;
  /** Enumerate users for the reconciliation sweep (EARS-19). */
  listUsers(): Promise<IdpUser[]>;
  /**
   * EARS-19: the accounts whose mirrored fields or state changed at the IdP from
   * `since` (inclusive) up to `until`, each once. The whole window or an error,
   * never a part of it.
   */
  listUserChanges(since: Date, until: Date): Promise<IdpUserChange[]>;
  /**
   * EARS-19: the accounts of up to 1000 `subs`, in one search. It can trail a
   * change just made, so a missing or differing user is a candidate for
   * {@link getUserOrThrow}, never a fact. Every failure throws.
   */
  listUsersBySub(subs: readonly string[]): Promise<IdpUser[]>;
  /**
   * EARS-26 (#709): fetch ONE user by its Zitadel `sub`, for the read-path
   * mirror self-heal. Unlike {@link listUsers} (the sweep's full enumerator)
   * this is a targeted per-sub read, invoked only in the rare orphaned-session
   * state (a valid session whose mirror row is absent), so the heal never pulls
   * the whole user directory per request. Resolves to `null` when the sub does
   * not exist at the IdP or on any provider hiccup — the heal then no-ops and
   * the request proceeds to today's fail-closed behavior; it never throws, so a
   * flaky IdP cannot 500 an otherwise-valid authenticated read.
   */
  getUser(sub: string): Promise<IdpUser | null>;
  /**
   * EARS-19 (#4757): read ONE user as the IdP holds it now, for the account
   * sync, which decides a mirror write or a soft-delete by the answer. Unlike
   * {@link getUser}, `null` means only that the IdP itself says the user does not
   * exist; every other failure throws, so it can never be read as a deleted user.
   * The password step (003 EARS-5) and the phone identifiers (EARS-58) read the
   * confirmed e-mail and phone through it for the same reason.
   */
  getUserOrThrow(sub: string): Promise<IdpUser | null>;
  /**
   * EARS-6: trigger a Zitadel `otp_email` **login** code for `identifier`.
   * Resolves identically whether or not the identifier exists — a code is sent
   * only if it does, but the result never reveals which (enumeration-safe,
   * EARS-16). Resolves rather than throws on an unknown identifier or a provider
   * hiccup, so the caller's acknowledgement cannot become an existence oracle.
   */
  requestEmailOtp(identifier: string): Promise<void>;
  /**
   * EARS-34 (#1131): request an email LOGIN code enumeration-safely, routing an
   * existing-but-email-UNVERIFIED account to the out-of-band verify-to-sign-in
   * mail instead of the `otp_email` login challenge (which Zitadel never sends to
   * an unverified email — the historic silent dead-end). Resolves the identifier
   * → `sub` + verification state through the same enumeration-safe wrapper as
   * {@link requestPasswordReset}/{@link resendEmailVerification}, then:
   * - VERIFIED → arms the `otp_email` challenge (as {@link requestEmailOtp}) and
   *   resolves `"challenge"`;
   * - existing-UNVERIFIED → re-issues the verification code (the EARS-25/29
   *   `returnCode` hop) and dispatches it in the same sign-in code mail
   *   (EARS-34 amended) **fire-and-forget off the response path**, resolving
   *   `"verification"`;
   * `trigger` picks only the mail copy: `"re-registration"` sends the EARS-23
   * re-registration mail for either code kind.
   * - unknown identifier / provider hiccup → a silent no-op resolving `"none"`.
   * It **never throws or branches** on existence in a client-visible way — the
   * returned {@link EmailLoginOutcome} is a server-side ledger decision the caller
   * never reflects into its byte-identical response (EARS-16). Mailer latency or
   * a total outage (EARS-31) never differentiates the response, because the send
   * is off the critical path.
   */
  requestEmailLoginCode(
    identifier: string,
    trigger?: EmailCodeTrigger,
  ): Promise<EmailLoginOutcome>;
  /**
   * 003 EARS-41: submit an email code for `identifier` and decide, by account
   * state, which Zitadel check applies — the armed `otp_email` login challenge
   * for a verified address, the email-verification check for an unverified one.
   * On the unverified branch the account's pre-verification password is
   * replaced by `registration.password`, kept when `registration.keepPasswordOf`
   * names this very account, or invalidated otherwise, before any session exists; the session is then armed and
   * completed in one request with the Zitadel-returned code. On the verified
   * branch `registration.password` is set only when the account has none
   * (fail-soft). Resolves `null` for every failure (unknown identifier, wrong /
   * expired / used code, password step failed before the flip) —
   * indistinguishable to the caller (EARS-16). Throws when the IdP or the
   * challenge store gave no answer in time (#4883), and when `beforeFirst`
   * rejects, which runs on the unverified branch before the code is submitted.
   * Never generates or compares a code itself.
   */
  submitEmailCode(
    identifier: string,
    code: string,
    beforeFirst: BeforeFirstConfirmation,
    registration?: EmailCodeRegistration,
  ): Promise<EmailCodeSubmission | null>;
  /**
   * 003 EARS-41: the replacement {@link submitEmailCode} makes on its unverified
   * branch, for an address the IdP holds verified already while the account's
   * confirmation is not finished: `submitted`, else a value nobody holds. An
   * account without a password stays without one unless `submitted` is given.
   * `failed` when the credential state could not be read or every attempt
   * failed.
   */
  replacePassword(
    sub: string,
    submitted?: string,
  ): Promise<PasswordReplacement>;
  /**
   * EARS-6: verify an email login OTP and, on success, return the **checked**
   * Zitadel session — the same `IdpSession` shape `passwordLogin` yields, so the
   * BFF trades it for tokens via {@link exchangeSessionForTokens} and every login
   * variant converges on one session-establishment step (design §6). Resolves to
   * `null` on any failure (unknown identifier / wrong-or-expired code), which are
   * indistinguishable so the caller stays enumeration-safe (EARS-16).
   */
  loginWithEmailOtp(
    identifier: string,
    code: string,
  ): Promise<IdpSession | null>;
  /**
   * EARS-7: trigger a Zitadel `otp_sms` **login** code. Same enumeration-safe
   * contract as {@link requestEmailOtp}. The SMS toll-fraud budget (EARS-14) is
   * the caller's gate **before** this method — a refused send never reaches here,
   * so this method always attempts the (native) send. Resolves the
   * {@link SmsSendOutcome} — a server-side decision (the EARS-18 ledger row,
   * the EARS-56 counter), never reflected to the client (EARS-16).
   */
  requestSmsOtp(identifier: string): Promise<SmsSendOutcome>;
  /**
   * EARS-7: verify an SMS login OTP → checked {@link IdpSession} or `null`. Same
   * contract as {@link loginWithEmailOtp} (design §6 convergence; EARS-16).
   */
  loginWithSmsOtp(identifier: string, code: string): Promise<IdpSession | null>;
  /**
   * EARS-5: create a Zitadel session with a password check for `identifier`
   * (email or phone). Resolves to a {@link PasswordLoginResult} — `authenticated`
   * on success, or `rejected` on failure (EARS-16). Guessing is bounded by the
   * EARS-13 throttling, never by an IdP lockout (003 EARS-15).
   */
  passwordLogin(
    identifier: string,
    password: string,
  ): Promise<PasswordLoginResult>;
  /**
   * EARS-8: complete the OIDC exchange against a checked session, yielding the
   * access JWT, the rotating opaque refresh token, and the principal claims. Takes
   * the whole checked {@link IdpSession} handle (#143) — both the opaque
   * `zitadelSessionId` and the single-use `sessionToken` proof-of-check — so the
   * proof-of-check is threaded explicitly through the port rather than looked up
   * from hidden per-adapter state. The `sessionToken` is consumed here; an
   * empty/missing one fails closed (mints nothing, ADR-0001 §7).
   */
  exchangeSessionForTokens(session: IdpSession): Promise<IdpTokens>;
  /**
   * 011 EARS-3: terminate a checked Zitadel session at the IdP, so a session
   * created by {@link passwordLogin} does not outlive the BFF's decision to
   * refuse the request it was created for.
   *
   * The admin origin refuses a principal the `role → mfa_required` policy does
   * not cover **after** the password check has already created a Zitadel session
   * — without this call every such attempt would leave a live IdP session behind,
   * an artifact of an authentication the BFF declined to honour. Takes the whole
   * {@link IdpSession} handle because the Session v2 delete is authorized by the
   * same single-use `sessionToken` proof-of-check the exchange consumes.
   *
   * **Fails soft:** a provider hiccup resolves rather than throws — the refusal
   * is already decided and must stay byte-identical and constant-time to every
   * other refusal branch (EARS-16), so a failed cleanup can never change what the
   * caller answers.
   */
  terminateSession(session: IdpSession): Promise<void>;
  /**
   * EARS-11: trigger Zitadel's forgot-password code flow for `identifier` (email
   * or phone). Resolves **identically regardless of whether the identifier
   * exists** — a code is sent only if it does, but the result never reveals which
   * (enumeration-safe, EARS-16). Resolves rather than throws even on an unknown
   * identifier or a provider hiccup, so the caller's response cannot become a
   * distinguishable oracle.
   */
  requestPasswordReset(identifier: string): Promise<void>;
  /**
   * 003 EARS-53: ask the IdP to send the password-reset code **by SMS** to
   * `phone`, only while `phone` is the confirmed phone of an account (the
   * mirror, EARS-58) AND, re-read immediately before the send, the account's
   * IdP user holds that number verified (Zitadel texts the user's last phone,
   * verified or not) AND the account's email verified (EARS-35 by
   * construction: the completion may name either identifier, so no SMS code
   * may exist for an unproven mailbox). The code is generated, sent and later
   * checked by the IdP; it never transits the BFF (EARS-30). The EARS-14
   * budget is the caller's gate before this method. Never throws:
   * `unconfirmed` for an unknown / unconfirmed / mismatched number,
   * `email_unverified` for a confirmed number on an unverified-email account,
   * `failed` for a provider fault, `sent` when the IdP accepted the send — a
   * server-side decision only.
   */
  requestSmsPasswordReset(phone: string): Promise<SmsSendOutcome>;
  /**
   * EARS-12: set a new password using a reset code and, on success, return the
   * subject with a
   * **checked** Zitadel session — the same {@link IdpSession} shape `passwordLogin`
   * yields — so the BFF can revoke that user's prior sessions, emit the audit
   * event, AND mint a fresh authenticated session (auto-login, #221) by trading it
   * for tokens via {@link exchangeSessionForTokens}, exactly as login does
   * (design §6 convergence). See {@link PasswordResetSubmission} for a step
   * after the code that fails (#4883). Resolves to `null` on an invalid/expired code or
   * unknown identifier — the two are indistinguishable so the caller answers with
   * the same generic failure (EARS-16). The IdP is the only party that sets the
   * password (design §2). `beforeFirst` runs before the code is submitted when
   * the account's e-mail is not confirmed.
   */
  completePasswordReset(
    identifier: string,
    code: string,
    newPassword: string,
    beforeFirst: BeforeFirstConfirmation,
  ): Promise<PasswordResetSubmission | null>;
  /**
   * #157: authorize `sub` for the Zitadel **project role** `roleKey` (the v1
   * authenticated baseline is `doctor_guest`, {@link DOCTOR_GUEST_ROLE}). This is
   * the authz source of truth the guard reads: the OIDC token's
   * `urn:zitadel:iam:org:project:roles` claim is asserted ONLY for roles actually
   * granted in Zitadel (ADR-0001 — Zitadel is the identity/authz authority; the
   * `users.role` column is a downstream **mirror** projection, NOT an authz
   * authority). Granting nothing here leaves the token's roles claim empty → the
   * `AuthzGuard` (which requires `doctor_guest`) denies with 403.
   *
   * **Idempotent:** granting an already-granted role resolves (never throws) — the
   * account sync (EARS-19) and the mirror self-heal re-grant, so the call
   * must converge, not duplicate or fail. Any *other* failure (transient infra,
   * missing project config) is a real fault and throws, so it surfaces loudly
   * rather than silently leaving a registered user un-authorized.
   */
  grantProjectRole(
    sub: string,
    roleKey: string | readonly string[],
  ): Promise<void>;
  /**
   * 011 EARS-13: the Zitadel **project roles** `sub` currently holds.
   *
   * The read counterpart of {@link grantProjectRole}, and for the same reason:
   * Zitadel is the authz authority and the `users.role` column is a downstream
   * mirror, so a decision about *what kind of principal an account is* has to ask
   * the IdP rather than our projection. Its one caller today is the LD-2 factor
   * removal, which must establish that the account whose second factor it is
   * about to delete is a mandatory-MFA principal (`platform_admin`) and not an
   * arbitrary user id an operator mistyped into the path.
   *
   * **Fails loudly, never open** — an IdP fault throws
   * {@link IdpUnavailableError} (→ 503). An empty array must mean "this account
   * genuinely holds no project role", because the caller treats it as grounds to
   * refuse; returning `[]` for an unreachable IdP would turn an outage into a
   * silent refusal of a legitimate recovery.
   */
  getProjectRoles(sub: string): Promise<string[]>;
  /**
   * 047 EARS-4 — this project's grant of `sub` WITH its grant id, or `null` when
   * the user holds no grant on the project. The id is what
   * {@link updateProjectGrantRoles} addresses: Zitadel keeps one grant per user
   * and project, and a second CreateAuthorization for a user who already holds
   * one answers `409` (proven on stage 2026-10-13), so a role is added to an
   * existing account by rewriting that grant's role keys. Fails loudly
   * ({@link IdpUnavailableError}) — `null` must mean «no grant», never «could
   * not read».
   */
  getProjectGrant(sub: string): Promise<IdpProjectGrant | null>;
  /**
   * 047 EARS-4/7 — replace the role keys of `sub`'s existing project grant
   * `grantId` with `roleKeys` (the caller passes the full set: the current keys
   * plus or minus one role). Fails loudly ({@link IdpUnavailableError}).
   */
  updateProjectGrantRoles(
    sub: string,
    grantId: string,
    roleKeys: readonly string[],
  ): Promise<void>;
  /**
   * 047 EARS-7 — remove `sub`'s project grant `grantId` outright: the revoked
   * role was its last role key, and a grant is never rewritten to an empty
   * role set. A grant already gone counts as removed, so a repeated
   * revocation is idempotent. Fails loudly otherwise
   * ({@link IdpUnavailableError}).
   */
  removeProjectGrant(sub: string, grantId: string): Promise<void>;
  /**
   * 047 EARS-2 — every grant on this project carrying at least one of
   * `roleKeys`, with the holder's IdP profile where the IdP returns it. The
   * «Доступы» list is built from it: the IdP grant, not the `users.role`
   * mirror, is the authority for who holds a staff role. Fails loudly — an
   * outage is a `503`, never an empty list.
   */
  listProjectGrantsWithRoles(
    roleKeys: readonly string[],
  ): Promise<IdpProjectGrantHolder[]>;
  /**
   * 047 EARS-4 — the subject holding `email` (matched case-insensitively), or
   * `null` when no account holds it. Unlike the reset-path lookups, which fail
   * closed to `null` for enumeration safety, this one is an administrator's
   * read and fails LOUDLY: reading «no account» on an outage would create a
   * second account for an existing person. More than one account on the email
   * is {@link IdpAmbiguousEmailError}, never the first of them.
   */
  findUserByEmail(email: string): Promise<string | null>;
  /**
   * 047 EARS-6 — whether `sub` holds a password. Fails loudly: a guessed `true`
   * would leave a staff account unable to sign in, a guessed `false` would
   * overwrite a person's own password.
   */
  userHasPassword(sub: string): Promise<boolean>;
  /**
   * 047 EARS-6 — set `password` on `sub` WITHOUT a forced change (the admin
   * sign-in has no change-password step). The password is forwarded and never
   * logged. Fails loudly ({@link IdpUnavailableError}).
   */
  setUserPassword(sub: string, password: string): Promise<void>;
  /**
   * 011 EARS-3: does `sub` hold a **registered** (ready) TOTP factor at the IdP?
   *
   * The single factor-existence READ the `role → mfa_required` fork needs to
   * decide the next step — `mfa_enrollment_required` when this resolves `false`,
   * `mfa_challenge_required` when it resolves `true`. It is deliberately the
   * whole of 011's IdP factor surface in this slice: the TOTP **register /
   * verify** seam (011 design §7) lands with the enrollment and challenge
   * handlers, not here, so nothing in this slice can create or consume a factor.
   *
   * The factor lives in the IdP, never in our tables (design §8) — 011
   * introduces no second credential store. A provisional (started-but-unverified)
   * factor resolves `false`: an unverified enrollment is not a usable second
   * factor, and treating it as one would route a half-enrolled admin into a
   * challenge they cannot pass. **Fails loudly** rather than fails-open: an IdP
   * fault throws {@link IdpUnavailableError} (→ 503) instead of guessing, because
   * a silent `false` would mis-route an enrolled admin into re-enrollment.
   */
  hasTotpFactor(sub: string): Promise<boolean>;
  /**
   * 011 EARS-5: register a **provisional** TOTP factor for `sub` and return the
   * material the operator needs to add it to their authenticator app.
   *
   * The factor is provisional until {@link verifyTotpRegistration} confirms it —
   * {@link hasTotpFactor} answers `false` for it, so a half-enrolled admin is
   * never routed into a challenge they cannot pass.
   *
   * **Idempotence is deliberately NOT the contract here.** Calling this again
   * REPLACES the provisional factor with a fresh secret; the previous one stops
   * verifying (011 design §4: _"a re-start replaces the provisional factor rather
   * than re-reading the old secret"_). That is what makes the one-time offer
   * honest — a secret is shown once, and an operator who lost it gets a new
   * factor rather than a second look at the old one. Calling it for a subject who
   * already holds a REGISTERED factor is a caller error; the enrollment handler
   * only reaches it in the `mfa_pending_enrollment` state.
   */
  startTotpRegistration(sub: string): Promise<TotpRegistration>;
  /**
   * 011 EARS-5: verify the first code against `sub`'s provisional TOTP factor
   * and, on success, promote the factor to **registered** (so
   * {@link hasTotpFactor} starts answering `true`).
   *
   * Resolves `false` — never throws, never discriminates — for every refusal the
   * uniform-failure discipline covers: a wrong code, a code from an expired time
   * window, a code already consumed inside its own window, and a subject with no
   * provisional factor at all. The caller answers all of them identically
   * (EARS-7), so a distinguishable outcome here would leak straight through.
   */
  verifyTotpRegistration(sub: string, code: string): Promise<boolean>;
  /**
   * 011 EARS-6: check a TOTP code as the **second factor of an in-flight login**,
   * against the checked Zitadel session a pending authentication wraps.
   *
   * This is deliberately NOT {@link verifyTotpRegistration} with a different name.
   * That one confirms a *provisional factor* and promotes it; this one proves
   * *possession during a login* against a factor that is already registered, and
   * the IdP records the check on the session itself — which is what makes the
   * resulting session MFA-satisfied rather than merely password-checked. Routing
   * the challenge through the registration verify would silently re-register the
   * factor and leave the session's factor set unchanged.
   *
   * **Resolves the ROTATED session handle, not a boolean.** The IdP's session
   * update consumes the single-use proof-of-check token and mints a new one, so a
   * caller that discarded the result would hold a dead handle and its later OIDC
   * exchange would fail *after* a correct code — a wrong-code report for a right
   * code. The returned {@link IdpSession} is the handle the upgrade must carry.
   *
   * Resolves `null` — never throws, never discriminates — for every refusal the
   * uniform-failure discipline covers: a wrong code, a code from an expired time
   * window, a code already consumed inside its own window, a session with no
   * registered factor, and a session the IdP no longer honours. A genuine infra
   * fault still throws {@link IdpUnavailableError} (→ 503): an outage is not a
   * wrong code, and reporting it as one would tell an operator their correct code
   * is bad.
   */
  checkTotpFactor(
    session: IdpSession,
    code: string,
  ): Promise<IdpSession | null>;
  /**
   * 011 EARS-13: check a TOTP code against `sub`'s **registered** factor,
   * standalone — no in-flight login, no session handle.
   *
   * This is the factor-removal route's fresh-possession proof. Its caller holds
   * an established admin session, not a pending authentication: the admin session
   * record deliberately keeps **no IdP token material** at rest (011 design §8),
   * so there is no `sessionToken` to authorize {@link checkTotpFactor} with, and
   * {@link verifyTotpRegistration} is the wrong instrument — it confirms a
   * *provisional* factor and would silently re-register a registered one.
   *
   * It proves possession and **changes nothing**: no factor is created, promoted,
   * or removed, and no login session is left behind (an adapter that has to mint
   * one to run the check disposes of it).
   *
   * Resolves `false` — never throws, never discriminates — for every refusal the
   * uniform-failure discipline covers: a wrong code, an expired window, a code
   * already consumed inside its window, and a subject holding no registered
   * factor at all. A genuine infra fault throws {@link IdpUnavailableError}
   * (→ 503), because an outage is not a wrong code (#1208/#1211).
   */
  checkTotpCode(sub: string, code: string): Promise<boolean>;
  /**
   * 011 EARS-13: remove `sub`'s registered TOTP factor — the LD-2 operator
   * recovery action, after which the subject's next login re-enters the EARS-4
   * forced-enrollment gate.
   *
   * **Idempotent by contract.** A subject who holds no factor is already in the
   * state this call produces, so "there was nothing to remove" resolves normally
   * rather than failing. That is not leniency: the calling endpoint must not
   * distinguish the two, or a `platform_admin` could probe which of their peers
   * hold a factor by reading removal statuses.
   *
   * A genuine infra fault throws {@link IdpUnavailableError} (→ 503) — fail loud,
   * never fail open. Silently swallowing a failed removal would let the endpoint
   * report a recovery that never happened and write an `auth.mfa.reset` row for
   * it, which is worse than an outage: the ledger would disagree with the IdP.
   */
  removeTotpFactor(sub: string): Promise<void>;
}

/**
 * 011 EARS-5: the material a freshly registered provisional TOTP factor yields.
 *
 * Both fields describe the SAME shared secret — `uri` is the scannable
 * `otpauth://totp/...` form, `secret` the transcribable base32 an operator types
 * when they cannot scan. The port returns both because the IdP is the party that
 * minted the secret; `apps/api` never generates, stores, or re-derives one (011
 * Constraints — the factor lives in the IdP, not in our tables).
 *
 * This value is returned to the pending principal exactly once and is never
 * logged, audited, or persisted anywhere in `apps/api`.
 */
export interface TotpRegistration {
  /** `otpauth://totp/<issuer>:<account>?secret=…` — the QR payload. */
  uri: string;
  /** The same secret, base32, for manual transcription. */
  secret: string;
}

/**
 * #157: the v1 authenticated-baseline project role (ADR-0001 §1; matches
 * `authz.types.ts` ROLES and the `provision.sh` `SEED_ROLE`). The single literal
 * the three write paths (register / account sync / self-heal) grant, so the
 * role key is never scattered as a bare string.
 */
export const DOCTOR_GUEST_ROLE = "doctor_guest";

/** DI token the port is bound to — rebound to the real Zitadel adapter in prod. */
export const IDP_CLIENT = Symbol("IDP_CLIENT");
