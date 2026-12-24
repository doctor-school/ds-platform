/**
 * 011 admin-tier record shapes + store ports (design §8 — EARS-1, EARS-3, EARS-10).
 *
 * **Two record kinds, not one flag.** A pending authentication and an established
 * admin session are structurally distinct types held in distinct key namespaces
 * behind distinct ports, so "the session hook accidentally accepts a pending
 * reference" is a shape error rather than a boolean someone forgets to check
 * (011 Constraints: _the pending-auth state is not a session_).
 *
 * Both live server-side in Redis (the production binding) with an in-memory fake
 * for the suite, exactly as the 003 {@link SessionStore} does — 011 introduces no
 * new credential store and no new session model (EARS-10).
 */

/** The next step a pending authentication requires (EARS-3). */
export type AdminNextStep =
  "mfa_enrollment_required" | "mfa_challenge_required";

/**
 * A **pending authentication** (EARS-3): primary auth succeeded and the
 * `role → mfa_required` policy hit, so no session was issued. Short-lived,
 * single-purpose, server-side; the reference travels in
 * `__Host-ds_admin_pending` and reaches nothing except the (not-yet-built)
 * enrollment/challenge endpoints.
 *
 * It carries the checked Zitadel session handle because the admin session is
 * **upgraded in place** from this record once the factor is satisfied (LD-1,
 * design §4) — the proof-of-check must survive the pending window, which is why
 * that window is minutes rather than hours. Nothing here is ever surfaced.
 */
export interface PendingAuthRecord {
  /** Opaque pending reference — the value carried in `__Host-ds_admin_pending`. */
  ref: string;
  /** IdP subject that completed primary auth. */
  sub: string;
  /**
   * The identifier submitted at primary auth — the key the ADR-0001 §7 per-user
   * rate-limit window is counted under (EARS-7).
   *
   * It is here because the §7 budget is **shared** between primary auth and both
   * TOTP verifies (011 design §6), and the verify requests carry a `{ code }`
   * body with no identifier in it: without this field the two verify surfaces
   * would each key on something else and an attacker would get three parallel
   * allowances instead of one.
   *
   * PD, and treated as such: it lives only inside this server-side record, for
   * the record's few-minute lifetime, in the same Redis entry that already holds
   * a live single-use proof-of-check token; it is never logged, never returned in
   * a response, and never written to the ledger unmasked (the audit path masks it
   * to an `identifier_hash`).
   */
  identifier: string;
  /** Roles asserted by the IdP; the policy verdict was computed from these. */
  roles: string[];
  /** Which second-factor step this principal owes (EARS-3). */
  nextStep: AdminNextStep;
  /** The Zitadel session this pending auth wraps (upgraded in place — LD-1). */
  zitadelSessionId: string;
  /** Single-use proof-of-check for the OIDC exchange the upgrade performs. */
  sessionToken: string;
  /** `hash(UA + IP/24 + accept-language)` bound at primary auth (design §3). */
  fingerprint: string;
  /** Epoch ms at which the pending reference expires (minutes, not hours). */
  expiresAtMs: number;
  /**
   * 047 EARS-7 — the person's admin access generation
   * ({@link AdminSessionStore.accessGeneration}) observed BEFORE primary auth
   * read the roles above. The upgrade writes a session only while the
   * generation is still this value, so a sign-in in flight across a revocation
   * can never turn its pre-revocation `roles` into a session.
   */
  accessGeneration: number;
}

/**
 * An **established admin session** (EARS-1, EARS-10). Conforms to the ADR-0001
 * §6 / design §7.1 profile: server-side in Redis, fingerprint-bound, TTL'd,
 * force-logout revocable. `mfa` is `true` by construction — no code path writes
 * this record without a satisfied factor, so the field is an invariant the guard
 * re-asserts defensively rather than a state to branch on (design §8).
 *
 * It holds **no IdP token material**. Authorization on this tier is the role
 * check the guard runs off these `roles`; nothing reads an access or refresh
 * token, so keeping a live 30-day refresh token at rest would widen the blast
 * radius of a Redis compromise for no consumer.
 */
export interface AdminSessionRecord {
  /** Opaque admin session id — the value carried in `__Host-ds_admin_session`. */
  sid: string;
  /** The Zitadel session this admin session wraps. */
  zitadelSessionId: string;
  sub: string;
  /**
   * The identifier this principal authenticated with — carried over from the
   * {@link PendingAuthRecord} the session was upgraded from.
   *
   * It is here for one reason: the EARS-13 factor-removal route runs a TOTP
   * verification whose failures must draw on the **same** ADR-0001 §7 per-user
   * window primary auth and the two login verifies key on (EARS-7: "no separate
   * attempt budget"). That window is keyed by identifier, and the removal request
   * carries a `{ code }` body with no identifier in it — so without this field the
   * route would either key on something else (a fourth parallel allowance) or have
   * to re-read the identifier from the IdP on every call.
   *
   * PD, and treated as such: server-side only, for the session's lifetime, never
   * logged, never returned in a response, and never written to the ledger unmasked
   * (the audit path masks it to an `identifier_hash`).
   */
  identifier: string;
  /** Roles asserted by the IdP (includes `platform_admin`). */
  roles: string[];
  /** ALWAYS `true` — the EARS-1/3 invariant (design §8). */
  mfa: true;
  /** `hash(UA + IP/24 + accept-language)`, re-checked on every request (EARS-10). */
  fingerprint: string;
  /** EARS-10 CSRF double-submit token; matched against the request header. */
  csrfToken: string;
  /** Epoch ms at which the session expires (drives the store TTL). */
  expiresAtMs: number;
  /**
   * #1304 — epoch ms of the last SERVER-VERIFIED second-factor check on this
   * session (ADR-0001 §10 step-up).
   *
   * A `@Authz({ stepUp: true })` route requires this to be no older than
   * `STEP_UP_MAX_AGE_MS`. It is a recorded timestamp rather than an `acr` claim
   * because this tier holds no IdP token to read a claim from — the factor was
   * checked by this backend, so this backend is the one that can say when.
   *
   * Optional in the type, and an ABSENT value reads as STALE at every call site:
   * records written before the field existed (and any future write path that
   * forgets it) must fail the freshness check, never pass it by default.
   */
  mfaVerifiedAtMs?: number;
}

/** Server-side store for {@link PendingAuthRecord}s — its own key namespace (design §3). */
export interface PendingAuthStore {
  create(record: PendingAuthRecord): Promise<void>;
  get(ref: string): Promise<PendingAuthRecord | undefined>;
  /** Consumed on upgrade to a session, or on an explicit abandon. Idempotent. */
  delete(ref: string): Promise<void>;
  /**
   * 047 EARS-7 — drop **every** pending authentication of `sub`, so a sign-in
   * that passed the password step before a revocation cannot mint a session
   * from its role snapshot. Idempotent.
   */
  deleteBySub(sub: string): Promise<void>;
}

/** Server-side store for {@link AdminSessionRecord}s (EARS-10). */
export interface AdminSessionStore {
  /**
   * Unconditional write — fixture seeding only. No service path calls it: a
   * sign-in mints its session through {@link createFromPending} (047 EARS-7).
   */
  create(record: AdminSessionRecord): Promise<void>;
  get(sid: string): Promise<AdminSessionRecord | undefined>;
  /** Revoke one admin session (logout). Idempotent. */
  delete(sid: string): Promise<void>;
  /**
   * EARS-10 force-logout: revoke **every** admin session of `sub`. Idempotent.
   * Resolves the `sid`s actually revoked, so the caller can append one terminal
   * `auth.session.terminated` row per revoked session rather than one vague row
   * for the batch (EARS-9's one-row-per-lifecycle-event discipline).
   */
  deleteBySub(sub: string): Promise<string[]>;
  /**
   * 047 EARS-8 — record a step-up re-verification on the LIVE session `sid`:
   * set its `mfaVerifiedAtMs` to `atMs` and change nothing else — same sid, same
   * `expiresAtMs`, same TTL (ADR-0001 §10 «Session lifetime after step-up»).
   * Resolves `false`, writing nothing, when the session is gone (expired or
   * force-logged-out meanwhile) — a re-verification never resurrects a session.
   */
  markMfaVerified(sid: string, atMs: number): Promise<boolean>;
  /**
   * 047 EARS-7 — the person's admin access generation: a counter a revocation
   * bumps after its IdP step and before ending access. `0` when never bumped.
   */
  accessGeneration(sub: string): Promise<number>;
  /**
   * 047 EARS-7 — bump {@link accessGeneration} for `sub` and, in the same atomic
   * step, record `atMs` as its revocation instant (003 EARS-12). Neither expires;
   * of overlapping revocations the latest instant stays.
   */
  bumpAccessGeneration(sub: string, atMs: number): Promise<void>;
  /**
   * 003 EARS-12 — epoch ms of the person's last admin access revocation, `null`
   * when there was none. A sign-in started at or before it is refused.
   */
  accessRevokedAtMs(sub: string): Promise<number | null>;
  /**
   * The ONLY way a session is minted from a pending sign-in (011 LD-1 upgrade,
   * 047 EARS-7). In one atomic step: consume the pending record `pendingRef`
   * (it must still exist) and write `session` only if the person's access
   * generation still equals `generation`. Resolves `false`, writing no session,
   * when the pending record was already gone or the generation moved — the
   * sign-in is then refused like an expired pending sign-in.
   */
  createFromPending(
    session: AdminSessionRecord,
    pendingRef: string,
    generation: number,
  ): Promise<boolean>;
}

/** DI token the {@link AdminSessionStore} port is bound to (fake or Redis adapter). */
export const ADMIN_SESSION_STORE = Symbol("ADMIN_SESSION_STORE");

/** DI token the {@link PendingAuthStore} port is bound to (fake or Redis adapter). */
export const PENDING_AUTH_STORE = Symbol("PENDING_AUTH_STORE");
