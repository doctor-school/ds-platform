import type { RecordingKind } from "@ds/schemas";

/**
 * The event page's copy (020 EARS-18, wave-3 gate §4.3 D7). The package renders
 * no `next-intl` catalogue and a route mount may not read one, so every fixed
 * sentence of the page lives here once. These are the Academy's `webinar` and
 * `room.accessGuidance` sentences, moved verbatim from
 * `apps/portal/messages/ru.json` in wave-3 PR 3.1 (#2072). The one word a host
 * varies — the breadcrumb — is host config (`copy.breadcrumb`), not copy.
 */
export const EVENT_PAGE_COPY = {
  cta: {
    registerError: "Не удалось записаться. Попробуйте ещё раз.",
  },
  /** The hero's lifecycle word per 004 state. */
  state: {
    published: "Скоро",
    live: "В эфире",
    ended: "Эфир завершён",
    hidden: "Скрыто",
    // 004 EARS-20 (#4434) — the canvas «отменено» phase hero badge.
    cancelled: "Отменено",
  },
  recordingBadge: {
    available: "Запись доступна",
    preparing: "Запись готовится",
  },
  recordingKind: {
    edited: "Монтаж",
    raw: "Оригинал",
    duration: (duration: number) => `${duration} мин`,
  } satisfies Record<RecordingKind, string> & {
    duration: (duration: number) => string;
  },
  recordingSpoiler: {
    summary: "Смотреть оригинал трансляции",
    hint: "без монтажа, с паузами и вопросами между блоками",
  },
  plaque: {
    timeLabel: "Запись",
    timeValue: (date: string) => `до ${date}`,
    title: "Запись готовится",
    bodyDated: (date: string) =>
      `Монтируем запись — опубликуем на этой странице до ${date}.`,
    bodyUndated:
      "Монтируем запись — она появится на этой странице, как только будет готова.",
  },
  playerGate: {
    eyebrow: (duration: number) => `Запись эфира · ${duration} мин`,
    title: "Войдите, чтобы посмотреть запись",
    /** Owner 2026-10-16 H3 (gate row 44) — one neutral line on both hosts. */
    body: "Вход — по почте, две минуты.",
    cta: "Войти и смотреть ↗",
    noAccount: "Нет аккаунта?",
    signUp: "Создать",
  },
  playerUnavailable: {
    title: "Запись временно недоступна",
    body: "Плеер не загрузился. Проверьте соединение и попробуйте ещё раз.",
    retry: "Попробовать ещё раз",
  },
  page: {
    about: "О чём событие",
    program: "Программа",
    programDownload: "Скачать программу (PDF)",
  },
  /** The «Партнёры» block (020 EARS-17). */
  partners: {
    heading: (count: number) => (count === 1 ? "Партнёр" : "Партнёры"),
    mark: "Партнёрский материал",
  },
  /**
   * The segment's failed read — canvas `pageState: ошибка` (gate row 28). One
   * body true for every read failure (timeout, 5xx, network), the same sentence
   * as the feed's and listing's error body.
   */
  error: {
    title: "Не получилось загрузить событие",
    body: "Сервер не ответил. Проверьте соединение и попробуйте снова.",
    retry: "Повторить",
  },
  /** The segment's loading skeleton, announced to assistive tech only (row 29). */
  loading: "Загружаем событие",
  /**
   * 020 EARS-30 (#4436) — the cancelled page's notice, verbatim from the
   * owner-approved `event-page.dc.html` «отменено» phase (#4412 Stage A). Its
   * times — the struck start, the sentence and the replacement start — are the
   * page's time island (004 EARS-12), so the sentence is split around it. The
   * plate's sub-line is long on desktop and short on mobile (canvas
   * `regTimeSub` / `regTimeSubM`).
   */
  cancelled: {
    stateLabel: "Отменено",
    scheduled: { desktop: "было назначено", mobile: "было", on: "на" },
    title: "Событие отменено",
    body: {
      before: "Оно не состоится",
      after: ". Всем, кто записался, мы отправили письмо.",
    },
    bodyStart: (date: string, time: string, zone: string) =>
      `${date} в ${time} ${zone}`,
    publicTextLabel: "Сообщение организаторов",
    replacementEyebrow: "Перенесено",
    replacementStart: (
      date: string,
      weekday: string,
      time: string,
      zone: string,
    ) => `${date}, ${weekday}, ${time} ${zone}`,
  },
  /** The room access-branch guidance shown above the page on `?from=room`. */
  accessGuidance: {
    title: "Чтобы войти в эфир, сначала зарегистрируйтесь",
    body: "Комната трансляции открыта только для зарегистрированных участников. Нажмите «Участвовать» — и вы сразу вернётесь в эфир.",
  },
} as const;
