/**
 * Bot-protection abstraction (design §10.1).
 *
 * 003 is the first consumer of bot protection on the platform, so it bootstraps
 * the mechanism behind an interface rather than depending on a separate package
 * (no other consumer yet). The interface keeps the provider swappable
 * (ADR-0001 open-q #7: Yandex SmartCaptcha default, alternatives → DSO-26)
 * without touching call sites; policy (which surfaces, when) is EARS-17 and
 * lives at the call site, not here.
 */

/**
 * Abuse-prone surface a verification is bound to. The vocabulary mirrors the
 * EARS-17 surfaces (registration / reset / post-failure login); the active
 * provider may ignore it (Yandex SmartCaptcha validates a token, not an action)
 * but it is carried through the interface for the audit ledger and for
 * action-scoped providers added later.
 */
export type BotProtectionAction =
  | "register"
  | "password-reset"
  | "login-challenge"
  // EARS-17 (F6 #90): the passwordless OTP-request surface. It is a pre-session
  // message-spending endpoint (resolves the #129 decision-debt: SMS has the
  // EARS-14 budget, but email-OTP had no abuse gate) — gated like register/reset.
  | "otp-request"
  // EARS-17 / EARS-25 (#319): the registration verification-code resend surface.
  // Another pre-session message-spending endpoint (it re-issues the `otp_email`
  // code for an unverified registrant) — an abuse-prone unauthenticated path
  // gated like register / reset / otp-request.
  | "verify-resend"
  // 044 EARS-1 (#2294): the public congress sign-up intake. An unauthenticated
  // surface that CREATES accounts, so it is gated exactly like register — named
  // as its own action because it is the one bot-protected surface that belongs
  // to a host outside the platform (the congress site), and an action-scoped
  // provider added later must be able to tell the two doors apart.
  | "congress-sign-up"
  // 033 EARS-7 (#4028): the Academy author application intake. Signed in, but
  // gated anyway so every intake of the application queue is bot-protected
  // without a per-kind exception (033-design «Lead decisions» 10).
  | "application"
  // 033 EARS-18 (#4032): the public partnership intake (no client since 029
  // EARS-8; #4325 retires it) — a guest intake into the same queue, its own action so a later action-scoped provider can
  // tell the no-account door from the signed-in one.
  | "partnership"
  // 034 EARS-6 (#4236): the Academy «Инвесторам» form — the queue's second
  // guest intake, its own action so an action-scoped provider can tell the
  // investor door from the partnership one.
  | "investor-request";

/**
 * Outcome of a verification. `ok` is the only value a call site branches on;
 * `reason` is diagnostic and audit-only — per design §10 it MUST NOT be
 * surfaced to the client (failure responses stay generic and timing-equalized,
 * EARS-16). `host` is the origin the provider attributes the solve to, when the
 * provider reports it.
 */
export interface BotProtectionResult {
  ok: boolean;
  reason?: string | undefined;
  host?: string | undefined;
}

/**
 * The provider contract (design §10.1): `verify(token, action, clientIp) → ok`.
 * Implementations are async (a real provider makes a server-to-server call) and
 * fail closed — a provider error or downtime resolves to `ok: false`, not an
 * exception that opens the gate (ADR-0001 §5.5 risk row: captcha downtime ⇒
 * block, never "login without bot-protection").
 */
export interface BotProtection {
  verify(
    token: string,
    action: BotProtectionAction,
    clientIp: string,
  ): Promise<BotProtectionResult>;
}

/** Nest metadata key the `@BotProtected` decorator writes and the guard reads. */
export const BOT_PROTECTED_KEY = "ds:bot-protected";
