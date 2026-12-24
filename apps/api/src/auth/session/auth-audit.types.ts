/**
 * Auth-audit port + the EARS-18 event taxonomy.
 *
 * F4 introduced this as a narrow port with an in-memory default; F6 (#90) makes
 * it the EARS-18 audit-ledger seam: the full event vocabulary, the canonical
 * `<class>.<event>` wire-id reconciliation (one place — {@link toLedgerRow}),
 * and the durable `audit_ledger` writer ({@link DrizzleAuthAuditLog}). The
 * in-memory {@link InMemoryAuthAuditLog} stays the unit-test double.
 *
 * Discipline (003 invariant): every state-changing auth command emits **exactly
 * one** terminal event here, and the writer masks PD (no raw identifier — only a
 * hash) before it touches the ledger (ADR-0001 §7, ADR-0003 §6).
 */

/** A masked OTP / verification channel, carried into the ledger metadata. */
export type AuthChannel = "email" | "sms";

/** The login method, recorded on a login success (ADR-0001 §7.3 `method`). */
export type LoginMethod = "password" | "email-otp" | "sms-otp";

/** Why a login failed — the `auth.login.failure` reason (ADR-0001 §7.3). Audit-only; never surfaced (EARS-16). */
export type LoginFailureReason =
  "wrong_password" | "no_user" | "throttled" | "captcha_failed";

/**
 * Why a verify / password-reset-complete failed (#1112 auth-failure observability).
 * The BFF delegates both to a **boolean** IdP port (`verifyEmail` → bool,
 * `completePasswordReset` → session|null), so the granular Zitadel reason
 * (wrong / expired / superseded) is not observable here and collapses to
 * `invalid`; `no-account` is the one distinction the BFF itself owns (no mirror
 * row on the verify path). Audit-only; never surfaced to the client (EARS-16), and
 * the row NEVER carries the one-time code (003 EARS-30). Widen only if a port
 * method starts exposing the finer distinction — never speculatively.
 */
export type AuthFailureReason = "invalid" | "no-account";

/**
 * 011 EARS-2/EARS-9: why an admin route refused a request. Recorded on the
 * canonical `auth.session.rejected` row's `reason`; **audit-only** — the caller
 * always sees the same uniform refusal, so the reason is never surfaced.
 */
export type AdminSessionRejectionReason =
  /** A portal `__Host-ds_session` (or any non-admin credential) on an admin route. */
  | "wrong_cookie"
  /** A pending-auth reference presented where a session is required (EARS-3). */
  | "pending_ref"
  /** The re-derived fingerprint diverged from the one bound at login (EARS-10). */
  | "fingerprint_mismatch"
  /** The admin `sid` resolved to no live record (expired / revoked). */
  | "expired"
  /** The record carries the role but not a verified factor (defensive; EARS-11 floor). */
  | "role_without_mfa"
  /** The EARS-10 double-submit header was absent or did not match the cookie. */
  | "csrf_mismatch";

/**
 * 011 EARS-2: why an admin session ended — the `auth.session.terminated` reason.
 * Every member has an emitter: store-TTL expiry is silent by design (the record
 * vanishes and the next request records `auth.session.rejected` / `expired`), so
 * no `"expiry"` member is declared here — a union member advertising an emission
 * that does not exist reads as coverage the ledger cannot deliver.
 */
/** ADR-0001 §7.3 `auth.session.terminated` reasons a storefront session revocation records. */
export type SessionRevokedReason = "logout" | "force" | "theft_detected";

export type AdminSessionEndReason = "logout" | "force";

/**
 * 011 EARS-3: why primary auth at the ADMIN origin failed. The portal's
 * {@link LoginFailureReason} plus `not_permitted` — valid credentials presented
 * at the admin origin by a principal the `role → mfa_required` policy does not
 * cover. That row is the forensically interesting one this tier exists to
 * produce (a stolen doctor password probed against the admin login), and
 * recording it as `no_user` would file it as enumeration noise. `access_revoked`
 * is a sign-in that a revocation of the person's admin access overtook (003
 * EARS-12, 047 EARS-7). **Audit-only**:
 * the HTTP answer stays the one uniform 401 every refusal branch returns, so
 * nothing here is an existence oracle (EARS-16).
 */
export type AdminPrimaryAuthFailureReason =
  LoginFailureReason | "not_permitted" | "access_revoked";

/**
 * 011 EARS-7: which TOTP verification surface produced a row. Enrollment verify,
 * challenge verify, and the EARS-13 factor-removal proof are all "a TOTP
 * verification" to EARS-7 — one uniform failure, one shared budget, one lockout
 * counter — so they share the `auth.mfa.*` wire ids and this field is what a
 * forensic reader uses to tell them apart. Audit-only.
 *
 * `factor_removal` is the EARS-13 route-local fresh-possession proof: the caller
 * proving their OWN current code before another admin's factor is removed. It is
 * a third value rather than a reuse of `challenge` because it is not a login —
 * collapsing it into one would make "an operator failed to authenticate" and "an
 * operator failed to authorize the most destructive action in this spec" the same
 * row, which is precisely the distinction a forensic reader is looking for.
 */
export type AdminMfaStage =
  | "enrollment"
  | "challenge"
  | "factor_removal"
  // 047 EARS-8: the step-up re-verification of an established admin session.
  | "step_up";

/**
 * 047 EARS-8 — what an `auth.step_up.*` row records about the attempt
 * (ADR-0001 design §7.3): the signed-in operator, the `stepUp` route the
 * re-elevation is for (`"<METHOD> <route>"`), and the request's origin.
 */
export interface StepUpAttempt {
  sub: string;
  endpoint: string;
  ip: string | null;
  ua: string | null;
}

/**
 * 011 EARS-7: why a TOTP verification was refused. **Audit-only** — the caller
 * always receives the one uniform failure, so this reason exists in the ledger
 * and nowhere else.
 *
 * `invalid` deliberately collapses wrong / expired / replayed / no-such-factor:
 * the BFF delegates the check to a port that answers `boolean` / `session|null`
 * (the same collapse {@link AuthFailureReason} documents for the 003 verify
 * paths), so the finer distinction is not observable here and inventing it would
 * be a row that lies. Widen only if the port starts exposing it.
 */
export type AdminMfaFailureReason =
  /** Wrong, expired, replayed, or against a factor the IdP does not hold. */
  | "invalid"
  /** The EARS-7 soft-lock was in force — the code was never checked at all. */
  | "locked"
  /** No live pending authentication for this reference / fingerprint / step. */
  | "no_pending";

/**
 * The auth-event taxonomy (EARS-18). The `type` is the internal (spec/EARS)
 * name; its canonical `auth.<class>.<event>` wire id — owned by
 * identity-auth-rbac-design §7.3 / ADR-0001 §7.3 — is assigned in exactly one
 * place, {@link toLedgerRow}. Events keyed by an `identifier` carry the **raw**
 * identifier here (the writer masks it to an `identifier_hash`); events keyed by
 * a `sub` carry the opaque Zitadel subject (not PD).
 */
export type AuthAuditEvent =
  // Registration (EARS-1/2/20). Consent versions ride in the metadata rather
  // than a separate `consent.captured` row — the one-terminal-entry invariant
  // (the standalone consent event belongs to the ADR-0009 subsystem, not 003).
  | {
      type: "Registered";
      sub: string;
      channel: AuthChannel;
      consent: { purpose: string; version: string }[];
    }
  // Login (EARS-5/6/7). Success carries the subject + method; failure carries
  // the (to-be-masked) identifier + reason — the enumeration/oracle detail that
  // lives only here (EARS-16).
  | { type: "LoginSucceeded"; sub: string; method: LoginMethod }
  | { type: "LoginFailed"; identifier: string; reason: LoginFailureReason }
  // #1112 auth-failure observability: a REJECTED verify / reset-complete (the
  // incident driver — recorded nowhere on our side, diagnosis needed raw SSH SQL
  // against Zitadel's null-payload `verification.failed`). Identifier-keyed and
  // masked exactly like `LoginFailed` (the writer masks it to an
  // `identifier_hash`); the attempt count is derived at read time by grouping
  // failure rows on that hash, so no counter rides the row and the failure path
  // stays a single INSERT (no extra hop — the EARS-16 timing envelope is intact).
  // Never carries the one-time code (003 EARS-30).
  | { type: "VerifyFailed"; identifier: string; reason: AuthFailureReason }
  | {
      type: "PasswordResetFailed";
      identifier: string;
      reason: AuthFailureReason;
    }
  // EARS-6/7 OTP send (email or SMS). Identifier masked.
  | { type: "OtpSent"; identifier: string; channel: AuthChannel }
  // EARS-9 rotation happy path (F4 deferred this to F6's terminal audit).
  | { type: "RefreshRotated"; sub: string; sid: string }
  // EARS-9 reuse / EARS-10 logout (F4 seam — wire ids reconciled here now).
  | { type: "RefreshReuseDetected"; sub: string; sid: string }
  // `reason` is the ADR-0001 §7.3 `auth.session.terminated` reason; absent =
  // `logout`. `force` = the IdP or the system ended it (back-channel logout,
  // an IdP outage on refresh); `theft_detected` = the refresh-reuse cascade.
  | {
      type: "SessionRevoked";
      sub: string;
      sid: string;
      reason?: SessionRevokedReason;
    }
  // EARS-11 reset initiate (identifier masked; no subject — pre-identity).
  // 003 EARS-57: `channel: "sms"` marks a reset code actually texted to a
  // confirmed phone (EARS-53); an email-identifier request carries none.
  | {
      type: "PasswordResetRequested";
      identifier: string;
      channel?: "sms" | undefined;
    }
  // EARS-12 reset complete (user-level; spans every session of the subject).
  | { type: "PasswordResetCompleted"; sub: string }
  // EARS-3 (email) / EARS-4 (phone) verification success: the identifier reached
  // verified state (the account is activated). One unified event carrying the
  // opaque subject + the verified `channel` — mirroring `Registered`'s shape (a
  // single channel-discriminated row, not split Email/Phone variants), per the
  // §7.3 single-event-per-outcome convention. No raw PD: keyed by `sub` only.
  | { type: "IdentifierVerified"; sub: string; channel: AuthChannel }
  // EARS-19 reconcile depth (#753): the eventual-consistency sweep found Zitadel
  // (the identity SoT) diverged from the mirror on one or more identity fields
  // and overwrote them (Zitadel-wins). `fields` names ONLY the changed column
  // names (`email` / `phone` / `email_verified` / `phone_verified`) — never the
  // values (PII-minimal); keyed by the opaque subject. Emitted by the reconcile
  // sweep, not an HTTP route, so it is outside the high-stakes-route emission
  // registry (`test/authz/audit-emission-coverage.e2e-spec.ts`).
  | { type: "ReconcileDivergence"; sub: string; fields: string[] }
  // 003 EARS-57 (#2449): the phone confirmation lifecycle, a new
  // `auth.phone.*` class extending the ADR-0001 §7.3 list. Keyed by the
  // opaque subject only — the number, confirmed or not, is never in the row.
  | { type: "PhoneConfirmRequested"; sub: string }
  | { type: "PhoneConfirmed"; sub: string }
  | { type: "PhoneChanged"; sub: string }
  // ---- 011 admin tier (EARS-1/2/3/9/10) -------------------------------------
  // Every 011 row maps to a CANONICAL ADR-0001 design §7.3 wire id (011
  // requirements → Event Model → Events, normative) and carries
  // `tier: "admin"` in its metadata: the admin tier and the doctor portal share
  // the `auth.session.*` / `auth.login.*` classes, so an attribute — not a
  // parallel `admin_*` class family — is what separates them (011 design §8a).
  // 011 does NOT claim portal rows carry a tier; back-filling `tier: "portal"`
  // onto 003's write path is owned by no clause here.
  //
  // Primary auth at the admin origin. Shares 003's `auth.login.success` id —
  // the tier field is the whole of the difference — and emits NO session (the
  // policy fork of EARS-3 runs immediately after).
  | { type: "AdminPrimaryAuthSucceeded"; sub: string }
  // The `sub` is present ONLY on the branches where the IdP already asserted the
  // principal — `not_permitted` (credentials were valid, the policy was not
  // met) and `access_revoked`. Every pre-identity branch (wrong password,
  // unknown identifier, lock) carries `null`: there is no subject to name, and
  // inventing one would put an enumeration signal in the ledger's subject column.
  | {
      type: "AdminPrimaryAuthFailed";
      identifier: string;
      sub: string | null;
      reason: AdminPrimaryAuthFailureReason;
    }
  // EARS-5: a first TOTP factor registered AND confirmed by its first correct
  // code. Maps to the canonical `auth.mfa.enrolled` id ADR-0001 design §8.5
  // already defines — 011 reuses it rather than minting an admin-specific twin
  // (the `tier` field is the whole of the difference). It carries the SUBJECT and
  // nothing else on purpose: the shared secret, the provisioning URI, and the
  // submitted code are all absent from the event shape itself, so no future
  // mapper edit can leak them into a row.
  | { type: "MfaEnrolled"; sub: string }
  // EARS-6: a login's second factor satisfied — the canonical `auth.mfa.used`
  // id of the 011 Event Model. Written on the CHALLENGE path only: the
  // enrollment path's terminal row is `auth.mfa.enrolled` (the same code both
  // registered the factor and proved possession, and 011's one-terminal-row
  // discipline does not want two rows for one command).
  | { type: "MfaChallengeSucceeded"; sub: string }
  // EARS-7: a REFUSED TOTP verification, on either verify surface. The `sub` is
  // `null` exactly when no live pending authentication resolved — there is no
  // subject to name, and inventing one would put an enumeration signal in the
  // ledger's subject column (the same rule `AdminPrimaryAuthFailed` follows).
  // Never carries the submitted code (EARS-30 discipline, 011 design §8a).
  | {
      type: "MfaChallengeFailed";
      sub: string | null;
      stage: AdminMfaStage;
      reason: AdminMfaFailureReason;
    }
  // EARS-13: an operator removed ANOTHER admin's registered TOTP factor — the
  // LD-2 recovery action, mapped to the canonical `auth.mfa.reset` id. `by_admin`
  // is the §7.3 field defined for exactly this action, and it is the whole reason
  // the removal is an endpoint rather than an IdP-console step: a console-side
  // removal is never observed by `apps/api`, so this row could never be written
  // (011 requirements → LD-2).
  //
  // `sub` is the TARGET whose factor is gone; `byAdmin` is the acting operator.
  // Both are opaque IdP subjects — no identifier, no code, no secret.
  | { type: "MfaFactorRemoved"; sub: string; byAdmin: string }
  // 047 EARS-9: a staff role granted from «Доступы» — written once, after the
  // IdP holds the role (the completion mark of the grant). `eventId` is the
  // bound event of an event-scoped role, `null` for `platform_admin`.
  | {
      type: "RoleGranted";
      sub: string;
      role: string;
      eventId: string | null;
      byAdmin: string;
    }
  // 047 EARS-9: `auth.role.revoked` — the completion mark of a revocation,
  // written once after the IdP no longer grants the role.
  | {
      type: "RoleRevoked";
      sub: string;
      role: string;
      eventId: string | null;
      byAdmin: string;
    }
  // 047 EARS-8: the step-up trail. `StepUpRequested` is the guard's refusal of
  // a `stepUp` route on a stale second factor; `StepUpSucceeded` /
  // `StepUpFailed` are the re-verification attempts.
  | ({ type: "StepUpRequested" } & StepUpAttempt)
  | ({ type: "StepUpSucceeded" } & StepUpAttempt)
  | ({ type: "StepUpFailed" } & StepUpAttempt)
  // EARS-7: the §7 lockout threshold (10 failed verifies / 30 min) crossed. The
  // BFF owns this lock outright, because Zitadel has no per-subject TOTP-attempt
  // lock the BFF can read; passwords are throttled, never locked (003 EARS-15). Emitted exactly once per
  // lock (the attempt that crosses the threshold), never once per attempt while
  // locked.
  | { type: "LockoutTriggered"; sub: string }
  // `__Host-ds_admin_session` issued with `mfa = true` (EARS-1).
  | { type: "AdminSessionEstablished"; sub: string; sid: string }
  | {
      type: "AdminSessionEnded";
      sub: string;
      sid: string;
      reason: AdminSessionEndReason;
    }
  // EARS-2: an admin route refused a request. This is the ONE wire id 011 adds
  // (`auth.session.rejected`) — a new event inside the EXISTING canonical
  // `auth.session` class, registered upstream by a forward-reference line in
  // ADR-0001 design §7.3 naming spec 011 (landed in the same slice).
  | {
      type: "AdminSessionRejected";
      sub: string | null;
      reason: AdminSessionRejectionReason;
    }
  // 003 EARS-62 (ADR-0015 §4 req. 3, login CSRF): a storefront callback whose
  // `state` is not the browser's own transaction. The code was spent with that
  // transaction's verifier and its tokens discarded; `sub` is the discarded ID
  // token's subject when the code redeemed (`null` otherwise). Recorded in the
  // same canonical `auth.session.rejected` id, storefront tier.
  | {
      type: "StorefrontCallbackRejected";
      sub: string | null;
      client: string;
      reason: "state_mismatch";
    };

/**
 * The runtime-enumerable taxonomy of event `type` discriminants — the same set
 * carried by {@link AuthAuditEvent}, in a form the emission-completeness guard
 * (`test/authz/audit-emission-coverage.e2e-spec.ts`) can iterate (a TS union is
 * erased at runtime). The two `satisfies`/assignment checks below keep this array
 * and the union in lockstep: adding a variant to one without the other is a
 * compile error.
 */
export const AUTH_AUDIT_EVENT_TYPES = [
  "Registered",
  "LoginSucceeded",
  "LoginFailed",
  "VerifyFailed",
  "PasswordResetFailed",
  "OtpSent",
  "RefreshRotated",
  "RefreshReuseDetected",
  "SessionRevoked",
  "PasswordResetRequested",
  "PasswordResetCompleted",
  "IdentifierVerified",
  "ReconcileDivergence",
  "PhoneConfirmRequested",
  "PhoneConfirmed",
  "PhoneChanged",
  "AdminPrimaryAuthSucceeded",
  "AdminPrimaryAuthFailed",
  "MfaEnrolled",
  "MfaChallengeSucceeded",
  "MfaChallengeFailed",
  "MfaFactorRemoved",
  "RoleGranted",
  "RoleRevoked",
  "StepUpRequested",
  "StepUpSucceeded",
  "StepUpFailed",
  "LockoutTriggered",
  "AdminSessionEstablished",
  "AdminSessionEnded",
  "AdminSessionRejected",
  "StorefrontCallbackRejected",
] as const satisfies readonly AuthAuditEvent["type"][];

export type AuthAuditEventType = (typeof AUTH_AUDIT_EVENT_TYPES)[number];

// Bidirectional exhaustiveness: if a new AuthAuditEvent variant is added without
// extending AUTH_AUDIT_EVENT_TYPES (or vice versa), one of these assignments
// fails to type-check — so the runtime list can never silently drift from the
// union the writer maps.
const _eventTypeExhaustive: AuthAuditEventType =
  null as unknown as AuthAuditEvent["type"];
void _eventTypeExhaustive;

export interface AuthAuditLog {
  /** Append one auth event (append-only; never updated or deleted). */
  record(event: AuthAuditEvent): Promise<void>;
}

/** DI token the {@link AuthAuditLog} port is bound to (durable Drizzle writer with DB; in-memory fake otherwise). */
export const AUTH_AUDIT = Symbol("AUTH_AUDIT");
