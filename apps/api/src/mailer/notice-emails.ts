import {
  MOSCOW_TIME_ZONE,
  formatEventTime,
  lastDayOfClosingInstant,
  revisionLastDay,
} from "@ds/schemas";

import { composeEmail, type EmailMessage } from "./email-layout.js";

/** 011 EARS-7: preserve recovery/reporting without secrets, counts or lock time. */
export function adminLockoutMessage(): EmailMessage {
  return composeEmail({
    subject:
      "Doctor.School — вход в панель администрирования временно заблокирован",
    preheader: "Вход в панель администрирования временно заблокирован",
    intro:
      "Мы временно заблокировали вход в панель администрирования Doctor.School " +
      "для вашей учётной записи: одноразовый код вводился неверно слишком " +
      "много раз подряд.",
    paragraphs: [
      "Пароль и данные учётной записи не изменились. Попробуйте войти позже.",
      "Если приложение-аутентификатор недоступно, обратитесь к техническому " +
        "руководителю — он снимет старый фактор, и вы подключите приложение заново.",
    ],
    footer: [
      "Если это были не вы, сообщите об этом техническому руководителю.",
      "Команда Doctor.School",
    ],
  });
}

/** 003 EARS-52: «12 октября 2026 г. в 12:05» — the confirmation instant, Moscow time. */
function formatNoticeInstant(at: Date): string {
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone: MOSCOW_TIME_ZONE,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("ru-RU", {
    timeZone: MOSCOW_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
  return `${date} в ${time}`;
}

/**
 * 003 EARS-52: the security notice of a confirmed phone add or change — when,
 * and the way out if it was not the owner; no code, link, button or number.
 */
export function phoneConfirmedNoticeMessage(at: Date): EmailMessage {
  return composeEmail({
    subject: "Doctor.School — в аккаунте подтверждён номер телефона",
    preheader: "В аккаунте добавлен или изменён номер телефона",
    intro:
      "В вашем аккаунте Doctor.School добавлен или изменён номер телефона: " +
      `${formatNoticeInstant(at)} по московскому времени.`,
    paragraphs: [
      "Номер подтверждён кодом из SMS. Теперь по нему можно входить по коду " +
        "из SMS.",
    ],
    footer: [
      "Если это были не вы, восстановите пароль на странице входа " +
        "(«Забыли пароль?») — после смены пароля все сеансы входа завершатся.",
      "Команда Doctor.School",
    ],
  });
}

/**
 * 046 «Letters» (owner 2026-10-06, #2634) — the congress letters carry no link,
 * button or URL. The way into the cabinet is told in text: the congress site's
 * «Войти в кабинет» button, its own domain written as plain text.
 */
const CONGRESS_AUTHOR_CABINET_ENTRY =
  "Чтобы открыть заявку, зайдите на сайт Конгресса orthobio.ru. В разделе " +
  "«Участникам» найдите «Как подать материалы» и нажмите «Войти в кабинет». " +
  "Войти можно по коду из письма, пароль не нужен.";

/** 046 EARS-15 amended — the 044 confirmation's line about the cabinet. */
const CONGRESS_CONFIRMATION_CABINET_ENTRY =
  "Подать материалы — устные и постерные доклады, тезисы — можно в личном " +
  "кабинете. Как войти: на сайте Конгресса orthobio.ru в разделе " +
  "«Участникам» найдите «Как подать материалы» и нажмите «Войти в кабинет».";

/**
 * 044 EARS-13 — what the congress confirmation email is rendered from: the
 * event, and nothing about the participant's account.
 *
 * One copy for every participant (production amendment 2026-09-24, #2369): the
 * letter carries no account-dependent branch and no link at all (046 EARS-15).
 */
export interface CongressConfirmationContent {
  /** The event's own title, as `events.title` holds it. */
  eventTitle: string;
  /** Already rendered for a human — see {@link formatCongressEventDate}. */
  eventDate: string;
  /** The registered event's own venue, `events.venue` (044 EARS-13, amendment 2026-10-19). */
  eventVenue: string;
}

/**
 * 044 EARS-13 — «{дата}» as the participant reads it: Moscow wall-clock.
 *
 * `events.starts_at` is a `timestamptz`, i.e. an instant; the mail must name the
 * moment the congress actually begins for the people attending it, and the
 * congress, the organiser and the audience are all in Moscow. Rendering the
 * instant in the server's local zone would silently shift a date the owner
 * approved whenever the API runs anywhere but `Europe/Moscow`, so the zone is
 * pinned to Moscow through the one event-time formatter.
 */
export function formatCongressEventDate(startsAt: Date): string {
  // Emails keep МСК (004 EARS-12 as amended): the one event-time formatter,
  // pinned to Moscow — «12 марта 2027 г. в 10:00».
  const { dateWithYear, time } = formatEventTime({
    startsAt,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return `${dateWithYear} в ${time}`;
}

/**
 * 044 EARS-13 — the congress confirmation email, rendered through the same
 * shared layout every other transactional mail uses.
 *
 * Carries no code, no token and no personal data beyond the event the reader
 * just signed up for: it belongs to the product-notice class of the
 * {@link import("./mailer.types.js").Mailer} port, not the credential class.
 * It has no action: the letter confirms the registration, says nothing about a
 * Doctor.School account (#2369), and carries no link, button or URL — one line
 * tells in text where the cabinet entry is on the congress site (046 EARS-15
 * amended, #2634) — the same letter for the site form and the desk.
 */
export function congressConfirmationMessage(
  content: CongressConfirmationContent,
): EmailMessage {
  const headline = `Вы зарегистрированы на ${content.eventTitle}`;
  return composeEmail({
    subject: `Doctor.School — вы зарегистрированы на ${content.eventTitle}`,
    preheader: headline,
    intro: `${headline}: ${content.eventDate}, ${content.eventVenue}.`,
    paragraphs: [CONGRESS_CONFIRMATION_CABINET_ENTRY],
    footer: [
      "Если это были не вы, просто проигнорируйте это письмо.",
      "Команда Doctor.School",
    ],
  });
}

/** 046 EARS-14 — what the submission receipt is rendered from. */
export interface CongressSubmissionReceiptContent {
  /** «{тема}» — the submission's title. */
  title: string;
  /** «{вид}» — the kind's name as the section shows it. */
  kindLabel: string;
  /** «{мероприятие}» — `events.title`, as the 044 confirmation names it. */
  eventTitle: string;
}

/**
 * 046 EARS-14 — the receipt the author gets once a submission is `submitted`
 * (copy approved at Stage A, 2026-09-30). A product notice: it names the
 * submission and the event and tells in text where the cabinet entry is, with
 * no link (046 «Letters», #2634), nothing else. The kind
 * is named in running text, so its section label is lower-cased
 * («устный доклад»).
 */
export function congressSubmissionReceiptMessage(
  content: CongressSubmissionReceiptContent,
): EmailMessage {
  const kind = content.kindLabel.toLocaleLowerCase("ru-RU");
  return composeEmail({
    subject: "Doctor.School — заявка получена",
    preheader: "Заявка получена",
    intro:
      `Ваша заявка «${content.title}» (${kind}) получена и передана ` +
      `программному комитету ${content.eventTitle}. Статус можно посмотреть ` +
      "в кабинете.",
    paragraphs: [CONGRESS_AUTHOR_CABINET_ENTRY],
    footer: ["Команда Doctor.School"],
  });
}

/**
 * 046 EARS-29, EARS-35 — what a committee decision or a deadline extension
 * letter is rendered from. `lastDay` is already rendered for a human — see
 * {@link formatRevisionLastDay}.
 */
export type CongressSubmissionDecisionContent = {
  /** «{тема}» — the submission's title. */
  title: string;
  /** «{вид}» — the kind's name as the section shows it. */
  kindLabel: string;
} & (
  | { letter: "accepted" }
  | { letter: "rejected"; comment: string }
  | { letter: "needs_revision"; comment: string; lastDay: string }
  | { letter: "revision_extended"; lastDay: string }
);

/**
 * 046 EARS-29, EARS-35 — «{дата}» of «до {дата}, 23:59 МСК»: the last day a
 * stored revision deadline keeps open (the day before the stored instant), as
 * a Moscow calendar date `ДД.ММ.ГГГГ` (046 V-12: «до 03.03.2027, 23:59 МСК»).
 */
export function formatRevisionLastDay(revisionDueAt: Date): string {
  const [year, month, day] = revisionLastDay(revisionDueAt).split("-");
  return `${day}.${month}.${year}`;
}

const GENITIVE_MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
] as const;

/**
 * 046 EARS-33 — «{дата}» of the deadline reminder: the last day a stored
 * closing instant keeps open (the instant itself is exclusive), as the Moscow
 * calendar date «15 января 2027».
 */
export function formatClosingLastDay(closesAt: Date): string {
  const [year, month, day] = lastDayOfClosingInstant(closesAt).split("-");
  return `${Number(day)} ${GENITIVE_MONTHS[Number(month) - 1]} ${year}`;
}

/** 046 EARS-33 — what the deadline reminder is rendered from. */
export interface CongressSubmissionReminderContent {
  /** «{вида}» — the kind in the genitive plural («устных докладов»). */
  kindGenitivePlural: string;
  /** The titles of the author's drafts of that kind; an empty one is untitled. */
  titles: readonly string[];
  /** «{дата}» — already rendered, see {@link formatClosingLastDay}. */
  lastDay: string;
}

/**
 * 046 EARS-33 — the deadline reminder: one letter per account listing its
 * unsent drafts of a kind whose intake closes within 72 hours, and the last
 * day. A product notice with no link, button or URL; like every author letter
 * it ends with the cabinet-entry paragraph (EARS-14 amended). An untitled
 * draft is named «черновик без названия».
 */
export function congressSubmissionReminderMessage(
  content: CongressSubmissionReminderContent,
): EmailMessage {
  const list = content.titles
    .map((title) =>
      title.trim() === "" ? "черновик без названия" : `«${title.trim()}»`,
    )
    .join(", ");
  const single = content.titles.length === 1;
  const intro = single
    ? `У вас есть неотправленный черновик: ${list}. Отправить его можно до ` +
      `${content.lastDay} включительно.`
    : `У вас есть неотправленные черновики: ${list}. Отправить их можно до ` +
      `${content.lastDay} включительно.`;
  const subject =
    `Doctor.School — приём ${content.kindGenitivePlural} заканчивается ` +
    content.lastDay;
  return composeEmail({
    subject,
    preheader: `Приём ${content.kindGenitivePlural} заканчивается ${content.lastDay}`,
    intro,
    paragraphs: [CONGRESS_AUTHOR_CABINET_ENTRY],
    footer: ["Команда Doctor.School"],
  });
}

/**
 * 046 EARS-29 — closes a sentence written by someone else (the committee
 * comment) exactly once: a text already ending in `.` `!` `?` `…` (or `...`)
 * keeps its own mark, any other gets a full stop. Trailing whitespace is
 * dropped so the mark sits right after the last word (owner 2026-10-08, #2734:
 * no «иллюстрация.. Исправить»).
 */
export function endSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * 046 EARS-29, EARS-35 — the author's letter after a committee decision
 * (`accepted`, `rejected`, `needs_revision`) or the platform administrator's
 * revision-deadline extension. Copy approved at Stage A (L-2, 2026-10-08,
 * #2437), verbatim. A product notice with no link, button or URL: like the
 * receipt it ends with the cabinet-entry paragraph (046 «Letters», #2634). The
 * committee comment is carried verbatim; the layout escapes it as text.
 */
export function congressSubmissionDecisionMessage(
  content: CongressSubmissionDecisionContent,
): EmailMessage {
  const kind = content.kindLabel.toLocaleLowerCase("ru-RU");
  const named = `«${content.title}» (${kind})`;
  const until = (lastDay: string) =>
    `Исправить и отправить заявку можно в кабинете до ${lastDay}, 23:59 МСК.`;
  let subject: string;
  let preheader: string;
  let intro: string;
  switch (content.letter) {
    case "accepted":
      subject = "Doctor.School — заявка принята";
      preheader = "Заявка принята";
      intro = `Программный комитет принял вашу заявку ${named}.`;
      break;
    case "rejected":
      subject = "Doctor.School — заявка отклонена";
      preheader = "Заявка отклонена";
      intro =
        `Программный комитет отклонил заявку ${named}. ` +
        `Комментарий комитета: ${content.comment}`;
      break;
    case "needs_revision":
      subject = "Doctor.School — заявку нужно доработать";
      preheader = "Заявку нужно доработать";
      intro =
        `Программный комитет просит доработать заявку ${named}: ` +
        `${endSentence(content.comment)} ${until(content.lastDay)}`;
      break;
    case "revision_extended":
      subject = "Doctor.School — срок доработки продлён";
      preheader = "Срок доработки продлён";
      intro =
        `Срок доработки заявки ${named} продлён. ` + until(content.lastDay);
      break;
  }
  return composeEmail({
    subject,
    preheader,
    intro,
    paragraphs: [CONGRESS_AUTHOR_CABINET_ENTRY],
    footer: ["Команда Doctor.School"],
  });
}

/** 023 EARS-7 — what the school-opened notice is rendered from. */
export interface SchoolOpenedContent {
  /** `learning_schools.title`. */
  schoolTitle: string;
  /** The course whose publication opened the school. */
  courseTitle: string;
  /** The school screen on the doctor storefront. */
  schoolUrl: string;
}

/**
 * 023 EARS-7 — the one letter a doctor with an active interest in a «скоро»
 * school gets when its first course is published. A product notice: the
 * school, the course that opened it, one action to the school screen and why
 * the doctor gets it. Copy and look are variant B, the owner's Stage A pick
 * in 023 slice 3 (PR #4225, 023-design §6).
 */
export function schoolOpenedMessage(
  content: SchoolOpenedContent,
): EmailMessage {
  return composeEmail({
    subject: `Doctor.School — «${content.schoolTitle}» открылась`,
    preheader: "Школа открылась — первый курс уже доступен",
    intro:
      `«${content.schoolTitle}» открылась: вышел первый курс — ` +
      `«${content.courseTitle}».`,
    paragraphs: [
      "Вы просили сообщить, когда школа откроется. Это единственное такое " +
        "письмо — больше писем об открытии этой школы не будет.",
    ],
    action: { label: "Открыть школу", url: content.schoolUrl },
    footer: ["Команда Doctor.School"],
  });
}

/**
 * 033 EARS-12 — the «Заявка получена» receipt (copy: the owner's Stage-A pick
 * on #4029, 2026-11-26). It takes nothing but the Academy projects link: the
 * builder never sees the application, so no topic or other application content
 * can reach the letter (033-design decision 19).
 */
export function applicationReceiptMessage(projectsUrl: string): EmailMessage {
  return composeEmail({
    subject: "Академия Doctor.School — заявка получена",
    preheader: "Заявка получена",
    intro:
      "Ваша заявка получена. Администратор Академии рассмотрит её и свяжется с вами.",
    paragraphs: ["Пока заявка на рассмотрении, посмотрите проекты Академии."],
    action: { label: "Проекты Академии", url: projectsUrl },
    footer: ["Команда Академии Doctor.School"],
  });
}

/** 033 EARS-11 — what the team notification is rendered from, and only that. */
export interface ApplicationTeamNoticeContent {
  /** The kind's admin label («Автор», «Партнёрство»). */
  kindLabel: string;
  /** `applications.submitted_at`; rendered in Moscow wall-clock. */
  submittedAt: Date;
  /** The application's admin detail. */
  adminUrl: string;
}

/**
 * 033 EARS-11 — the internal team notification (the lead's call, no Stage A):
 * the kind, the submission time in Moscow and the admin detail link. No topic,
 * name, company or contact — the builder is never handed the application, so
 * the queue email stays inside the RF-processor scope of ADR-0011 §2 channel 7
 * (033-design decisions 8, 19).
 */
export function applicationTeamNoticeMessage(
  content: ApplicationTeamNoticeContent,
): EmailMessage {
  const { dateWithYear, time } = formatEventTime({
    startsAt: content.submittedAt,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return composeEmail({
    subject: `Академия Doctor.School — новая заявка: ${content.kindLabel}`,
    preheader: `Новая заявка: ${content.kindLabel}`,
    intro: "В Академию поступила новая заявка.",
    paragraphs: [
      `Вид заявки: ${content.kindLabel}`,
      `Получена: ${dateWithYear} в ${time} МСК`,
    ],
    action: { label: "Открыть заявку", url: content.adminUrl },
    footer: ["Doctor.School"],
  });
}

/**
 * 007 EARS-20 — one start as the reschedule letter names it: «28 августа,
 * пятница, 19:00 МСК». Emails keep МСК (004 EARS-12 as amended): the one
 * event-time formatter, pinned to Moscow, with its explicit zone label.
 */
export function formatEventChangeStart(startsAt: Date): string {
  const { date, weekday, time, zoneLabel } = formatEventTime({
    startsAt,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return `${date}, ${weekday}, ${time} ${zoneLabel}`;
}

/**
 * 007 EARS-21 — what the cancellation letter is rendered from, and only that:
 * the internal reason category is not an input, so it can never reach it.
 */
export interface EventCancelledContent {
  /** `events.title`. */
  eventTitle: string;
  /** The start that will not take place. */
  startsAt: Date;
  /** The operator's public text (EARS-17), or `null` when none was given. */
  publicText: string | null;
  /** The cancelled event page on the event's storefront (by audience). */
  eventUrl: string;
}

/**
 * 007 EARS-21 — the letter every active registrant of a `published` event gets
 * when it is cancelled. A product notice: the event and the start that will
 * not take place, the operator's public text when given (one paragraph per
 * blank-line block under «Сообщение организаторов:»), that a re-run is linked
 * from the page, one action to the cancelled page and why the reader gets it.
 * Copy and look: the owner's Stage-A pick on #4412, vendored in
 * `design-source/email-event-change.dc.html` (its `отмена` branch).
 */
export function eventCancelledMessage(
  content: EventCancelledContent,
): EmailMessage {
  const was = formatEventChangeStart(content.startsAt);
  const organisers = content.publicText
    ? ["Сообщение организаторов:", ...content.publicText.split("\n\n")]
    : [];
  return composeEmail({
    subject: `Doctor.School — событие «${content.eventTitle}» отменено`,
    preheader: `${was} — событие не состоится.`,
    intro: `Событие «${content.eventTitle}», на которое вы записаны, отменено: ${was} оно не состоится.`,
    preface: organisers,
    paragraphs: [
      "Если событие проведут в другой день, ссылка на него появится на странице события.",
    ],
    action: { label: "Открыть страницу события", url: content.eventUrl },
    footer: [
      "Команда Doctor.School",
      "Вы получили это письмо, потому что записались на это событие.",
    ],
  });
}

/** 007 EARS-20 — what the reschedule letter is rendered from, and only that. */
export interface EventRescheduledContent {
  /** `events.title`. */
  eventTitle: string;
  /** The start the event had before the committed reschedule. */
  previousStartsAt: Date;
  /** The committed new start. */
  startsAt: Date;
  /** The event page on the event's storefront (by audience). */
  eventUrl: string;
}

/**
 * 007 EARS-20 — the letter every active registrant of a `published` event gets
 * when its start is moved in place. A product notice: the event, the previous
 * and the new start as a «было → стало» block, that the registration stands,
 * one action to the event page and why the reader gets it. Copy and look: the
 * owner's Stage-A pick on #4412 (variant «Блоком», GO 2026-12-02), vendored in
 * `design-source/email-event-change.dc.html` (its `перенос` branch).
 */
export function eventRescheduledMessage(
  content: EventRescheduledContent,
): EmailMessage {
  const was = formatEventChangeStart(content.previousStartsAt);
  const now = formatEventChangeStart(content.startsAt);
  const { date } = formatEventTime({
    startsAt: content.startsAt,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return composeEmail({
    subject: `Doctor.School — «${content.eventTitle}» переносится на ${date}`,
    preheader: `Новая дата: ${now}. Ваша запись сохранена.`,
    intro: `Событие «${content.eventTitle}», на которое вы записаны, переносится.`,
    change: { was, now },
    paragraphs: [
      "Ваша запись сохранена — записываться заново не нужно.",
      "Если новая дата вам не подходит, отменить запись можно на странице события.",
    ],
    action: { label: "Открыть страницу события", url: content.eventUrl },
    footer: [
      "Команда Doctor.School",
      "Вы получили это письмо, потому что записались на это событие.",
    ],
  });
}
