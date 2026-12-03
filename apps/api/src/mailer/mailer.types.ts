import type { CodeLifetime, ReRegistrationCopyInput } from "./code-emails.js";

/**
 * The BFF's own transactional-email channel (003 EARS-23/29, design §4, §14).
 * Two mail classes ride this port:
 *
 * - **Product / security notices** that must never carry a secret (the 011
 *   admin-lockout notice, the congress letters).
 * - **One-time-code credential emails** (EARS-23/29/34, #910/#1045): the
 *   email-verify, sign-in, re-registration and password-reset codes are obtained from Zitadel via `returnCode`
 *   (Zitadel generates/stores/expires/verifies the code but sends nothing) and
 *   delivered as the branded, Russian, code-only, fully link-free §13.3/§13.4
 *   artifacts. The BFF transports the code; it never generates or checks one.
 *   EARS-30 governs the transit: in memory for the in-flight send only — never
 *   logged, never persisted, never echoed into an error (implementations
 *   sanitize provider rejections before surfacing them).
 */
/**
 * 044 EARS-13 — everything the confirmation email needs that the CALLER knows.
 *
 * The letter carries no portal link and no account fact (044 EARS-13
 * production amendment, #2369), so the request names only the event. The event
 * instant arrives as a `Date` rather than a pre-rendered string: the Moscow
 * wall-clock rendering is presentation, and presentation belongs to the mail
 * layer, not to the intake.
 */
export interface CongressConfirmationRequest {
  email: string;
  /** `events.title` of the congress the participant just signed up for. */
  eventTitle: string;
  /** `events.starts_at` as the instant it is; rendered in `Europe/Moscow`. */
  eventStartsAt: Date;
  /** `events.venue` of the registered event (044 EARS-13, amendment 2026-10-19). */
  eventVenue: string;
}

/** 046 EARS-14 — what the congress submission receipt is rendered from. */
/** 023 EARS-7 — the school-opened notice to one interested doctor. */
export interface SchoolOpenedNoticeRequest {
  /** The doctor's account email. */
  email: string;
  schoolTitle: string;
  /** The course whose publication opened the school. */
  courseTitle: string;
  /** The school screen on the doctor storefront. */
  schoolUrl: string;
}

/** 007 EARS-20 — one registrant's reschedule letter (see `eventRescheduledMessage`). */
/** 007 EARS-21 — one cancellation letter to one active registrant. */
export interface EventCancelledNoticeRequest {
  /** The registrant's account email. */
  email: string;
  /** `events.title`. */
  eventTitle: string;
  /** The start that will not take place. */
  startsAt: Date;
  /** The operator's public text, or `null` when none was given. */
  publicText: string | null;
  /** The cancelled event page on the event's storefront (by audience). */
  eventUrl: string;
}

export interface EventRescheduledNoticeRequest {
  /** The registrant's account email. */
  email: string;
  /** `events.title`. */
  eventTitle: string;
  /** The start before the committed reschedule. */
  previousStartsAt: Date;
  /** The committed new start. */
  startsAt: Date;
  /** The event page on the event's storefront (by audience). */
  eventUrl: string;
}

/**
 * 033 EARS-11 — the team notification to one `platform_admin`: the kind, the
 * submission time and the admin detail link, never the application itself.
 */
export interface ApplicationTeamNoticeRequest {
  /** The staff account's email. */
  email: string;
  /** The kind's admin label («Автор», «Партнёрство»). */
  kindLabel: string;
  /** `applications.submitted_at`; rendered in Moscow by the mail layer. */
  submittedAt: Date;
  /** The application's admin detail. */
  adminUrl: string;
}

/** 033 EARS-12 — the «Заявка получена» receipt: a recipient and the projects link. */
export interface ApplicationReceiptRequest {
  /** The receipt recipient the kind names (033 `receiptTo`). */
  email: string;
  /** The Academy projects page. */
  projectsUrl: string;
}

export interface CongressSubmissionReceiptRequest {
  /** The account email of the submission's author. */
  email: string;
  /** The submission's title («тема»). */
  title: string;
  /** The kind's Russian name as the section shows it. */
  kindLabel: string;
  /** `events.title` of the congress, as the 044 confirmation names it. */
  eventTitle: string;
}

/**
 * 046 EARS-29, EARS-35 — what a committee decision letter or a revision
 * deadline extension letter is rendered from. The deadline arrives as the
 * stored instant; rendering its last day is presentation, the mail layer's.
 */
export type CongressSubmissionDecisionRequest = {
  /** The account email of the submission's author. */
  email: string;
  /** The submission's title («тема»). */
  title: string;
  /** The kind's Russian name as the section shows it. */
  kindLabel: string;
} & (
  | { letter: "accepted" }
  | { letter: "rejected"; comment: string }
  | { letter: "needs_revision"; comment: string; revisionDueAt: Date }
  | { letter: "revision_extended"; revisionDueAt: Date }
);

/**
 * 046 EARS-33 — what the deadline reminder is rendered from: one letter per
 * account and kind, listing that account's unsent drafts. The closing instant
 * arrives as stored; rendering its last day is presentation, the mail layer's.
 */
export interface CongressSubmissionReminderRequest {
  /** The account email of the drafts' author. */
  email: string;
  /** The kind in the genitive plural («устных докладов»). */
  kindGenitivePlural: string;
  /** The drafts' titles («тема»), in the order they were created. */
  titles: string[];
  /** The kind's stored (exclusive) closing instant. */
  closesAt: Date;
}

export interface Mailer {
  /**
   * EARS-29: dispatch the §13.3 email-verification artifact — the one-time
   * code as the ONLY payload (code-led subject, unbroken enlarged token,
   * expiry line, zero links). Serves both the EARS-1/3 registration cascade
   * and every EARS-25 resend. Implementations MUST reject an invalid `email`
   * or an empty/blank/whitespace-broken `code` (parity), and MUST scrub the
   * code from any transport error they surface (EARS-30).
   */
  sendVerificationCodeEmail(email: string, code: string): Promise<void>;

  /**
   * EARS-29: dispatch the §13.4 password-reset artifact (EARS-11) — same
   * contract as {@link sendVerificationCodeEmail}, reset copy.
   */
  sendPasswordResetCodeEmail(email: string, code: string): Promise<void>;

  /**
   * EARS-6/29/34: the sign-in code mail, same validation/privacy contract.
   * `lifetime` states the carried code's expiry: `"5m"` for a login code
   * (default), `"1h"` for the verification code of an unverified account.
   */
  sendLoginCodeEmail(
    email: string,
    code: string,
    lifetime?: CodeLifetime,
  ): Promise<void>;

  /**
   * EARS-23: the re-registration code mail for an already-registered address —
   * same validation/privacy contract as {@link sendLoginCodeEmail}, «already
   * registered» copy and the password line, no link.
   */
  sendReRegistrationCodeEmail(
    email: string,
    code: string,
    input: ReRegistrationCopyInput,
  ): Promise<void>;

  /**
   * 011 EARS-7: notify an admin that repeated failed second-factor attempts have
   * soft-locked their account (the ADR-0001 §7 lockout notification).
   *
   * A **product/security notice**, in the first class above: it carries no code,
   * no token, no attempt count, and no timing — an inbox is not the place to hand
   * an attacker who already has the password a progress report. It says the
   * account is temporarily locked and names the operator recovery path, nothing
   * more.
   *
   * The BFF owes this mail: the TOTP-attempt lock is the BFF's own counter, so
   * a silent lock would be an operator locked out with no signal.
   * Implementations MUST reject an empty / blank / syntactically invalid email
   * (contract parity: the fake is no more permissive than the real adapter).
   */
  sendAdminLockoutNotice(email: string): Promise<void>;

  /**
   * 003 EARS-52: tell the account owner that a phone was confirmed on the
   * account (added or changed) at `at` — a **security notice**, in the first
   * class above: no code, link, button or number. The caller sends it off the
   * response path; a rejection never alters the response (EARS-31).
   * Implementations MUST reject an empty / blank / syntactically invalid email.
   */
  sendPhoneConfirmedNotice(email: string, at: Date): Promise<void>;

  /**
   * 044 EARS-13: send the congress registration confirmation — a
   * **product notice**, in the first class above. It carries no code, no token
   * and nothing about the account beyond the one fact the recipient submitted
   * the form to establish.
   *
   * The caller dispatches it OFF the response path and never rolls a
   * registration back on a rejection (EARS-11), so this method's contract is
   * simply «resolve on acceptance, reject on a relay failure after failover» —
   * the caller records which of the two happened on the registration row.
   *
   * Implementations MUST reject an empty / blank / syntactically invalid email
   * (contract parity: the fake is no more permissive than the real adapter).
   */
  sendCongressRegistrationConfirmation(
    input: CongressConfirmationRequest,
  ): Promise<void>;

  /**
   * 046 EARS-14: send the author the receipt for a congress submission that
   * has just become `submitted` — a **product notice**, like the 044
   * confirmation. The caller dispatches it after commit and off the response
   * path and records the outcome on the submission; this method resolves on
   * acceptance and rejects on a relay failure after failover.
   *
   * Implementations MUST reject an empty / blank / syntactically invalid email
   * (contract parity: the fake is no more permissive than the real adapter).
   */
  sendCongressSubmissionReceipt(
    input: CongressSubmissionReceiptRequest,
  ): Promise<void>;

  /**
   * 023 EARS-7: tell a doctor with an active interest in a «скоро» school that
   * its first course is published — a **product notice**, sent after the
   * publication commits and off the response path. Resolves on acceptance,
   * rejects on a relay failure after failover; MUST reject an invalid email
   * like the receipt.
   */
  sendSchoolOpenedNotice(input: SchoolOpenedNoticeRequest): Promise<void>;

  /**
   * 007 EARS-20: tell one active registrant of a `published` event that its
   * start moved — a **product notice**, sent after the `UpdateEvent` commit and
   * off the response path. Resolves on acceptance, rejects on a relay failure
   * after failover; MUST reject an invalid email like the receipt.
   */
  sendEventRescheduledNotice(
    input: EventRescheduledNoticeRequest,
  ): Promise<void>;

  /**
   * 007 EARS-21: tell one active registrant of a `published` event that it was
   * cancelled — a **product notice**, sent after the `CancelEvent` commit and
   * off the response path. Resolves on acceptance, rejects on a relay failure
   * after failover; MUST reject an invalid email like the receipt.
   */
  sendEventCancelledNotice(input: EventCancelledNoticeRequest): Promise<void>;

  /**
   * 033 EARS-11: tell one `platform_admin` that an application was committed —
   * an internal **product notice** carrying only kind, time and admin link,
   * sent after the commit. Resolves on acceptance, rejects on a relay failure
   * after failover; MUST reject an invalid email.
   */
  sendApplicationTeamNotice(input: ApplicationTeamNoticeRequest): Promise<void>;

  /**
   * 033 EARS-12: the «Заявка получена» receipt to the kind's receipt recipient —
   * a **product notice** with no application content, sent after the commit.
   * Same acceptance / rejection contract as the team notice.
   */
  sendApplicationReceipt(input: ApplicationReceiptRequest): Promise<void>;

  /**
   * 046 EARS-29, EARS-35: send the author the letter of a committee decision
   * (`accepted`, `rejected`, `needs_revision`) or of the platform
   * administrator's revision-deadline extension — a **product notice**, sent
   * by the caller after commit and off the response path with the outcome
   * recorded on the submission. Resolves on acceptance, rejects on a relay
   * failure after failover; MUST reject an invalid email like the receipt.
   */
  sendCongressSubmissionDecision(
    input: CongressSubmissionDecisionRequest,
  ): Promise<void>;

  /**
   * 046 EARS-33: send the author the deadline reminder listing their unsent
   * drafts of a kind whose intake closes within 72 hours — a **product
   * notice**, sent by the scheduled sweep after its claim commits, with the
   * outcome recorded on every listed draft. Resolves on acceptance, rejects on
   * a relay failure after failover; MUST reject an invalid email like the
   * receipt.
   */
  sendCongressSubmissionReminder(
    input: CongressSubmissionReminderRequest,
  ): Promise<void>;
}

/** DI token for the {@link Mailer} port (SmtpMailer in runtime; FakeMailer in tests). */
export const MAILER = Symbol("MAILER");

/**
 * Shared create-time validation for every {@link Mailer} implementation — the
 * single invariant the fake and the real adapter must agree on (a test fake no
 * more permissive than the real dependency: a parity test proves both reject the
 * same invalid input). A bare structural check (non-empty, single `@`, dot in
 * the domain) — the BFF never sends to a malformed address, and the registration
 * DTO has already validated a real submission upstream.
 */
export function assertSendableEmail(email: string): void {
  const trimmed = email?.trim() ?? "";
  const ok = trimmed.length > 0 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed);
  if (!ok) {
    throw new Error(`Mailer: refusing to send to an invalid email address`);
  }
}

/**
 * Shared validation for a one-time code about to ride a §13.3/§13.4 mail
 * (EARS-29 parity twin of {@link assertSendableEmail}): an empty / blank code,
 * or one broken by whitespace (which could never render as ONE unbroken
 * token), is refused identically by the fake and the real adapter. The error
 * message deliberately never echoes the value — the code is a secret (EARS-30).
 */
export function assertSendableCode(code: string): void {
  const ok = typeof code === "string" && code.length > 0 && !/\s/.test(code);
  if (!ok) {
    throw new Error(
      "Mailer: refusing to send an empty or malformed one-time code",
    );
  }
}
