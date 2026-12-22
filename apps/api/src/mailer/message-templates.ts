/**
 * The closed list of the messages the platform sends to a person, each named by
 * its text and version — `message_log.template` of a `ds` row (ADR-0016 design
 * §2.22). The value is the mail-class label of the 003 EARS-32 logs and metrics.
 * A text whose meaning changes takes the next version; a new mail does not
 * compile without an entry here, because the send takes its template from it.
 */
export const MAIL_TEMPLATES = {
  "admin-lockout.v1": "admin-lockout notice",
  "phone-confirmed.v1": "phone-confirmed notice",
  "verification-code.v1": "verification-code email",
  "password-reset-code.v1": "password-reset-code email",
  "login-code.v1": "login-code email",
  "re-registration-code.v1": "re-registration code email",
  "congress-confirmation.v1": "congress registration confirmation",
  "congress-submission-receipt.v1": "congress submission receipt",
  "congress-submission-accepted.v1": "congress submission decision",
  "congress-submission-rejected.v1": "congress submission decision",
  "congress-submission-needs-revision.v1": "congress submission decision",
  "congress-submission-revision-extended.v1": "congress submission decision",
  "congress-submission-reminder.v1": "congress submission reminder",
  "application-receipt.v1": "application receipt",
  "school-opened.v1": "school-opened notice",
  "event-rescheduled.v1": "event-rescheduled notice",
  "event-cancelled.v1": "event-cancelled notice",
} as const;
export type MailTemplate = keyof typeof MAIL_TEMPLATES;

/** The codes Zitadel texts itself: the platform asks for them and sees no result. */
export const SMS_TEMPLATES = [
  "login-code-sms.v1",
  "phone-confirmation-code-sms.v1",
  "password-reset-code-sms.v1",
] as const;
export type SmsTemplate = (typeof SMS_TEMPLATES)[number];
