import {
  assertSendableCode,
  assertSendableEmail,
  type CongressConfirmationRequest,
  type CongressSubmissionDecisionRequest,
  type CongressSubmissionReceiptRequest,
  type CongressSubmissionReminderRequest,
  type SchoolOpenedNoticeRequest,
  type EventCancelledNoticeRequest,
  type EventRescheduledNoticeRequest,
  type ApplicationReceiptRequest,
  type ApplicationTeamNoticeRequest,
  type Mailer,
} from "./mailer.types.js";
import type { CodeLifetime, ReRegistrationCopyInput } from "./code-emails.js";

/**
 * In-memory {@link Mailer} — the unit-test double. Records every accepted send so
 * a test can assert exactly one code-only credential email (EARS-23/29/34)
 * fired. Mirrors `InMemoryAuthAuditLog` /
 * `FakeIdpClient`: the fake binding for assertions.
 *
 * Contract parity (a test fake must be no more permissive than the real
 * dependency): it runs the SAME {@link assertSendableEmail} /
 * {@link assertSendableCode} guards `SmtpMailer` runs, so an invalid email or a
 * blank/broken code is rejected identically — a parity test proves it. A
 * future regression that relied on the fake accepting a bad input fails in unit
 * tests, not only live. (Recording the code here is a TEST convenience — the
 * production adapters hold it in memory only for the in-flight send, EARS-30.)
 */
export class FakeMailer implements Mailer {
  /** Lowercased recipients of every accepted 011 EARS-7 admin-lockout notice, in order. */
  readonly adminLockoutNotices: string[] = [];
  /** 003 EARS-52: every phone-confirmed notice, recipient lower-cased. */
  readonly phoneConfirmedNotices: { to: string; at: Date }[] = [];
  /** Every accepted §13.3 verification-code send (EARS-1/3/25), in order. */
  readonly verificationCodeEmails: Array<{ to: string; code: string }> = [];
  /** Every accepted §13.4 password-reset-code send (EARS-11), in order. */
  readonly passwordResetCodeEmails: Array<{ to: string; code: string }> = [];
  /** Every accepted sign-in code send (EARS-6/34), with the stated lifetime. */
  readonly loginCodeEmails: Array<{
    to: string;
    code: string;
    lifetime: CodeLifetime;
  }> = [];
  /** Every accepted EARS-23 re-registration code send, in order. */
  readonly reRegistrationCodeEmails: Array<
    { to: string; code: string } & ReRegistrationCopyInput
  > = [];
  /** Every accepted 044 EARS-13 congress confirmation, in order. */
  readonly congressConfirmations: Array<
    CongressConfirmationRequest & { to: string }
  > = [];
  /** Every accepted 046 EARS-14 submission receipt, in order. */
  readonly congressSubmissionReceipts: Array<
    CongressSubmissionReceiptRequest & { to: string }
  > = [];
  /** Every accepted 033 EARS-11 team notification, in order. */
  readonly applicationTeamNotices: Array<
    ApplicationTeamNoticeRequest & { to: string }
  > = [];
  /** Every accepted 033 EARS-12 «Заявка получена» receipt, in order. */
  readonly applicationReceipts: Array<
    ApplicationReceiptRequest & { to: string }
  > = [];
  /** When set, the NEXT team notification rejects with it (033 EARS-11). */
  private nextApplicationTeamNoticeFailure: Error | undefined;
  /** When set, the NEXT receipt rejects with it (033 EARS-12). */
  private nextApplicationReceiptFailure: Error | undefined;
  /** Every accepted 023 EARS-7 school-opened notice, in order. */
  readonly schoolOpenedNotices: Array<SchoolOpenedNoticeRequest & { to: string }> =
    [];
  /** When set, the NEXT school-opened notice rejects with it (023 EARS-7). */
  private nextSchoolOpenedFailure: Error | undefined;
  /** While set, every school-opened notice waits on it (023 EARS-7). */
  private schoolOpenedHold: Promise<void> | undefined;
  /** Every accepted 007 EARS-20 reschedule letter, in order. */
  readonly eventRescheduledNotices: Array<
    EventRescheduledNoticeRequest & { to: string }
  > = [];
  /** When set, the NEXT reschedule letter rejects with it (007 EARS-20). */
  private nextEventRescheduledFailure: Error | undefined;
  /** While set, every reschedule letter waits on it (007 EARS-20). */
  private eventRescheduledHold: Promise<void> | undefined;
  /** Every accepted 007 EARS-21 cancellation letter, in order. */
  readonly eventCancelledNotices: Array<
    EventCancelledNoticeRequest & { to: string }
  > = [];
  /** When set, the NEXT cancellation letter rejects with it (007 EARS-21). */
  private nextEventCancelledFailure: Error | undefined;
  /** While set, every cancellation letter waits on it (007 EARS-21). */
  private eventCancelledHold: Promise<void> | undefined;
  /** When set, the NEXT submission receipt rejects with it (046 EARS-14). */
  private nextSubmissionReceiptFailure: Error | undefined;
  /** Every accepted 046 EARS-29 / EARS-35 decision or extension letter, in order. */
  readonly congressSubmissionDecisions: Array<
    CongressSubmissionDecisionRequest & { to: string }
  > = [];
  /** When set, the NEXT decision or extension letter rejects with it. */
  private nextSubmissionDecisionFailure: Error | undefined;
  /** Every accepted 046 EARS-33 deadline reminder, in order. */
  readonly congressSubmissionReminders: Array<
    CongressSubmissionReminderRequest & { to: string }
  > = [];
  /** When set, the NEXT deadline reminder rejects with it. */
  private nextSubmissionReminderFailure: Error | undefined;
  /** When set, the NEXT code send rejects with it (models a transport outage). */
  private nextCodeSendFailure: Error | undefined;
  /** When set, the NEXT congress confirmation rejects with it (044 EARS-12). */
  private nextCongressConfirmationFailure: Error | undefined;

  /**
   * Test control: make every SUBSEQUENT code send reject with `error` — the
   * EARS-30 failover/total-failure outcomes are exercised against this seam
   * (the real transport chain is #1046; the port contract is pinned here).
   */
  failNextCodeSends(error: Error): void {
    this.nextCodeSendFailure = error;
  }

  /**
   * Test control for 044 EARS-12: make the NEXT congress confirmation reject
   * with `error`, then clear itself.
   *
   * One-shot rather than sticky (unlike {@link failNextCodeSends}) because the
   * handler under test is the RESUBMISSION path: the first dispatch must fail
   * and the second must succeed within one test, which a sticky flag cannot
   * express without the test reaching into the fake between two requests it
   * does not control the ordering of.
   */
  failNextCongressConfirmation(error: Error): void {
    this.nextCongressConfirmationFailure = error;
  }

  // `async` so the parity guard's rejection is delivered as a rejected promise
  // (like the real adapter's `async` method), never a synchronous throw — the two
  // adapters must be indistinguishable to a caller, including in error shape.
  async sendAdminLockoutNotice(email: string): Promise<void> {
    assertSendableEmail(email);
    this.adminLockoutNotices.push(email.trim().toLowerCase());
  }

  async sendPhoneConfirmedNotice(email: string, at: Date): Promise<void> {
    assertSendableEmail(email);
    this.phoneConfirmedNotices.push({ to: email.trim().toLowerCase(), at });
  }

  async sendVerificationCodeEmail(email: string, code: string): Promise<void> {
    assertSendableEmail(email);
    assertSendableCode(code);
    if (this.nextCodeSendFailure) throw this.nextCodeSendFailure;
    this.verificationCodeEmails.push({
      to: email.trim().toLowerCase(),
      code,
    });
  }

  async sendLoginCodeEmail(
    email: string,
    code: string,
    lifetime: CodeLifetime = "5m",
  ): Promise<void> {
    assertSendableEmail(email);
    assertSendableCode(code);
    if (this.nextCodeSendFailure) throw this.nextCodeSendFailure;
    this.loginCodeEmails.push({
      to: email.trim().toLowerCase(),
      code,
      lifetime,
    });
  }

  async sendReRegistrationCodeEmail(
    email: string,
    code: string,
    input: ReRegistrationCopyInput,
  ): Promise<void> {
    assertSendableEmail(email);
    assertSendableCode(code);
    if (this.nextCodeSendFailure) throw this.nextCodeSendFailure;
    this.reRegistrationCodeEmails.push({
      to: email.trim().toLowerCase(),
      code,
      ...input,
    });
  }

  async sendPasswordResetCodeEmail(email: string, code: string): Promise<void> {
    assertSendableEmail(email);
    assertSendableCode(code);
    if (this.nextCodeSendFailure) throw this.nextCodeSendFailure;
    this.passwordResetCodeEmails.push({
      to: email.trim().toLowerCase(),
      code,
    });
  }

  async sendCongressRegistrationConfirmation(
    input: CongressConfirmationRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextCongressConfirmationFailure) {
      const failure = this.nextCongressConfirmationFailure;
      this.nextCongressConfirmationFailure = undefined;
      throw failure;
    }
    this.congressConfirmations.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  /**
   * Test control for 046 EARS-14: make the NEXT submission receipt reject with
   * `error`, then clear itself (one-shot, like
   * {@link failNextCongressConfirmation}).
   */
  failNextSubmissionReceipt(error: Error): void {
    this.nextSubmissionReceiptFailure = error;
  }

  /** Test control for 023 EARS-7: make the NEXT school-opened notice reject with `error`. */
  failNextSchoolOpenedNotice(error: Error): void {
    this.nextSchoolOpenedFailure = error;
  }

  /**
   * Test control for 023 EARS-7: hold every school-opened notice until the
   * returned release is called — models a slow relay, so a test can prove the
   * publish response never waits on the letters.
   */
  holdSchoolOpenedNotices(): () => void {
    let release!: () => void;
    this.schoolOpenedHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.schoolOpenedHold = undefined;
      release();
    };
  }

  /** Test control for 007 EARS-20: make the NEXT reschedule letter reject with `error`. */
  failNextEventRescheduledNotice(error: Error): void {
    this.nextEventRescheduledFailure = error;
  }

  /**
   * Test control for 007 EARS-20: hold every reschedule letter until the
   * returned release is called — a slow relay, so a test can prove the edit
   * response never waits on the letters.
   */
  holdEventRescheduledNotices(): () => void {
    let release!: () => void;
    this.eventRescheduledHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.eventRescheduledHold = undefined;
      release();
    };
  }

  /** Test control for 007 EARS-21: make the NEXT cancellation letter reject with `error`. */
  failNextEventCancelledNotice(error: Error): void {
    this.nextEventCancelledFailure = error;
  }

  /**
   * Test control for 007 EARS-21: hold every cancellation letter until the
   * returned release is called — a slow relay, so a test can prove the cancel
   * response never waits on the letters.
   */
  holdEventCancelledNotices(): () => void {
    let release!: () => void;
    this.eventCancelledHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.eventCancelledHold = undefined;
      release();
    };
  }

  /** Test control for 033 EARS-11: the NEXT team notification rejects. */
  failNextApplicationTeamNotice(error: Error): void {
    this.nextApplicationTeamNoticeFailure = error;
  }

  /** Test control for 033 EARS-12: the NEXT receipt rejects. */
  failNextApplicationReceipt(error: Error): void {
    this.nextApplicationReceiptFailure = error;
  }

  async sendApplicationTeamNotice(
    input: ApplicationTeamNoticeRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextApplicationTeamNoticeFailure) {
      const failure = this.nextApplicationTeamNoticeFailure;
      this.nextApplicationTeamNoticeFailure = undefined;
      throw failure;
    }
    this.applicationTeamNotices.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
    return Promise.resolve();
  }

  async sendApplicationReceipt(input: ApplicationReceiptRequest): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextApplicationReceiptFailure) {
      const failure = this.nextApplicationReceiptFailure;
      this.nextApplicationReceiptFailure = undefined;
      throw failure;
    }
    this.applicationReceipts.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
    return Promise.resolve();
  }

  async sendSchoolOpenedNotice(input: SchoolOpenedNoticeRequest): Promise<void> {
    assertSendableEmail(input.email);
    if (this.schoolOpenedHold) await this.schoolOpenedHold;
    if (this.nextSchoolOpenedFailure) {
      const failure = this.nextSchoolOpenedFailure;
      this.nextSchoolOpenedFailure = undefined;
      throw failure;
    }
    this.schoolOpenedNotices.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  async sendEventRescheduledNotice(
    input: EventRescheduledNoticeRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.eventRescheduledHold) await this.eventRescheduledHold;
    if (this.nextEventRescheduledFailure) {
      const failure = this.nextEventRescheduledFailure;
      this.nextEventRescheduledFailure = undefined;
      throw failure;
    }
    this.eventRescheduledNotices.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  async sendEventCancelledNotice(
    input: EventCancelledNoticeRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.eventCancelledHold) await this.eventCancelledHold;
    if (this.nextEventCancelledFailure) {
      const failure = this.nextEventCancelledFailure;
      this.nextEventCancelledFailure = undefined;
      throw failure;
    }
    this.eventCancelledNotices.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  async sendCongressSubmissionReceipt(
    input: CongressSubmissionReceiptRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextSubmissionReceiptFailure) {
      const failure = this.nextSubmissionReceiptFailure;
      this.nextSubmissionReceiptFailure = undefined;
      throw failure;
    }
    this.congressSubmissionReceipts.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  /**
   * Test control for 046 EARS-29 / EARS-35: make the NEXT decision or
   * extension letter reject with `error`, then clear itself (one-shot).
   */
  failNextSubmissionDecision(error: Error): void {
    this.nextSubmissionDecisionFailure = error;
  }

  async sendCongressSubmissionDecision(
    input: CongressSubmissionDecisionRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextSubmissionDecisionFailure) {
      const failure = this.nextSubmissionDecisionFailure;
      this.nextSubmissionDecisionFailure = undefined;
      throw failure;
    }
    this.congressSubmissionDecisions.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }

  /**
   * Test control for 046 EARS-33: make the NEXT deadline reminder reject with
   * `error`, then clear itself (one-shot).
   */
  failNextSubmissionReminder(error: Error): void {
    this.nextSubmissionReminderFailure = error;
  }

  async sendCongressSubmissionReminder(
    input: CongressSubmissionReminderRequest,
  ): Promise<void> {
    assertSendableEmail(input.email);
    if (this.nextSubmissionReminderFailure) {
      const failure = this.nextSubmissionReminderFailure;
      this.nextSubmissionReminderFailure = undefined;
      throw failure;
    }
    this.congressSubmissionReminders.push({
      ...input,
      to: input.email.trim().toLowerCase(),
    });
  }
}
