import { describe, expect, it } from "vitest";
import { FakeMailer, mailTo } from "./mailer.fake.js";
import { SmtpMailer } from "./smtp-mailer.js";
import {
  loginCodeEmail,
  verificationCodeEmail,
  passwordResetCodeEmail,
  reRegistrationCodeEmail,
} from "./code-emails.js";
import {
  adminLockoutMessage,
  phoneConfirmedNoticeMessage,
  congressConfirmationMessage,
  congressSubmissionDecisionMessage,
  congressSubmissionReceiptMessage,
  congressSubmissionReminderMessage,
  eventCancelledMessage,
  eventRescheduledMessage,
} from "./notice-emails.js";

/** A start in МСК, as an online event's letter states it. */
const mskStart = (iso: string) => ({
  startsAt: new Date(iso),
  participationFormat: "online" as const,
  venueTimeZone: null,
});

// Contract parity (a test fake must be no more permissive than the real
// dependency, #202 precedent): FakeMailer and the real SmtpMailer must reject the
// SAME invalid input. Both run `assertSendableEmail` before any transport
// decision, so an empty / blank / malformed address is refused identically — a
// future regression that leaned on the fake accepting a bad address fails here,
// not only live. The SmtpMailer under test is UNCONFIGURED (no host ⇒ logged
// no-op) so a VALID address resolves without a live SMTP, but an INVALID one
// still throws before the no-op short-circuit.

const INVALID_EMAILS = ["", "   ", "no-at-sign", "missing@domain", "@ds.test"];
const VALID_EMAIL = "owner@ds.test";

describe("transactional HTML/plain-text content parity", () => {
  for (const [name, message] of [
    ["verification", verificationCodeEmail("482916")],
    ["reset", passwordResetCodeEmail("482916")],
    ["sign-in (verification code)", loginCodeEmail("482916", "1h")],
    [
      "re-registration",
      reRegistrationCodeEmail("482916", { lifetime: "5m", passwordKept: true }),
    ],
    ["admin-lockout", adminLockoutMessage()],
    ["phone-confirmed", phoneConfirmedNoticeMessage(new Date())],
    [
      "event-rescheduled",
      eventRescheduledMessage({
        eventTitle: "PRP при гонартрозе",
        previousStart: {
          ...mskStart("2026-08-28T16:00:00.000Z"),
          venueCity: null,
        },
        start: { ...mskStart("2026-09-11T16:00:00.000Z"), venueCity: null },
        eventUrl: "https://doctor.example.test/events/prp",
      }),
    ],
    [
      "event-cancelled",
      eventCancelledMessage({
        eventTitle: "PRP при гонартрозе",
        start: mskStart("2026-08-28T16:00:00.000Z"),
        publicText: "Лектор заболел.\n\nЭфир проведём в другой день.",
        eventUrl: "https://doctor.example.test/events/prp",
      }),
    ],
    [
      "congress-confirmation",
      congressConfirmationMessage({
        eventTitle: "Конгресс-2027",
        eventDate: "12 марта 2027 г. в 10:00",
        eventVenue: "Москва, Крокус Экспо",
      }),
    ],
    [
      "congress-submission-receipt",
      congressSubmissionReceiptMessage({
        title: "Ранняя реабилитация",
        kindLabel: "Устный доклад",
        eventTitle: "Конгресс-2027",
      }),
    ],
    [
      "congress-submission-needs-revision",
      congressSubmissionDecisionMessage({
        title: "Ранняя реабилитация",
        kindLabel: "Устный доклад",
        letter: "needs_revision",
        comment: "Сократите аннотацию",
        lastDay: "19.02.2027",
      }),
    ],
    [
      "congress-submission-reminder",
      congressSubmissionReminderMessage({
        kindGenitivePlural: "устных докладов",
        titles: ["Ранняя реабилитация", ""],
        lastDay: "15 января 2027",
      }),
    ],
  ] as const) {
    it(`EARS-29: ${name} has the same visible content and actions in HTML and plain text`, () => {
      const visibleHtml = message.html
        .replace(/<div[^>]*>.*?<\/div>/s, "") // hidden inbox preview
        .replace("Doctor.School", "") // visual brand header
        .replace(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g, "$2: $1")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const visibleText = message.text
        // 007 EARS-20: the change block's label column in HTML is the
        // `Было:` / `Стало:` line prefix in text (the approved look).
        .replace(/^(Было|Стало): /gm, "$1 ")
        .replace(/\s+/g, " ")
        .trim();
      expect(visibleHtml).toBe(visibleText);
    });
  }
});

function buildSmtp(): SmtpMailer {
  // No host on either transport ⇒ the adapter is a logged no-op; the parity guard
  // (assertSendableEmail) runs FIRST, before any transport decision (#209).
  return new SmtpMailer({
    intercept: { host: "mailpit.test", port: 1025 },
    transportFactory: () => ({
      sendMail: async () => ({ response: "250 accepted" }),
    }),
    real: undefined,
    isEnabled: () => false,
  });
}

describe("EARS-23: FakeMailer ↔ SmtpMailer contract parity", () => {
  const COPY = { lifetime: "1h", passwordKept: false } as const;

  it("EARS-23: when the email is invalid, both the fake and the real adapter shall reject the re-registration mail", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendReRegistrationCodeEmail(mailTo(bad), "482916", COPY),
        `FakeMailer should reject ${JSON.stringify(bad)}`,
      ).rejects.toThrow();
      await expect(
        smtp.sendReRegistrationCodeEmail(mailTo(bad), "482916", COPY),
        `SmtpMailer should reject ${JSON.stringify(bad)}`,
      ).rejects.toThrow();
    }
  });

  it("EARS-23: when the email is valid, both adapters shall accept the re-registration mail (no throw)", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendReRegistrationCodeEmail(mailTo(VALID_EMAIL), "482916", COPY),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendReRegistrationCodeEmail(mailTo(VALID_EMAIL), "482916", COPY),
    ).resolves.toBeUndefined();
    expect(fake.reRegistrationCodeEmails).toEqual([
      { to: VALID_EMAIL, code: "482916", ...COPY },
    ]);
  });
});

// 003 EARS-29 (#1045): the code-only credential emails share the same parity
// contract — the fake rejects exactly what the real adapter rejects (invalid
// recipient, empty/blank/whitespace code), so a regression that leaned on the
// fake accepting a bad input fails here, not only live.
describe("003 EARS-29: code-email FakeMailer ↔ SmtpMailer contract parity", () => {
  const INVALID_CODES = ["", "   ", "GX5 AVU", "GX5\nAVU"];
  const CODE = "482916";

  it("EARS-29: when the recipient is invalid, both adapters shall reject the code sends", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendVerificationCodeEmail(mailTo(bad), CODE),
      ).rejects.toThrow();
      await expect(
        smtp.sendVerificationCodeEmail(mailTo(bad), CODE),
      ).rejects.toThrow();
      await expect(
        fake.sendPasswordResetCodeEmail(mailTo(bad), CODE),
      ).rejects.toThrow();
      await expect(
        smtp.sendPasswordResetCodeEmail(mailTo(bad), CODE),
      ).rejects.toThrow();
    }
  });

  it("EARS-29: when the code is empty/blank/broken, both adapters shall reject — and the rejection never echoes the code", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_CODES) {
      for (const adapter of [fake, smtp]) {
        for (const send of [
          () => adapter.sendVerificationCodeEmail(mailTo(VALID_EMAIL), bad),
          () => adapter.sendPasswordResetCodeEmail(mailTo(VALID_EMAIL), bad),
        ]) {
          let thrown: unknown;
          try {
            await send();
          } catch (err) {
            thrown = err;
          }
          expect(thrown).toBeInstanceOf(Error);
          if (bad.trim()) {
            expect((thrown as Error).message).not.toContain(bad.trim());
          }
        }
      }
    }
  });

  it("EARS-29: when input is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendVerificationCodeEmail(mailTo(VALID_EMAIL), CODE),
    ).resolves.toBeUndefined();
    await expect(
      fake.sendPasswordResetCodeEmail(mailTo(VALID_EMAIL), CODE),
    ).resolves.toBeUndefined();
    // Configured SmtpMailer resolves on scripted acceptance for valid input.
    await expect(
      smtp.sendVerificationCodeEmail(mailTo(VALID_EMAIL), CODE),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendPasswordResetCodeEmail(mailTo(VALID_EMAIL), CODE),
    ).resolves.toBeUndefined();
    expect(fake.verificationCodeEmails).toEqual([
      { to: VALID_EMAIL, code: CODE },
    ]);
    expect(fake.passwordResetCodeEmails).toEqual([
      { to: VALID_EMAIL, code: CODE },
    ]);
  });
});

// 044 EARS-13: the confirmation email joins the SAME parity contract — the fake
// must refuse exactly the recipient addresses the real adapter refuses, so a
// congress e2e that leaned on the fake accepting a malformed address fails here
// rather than the first time a real relay is asked to deliver to it.
describe("044 EARS-13: congress-confirmation FakeMailer ↔ SmtpMailer contract parity", () => {
  const CONFIRMATION = {
    eventTitle: "Конгресс-2027",
    eventStart: mskStart("2027-03-12T07:00:00.000Z"),
    eventVenue: "Москва, Крокус Экспо",
  } as const;

  it("044 EARS-13: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendCongressRegistrationConfirmation({
          ...CONFIRMATION,
          ...mailTo(bad),
        }),
      ).rejects.toThrow();
      await expect(
        smtp.sendCongressRegistrationConfirmation({
          ...CONFIRMATION,
          ...mailTo(bad),
        }),
      ).rejects.toThrow();
    }
  });

  it("044 EARS-13: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendCongressRegistrationConfirmation({
        ...CONFIRMATION,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendCongressRegistrationConfirmation({
        ...CONFIRMATION,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    expect(fake.congressConfirmations).toEqual([
      { ...CONFIRMATION, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});

// 046 EARS-14: the submission receipt joins the same parity contract.
describe("046 EARS-14: submission-receipt FakeMailer ↔ SmtpMailer contract parity", () => {
  const RECEIPT = {
    title: "Ранняя реабилитация",
    kindLabel: "Устный доклад",
    eventTitle: "Конгресс-2027",
  } as const;

  it("EARS-14: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendCongressSubmissionReceipt({ ...RECEIPT, ...mailTo(bad) }),
      ).rejects.toThrow();
      await expect(
        smtp.sendCongressSubmissionReceipt({ ...RECEIPT, ...mailTo(bad) }),
      ).rejects.toThrow();
    }
  });

  it("EARS-14: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendCongressSubmissionReceipt({
        ...RECEIPT,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendCongressSubmissionReceipt({
        ...RECEIPT,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    expect(fake.congressSubmissionReceipts).toEqual([
      { ...RECEIPT, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});

// 046 EARS-29 / EARS-35: the decision and extension letters join the same
// parity contract.
describe("046 EARS-29: submission-decision FakeMailer ↔ SmtpMailer contract parity", () => {
  const DECISION = {
    title: "Ранняя реабилитация",
    kindLabel: "Устный доклад",
    letter: "needs_revision" as const,
    comment: "Сократите аннотацию",
    revisionDueAt: new Date("2027-02-19T21:00:00.000Z"),
  };

  it("046 EARS-29: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendCongressSubmissionDecision({ ...DECISION, ...mailTo(bad) }),
      ).rejects.toThrow();
      await expect(
        smtp.sendCongressSubmissionDecision({ ...DECISION, ...mailTo(bad) }),
      ).rejects.toThrow();
    }
  });

  it("046 EARS-29: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendCongressSubmissionDecision({
        ...DECISION,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendCongressSubmissionDecision({
        ...DECISION,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    expect(fake.congressSubmissionDecisions).toEqual([
      { ...DECISION, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});

// 046 EARS-33: the deadline reminder joins the same parity contract.
describe("046 EARS-33: deadline-reminder FakeMailer ↔ SmtpMailer contract parity", () => {
  const REMINDER = {
    kindGenitivePlural: "устных докладов",
    titles: ["Ранняя реабилитация", ""],
    closesAt: new Date("2027-01-15T21:00:00.000Z"),
  };

  it("046 EARS-33: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendCongressSubmissionReminder({ ...REMINDER, ...mailTo(bad) }),
      ).rejects.toThrow();
      await expect(
        smtp.sendCongressSubmissionReminder({ ...REMINDER, ...mailTo(bad) }),
      ).rejects.toThrow();
    }
  });

  it("046 EARS-33: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendCongressSubmissionReminder({
        ...REMINDER,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendCongressSubmissionReminder({
        ...REMINDER,
        ...mailTo(VALID_EMAIL),
      }),
    ).resolves.toBeUndefined();
    expect(fake.congressSubmissionReminders).toEqual([
      { ...REMINDER, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});

// 007 EARS-20: the reschedule letter joins the same parity contract.
describe("007 EARS-20: event-rescheduled FakeMailer ↔ SmtpMailer contract parity", () => {
  const NOTICE = {
    eventTitle: "PRP при гонартрозе",
    previousStart: { ...mskStart("2026-08-28T16:00:00.000Z"), venueCity: null },
    start: { ...mskStart("2026-09-11T16:00:00.000Z"), venueCity: null },
    eventUrl: "https://doctor.example.test/events/prp",
  };

  it("007 EARS-20: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendEventRescheduledNotice({ ...NOTICE, ...mailTo(bad) }),
      ).rejects.toThrow();
      await expect(
        smtp.sendEventRescheduledNotice({ ...NOTICE, ...mailTo(bad) }),
      ).rejects.toThrow();
    }
    expect(fake.eventRescheduledNotices).toEqual([]);
  });

  it("007 EARS-20: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendEventRescheduledNotice({ ...NOTICE, ...mailTo(VALID_EMAIL) }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendEventRescheduledNotice({ ...NOTICE, ...mailTo(VALID_EMAIL) }),
    ).resolves.toBeUndefined();
    expect(fake.eventRescheduledNotices).toEqual([
      { ...NOTICE, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});

// 007 EARS-21: the cancellation letter joins the same parity contract.
describe("007 EARS-21: event-cancelled FakeMailer ↔ SmtpMailer contract parity", () => {
  const NOTICE = {
    eventTitle: "PRP при гонартрозе",
    start: mskStart("2026-08-28T16:00:00.000Z"),
    publicText: "Лектор заболел.",
    eventUrl: "https://doctor.example.test/events/prp",
  };

  it("007 EARS-21: when the recipient is invalid, both adapters shall reject", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    for (const bad of INVALID_EMAILS) {
      await expect(
        fake.sendEventCancelledNotice({ ...NOTICE, ...mailTo(bad) }),
      ).rejects.toThrow();
      await expect(
        smtp.sendEventCancelledNotice({ ...NOTICE, ...mailTo(bad) }),
      ).rejects.toThrow();
    }
    expect(fake.eventCancelledNotices).toEqual([]);
  });

  it("007 EARS-21: when the recipient is valid, both adapters shall accept; the fake records the send", async () => {
    const fake = new FakeMailer();
    const smtp = buildSmtp();
    await expect(
      fake.sendEventCancelledNotice({ ...NOTICE, ...mailTo(VALID_EMAIL) }),
    ).resolves.toBeUndefined();
    await expect(
      smtp.sendEventCancelledNotice({ ...NOTICE, ...mailTo(VALID_EMAIL) }),
    ).resolves.toBeUndefined();
    expect(fake.eventCancelledNotices).toEqual([
      { ...NOTICE, ...mailTo(VALID_EMAIL), to: VALID_EMAIL },
    ]);
  });
});
