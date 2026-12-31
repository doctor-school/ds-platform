import { describe, expect, it } from "vitest";
import { CONGRESS_SUBMISSION_KIND_GENITIVE_PLURAL } from "@ds/schemas";
import {
  congressConfirmationMessage,
  congressSubmissionDecisionMessage,
  congressSubmissionReceiptMessage,
  congressSubmissionReminderMessage,
  endSentence,
  formatClosingLastDay,
  formatCongressEventDate,
  formatRevisionLastDay,
  eventCancelledMessage,
  eventRescheduledMessage,
  formatEventChangeStart,
  phoneConfirmedNoticeMessage,
} from "./notice-emails.js";

/** A start in МСК, as an online event's letter states it. */
/** 10:00 on 23 April 2027 in Владивосток. */
const VLADIVOSTOK_TEN = {
  startsAt: new Date("2027-04-23T00:00:00.000Z"),
  participationFormat: "offline" as const,
  venueTimeZone: "Asia/Vladivostok",
};
const mskStart = (iso: string) => ({
  startsAt: new Date(iso),
  participationFormat: "online" as const,
  venueTimeZone: null,
});

/**
 * 044 EARS-13 — the confirmation-email COPY, pinned string by string.
 *
 * The owner decided (chat 2026-09-24, #2369) that the letter only confirms the
 * registration: ONE copy for every participant, no word about a Doctor.School
 * account and no sign-in action — a congress participant must not be told they
 * «landed» in a Doctor.School account. The spec records it as a production
 * amendment of EARS-13
 * (`apps/docs/content/specs/features/044-congress-signup/044-requirements-en.md`).
 *
 * Whole sentences are compared, and the removed wording is asserted ABSENT in
 * both the text and the HTML part, so a regression that re-introduces the
 * account paragraph or the «Войти» button fails here.
 */

/**
 * 046 «Letters» (owner 2026-10-06, #2634) — congress letters carry no link:
 * the way into the cabinet is told in text, naming the congress site's own
 * domain as plain text, never as an `<a href>` or a URL.
 */
const CONGRESS_SITE_DOMAIN = "orthobio.ru";

function expectNoLinkOnlyTheDomainAsText(message: {
  text: string;
  html: string;
}): void {
  expect(htmlLinks(message.html)).toEqual([]);
  expect(message.html).not.toMatch(/href=/);
  for (const part of [message.text, message.html]) {
    expect(part).not.toMatch(/https?:\/\//);
    expect(part).not.toContain("/account/congress");
    expect(part).toContain(CONGRESS_SITE_DOMAIN);
  }
}

const CONTENT = {
  eventTitle: "Конгресс-2027",
  eventDate: "12 марта 2027 г. в 10:00",
  eventVenue: "Москва, Крокус Экспо",
} as const;

// «Войти» alone is not listed: the cabinet line names the congress site's
// «Войти в кабинет» button in text (#2634); the absence of any sign-in ACTION is
// proven by the no-link test below (046 EARS-15).
const REMOVED = ["аккаунт", "Пароль не нужен", "/login"] as const;

/** Every `<a href>` in the HTML part — the letter's actions. */
function htmlLinks(html: string): Array<{ url: string; label: string }> {
  return [...html.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(
    ([, url, label]) => ({ url: url!, label: label! }),
  );
}

describe("044 EARS-13: the congress confirmation email", () => {
  it("044 EARS-13.1: the letter shall carry the approved subject, first line and footer as one copy", () => {
    const message = congressConfirmationMessage(CONTENT);

    expect(message.subject).toBe(
      "Doctor.School — вы зарегистрированы на Конгресс-2027",
    );
    expect(message.text).toContain(
      "Вы зарегистрированы на Конгресс-2027: 12 марта 2027 г. в 10:00, " +
        "Москва, Крокус Экспо.",
    );
    expect(message.text).toContain(
      "Если это были не вы, просто проигнорируйте это письмо.",
    );
    expect(message.text).toContain("Команда Doctor.School");
  });

  it("044 EARS-13.2: the letter shall carry no account paragraph and no sign-in action", () => {
    const message = congressConfirmationMessage(CONTENT);

    for (const removed of REMOVED) {
      expect(message.text).not.toContain(removed);
      expect(message.html).not.toContain(removed);
    }
  });

  it("044 EARS-13.3: the event instant shall render as Moscow wall-clock regardless of the server zone", () => {
    // 2027-03-12T07:00Z is 10:00 in Moscow (UTC+3, no DST since 2014).
    expect(formatCongressEventDate(mskStart("2027-03-12T07:00:00.000Z"))).toBe(
      "12 марта 2027 г. в 10:00 МСК",
    );
  });

  it("044 EARS-13: «{дата}» of an in-person event is in the time of its city with the label", () => {
    expect(formatCongressEventDate(VLADIVOSTOK_TEN)).toBe(
      "23 апреля 2027 г. в 10:00 МСК+7",
    );
  });

  it("046 EARS-15: the confirmation shall carry no link, no button and no URL in either part, naming the congress site only as text", () => {
    const message = congressConfirmationMessage(CONTENT);

    expectNoLinkOnlyTheDomainAsText(message);
    for (const part of [message.text, message.html]) {
      expect(part).not.toContain("Подать материалы в кабинете");
    }
  });
});

describe("046 EARS-14: the submission receipt", () => {
  const RECEIPT = {
    title: "Ранняя реабилитация после артроскопии",
    kindLabel: "Устный доклад",
    eventTitle: "Конгресс-2027",
  } as const;

  it("EARS-14: the receipt carries the approved subject, text and footer verbatim", () => {
    const message = congressSubmissionReceiptMessage(RECEIPT);

    expect(message.subject).toBe("Doctor.School — заявка получена");
    expect(message.text).toContain(
      "Ваша заявка «Ранняя реабилитация после артроскопии» (устный доклад) " +
        "получена и передана программному комитету Конгресс-2027. " +
        "Статус можно посмотреть в кабинете.",
    );
    expect(message.text.trimEnd().endsWith("Команда Doctor.School")).toBe(true);
  });

  it("EARS-14: the receipt carries no link, no button and no URL in either part, naming the congress site only as text", () => {
    const message = congressSubmissionReceiptMessage(RECEIPT);

    expectNoLinkOnlyTheDomainAsText(message);
    expect(message.text).not.toContain("Мои заявки на Конгресс:");
  });

  it("EARS-14: each kind is named in running text as the section names it", () => {
    for (const [kindLabel, inText] of [
      ["Постерный доклад", "(постерный доклад)"],
      ["Тезисы", "(тезисы)"],
    ] as const) {
      expect(
        congressSubmissionReceiptMessage({ ...RECEIPT, kindLabel }).text,
      ).toContain(inText);
    }
  });

  it("EARS-14: no internal term reaches the letter", () => {
    const message = congressSubmissionReceiptMessage(RECEIPT);
    for (const internal of ["витрина", "storefront", "draft", "submitted"]) {
      expect(message.text).not.toContain(internal);
      expect(message.html).not.toContain(internal);
    }
  });
});

describe("046 EARS-29, EARS-35: the committee decision and extension letters", () => {
  const SUBMISSION = {
    title: "Ранняя реабилитация после артроскопии",
    kindLabel: "Устный доклад",
  } as const;
  const CABINET_ENTRY =
    "Чтобы открыть заявку, зайдите на сайт Конгресса orthobio.ru. В разделе " +
    "«Участникам» найдите «Как подать материалы» и нажмите «Войти в кабинет». " +
    "Войти можно по коду из письма, пароль не нужен.";

  const LETTERS = [
    {
      content: { ...SUBMISSION, letter: "accepted" as const },
      subject: "Doctor.School — заявка принята",
      text:
        "Программный комитет принял вашу заявку «Ранняя реабилитация после " +
        "артроскопии» (устный доклад).",
    },
    {
      content: {
        ...SUBMISSION,
        letter: "rejected" as const,
        comment: "Тема вне программы конгресса",
      },
      subject: "Doctor.School — заявка отклонена",
      text:
        "Программный комитет отклонил заявку «Ранняя реабилитация после " +
        "артроскопии» (устный доклад). Комментарий комитета: Тема вне " +
        "программы конгресса",
    },
    {
      content: {
        ...SUBMISSION,
        letter: "needs_revision" as const,
        comment: "Сократите аннотацию",
        lastDay: "19.02.2027",
      },
      subject: "Doctor.School — заявку нужно доработать",
      text:
        "Программный комитет просит доработать заявку «Ранняя реабилитация " +
        "после артроскопии» (устный доклад): Сократите аннотацию. Исправить и " +
        "отправить заявку можно в кабинете до 19.02.2027, 23:59 МСК.",
    },
    {
      content: {
        ...SUBMISSION,
        letter: "revision_extended" as const,
        lastDay: "03.03.2027",
      },
      subject: "Doctor.School — срок доработки продлён",
      text:
        "Срок доработки заявки «Ранняя реабилитация после артроскопии» " +
        "(устный доклад) продлён. Исправить и отправить заявку можно в " +
        "кабинете до 03.03.2027, 23:59 МСК.",
    },
  ];

  for (const { content, subject, text } of LETTERS) {
    it(`046 EARS-29: the ${content.letter} letter carries the approved subject and text verbatim, ending with the cabinet-entry paragraph`, () => {
      const message = congressSubmissionDecisionMessage(content);
      expect(message.subject).toBe(subject);
      expect(message.text).toContain(text);
      expect(message.text).toContain(CABINET_ENTRY);
      expect(message.text.indexOf(CABINET_ENTRY)).toBeGreaterThan(
        message.text.indexOf(text),
      );
      expect(message.text.trimEnd().endsWith("Команда Doctor.School")).toBe(
        true,
      );
    });

    it(`046 EARS-29: the ${content.letter} letter carries no link, no button and no URL`, () => {
      expectNoLinkOnlyTheDomainAsText(
        congressSubmissionDecisionMessage(content),
      );
    });
  }

  it("046 EARS-29: the committee comment reaches the letter verbatim, never as markup", () => {
    const message = congressSubmissionDecisionMessage({
      ...SUBMISSION,
      letter: "rejected",
      comment: "<b>Нет</b> & нет",
    });
    expect(message.text).toContain("Комментарий комитета: <b>Нет</b> & нет");
    expect(message.html).not.toContain("<b>Нет</b>");
  });

  for (const comment of [
    "Добавьте иллюстрацию.",
    "Добавьте иллюстрацию!",
    "Добавьте иллюстрацию?",
    "Добавьте иллюстрацию…",
    "Добавьте иллюстрацию...",
    "Добавьте иллюстрацию. ",
  ]) {
    it(`046 EARS-29: the committee comment ${JSON.stringify(comment)} keeps its own terminal mark — no second full stop`, () => {
      const message = congressSubmissionDecisionMessage({
        ...SUBMISSION,
        letter: "needs_revision",
        comment,
        lastDay: "19.02.2027",
      });
      const joined = `${comment.trimEnd()} Исправить и отправить заявку`;
      expect(message.text).toContain(joined);
      expect(message.html).toContain(joined);
    });
  }

  it("046 EARS-29: a committee comment with no terminal mark gets one full stop before the deadline sentence", () => {
    const message = congressSubmissionDecisionMessage({
      ...SUBMISSION,
      letter: "needs_revision",
      comment: "Сократите аннотацию ",
      lastDay: "19.02.2027",
    });
    const joined = "Сократите аннотацию. Исправить и отправить заявку";
    expect(message.text).toContain(joined);
    expect(message.html).toContain(joined);
  });

  it("046 EARS-29: endSentence closes a sentence once — a terminal mark kept, a full stop added otherwise", () => {
    expect(endSentence("Готово.")).toBe("Готово.");
    expect(endSentence("Готово!")).toBe("Готово!");
    expect(endSentence("Готово?")).toBe("Готово?");
    expect(endSentence("Готово…")).toBe("Готово…");
    expect(endSentence("Готово...")).toBe("Готово...");
    expect(endSentence("Готово.  ")).toBe("Готово.");
    expect(endSentence("Готово")).toBe("Готово.");
  });

  it("046 EARS-29, EARS-35: «{дата}» is the last day — the day before the stored instant — in Moscow", () => {
    // Stored 2027-03-04T00:00+03:00 → last day 03.03.2027 (V-12).
    expect(formatRevisionLastDay(new Date("2027-03-03T21:00:00.000Z"))).toBe(
      "03.03.2027",
    );
    // Stored 2027-02-20T00:00+03:00 → last day 19.02.2027 (V-12).
    expect(formatRevisionLastDay(new Date("2027-02-19T21:00:00.000Z"))).toBe(
      "19.02.2027",
    );
  });
});

/**
 * 003 EARS-52 (#2449) — the phone-confirmed security notice: says a phone was
 * added or changed and when, tells the owner what to do if it was not them,
 * and carries no code, link, button or the number itself.
 */
describe("003 EARS-52 phone confirmed notice", () => {
  const at = new Date("2026-10-12T09:05:00Z");
  const message = phoneConfirmedNoticeMessage(at);

  it("EARS-52: states that a phone was added or changed and when (Moscow time)", () => {
    expect(message.subject).toBe(
      "Doctor.School — в аккаунте подтверждён номер телефона",
    );
    expect(message.text).toContain(
      "В вашем аккаунте Doctor.School добавлен или изменён номер телефона: " +
        "12 октября 2026 г. в 12:05 по московскому времени.",
    );
  });

  it("EARS-52: tells the owner to reset the password if it was not them, which ends every session", () => {
    expect(message.text).toContain(
      "Если это были не вы, восстановите пароль на странице входа " +
        "(«Забыли пароль?») — после смены пароля все сеансы входа завершатся.",
    );
  });

  it("EARS-52: carries no code, link, button or phone number", () => {
    for (const part of [message.text, message.html]) {
      expect(part).not.toMatch(/https?:\/\//);
      expect(part).not.toMatch(/\+\d{6,}/);
      expect(part).not.toMatch(/\b\d{6}\b/);
    }
    expect(message.html).not.toMatch(/href=|<a\b|<button\b/i);
  });
});

describe("046 EARS-33: the deadline reminder", () => {
  const CABINET_ENTRY =
    "Чтобы открыть заявку, зайдите на сайт Конгресса orthobio.ru. В разделе " +
    "«Участникам» найдите «Как подать материалы» и нажмите «Войти в кабинет». " +
    "Войти можно по коду из письма, пароль не нужен.";
  // 00:00 Moscow of 16 January 2027 — the intake stays open through 15 January.
  const CLOSES_AT = new Date("2027-01-15T21:00:00.000Z");

  it("EARS-33: the last day is the Moscow day before the exclusive closing instant", () => {
    expect(formatClosingLastDay(CLOSES_AT)).toBe("15 января 2027");
    expect(formatClosingLastDay(new Date("2027-03-01T21:00:00.000Z"))).toBe(
      "1 марта 2027",
    );
  });

  it("EARS-33: the reminder lists every draft and the last day, with no link and the cabinet-entry paragraph", () => {
    const message = congressSubmissionReminderMessage({
      kindGenitivePlural: CONGRESS_SUBMISSION_KIND_GENITIVE_PLURAL.oral,
      titles: ["Ранняя реабилитация", "Эндопротезирование"],
      lastDay: formatClosingLastDay(CLOSES_AT),
    });

    expect(message.subject).toContain("15 января 2027");
    for (const part of [message.text, message.html]) {
      expect(part).toContain("Ранняя реабилитация");
      expect(part).toContain("Эндопротезирование");
      expect(part).toContain("15 января 2027");
    }
    expect(message.text).toContain(CABINET_ENTRY);
    expectNoLinkOnlyTheDomainAsText(message);
  });

  it("EARS-33: an untitled draft is still listed", () => {
    const message = congressSubmissionReminderMessage({
      kindGenitivePlural: CONGRESS_SUBMISSION_KIND_GENITIVE_PLURAL.poster,
      titles: [""],
      lastDay: "15 января 2027",
    });

    expect(message.text).not.toContain("«»");
    expect(message.text).toContain("черновик без названия");
    expectNoLinkOnlyTheDomainAsText(message);
  });
});

/**
 * 007 EARS-20 (#4430) — the reschedule letter. Copy and look: the owner's
 * Stage-A pick on #4412 (variant «Блоком», GO 2026-12-02), vendored in
 * `design-source/email-event-change.dc.html` (the `перенос` branch). Both
 * starts are МСК through the one event-time formatter.
 */
describe("007 EARS-20: the reschedule letter", () => {
  // 28 Aug 2026 19:00 МСК → 11 Sep 2026 19:00 МСК (both Fridays).
  const CONTENT = {
    eventTitle: "PRP при гонартрозе",
    previousStart: {
      ...mskStart("2026-08-28T16:00:00.000Z"),
      venueCity: null,
    },
    start: { ...mskStart("2026-09-11T16:00:00.000Z"), venueCity: null },
    eventUrl: "https://doctor.example.test/events/prp-pri-gonartroze",
  };

  it("007 EARS-20: the start reads date, weekday, time and МСК in Moscow wall-clock", () => {
    expect(formatEventChangeStart(mskStart("2026-08-28T16:00:00.000Z"))).toBe(
      "28 августа 2026, пятница, 19:00 МСК",
    );
    // 23:30 UTC is already the next Moscow day.
    expect(formatEventChangeStart(mskStart("2026-09-10T23:30:00.000Z"))).toBe(
      "11 сентября 2026, пятница, 02:30 МСК",
    );
  });

  it("007 EARS-20: the subject, preheader and the whole text part follow the approved copy", () => {
    const message = eventRescheduledMessage(CONTENT);
    expect(message.subject).toBe(
      "Doctor.School — «PRP при гонартрозе» переносится на 11 сентября 2026",
    );
    expect(message.html).toContain(
      "Новая дата: 11 сентября 2026, пятница, 19:00 МСК. Ваша запись сохранена.",
    );
    expect(message.text).toBe(
      [
        "Здравствуйте!",
        "",
        "Событие «PRP при гонартрозе», на которое вы записаны, переносится.",
        "",
        "Было: 28 августа 2026, пятница, 19:00 МСК",
        "Стало: 11 сентября 2026, пятница, 19:00 МСК",
        "",
        "Ваша запись сохранена — записываться заново не нужно.",
        "Если новая дата вам не подходит, отменить запись можно на странице события.",
        "",
        "Открыть страницу события: https://doctor.example.test/events/prp-pri-gonartroze",
        "",
        "Команда Doctor.School",
        "Вы получили это письмо, потому что записались на это событие.",
      ].join("\n"),
    );
  });

  it("007 EARS-20: the HTML carries the block, the event-page link and no «Новая дата —» paragraph", () => {
    const { html } = eventRescheduledMessage(CONTENT);
    expect(html).toMatch(/>Было<\/td>[\s\S]*28 августа 2026, пятница, 19:00 МСК/);
    expect(html).toContain("<strong>11 сентября 2026, пятница, 19:00 МСК</strong>");
    expect(html).toContain(
      '<a href="https://doctor.example.test/events/prp-pri-gonartroze" style="color:#2d84f2;">Открыть страницу события</a>',
    );
    expect(html).not.toContain("Новая дата —");
    expect(html).not.toContain("Было назначено");
  });
});

/**
 * 007 EARS-21 (#4431) — the cancellation letter. Copy and look: the owner's
 * Stage-A pick on #4412, vendored in `design-source/email-event-change.dc.html`
 * (the `отмена` branch). The start that will not take place is МСК through the
 * one event-time formatter; the public text, when given, follows under its own
 * line; the internal category never reaches the letter (it is not an input).
 */
describe("007 EARS-21: the cancellation letter", () => {
  const CONTENT = {
    eventTitle: "PRP при гонартрозе",
    start: mskStart("2026-08-28T16:00:00.000Z"),
    publicText: null as string | null,
    eventUrl: "https://doctor.example.test/events/prp-pri-gonartroze",
  };

  it("007 EARS-21: without a public text, the subject, preheader and the whole text part follow the approved copy", () => {
    const message = eventCancelledMessage(CONTENT);
    expect(message.subject).toBe(
      "Doctor.School — событие «PRP при гонартрозе» отменено",
    );
    expect(message.html).toContain(
      "28 августа 2026, пятница, 19:00 МСК — событие не состоится.",
    );
    expect(message.text).toBe(
      [
        "Здравствуйте!",
        "",
        "Событие «PRP при гонартрозе», на которое вы записаны, отменено: 28 августа 2026, пятница, 19:00 МСК оно не состоится.",
        "",
        "Если событие проведут в другой день, ссылка на него появится на странице события.",
        "",
        "Открыть страницу события: https://doctor.example.test/events/prp-pri-gonartroze",
        "",
        "Команда Doctor.School",
        "Вы получили это письмо, потому что записались на это событие.",
      ].join("\n"),
    );
  });

  it("007 EARS-21: a public text follows «Сообщение организаторов:» one paragraph per blank-line block, set apart by a blank line in the text part, escaped in the HTML", () => {
    const message = eventCancelledMessage({
      ...CONTENT,
      publicText: "Лектор заболел.\n\nЭфир проведём <позже> & сообщим.",
    });
    expect(message.text).toBe(
      [
        "Здравствуйте!",
        "",
        "Событие «PRP при гонартрозе», на которое вы записаны, отменено: 28 августа 2026, пятница, 19:00 МСК оно не состоится.",
        "",
        "Сообщение организаторов:",
        "Лектор заболел.",
        "Эфир проведём <позже> & сообщим.",
        "",
        "Если событие проведут в другой день, ссылка на него появится на странице события.",
        "",
        "Открыть страницу события: https://doctor.example.test/events/prp-pri-gonartroze",
        "",
        "Команда Doctor.School",
        "Вы получили это письмо, потому что записались на это событие.",
      ].join("\n"),
    );
    expect(message.html).toContain(">Сообщение организаторов:</td>");
    expect(message.html).toContain(
      "Эфир проведём &lt;позже&gt; &amp; сообщим.",
    );
    expect(message.html).not.toContain("<позже>");
  });

  it("007 EARS-21: the HTML carries the cancelled page link and no «было → стало» block", () => {
    const { html } = eventCancelledMessage(CONTENT);
    expect(html).toContain(
      '<a href="https://doctor.example.test/events/prp-pri-gonartroze" style="color:#2d84f2;">Открыть страницу события</a>',
    );
    expect(html).not.toMatch(/>Было<\/td>/);
    expect(html).not.toContain("Стало");
  });
});

describe("the letters about an in-person event (007 EARS-20, EARS-21, EARS-28)", () => {
  const moscowTen = {
    startsAt: new Date("2027-04-23T07:00:00.000Z"),
    participationFormat: "offline" as const,
    venueTimeZone: "Europe/Moscow",
  };

  const moved = (from: string | null, to: string | null) =>
    eventRescheduledMessage({
      eventTitle: "Шов мениска",
      previousStart: { ...moscowTen, venueCity: from },
      start: { ...VLADIVOSTOK_TEN, venueCity: to },
      eventUrl: "https://academy.example/webinars/shov",
    });

  it("007 EARS-28: the same hours in another city read with two labels and two cities, and the opening says that the city changed", () => {
    const message = moved("Казань", "Владивосток");
    expect(message.text).toContain(
      "Событие «Шов мениска», на которое вы записаны, переносится: меняются время и город проведения.\n",
    );
    expect(message.text).toContain(
      "Было: 23 апреля 2027, пятница, 10:00 МСК, Казань\n" +
        "Стало: 23 апреля 2027, пятница, 10:00 МСК+7, Владивосток\n",
    );
    expect(message.html).toContain(
      "<strong>23 апреля 2027, пятница, 10:00 МСК+7, Владивосток</strong>",
    );
    expect(message.subject).toContain("переносится на 23 апреля 2027");
  });

  it("007 EARS-20: a letter about the same city names no city", () => {
    const { text } = moved("Казань", "Казань");
    expect(text).not.toContain("Казань");
    expect(text).toContain("на которое вы записаны, переносится.\n");
  });

  it("007 EARS-28: a city the event no longer has is named on its own line and is not called a change", () => {
    const { text } = moved("Владивосток", null);
    expect(text).toContain("10:00 МСК, Владивосток\n");
    expect(text).toContain("10:00 МСК+7\n");
    expect(text).toContain("на которое вы записаны, переносится.\n");
  });

  it("007 EARS-28: a city stored for the first time is named on its own line and is not called a change", () => {
    const { text } = moved(null, "Владивосток");
    expect(text).toContain("Было: 23 апреля 2027, пятница, 10:00 МСК\n");
    expect(text).toContain("10:00 МСК+7, Владивосток\n");
    expect(text).toContain("на которое вы записаны, переносится.\n");
  });

  it("007 EARS-21: the cancellation letter names the start in the time of the city", () => {
    const message = eventCancelledMessage({
      eventTitle: "Шов мениска",
      start: VLADIVOSTOK_TEN,
      publicText: null,
      eventUrl: "https://academy.example/webinars/shov",
    });
    expect(message.text).toContain("23 апреля 2027, пятница, 10:00 МСК+7");
  });

  it("007 EARS-20: a letter about an online or hybrid event stays in МСК", () => {
    for (const participationFormat of ["online", "hybrid"] as const) {
      expect(
        formatEventChangeStart({ ...VLADIVOSTOK_TEN, participationFormat }),
      ).toBe("23 апреля 2027, пятница, 03:00 МСК");
    }
  });
});
