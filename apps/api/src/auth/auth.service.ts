import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { consentRecords, users, type DrizzleHandle } from "@ds/db";
import type {
  ConsentAcceptance,
  OtpRequest,
  OtpRequestResponse,
  OtpVerify,
  PasswordResetResponse,
  RegisterRequest,
  RegisterResponse,
  VerifyRegistration,
  VerifyRequest,
  VerifyResendResponse,
} from "@ds/schemas";
import { VERIFY_CODE_PATTERN } from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { isUniqueViolation } from "../database/unique-violation.js";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import {
  DOCTOR_GUEST_ROLE,
  IDP_CLIENT,
  IdpInvalidArgumentError,
  IdpPasswordPolicyError,
  IdpUnavailableError,
  isPhoneIdentifier,
  type BeforeFirstConfirmation,
  type IdpClient,
  type IdpSession,
  type IdpUser,
  type PasswordReplacement,
  type PasswordResetSubmission,
} from "./idp/idp.types.js";
import { UserMirrorService } from "./user-mirror.service.js";
import { describeSyncFailure } from "./sync-failure.js";
import { SmsBudgetService } from "./sms-budget/sms-budget.service.js";
import { SmsUnconfirmedCounter } from "./sms-unconfirmed-counter.js";
import {
  REGISTER_NOTICE_THROTTLE,
  type RegisterNoticeThrottle,
} from "../mailer/register-notice-throttle.js";
import {
  SYNTHETIC_SUPPRESSION,
  type SyntheticSuppression,
} from "../mailer/synthetic-suppression.js";
import { AUTH_AUDIT, type AuthAuditLog } from "./session/auth-audit.types.js";
import {
  LOGIN_HANDOFF_STORE,
  type LoginHandoffStore,
} from "./login-handoff/login-handoff.store.js";
import {
  SessionService,
  type RefreshOutcome,
} from "./session/session.service.js";
import { attemptAll } from "./session/subject-revocation.js";
import { SignInPhone } from "./phone/sign-in-phone.js";

type Db = DrizzleHandle["db"];

/**
 * 003 EARS-44 — what a hand-off reference resolves to: the address its code
 * goes to, the requester's own account already signed in (#2659), or `null`
 * for every refused reference alike.
 */
export type LoginHandoffResolution =
  { kind: "send"; identifier: string } | { kind: "already_signed_in" } | null;

// One generic message for every register/verify failure. The specific reason
// (duplicate, bad code, missing consent) never reaches the client — it would be
// an enumeration / oracle channel (EARS-16); reasons live in the audit ledger
// (F6). Same string, same 400, for every failure branch.
export const GENERIC_FAILURE = "the request could not be completed";

// EARS-14: one generic throttled message for every SMS-budget refusal (per-phone
// / per-IP / per-ASN ceiling or the global daily breaker). It names no threshold
// and no account — a refusal is not an existence oracle and not an attacker's
// budget read-out (design §10: breaker-open returns a generic "try later").
/**
 * Where a credential step hands its checked Zitadel session: the storefront
 * BFF mints its session from it, the sign-in host keeps it in its shared
 * record (003 EARS-5 amended). The check itself is the same code either way.
 */
export type SessionAcceptor<T> = (
  session: IdpSession,
  step?: CredentialStepFacts,
) => Promise<T>;

/**
 * What a credential step tells its acceptor beyond the session: when the step
 * itself revoked every session of the subject (EARS-12 reset, EARS-41 first
 * verification), the instant that revocation was fenced at — the fresh session
 * is the revocation's one survivor, and only a LATER revocation ends it.
 */
export type CredentialStepFacts = {
  readonly subjectRevokedAt?: Date;
};

/**
 * What the password step came to (003 EARS-5): `established` — the acceptor's
 * answer; `email_unconfirmed` — the password is correct, but an account signs in
 * only once its e-mail is confirmed, so no session was handed out and the step
 * goes on by a code to `email`; `rejected` — every failure alike (EARS-16).
 */
export type PasswordStepOutcome<T> =
  | { outcome: "established"; result: T }
  | { outcome: "email_unconfirmed"; sub: string; email: string }
  | { outcome: "rejected" };

export const GENERIC_THROTTLED = "too many requests, please try again later";

// #147: one generic, non-enumerating message for a residual IdP password-policy
// rejection (the creation schema passed but a live Zitadel stricter than the
// baseline 400'd inside createUser). It names the password requirement, NOT the
// account — the same 422 fires whether or not the identifier exists (a duplicate
// is the 409 → `alreadyExisted` path and never reaches it), so it is not an
// existence oracle (EARS-16).
const GENERIC_WEAK_PASSWORD =
  "the password does not meet the security requirements";

// #202: one message for a genuine IdP infra fault (5xx / network) on the
// registration path. Per the project's actionable-errors rule (5xx/net →
// "unavailable") this is a 503, distinct from the deterministic-rejection generic
// 4xx — a real outage is reported honestly, but never as a bare unhandled 500.
export const GENERIC_UNAVAILABLE = "the service is temporarily unavailable";

/**
 * The submitted code as the IdP must see it, or `null` when it cannot be a code
 * the system issued. Zitadel's compare has no trim (#1109), so padding from a
 * keyboard or paste is removed here; every emailed or texted code is six digits
 * (003 design → code format), so anything else is the generic failure (EARS-16)
 * without an IdP hop. The refusal does not depend on the identifier, so it
 * leaks no account state.
 */
export function issuedCode(code: string): string | null {
  const trimmed = code.trim();
  return VERIFY_CODE_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * BFF auth orchestration for F1 (#85): registration cascade (EARS-1/2), the
 * consent gate (EARS-20) and verification (EARS-3/4). Every credential operation is delegated to the {@link IdpClient}
 * port — this service never hashes a password, generates a code, or verifies
 * one itself (Constraints; design §2).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // Constructor ordering note: the `@Inject(...)` params come first and the
  // type-inferred `UserMirrorService` last. tsx/esbuild (used by the
  // endpoint-authz lint gate) mis-emits `design:paramtypes` when a type-inferred
  // parameter precedes an `@Inject` one, so a type-inferred dependency must be
  // last — see AuthController for the same constraint.
  constructor(
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
    // 003 EARS-23: the per-address throttle of the re-registration code mail.
    // An `@Inject`-token param, so it precedes the type-inferred class deps
    // below (the tsx/esbuild `design:paramtypes` ordering hazard above).
    @Inject(REGISTER_NOTICE_THROTTLE)
    private readonly noticeThrottle: RegisterNoticeThrottle,
    // EARS-33 (design §14.8): the shared synthetic-send suppression seam. An
    // `@Inject`-token param, so it precedes the type-inferred class deps below
    // (the tsx/esbuild `design:paramtypes` ordering hazard).
    @Inject(SYNTHETIC_SUPPRESSION)
    private readonly synthetic: SyntheticSuppression,
    // 003 EARS-44: the Congress hand-off reference store. An `@Inject`-token
    // param, so it precedes the type-inferred class deps below.
    @Inject(LOGIN_HANDOFF_STORE)
    private readonly handoffs: LoginHandoffStore,
    private readonly mirror: UserMirrorService,
    private readonly sessions: SessionService,
    private readonly smsBudget: SmsBudgetService,
    private readonly phones: SignInPhone,
  ) {}

  /** 003 EARS-56: SMS requests for a phone that is not a confirmed account phone. */
  private readonly unconfirmedPhones = new SmsUnconfirmedCounter();

  /**
   * EARS-5: the password check. Delegates the credential check to the IdP
   * port and hands the checked session to `accept` — the sign-in host (003
   * EARS-5 amended, EARS-69) accepts it into its shared record. Every failure
   * is `rejected` — unknown identifier and wrong password are
   * indistinguishable (EARS-16) — with the EARS-18 ledger rows.
   *
   * A session requires a finished confirmation of the e-mail, and a password
   * never finishes one: the address is confirmed at the IdP, read there by the
   * checked subject, and no row says that a step of the confirmation is still
   * owed ({@link SignInPhone.confirmationUnfinished}). Otherwise the checked session ends,
   * nothing else of the account changes, and the outcome names the address the
   * code goes to; a state that cannot be read is a 503.
   */
  async passwordStep<T>(
    identifier: string,
    password: string,
    accept: SessionAcceptor<T>,
  ): Promise<PasswordStepOutcome<T>> {
    const result = await this.idp.passwordLogin(identifier, password);

    if (result.outcome === "rejected") {
      // EARS-18: `auth.login.failure` (reason `wrong_password`) — unknown
      // identifier and wrong password are one indistinguishable reason here.
      await this.audit.record({
        type: "LoginFailed",
        identifier,
        reason: "wrong_password",
      });
      return { outcome: "rejected" };
    }

    const { session } = result;
    const { sub } = session;
    let unconfirmed: string | null;
    try {
      const user = await this.readForSignIn(sub);
      unconfirmed =
        !user.emailVerified || (await this.phones.confirmationUnfinished(sub))
          ? user.email
          : null;
    } catch (err) {
      await this.idp.terminateSession(session);
      throw err;
    }
    if (unconfirmed !== null) {
      await this.idp.terminateSession(session);
      return { outcome: "email_unconfirmed", sub, email: unconfirmed };
    }
    // `accept` stamps this step with the instant its check started: when a
    // confirmation or a reset finished meanwhile, its revocation is later and
    // this step ends (EARS-12/41).
    const established = await accept(session);
    await this.audit.record({
      type: "LoginSucceeded",
      sub,
      method: "password",
    });
    return { outcome: "established", result: established };
  }

  /** The IdP user behind a checked session, or 503: an unread state admits nobody. */
  private async readForSignIn(
    sub: string,
  ): Promise<IdpUser & { email: string }> {
    let user: IdpUser | null = null;
    let failure = "no such user or no address";
    try {
      user = await this.idp.getUserOrThrow(sub);
    } catch (err) {
      failure = describeSyncFailure(err);
    }
    if (user?.email) return { ...user, email: user.email };
    this.logger.error(
      `003 EARS-5: the e-mail state of Zitadel user ${sub} could not be read; no session was issued: ${failure}`,
    );
    throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
  }

  /** 003 EARS-35/41: take the sign-in phone off, or 503 ({@link SignInPhone.remove} logs why). */
  private async removeSignInPhone(sub: string): Promise<void> {
    try {
      await this.phones.remove(sub);
    } catch {
      throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
    }
  }

  /**
   * 003 EARS-64: whether the e-mail confirmation of `sub` is still to be
   * finished by a code or a reset, so that a live sign-in-host record does not
   * answer for the account.
   */
  confirmationUnfinished(sub: string): Promise<boolean> {
    return this.phones.confirmationUnfinished(sub);
  }

  /**
   * 003 EARS-41: what an accepted code does to an account whose confirmation is
   * not finished, once the IdP holds the address confirmed. The earlier password
   * is replaced (`replacePassword`, which also says when it stays), every
   * earlier session ends and the sign-in phone goes; `proven` says the person
   * proved the current password, and then the phone the mirror holds stays, and
   * the password unless another one was submitted. Every step is attempted
   * whatever the others did (#4883), a failure is a 503, and only when all
   * succeeded does the mirror hold the address confirmed, with the one
   * `auth.account.verified` row. Until then the account is unfinished ({@link
   * SignInPhone.confirmationUnfinished}): a password goes on by a code, no phone
   * signs anybody in, and the next accepted code or reset does all of it again.
   * Answers the revocation instant for {@link CredentialStepFacts}.
   */
  private async finishFirstConfirmation(
    sub: string,
    proven: boolean,
    replacePassword: () => Promise<PasswordReplacement>,
  ): Promise<Date | null> {
    let revokedAt: Date | null = null;
    await attemptAll([
      async () => {
        if ((await replacePassword()) === "replaced") return;
        throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
      },
      async () => {
        try {
          revokedAt = await this.sessions.revokeAllBeforeVerification(sub);
        } catch (err) {
          throw this.confirmationFailed(sub, err);
        }
      },
      async () => {
        if (!proven || (await this.phoneTakenOffEarlier(sub)))
          await this.removeSignInPhone(sub);
      },
    ]);
    await this.recordConfirmedEmail(sub);
    return revokedAt;
  }

  /** A phone an earlier attempt took off the account that the IdP still holds. */
  private async phoneTakenOffEarlier(sub: string): Promise<boolean> {
    return (
      (await this.phones.alreadyTakenOff(sub)) &&
      (await this.readForSignIn(sub)).phoneVerified
    );
  }

  /** 003 EARS-35/41: the earlier sessions could not be ended — logged, then 503. */
  private confirmationFailed(
    sub: string,
    err: unknown,
  ): ServiceUnavailableException {
    this.logger.error(
      `003 EARS-41: the earlier sessions of Zitadel user ${sub} could not be ended at its first e-mail confirmation; no session was issued: ${describeSyncFailure(err)}`,
    );
    return new ServiceUnavailableException(GENERIC_UNAVAILABLE);
  }

  /**
   * 003 EARS-41: the account has a row that holds the address unconfirmed before
   * its first confirmation starts, so that a confirmation that stops half-way is
   * on record as not finished. A missing row is added with the phone the IdP
   * holds confirmed. A row that holds the e-mail confirmed, active or not, while
   * the IdP holds the current address unconfirmed becomes unconfirmed and keeps
   * its phone. The phone signs nobody in until the confirmation is finished. When
   * another row holds the address the answer is the one a refused code gets
   * (EARS-16); any other fault is a 503. Both are logged, naming the subject
   * only, and the code is not submitted.
   */
  private readonly beforeFirstConfirmation: BeforeFirstConfirmation = async (
    sub,
  ) => {
    const read = async () => {
      const user = await this.idp.getUserOrThrow(sub);
      if (!user?.email) throw new Error("no such user or no address");
      return user;
    };
    try {
      const row = (await this.mirror.listIdentities([sub])).get(sub);
      if (row?.emailVerified)
        await this.mirror.withdrawEmailConfirmation(
          sub,
          async () => !(await read()).emailVerified,
        );
      if (row) return true;
      const user = await read();
      await this.mirror.upsertIfUnchanged(
        {
          zitadelSub: sub,
          email: user.email,
          phone: user.phone,
          emailVerified: false,
          phoneVerified: user.phoneVerified,
        },
        undefined,
      );
      return true;
    } catch (err) {
      this.logger.error(
        `003 EARS-41: the row of Zitadel user ${sub} could not be written before its first e-mail confirmation; no session was issued: ${describeSyncFailure(err)}`,
      );
      if (isUniqueViolation(err)) return false;
      throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
    }
  };

  private async recordConfirmedEmail(sub: string): Promise<void> {
    await this.mirror.markEmailVerified(sub);
    await this.audit.record({
      type: "IdentifierVerified",
      sub,
      channel: "email",
    });
  }

  /**
   * 003 EARS-44 (#2951): is `ref` a LIVE hand-off reference naming the very
   * account `sessionSub` belongs to. Read-only by construction — the store is
   * only peeked, so nothing is redeemed and nothing is sent; `false` for no
   * session, a missing/malformed/unknown/expired/exhausted reference and
   * another account's reference alike. The `/login` server door asks it (via
   * `POST /v1/auth/login/otp/handoff/own`) to redirect a signed-in visitor
   * opening their own link before any login HTML is sent, and the redemption
   * above asks it so the two can never disagree. The reference is never logged.
   */
  async isOwnLoginHandoff(
    ref: string | undefined,
    sessionSub: string | undefined,
  ): Promise<boolean> {
    if (ref === undefined || sessionSub === undefined) return false;
    const live = await this.handoffs.peek(ref);
    if (live === null) return false;
    const [owner] = await this.db
      .select({ sub: users.zitadelSub })
      .from(users)
      .where(eq(users.id, live.accountId))
      .limit(1);
    return owner?.sub === sessionSub;
  }

  /**
   * 003 EARS-44: resolve a Congress hand-off reference to the address its code
   * goes to, counting one redemption. The address is the one stored with the
   * reference — exactly as typed in the sign-up form — and NEVER `users.email`:
   * an existing account keeps the spelling it was first registered with, so
   * returning the stored row would tell an existing account from a new one by
   * letter case alone (044 EARS-7, EARS-16). `null` for every
   * refused reference — missing, malformed, unknown, expired, exhausted — and
   * for an account that no longer exists, indistinguishably; the caller answers
   * all of them with the one fallback. The reference is never logged.
   *
   * #2659 — `sessionSub` is the subject of the session the request already
   * carries, if any. When a LIVE reference names that very account the answer
   * is `already_signed_in`: nothing is sent, so no redemption is counted (the
   * store is only peeked). Any other session — or none — takes the ordinary
   * redemption above, so the code goes to the reference's own account.
   */
  async resolveLoginHandoff(
    ref: string | undefined,
    sessionSub?: string,
  ): Promise<LoginHandoffResolution> {
    if (ref === undefined) return null;
    if (await this.isOwnLoginHandoff(ref, sessionSub)) {
      return { kind: "already_signed_in" };
    }
    const entry = await this.handoffs.redeem(ref);
    if (entry === null) return null;
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, entry.accountId))
      .limit(1);
    return row ? { kind: "send", identifier: entry.identifier } : null;
  }

  /**
   * EARS-6/7 step 1: request a passwordless login code. Email delegates straight
   * to the IdP's native `otp_email` send. SMS first passes the EARS-14 toll-fraud
   * budget (per-phone/IP/ASN + global daily breaker): a refused send reaches
   * neither Zitadel nor the user — it returns a generic throttled error (design
   * §10), so no SMS costs money and the refusal leaks nothing. Both channels'
   * success is the same enumeration-safe `otp_sent` acknowledgement (EARS-16) —
   * the IdP send resolves identically whether or not the identifier exists.
   * `ctx` carries the request-coupled SMS-budget dimensions (the controller is the
   * only layer with the IP and the edge-supplied ASN).
   */
  async requestLoginOtp(
    req: OtpRequest,
    ctx: { ip: string; asn?: string | undefined },
  ): Promise<OtpRequestResponse> {
    if (req.channel === "email") {
      // EARS-34 (#1131): the email login-code request is branch-aware. An existing
      // but email-UNVERIFIED account cannot receive a Zitadel `otp_email` login
      // code (by IdP design it is never sent — the historic silent dead-end), so
      // instead of arming the challenge the port re-issues the verify-to-sign-in
      // code and dispatches the branded §13.3 mail OUT-OF-BAND (fire-and-forget
      // off the response path). A VERIFIED account arms `otp_email` unchanged
      // (EARS-6); a nonexistent identifier is a silent no-op. The three synchronous
      // acks are byte-identical + timing-equalized (EARS-16, @TimingEqualized), so
      // neither the response nor the /login UI is an existence/verification oracle;
      // the account owner's next step (verify, then sign in) travels only in the
      // mailbox (OWASP side-channel-free recovery).
      const outcome = await this.idp.requestEmailLoginCode(req.identifier);
      // EARS-18: append `auth.otp.sent` (identifier masked) ONLY when a code was
      // actually issued — a login code for the verified branch, a verification
      // code for the unverified branch. A nonexistent identifier issues nothing,
      // so no row exists for it: the ledger discloses no existence (EARS-16).
      if (outcome !== "none") {
        await this.audit.record({
          type: "OtpSent",
          identifier: req.identifier,
          channel: "email",
        });
      }
      return { status: "otp_sent" };
    }

    const allowed = this.smsBudget.tryConsume({
      phone: req.identifier,
      ip: ctx.ip,
      asn: ctx.asn,
    });
    if (!allowed) {
      throw new HttpException(GENERIC_THROTTLED, HttpStatus.TOO_MANY_REQUESTS);
    }
    // EARS-33 (design §14.8): with the load-test suppression toggle ON, a
    // synthetic-tagged (reserved test-MSISDN) recipient is dropped BEFORE the
    // Zitadel/SMS-Aero provider hop — after the identical request-shape pipeline
    // (EARS-14 budget above) the load test must exercise, so zero synthetic SMS
    // leaves the box. Toggle OFF (default) or an untagged phone ⇒ normal send.
    // The audit `OtpSent` row + the enumeration-safe response below are unchanged
    // (the campaign measures the pipeline minus the relay hop only).
    if (!this.synthetic.suppress("sms", req.identifier)) {
      const outcome = await this.idp.requestSmsOtp(req.identifier);
      // 003 EARS-56: a phone no account holds confirmed (EARS-58) is counted
      // and logged masked; no code was issued, so no ledger row (EARS-18).
      // `email_unverified` (a phone signs nobody in before the e-mail of its
      // account is confirmed) and `failed` (a provider fault) likewise issued
      // nothing. The response is the same `otp_sent` either way (EARS-16).
      if (outcome === "unconfirmed") {
        this.unconfirmedPhones.record("signin", req.identifier);
      }
      if (outcome !== "sent") return { status: "otp_sent" };
    }
    // EARS-18: `auth.otp.sent` (identifier masked). A budget-refused SMS threw
    // above and never reaches here, so a row exists only for an actual send.
    await this.audit.record({
      type: "OtpSent",
      identifier: req.identifier,
      channel: "sms",
    });
    return { status: "otp_sent" };
  }

  /**
   * EARS-6/7 step 2: verify a passwordless login code, handing the checked
   * session to `accept` (see {@link passwordStep}). `null` for every failure
   * (unknown identifier, wrong/expired code), so the caller answers with the
   * same generic 401 (EARS-16). `warm` is the host's proof that this browser
   * gave the account's password on this form (EARS-39); an e-mail code only.
   */
  async otpStep<T>(
    req: OtpVerify,
    accept: SessionAcceptor<T>,
    warm?: { keepPasswordOf: string },
  ): Promise<T | null> {
    if (req.channel === "email") {
      // 003 EARS-41: the login code step and the registration step share one
      // submission; the account state decides the Zitadel check.
      const accepted = await this.acceptEmailCode(
        req.identifier,
        req.code,
        undefined,
        accept,
        warm,
      );
      if (!accepted) {
        await this.audit.record({
          type: "LoginFailed",
          identifier: req.identifier,
          reason: "wrong_password",
        });
      }
      return accepted;
    }
    const smsCode = issuedCode(req.code);
    const session =
      smsCode === null
        ? null
        : await this.idp.loginWithSmsOtp(req.identifier, smsCode);
    if (!session) {
      // EARS-18: a wrong/expired code (or unknown identifier) is one generic
      // `auth.login.failure`; the controller still answers the same 401 (EARS-16).
      await this.audit.record({
        type: "LoginFailed",
        identifier: req.identifier,
        reason: "wrong_password",
      });
      return null;
    }
    const established = await accept(session);
    await this.audit.record({
      type: "LoginSucceeded",
      sub: session.sub,
      method: "sms-otp",
    });
    return established;
  }

  /**
   * 003 EARS-41: the one email-code submission behind `/login/otp` (email) and
   * `/verify`. The IdP adapter picks the check by account state and, when the
   * code confirms the address there, handles the pre-verification password; this
   * method owns the BFF half — what an accepted code does to an account whose
   * confirmation is not finished ({@link finishFirstConfirmation}), the
   * session, and the registration consent recorded only after the code is
   * accepted (EARS-23). `warm` names the account whose current password this
   * browser proved, by creating the account or by the password step; it keeps
   * the password and the phone. The in-tab registration password alone is typed
   * now, not proven, and keeps neither.
   * `null` for every failure (EARS-16); the caller writes its failure row.
   */
  private async acceptEmailCode<T>(
    identifier: string,
    code: string,
    registration: VerifyRegistration | undefined,
    accept: SessionAcceptor<T>,
    warm?: { keepPasswordOf: string },
  ): Promise<T | null> {
    const issued = issuedCode(code);
    if (issued === null) return null;
    // 003 EARS-41: the in-tab password (classic warm step) or the sign-in
    // host's form-state proof (host warm step); neither => the cold step.
    const result = await this.idp.submitEmailCode(
      identifier,
      issued,
      this.beforeFirstConfirmation,
      registration ? { password: registration.password } : warm,
    );
    if (!result) return null;
    let revokedAt: Date | null = null;
    try {
      // Also when the adapter issues no new session (fail-closed, EARS-41).
      if (
        result.verifiedNow ||
        (await this.phones.confirmationUnfinished(result.sub))
      )
        revokedAt = await this.finishFirstConfirmation(
          result.sub,
          warm?.keepPasswordOf === result.sub,
          async () => {
            // The adapter did it already when this code confirmed the address.
            if (result.verifiedNow)
              return result.passwordOwed ? "failed" : "replaced";
            // A proven password stays, unless another one is submitted.
            if (
              registration === undefined &&
              warm?.keepPasswordOf === result.sub
            )
              return "replaced";
            return this.idp.replacePassword(result.sub, registration?.password);
          },
        );
    } catch (err) {
      if (result.session) await this.idp.terminateSession(result.session);
      throw err;
    }
    if (result.unanswered)
      throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
    if (!result.session) return null;
    const established = await accept(
      result.session,
      revokedAt ? { subjectRevokedAt: revokedAt } : undefined,
    );
    if (registration?.consent.length) {
      await this.recordMissingConsent(result.sub, registration.consent);
    }
    await this.audit.record({
      type: "LoginSucceeded",
      sub: result.sub,
      method: "email-otp",
    });
    return established;
  }

  /**
   * 003 EARS-23: after an accepted code, record each consented purpose the
   * account holds no consent for; an existing consent is never overwritten and
   * never duplicated. No mirror row (an IdP-only account the sweep has not yet
   * mirrored) means nothing to attach to — the next registration records it.
   */
  private async recordMissingConsent(
    sub: string,
    consent: readonly ConsentAcceptance[],
  ): Promise<void> {
    await withRequestAuditContext(this.db, async (tx) => {
      const [row] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.zitadelSub, sub));
      if (!row) return;
      const held = new Set(
        (
          await tx
            .select({ purpose: consentRecords.purpose })
            .from(consentRecords)
            .where(eq(consentRecords.userId, row.id))
        ).map((r) => r.purpose),
      );
      const missing = [
        ...new Map(
          consent
            .filter((c) => !held.has(c.purpose))
            .map((c) => [c.purpose, c] as const),
        ).values(),
      ];
      if (missing.length === 0) return;
      await tx.insert(consentRecords).values(
        missing.map((c) => ({
          userId: row.id,
          purpose: c.purpose,
          version: c.version,
        })),
      );
    });
  }

  /**
   * EARS-9: rotate the BFF session's refresh token single-use (delegates to the
   * session layer, which owns the IdP exchange + reuse handling). Thin
   * pass-through — the controller layer holds the cookie/HTTP.
   */
  refreshSession(sid: string): Promise<RefreshOutcome> {
    return this.sessions.refresh(sid);
  }

  /** EARS-10: revoke the BFF session and return the cookie that clears it. */
  logout(sid: string): Promise<{ cookie: string }> {
    return this.sessions.logout(sid);
  }

  /**
   * EARS-11: initiate a password reset. Delegates to the IdP's forgot-password
   * code flow and returns the same `reset_requested` acknowledgement no matter
   * whether the identifier exists — the port resolves identically either way, so
   * the response discloses nothing (enumeration-resistant, EARS-16). Timing
   * equalization across the existing/unknown paths (EARS-16's ≤50 ms budget) is
   * the cross-cutting concern owned by F6 (#90).
   */
  async requestPasswordReset(
    identifier: string,
    ctx: { ip: string; asn?: string | undefined },
  ): Promise<PasswordResetResponse> {
    if (isPhoneIdentifier(identifier)) {
      this.requestSmsPasswordReset(identifier, ctx);
      return { status: "reset_requested" };
    }
    this.dispatchEmail("password-reset", () =>
      this.idp.requestPasswordReset(identifier),
    );
    // EARS-18: `auth.password.reset_requested` (identifier masked; no subject —
    // resolving one would itself be an existence oracle, EARS-16).
    await this.audit.record({ type: "PasswordResetRequested", identifier });
    return { status: "reset_requested" };
  }

  /**
   * 003 EARS-53: a reset requested with a phone. The EARS-14 budget is consumed
   * first, before any account lookup, so neither a refusal nor a miss signals
   * existence; the IdP then texts the code only to a confirmed phone the IdP
   * still holds verified, on an account whose email is verified. Everything
   * after the budget runs off the response path, like the email send, so every
   * branch answers the one `reset_requested` within the EARS-16 floor. A limit
   * refusal, an unknown or unconfirmed number and an IdP mismatch send nothing
   * and are counted by EARS-56; a confirmed number on an unverified-email
   * account sends nothing and is not counted (the number is confirmed). None
   * writes a ledger row, since no code was issued (EARS-18). A code
   * actually requested writes `auth.password.reset_requested` with channel
   * `sms` (EARS-57). The EARS-33 synthetic suppression drops the provider hop
   * at the same point as SMS sign-in, keeping its ledger row.
   */
  private requestSmsPasswordReset(
    phone: string,
    ctx: { ip: string; asn?: string | undefined },
  ): void {
    const allowed = this.smsBudget.tryConsume({
      phone,
      ip: ctx.ip,
      asn: ctx.asn,
    });
    if (!allowed) {
      this.unconfirmedPhones.record("reset", phone);
      return;
    }
    this.dispatchEmail("password-reset-sms", async () => {
      if (!this.synthetic.suppress("sms", phone)) {
        const outcome = await this.idp.requestSmsPasswordReset(phone);
        if (outcome === "unconfirmed") {
          this.unconfirmedPhones.record("reset", phone);
        }
        if (outcome !== "sent") return;
      }
      await this.audit.record({
        type: "PasswordResetRequested",
        identifier: phone,
        channel: "sms",
      });
    });
  }

  /**
   * EARS-12: complete a password reset. The IdP sets the new password against
   * the reset code and returns a checked session; every PRIOR session of the
   * subject is revoked (global force-logout, `PasswordResetCompleted`) and the
   * checked session handed to `accept` (see {@link passwordStep}). A reset that
   * is the first confirmation of the e-mail (EARS-35) leaves the account the new
   * password only: the sign-in phone goes and the address becomes confirmed, or
   * the answer is 503. When the IdP accepts the password but gives no
   * session, all of that happens all the same and the answer is 503 (#4883). A bad/expired code or unknown identifier is the same
   * generic 400 (EARS-16), its reason only in the ledger (F6).
   */
  async resetCompleteStep<T>(
    identifier: string,
    code: string,
    newPassword: string,
    accept: SessionAcceptor<T>,
  ): Promise<T> {
    const resetCode = issuedCode(code);
    const reset =
      resetCode === null
        ? null
        : await this.idp.completePasswordReset(
            identifier,
            resetCode,
            newPassword,
            this.beforeFirstConfirmation,
          );
    if (!reset) {
      // #1112: record the rejected reset-complete (reason `invalid` — the
      // boolean-null port collapses a bad/expired code and an unknown identifier
      // into one, so no finer reason is observable). The client still gets the
      // identical generic 400 (EARS-16); the code never reaches the row (003
      // EARS-30). Timing safety is by SYMMETRY: `/password/reset/complete` is a
      // code-gated route NOT under the EARS-16 ≤50 ms interceptor floor (no
      // `@TimingEqualized` — 003-requirements-en.md:207 does not list it), so the
      // guarantee is that this failure write mirrors the awaited success-path ledger
      // writes below (same single hop, no extra network I/O) — no new differential.
      // A future heavier failure-path write must re-evaluate that symmetry.
      await this.audit.record({
        type: "PasswordResetFailed",
        identifier,
        reason: "invalid",
      });
      throw new BadRequestException(GENERIC_FAILURE);
    }
    const { session } = reset;
    let revokedAt: Date | null;
    try {
      revokedAt = await this.finishReset(reset);
    } catch (err) {
      if (session) await this.idp.terminateSession(session);
      throw err;
    }
    if (!session) throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
    // Mint the fresh session on the identical login convergence point (EARS-8).
    const established = await accept(
      session,
      revokedAt ? { subjectRevokedAt: revokedAt } : undefined,
    );
    // Mirror login's session-created audit row (EARS-18): the reset just minted an
    // authenticated session, so it records the same `LoginSucceeded` (method
    // `password`) login does — in addition to the PasswordResetCompleted above.
    await this.audit.record({
      type: "LoginSucceeded",
      sub: session.sub,
      method: "password",
    });
    return established;
  }

  /**
   * 003 EARS-12/35: what a completed reset does to the account before its fresh
   * session goes out. Every PRIOR session ends (+ the PasswordResetCompleted
   * audit), so the fresh one is the only survivor. When the reset is the first
   * confirmation of the e-mail, or finishes one ({@link
   * SignInPhone.confirmationUnfinished}), the sign-in phone goes and the address
   * becomes confirmed. An SMS reset code is issued only to an account whose
   * e-mail is already confirmed (EARS-53), so it never makes a first
   * confirmation, whichever identifier the completion names.
   *
   * Every step is attempted whatever the others did, and the mirror holds the
   * address confirmed only when all of them succeeded: until then the new
   * password goes on by a code, and the accepted code or another reset does the
   * steps again.
   * Answers the revocation instant for {@link CredentialStepFacts}.
   */
  private async finishReset({
    sub,
    emailWasVerified,
  }: PasswordResetSubmission): Promise<Date | null> {
    let revokedAt: Date | null = null;
    let unrevoked: { cause: unknown } | null = null;
    try {
      revokedAt = await this.sessions.revokeAllForSub(sub);
    } catch (cause) {
      unrevoked = { cause };
    }
    const firstConfirmation =
      !emailWasVerified || (await this.phones.confirmationUnfinished(sub));
    await attemptAll([
      async () => {
        if (!unrevoked) return;
        // On an e-mail confirmed before the reset the failure stays as it is.
        throw firstConfirmation
          ? this.confirmationFailed(sub, unrevoked.cause)
          : unrevoked.cause;
      },
      async () => {
        if (firstConfirmation) await this.removeSignInPhone(sub);
      },
      async () => {
        if (firstConfirmation) await this.confirmEmailAtIdp(sub);
      },
    ]);
    if (firstConfirmation) await this.recordConfirmedEmail(sub);
    return revokedAt;
  }

  /** EARS-35: the IdP holds the address confirmed after this, or 503. */
  private async confirmEmailAtIdp(sub: string): Promise<void> {
    if (await this.idp.markEmailVerified(sub)) return;
    // `false` says «confirmed already» and «could not» alike.
    if ((await this.readForSignIn(sub)).emailVerified) return;
    this.logger.error(
      `003 EARS-35: the e-mail of Zitadel user ${sub} could not be confirmed after a completed password reset; no session was issued`,
    );
    throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
  }

  /**
   * EARS-1: email-primary registration (#202). Email is the sole registration
   * identifier — Zitadel cannot create a login-capable human without one — so the
   * dual-identifier phone-register branch (and its EARS-14 register-time SMS-budget
   * gate) is gone; `SmsBudgetService` still gates the SMS-OTP *login* send. Phone is
   * a post-registration secondary identifier, confirmed from a session through
   * the confirmed-phone path (003 EARS-4/47/48). Consent-gated (EARS-20) and
   * enumeration-resistant (EARS-16): an already-registered email produces the
   * identical response with no duplicate account and no consent row.
   */
  async register(req: RegisterRequest): Promise<RegisterResponse> {
    return (await this.registerAccount(req)).body;
  }

  /**
   * {@link register}, also telling the server-side caller which account the
   * registration CREATED (`null` when the address already existed, EARS-16/23)
   * — the sign-in host records it as its warm-step proof (003 EARS-24/41). The
   * HTTP response stays the one enumeration-safe body.
   */
  async registerAccount(
    req: RegisterRequest,
  ): Promise<{ body: RegisterResponse; created: string | null }> {
    // EARS-20: refuse before any IdP side-effect or PD row exists.
    if (req.consent.length === 0) {
      throw new BadRequestException(GENERIC_FAILURE);
    }

    let created;
    try {
      created = await this.idp.createUser({
        email: req.email,
        password: req.password,
      });
    } catch (err) {
      // #147 residual race: the creation schema (@ds/schemas NewPassword) mirrors
      // the deployed Zitadel default complexity policy, so a baseline-violating
      // password is already rejected at the DTO layer — uniformly, before this
      // call, independent of whether the account exists (no oracle). If a *live*
      // Zitadel configured stricter than baseline rejects the password here, the
      // adapter raises IdpPasswordPolicyError; map it to a generic, non-enumerating
      // "weak password" 422 — identical regardless of account existence. A *valid*
      // duplicate is the 409 → `alreadyExisted` path that never throws.
      if (err instanceof IdpPasswordPolicyError) {
        throw new UnprocessableEntityException(GENERIC_WEAK_PASSWORD);
      }
      // #202 robustness fix: a deterministic IdP 4xx `invalid_argument` (any other
      // bad request the IdP refuses before creating anything) must NOT surface as a
      // bare 500. Map it to the same generic, enumeration-safe failure used
      // elsewhere (a 4xx, NOT an existence oracle, EARS-16) — same precedent as the
      // password-policy mapping above.
      if (err instanceof IdpInvalidArgumentError) {
        throw new BadRequestException(GENERIC_FAILURE);
      }
      // A genuine infra fault (5xx / network) is a 503 "unavailable" (the
      // actionable-errors rule: 5xx/net → "unavailable"), distinct from the
      // deterministic 4xx above — honest about an outage, still never a 500.
      if (err instanceof IdpUnavailableError) {
        throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
      }
      throw err;
    }

    // EARS-16: existing identifier — respond identically, create nothing.
    if (!created.alreadyExisted) {
      // Consent-before-PD invariant (EARS-20): the mirror row and its consent
      // records commit atomically, so no PD-bearing row can exist without
      // consent even under a mid-write failure.
      try {
        // 010 EARS-3/5 — the registration mirror+consent write runs through the
        // audit-context wrapper: a POST /register carries a concrete source
        // (portal-api), not db-direct. It is pre-auth (no authenticated actor
        // yet), so subject_id is NULL by nature — honest, not fabricated.
        await withRequestAuditContext(this.db, async (tx) => {
          const [row] = await tx
            .insert(users)
            .values({
              zitadelSub: created.sub,
              email: req.email,
              role: "doctor_guest",
            })
            .onConflictDoUpdate({
              target: users.zitadelSub,
              set: { updatedAt: new Date() },
            })
            .returning({ id: users.id });

          // The insert always yields a row (new sub, or the conflict update);
          // the guard satisfies the type and would catch a silent no-op.
          if (!row) throw new Error("mirror upsert returned no row");

          await tx.insert(consentRecords).values(
            req.consent.map((c) => ({
              userId: row.id,
              purpose: c.purpose,
              version: c.version,
            })),
          );
        });
      } catch (err) {
        // A unique-constraint violation here means the identifier already
        // exists under a *different* zitadel_sub (mirror↔IdP divergence: the
        // IdP reported a new user, our mirror disagrees). The onConflict target
        // is zitadel_sub, so an email/phone collision is not absorbed and would
        // surface as a 500 — a distinguishable signal. Map it to the same
        // generic failure so the response stays enumeration-safe (EARS-16). An
        // email collision stays until an operator resolves it: the account sync
        // (EARS-19) leaves that user as is.
        if (isUniqueViolation(err)) {
          throw new BadRequestException(GENERIC_FAILURE);
        }
        throw err;
      }

      // #157: authorize the new user for the `doctor_guest` project role in
      // Zitadel — the OIDC token's project-roles claim is the authz source the
      // guard reads (ADR-0001; the `users.role` mirror written above is a
      // downstream projection, NOT the authz authority). Without this grant a
      // registered+verified user gets 403 on every protected route (empty roles
      // claim). Awaited and NOT swallowed: the account sync
      // (EARS-19) heals it only a minute or more later, so the grant must be
      // reliable here. A grant failure is infra, not existence-correlated,
      // so letting it surface preserves enumeration-safety (EARS-16) — the success
      // path still returns the identical always-`pending_verification` response.
      await this.idp.grantProjectRole(created.sub, DOCTOR_GUEST_ROLE);

      // #202: registration is email-only — trigger the Zitadel email verification
      // code (unmetered, no SMS). Phone confirmation happens after registration,
      // from a session (EARS-4, EARS-47/48), so there is no register-time SMS send and no
      // EARS-14 budget gate here (the budget still gates the SMS-OTP login send).
      // The registrant's email is the destination of the code-only, link-free
      // mail (003 EARS-29), so the adapter needs no user lookup to address it.
      // #1128: deliver the create-time code echoed by CreateUser
      // (`created.verificationCode`) instead of generating a second one via a
      // follow-up `/email/resend` — a single verification code, never invalidated
      // by a second generation before the registrant reads it. When the create
      // response carried no code the adapter falls back to the resend hop.
      this.dispatchEmail("registration", () =>
        this.idp.requestEmailVerification(
          created.sub,
          req.email,
          created.verificationCode,
        ),
      );

      // EARS-18: one terminal `auth.register` row for the created account. The
      // accepted consent versions (EARS-20, not PD) ride in the metadata rather
      // than a separate `consent.captured` row (one terminal entry per command;
      // the standalone consent event is the ADR-0009 subsystem's, not 003's). The
      // already-existed path creates nothing and audits nothing — its response is
      // identical (EARS-16), but no account was registered, so no row is owed.
      await this.audit.record({
        type: "Registered",
        sub: created.sub,
        channel: "email",
        consent: req.consent.map((c) => ({
          purpose: c.purpose,
          version: c.version,
        })),
      });
    } else {
      // 003 EARS-23: the email is already registered. The form must not
      // disclose it (EARS-16), so the owner gets, privately, the code EARS-34
      // would issue in the re-registration mail. Nothing is written to the
      // existing account before that code is accepted (EARS-41).
      void this.dispatchReRegistrationCode(req.email);
    }

    return {
      body: { status: "pending_verification" },
      created: created.alreadyExisted ? null : created.sub,
    };
  }

  /**
   * 003 EARS-23: issue the re-registration code off the response path, so SMTP
   * and IdP latency never leak past the EARS-16 timing floor. Throttled per
   * address by the HMAC-keyed Redis marker, so the form cannot flood an inbox.
   * `auth.otp.sent` is written only when a code was issued (EARS-18). Every
   * failure is logged and swallowed — the response is already returned.
   */
  private async dispatchReRegistrationCode(email: string): Promise<void> {
    try {
      const allowed = await this.noticeThrottle.tryAcquire(email);
      if (!allowed) return;
      const outcome = await this.idp.requestEmailLoginCode(
        email,
        "re-registration",
      );
      if (outcome !== "none") {
        await this.audit.record({
          type: "OtpSent",
          identifier: email,
          channel: "email",
        });
      }
    } catch (err) {
      this.logger.warn(
        `re-registration code dispatch failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * EARS-16/31: run one delivery off the HTTP response path. The adapter owns
   * native-request cancellation and the mailer owns bounded SMTP/fallback work.
   * No retry or queued code: the existing resend action is the recovery path.
   * Observe synchronous throws and rejected tails without exposing their data.
   */
  private dispatchEmail(context: string, operation: () => Promise<void>): void {
    void (async () => {
      try {
        await operation();
      } catch {
        // Mailer diagnostics already carry sanitized provider outcomes. This
        // catches native-hop/audit faults too, never raw error/recipient/code.
        this.logger.warn(`auth email dispatch failed: ${context}`);
      }
    })();
  }

  /**
   * 003 EARS-3/41: the registration code step. The code goes through the one
   * submission (`acceptEmailCode`) — for a new, abandoned or already-registered
   * address alike — with the in-tab registration values when the step still
   * holds them, handing the checked session to `accept` (see
   * {@link passwordStep}); a rejected code is the same generic 400 with its
   * `VerifyFailed` row (#1112).
   */
  async verifyStep<T>(
    req: VerifyRequest,
    accept: SessionAcceptor<T>,
    warm?: { keepPasswordOf: string },
  ): Promise<T> {
    const accepted = await this.acceptEmailCode(
      req.email,
      req.code,
      req.registration,
      accept,
      warm,
    );
    if (!accepted) {
      // #1112: the rejected code is observable on our side; the code itself
      // never reaches the row (003 EARS-30).
      await this.audit.record({
        type: "VerifyFailed",
        identifier: req.email,
        reason: "invalid",
      });
      throw new BadRequestException(GENERIC_FAILURE);
    }
    return accepted;
  }

  /**
   * 003 EARS-25 (amended): resend from the registration code step,
   * enumeration-safely. Delegates to the IdP port's enumeration-safe
   * {@link IdpClient.resendEmailVerification} — keyed by the identifier, resolving
   * → `sub` internally and re-issuing the code that fits the account state: the
   * verification code for an unverified account, the login code for a verified
   * one (a re-registrant onto a verified address), so the step's resend is never
   * a dead end; an unknown identifier is a silent no-op. The port never throws or
   * branches on existence, so the response
   * (`resend_requested`), status, and timing are identical on every path
   * (EARS-16; the ≤50 ms budget is the F6 `@TimingEqualized` concern). It creates
   * no `users`/consent row and appends the `otp.sent` ledger row (EARS-18) ONLY
   * when a code was actually issued (the port returns `true`) — the no-op paths
   * write nothing, so the ledger is not itself an existence oracle.
   */
  async resendEmailVerification(
    identifier: string,
  ): Promise<VerifyResendResponse> {
    this.dispatchEmail("verification-resend", async () => {
      const issued = await this.idp.resendEmailVerification(identifier);
      // Keep the acceptance-dependent ledger write in the same observed tail:
      // failures and unknown identifiers still write no row.
      if (issued) {
        await this.audit.record({
          type: "OtpSent",
          identifier,
          channel: "email",
        });
      }
    });
    return { status: "resend_requested" };
  }
}
