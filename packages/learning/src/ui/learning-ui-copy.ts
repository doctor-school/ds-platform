import type {
  LearningCoursePath,
  LearningElementType,
  LearningLockReason,
  LearningPathStep,
  LearningSettingKey,
  LearningStatusReason,
} from "@ds/schemas";

import { LEARNING_COPY_RU, splitRulesSummary } from "../copy/learning-copy-ru";
import { reviewAuthorLine } from "../copy/review-author";

// 024 EARS-14…18, EARS-26 — the RU copy of the doctor's course path and step
// screens. Every count, duration, date and threshold is built from the read;
// no text names money, who pays or «проект».

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «12 минут», «1 академический час» (45 minutes each). */
export function durationText(min: number): string {
  if (min > 0 && min % 45 === 0) {
    const h = min / 45;
    return `${h} ${plural(h, "академический час", "академических часа", "академических часов")}`;
  }
  return `${min} ${plural(min, "минута", "минуты", "минут")}`;
}

/** «в трёх модулях»: the prepositional count, in words up to ten. */
const PREPOSITIONAL = ["", "одном", "двух", "трёх", "четырёх", "пяти", "шести", "семи", "восьми", "девяти", "десяти"];
function modulesIn(n: number): string {
  const word = PREPOSITIONAL[n] ?? String(n);
  return `${word} ${n % 10 === 1 && n % 100 !== 11 ? "модуле" : "модулях"}`;
}

export const stepCountText = (n: number): string =>
  `${n} ${plural(n, "шаг", "шага", "шагов")}`;
export const lessonCountText = (n: number): string =>
  `${n} ${plural(n, "урок", "урока", "уроков")}`;
/** 023 EARS-5, EARS-11 — «36 академических часов», from the course row. */
export const academicHoursText = (n: number): string =>
  `${n} ${plural(n, "академический час", "академических часа", "академических часов")}`;
export const courseCountText = (n: number): string =>
  `${n} ${plural(n, "курс", "курса", "курсов")}`;

const DATE = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  timeZone: "Europe/Moscow",
});
const DAY = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "long",
  timeZone: "Europe/Moscow",
});
const DATE_TIME = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Moscow",
});

export const STEP_TYPE_LABEL: Record<LearningElementType, string> = {
  video: "Микролекция",
  download: "Материал для скачивания",
  test: "Тест",
  "interactive-series": "Серия",
  microlearning: "Микрообучение",
  "clinical-case": "Клинический случай",
};

/** EARS-18 — the label of a step's type; a lesson's entry test is «Входной тест» (`doctor-lesson.dc.html` `ENTRY.type`). */
export function stepTypeLabel(step: Pick<LearningPathStep, "type" | "test">): string {
  return step.test?.kind === "entry" ? "Входной тест" : STEP_TYPE_LABEL[step.type];
}

/** EARS-18 — what the entry-test result names as the next step: «к шагу 2 — микролекция», «начиная с микролекции». */
const NEXT_STEP_WORD: Record<LearningElementType, { to: string; from: string }> = {
  video: { to: "микролекция", from: "микролекции" },
  download: { to: "материал", from: "материала" },
  test: { to: "тест", from: "теста" },
  "interactive-series": { to: "серия", from: "серии" },
  microlearning: { to: "микрообучение", from: "микрообучения" },
  "clinical-case": { to: "клинический случай", from: "клинического случая" },
};

/** «Шаги 2–7» / «Шаг 2» — the steps the entry test holds, by their numbers. */
function heldSteps(from: number, to: number): string {
  return from === to ? `Шаг ${from} откроется` : `Шаги ${from}–${to} откроются`;
}

/** «около 10 минут» — the genitive after «около». */
const aboutMinutes = (min: number): string =>
  `около ${min} ${plural(min, "минуты", "минут", "минут")}`;

const minutesText = (min: number): string =>
  `${min} ${plural(min, "минута", "минуты", "минут")}`;

/**
 * 024 EARS-8 / EARS-18 — the entry test's copy, verbatim from
 * `design-source/doctor-lesson.dc.html` (`entryLockNote`, `entryLockedView`,
 * `entryIntro`, `entryResult`); the canvas sample values are the read's.
 */
export const ENTRY_TEST_COPY = {
  lockNote: (from: number, to: number) =>
    `${heldSteps(from, to)} после входного теста — при любом результате.`,
  lockedTitle: "Шаг откроется после входного теста",
  /** The footer rule of a held step (`sv.rule`). */
  lockedRule: "Откроется после входного теста",
  lockedBody: (no: number, questions: number, min: number) =>
    `Входной тест — ${no === 1 ? "первый шаг" : `шаг ${no}`} урока: ${testMetaParts(questions, 0)[0]}, ${aboutMinutes(min)}. Когда вы отправите ответы, откроются остальные шаги урока — при любом результате.`,
  toEntry: "К входному тесту",
  lead: "Тест покажет, что вы уже знаете по теме урока, до его начала. Когда вы отправите ответы, откроются остальные шаги урока — при любом результате.",
  questions: "Вопросов",
  threshold: "Порог",
  time: "Время",
  thresholdValue: (pct: number) => `${pct}\u00a0%`,
  timeValue: (min: number) => `~${min}\u00a0мин`,
  countsTitle: "Входной тест входит в зачёт урока",
  countsBody: (threshold: number, attempts: number | null, pauseMin: number) =>
    [
      `Чтобы урок засчитался, сдайте его не ниже ${threshold}\u00a0%.`,
      attempts === null
        ? pauseMin > 0
          ? `Между попытками — ${minutesText(pauseMin)}.`
          : ""
        : pauseMin > 0
          ? `Попыток — ${attempts}, между попытками — ${minutesText(pauseMin)}.`
          : `Попыток — ${attempts}.`,
    ]
      .filter(Boolean)
      .join(" "),
  notCounts:
    "Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.",
  start: "Начать входной тест",
  passedBadge: "Входной тест сдан",
  scoreLine: (score: number, threshold: number) =>
    `Входной тест: ${score}\u00a0% при пороге ${threshold}\u00a0%.`,
  failedBody: "Урок открыт — его шаги разбирают темы, где были ошибки.",
  /** EARS-19 — the blind result of an entry test that does not count (`entryBlind`). */
  blindTitle: "Ответы приняты",
  blindScoreLine: (score: number) => `Входной тест: ${score}\u00a0%.`,
  after: (o: {
    passed: boolean;
    /** EARS-21 — false once the test may not be taken again: a failed one is then not asked for. */
    mayTake: boolean;
    counts: boolean;
    next: LearningElementType | null;
    attemptsLeft: number | null;
    pauseMin: number;
  }) => {
    const from = o.next ? ` — начиная с ${NEXT_STEP_WORD[o.next].from}` : "";
    const open = `Урок открыт — дальше по шагам${o.next ? `, начиная с ${NEXT_STEP_WORD[o.next].from}` : ""}.`;
    // EARS-19 — one that does not count reads the same at any score (`entryAfterLine`).
    if (!o.counts) return `${open} Результат входного теста не влияет на зачёт урока.`;
    if (o.passed) return `Урок открыт, входной тест засчитан в урок. Дальше по шагам${from}.`;
    if (!o.mayTake) return open;
    return [
      "Входной тест входит в зачёт урока: пересдайте его после шагов.",
      o.attemptsLeft === null ? "" : `Осталось попыток: ${o.attemptsLeft}.`,
      o.pauseMin > 0 && o.attemptsLeft !== 0 ? `Следующая попытка — через ${minutesText(o.pauseMin)}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  },
  toNext: (no: number, type: LearningElementType) => `Перейти к шагу ${no} — ${NEXT_STEP_WORD[type].to}`,
  /** «7 шагов с входным тестом» — the lesson eyebrow's count when the lesson has one. */
  withEntry: " с входным тестом",
};

/** «1,2 МБ» / «350 КБ» — a file size as the canvas metas write it. */
export function fileSizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${mb.toFixed(1).replace(".", ",")} МБ`
    : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

/** «10 вопросов · порог 80 %» — a test's meta as the canvas writes it. */
export const testMetaParts = (questions: number, threshold: number, passMark = true): string[] => [
  `${questions} ${plural(questions, "вопрос", "вопроса", "вопросов")}`,
  // EARS-19 — an entry test that does not count names no pass mark.
  ...(passMark ? [`порог ${threshold}\u00a0%`] : []),
];

/**
 * 024 EARS-14 — a step's meta after its type, per the canvas step metas
 * (`doctor-course.dc.html`, `doctor-lesson.dc.html`): a video «видео · 12
 * минут», a test «10 вопросов · порог 80 %», a download «PDF · 1,2 МБ». The
 * duration stands in only where the read carries no such fact.
 */
export function stepMetaParts(
  step: Pick<LearningPathStep, "type" | "durationMin" | "test" | "file" | "cardCount">,
  seriesOptions?: number,
): string[] {
  switch (step.type) {
    case "video":
      return ["видео", durationText(step.durationMin)];
    case "test":
      return step.test
        ? testMetaParts(step.test.questionCount, step.test.threshold, step.test.counts || step.test.kind === "exit")
        : [durationText(step.durationMin)];
    case "download":
      return step.file
        ? [step.file.format, fileSizeText(step.file.sizeBytes)]
        : [durationText(step.durationMin)];
    case "interactive-series":
      // `doctor-series.dc.html`: «вступление и два мнения» where the step's
      // options are read; the path read carries no count — its duration then.
      return seriesOptions ? [seriesPartsText(seriesOptions)] : [durationText(step.durationMin)];
    case "microlearning":
      return [
        ...(step.cardCount
          ? [`${step.cardCount} ${plural(step.cardCount, "карточка", "карточки", "карточек")}`]
          : []),
        durationText(step.durationMin),
      ];
    case "clinical-case":
      return [durationText(step.durationMin)];
  }
}

/** 024 EARS-39 — a series' parts: «вступление и два мнения» (2–4 options, LEARNING_SERIES_OPTIONS_MIN…MAX). */
const OPINION_COUNT_WORD: Record<number, string> = { 2: "два", 3: "три", 4: "четыре" };
const seriesPartsText = (options: number) =>
  `вступление и ${OPINION_COUNT_WORD[options] ?? options} ${plural(options, "мнение", "мнения", "мнений")}`;

/** EARS-11 / EARS-14 — a locked node's reason in the doctor's words. */
export function lockReasonText(reason: LearningLockReason): string {
  switch (reason.kind) {
    case "previous":
      return "Шаг откроется, когда будут пройдены предыдущие.";
    case "date":
      return `Шаг откроется ${DATE.format(new Date(reason.at))}.`;
    case "expression":
      return "Шаг откроется, когда будут выполнены условия курса.";
    case "registration":
      return "Чтобы пройти урок, нужна регистрация.";
    case "entry-test":
      return "Шаг откроется после входного теста";
  }
}

/**
 * EARS-14 — what opens when, under «Путь курса»: the path's own words for the
 * order, else the sentence of the course header, so the two never disagree.
 */
export function openingText(rulesSummary: string): string | null {
  const { opens } = splitRulesSummary(rulesSummary);
  const { afterPrevious, afterPreviousStep } = LEARNING_COPY_RU.unlockSentence;
  if (opens === `${afterPrevious}.`) return LEARNING_UI_COPY.sequential;
  if (opens === `${afterPreviousStep}.`) return LEARNING_UI_COPY.sequentialSteps;
  return opens || null;
}

/**
 * EARS-17 — what the course document waits for: the block of EARS-64 WHILE only
 * required events are left, else the course's own sentences from the header,
 * which name the required events WHILE there are any.
 */
export function documentSentence(path: Pick<LearningCoursePath, "course" | "requiredEventsLeft">): string {
  return path.requiredEventsLeft
    ? LEARNING_UI_COPY.event.left(path.requiredEventsLeft, true)
    : splitRulesSummary(path.course.rulesSummary).needs || `${LEARNING_COPY_RU.certificateSentence}.`;
}

// ── 024 EARS-24 — why a lesson's status changed under the doctor ────────────

const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

/**
 * A changed setting in the doctor's words: «для зачёта нужно набрать в тесте
 * 80 % вместо 70 %». `before` null = the setting was inherited there, so only
 * the new value is named. A setting the doctor does not meet directly (a
 * completion expression, delivery mode…) has no phrase.
 */
const SETTING_PHRASE: Partial<Record<LearningSettingKey, (after: unknown, before: unknown) => string | null>> = {
  "test.threshold": (a, b) =>
    num(a) === null ? null : `для зачёта нужно набрать в тесте ${num(a)}\u00a0%${num(b) === null ? "" : ` вместо ${num(b)}\u00a0%`}`,
  "viewed.video.percent": (a, b) =>
    num(a) === null ? null : `видео засчитывается после просмотра ${num(a)}\u00a0%${num(b) === null ? "" : ` вместо ${num(b)}\u00a0%`}`,
  "viewed.podcast.percent": (a, b) =>
    num(a) === null ? null : `подкаст засчитывается после прослушивания ${num(a)}\u00a0%${num(b) === null ? "" : ` вместо ${num(b)}\u00a0%`}`,
  order: (a) =>
    a === "strict" ? "уроки открываются по порядку" : a === "free" ? "уроки открываются в любом порядке" : null,
};

/** A step's name in «Пройдите … ещё раз». */
const STEP_NOUN: Record<LearningElementType, string> = {
  video: "микролекцию",
  download: "материал",
  test: "тест",
  "interactive-series": "серию",
  microlearning: "микрообучение",
  "clinical-case": "клинический случай",
};

/**
 * 024 EARS-24 — the reason Alert of a lesson whose status a rule change
 * changed (canvas «Условия урока изменились»): what changed, setting by setting,
 * then what the doctor does now — the steps the change reopened, the others
 * kept. Built from the structured `statusReason` and the lesson's steps.
 */
export function statusReasonText(
  reason: LearningStatusReason,
  steps: readonly Pick<LearningPathStep, "type" | "state">[],
): { title: string; body: string } {
  const phrases = reason.changed
    .map((c) => SETTING_PHRASE[c.key]?.(c.after, c.before) ?? null)
    .filter((p): p is string => p !== null);
  const changed = phrases.length > 0 ? `Теперь ${phrases.join("; ")}.` : "Изменились правила зачёта урока.";
  let needed: string;
  switch (reason.needed.status) {
    case "done":
      needed = "Урок засчитан — проходить его заново не нужно.";
      break;
    case "locked":
      // The lock Alert beside it already says how the lesson opens.
      return { title: "Условия урока изменились", body: changed };
    case "test-out-reachable":
      // The lesson is reached through its test, not by passing its steps again.
      needed = "Урок будет засчитан, когда вы сдадите тест.";
      break;
    default: {
      const pending = steps.filter((s) => s.state.status !== "done");
      const kept = pending.length > 0 && pending.length < steps.length;
      const what =
        pending.length === 1
          ? STEP_NOUN[pending[0]!.type]
          : pending.length > 1 && pending.length < steps.length
            ? "оставшиеся шаги"
            : "урок";
      needed =
        pending.length === 0 && reason.needed.completionSentence
          ? reason.needed.completionSentence
          : `Пройдите ${what} ещё раз${kept ? " — остальные шаги урока засчитаны" : ""}.`;
    }
  }
  return { title: "Условия урока изменились", body: `${changed} ${needed}` };
}

/**
 * 024 EARS-24 — whether the last failed attempt is one the rule change
 * re-judged: the change raised the pass mark, and the score met the mark
 * before it and misses the mark after. Any other failed attempt failed under
 * the rules it was made under and reads «Тест не сдан».
 */
export function isRejudgedAttempt(reason: LearningStatusReason | undefined, score: number): boolean {
  const mark = reason?.changed.find((c) => c.key === "test.threshold");
  if (!mark) return false;
  const before = num(mark.before);
  const after = num(mark.after);
  return before !== null && after !== null && score >= before && score < after;
}

const pairedItem = (text: string, pair: number) => `Пара ${pair}. ${text}. Нажмите, чтобы разорвать пару.`;

export const LEARNING_UI_COPY = {
  breadcrumbPath: "Путь курса",
  breadcrumbLabel: "Вы здесь",
  authorHeading: "Автор курса",
  summaryLabel: "Выбранный шаг пути",
  summaryActions: {
    start: "Начать",
    continue: "Продолжить",
    repeat: "Повторить",
    read: "Открыть",
    guest: "Открыть",
  },
  sheetNote: "Шаг пути курса",
  pathHeading: "Путь курса",
  outlineHeading: "Модули и уроки",
  outlineLabel: "Навигация по пути курса",
  here: "Вы здесь",
  /** Canvas: the line under the first locked step on the path. */
  lockNote: "Откроется после предыдущего шага",
  sequential: "Уроки открываются по порядку.",
  sequentialSteps: "Шаги открываются по порядку.",
  continueTo: (n: number) => `Продолжить — урок ${n}`,
  continueLabel: "Продолжить",
  startCourse: "Начать курс",
  /** Canvas `completed`: the progress band after the last lesson. */
  allLessonsDone: "Все уроки пройдены",
  /** Canvas `notStartedText`: «18 уроков в трёх модулях»; one module — «4 урока и клуб». */
  notStarted: (lessons: number, modules: number, club: boolean) =>
    modules > 1
      ? `${lessonCountText(lessons)} в ${modulesIn(modules)}`
      : `${lessonCountText(lessons)}${club ? " и клуб" : ""}`,
  start: "Начать урок",
  lessonLabel: (n: number) => `Урок ${n}`,
  /** Canvas `lessonKicker`: «Урок 8 · модуль 3 · шаг 2 из 3»; one module — no module. */
  stepPosition: (lesson: number, module: number | undefined, step: number, steps: number) =>
    `Урок ${lesson}${module ? ` · модуль ${module}` : ""} · шаг ${step} из ${steps}`,
  moduleTitle: (position: number, title: string) =>
    `Модуль ${position}. ${title}`,
  /** Canvas `sec.meta`: «6 уроков и клуб · …» — the club named when the module has one. */
  moduleMeta: (lessons: number, club: boolean, min: number) =>
    `${lessonCountText(lessons)}${club ? " и клуб" : ""} · ${durationText(min)}`,
  /** Canvas v16 eyebrow; one module (023 EARS-12) — no module count. */
  courseEyebrow: (modules: number, lessons: number, hours: number) =>
    [
      "Курс",
      modules > 1 ? `${modules} ${plural(modules, "модуль", "модуля", "модулей")}` : null,
      lessonCountText(lessons),
      hours > 0 ? academicHoursText(hours) : null,
    ]
      .filter(Boolean)
      .join(" · "),
  /** EARS-14 — «Пройдено 5 шагов из 20 · модуль 2»: the steps of the path. */
  progress: (done: number, total: number, modulePosition?: number) =>
    `${plural(done, "Пройден", "Пройдено", "Пройдено")} ${stepCountText(done)} из ${total}` +
    (modulePosition ? ` · модуль ${modulePosition}` : ""),
  moduleProgress: (done: number, total: number) => `${done} из ${total}`,
  statusWord: {
    done: "Пройден",
    current: "Вы здесь",
    open: "Открыт",
    locked: "Закрыт",
    // EARS-20 — its steps stay closed; only its test is open.
    "test-out-reachable": "Закрыт",
  },
  club: {
    kicker: "Клуб модуля",
    title: "Живой эфир",
    outline: "Клуб модуля · живой эфир",
    /** Canvas `sum.isClub`. */
    summary: "Клуб закрывает модуль: живой эфир с разбором клинических случаев.",
  },
  document: {
    kicker: "Документ",
    title: "Документ по итогам",
  },
  loadingPath: "Путь курса загружается",
  emptyPath: {
    title: "Путь готовится.",
    description: "Уроки появятся здесь, когда курс будет опубликован.",
  },
  errorPath: {
    title: "Не удалось загрузить путь курса.",
    description: "Обновите страницу или попробуйте позже.",
  },
  retry: "Повторить",
  // Step screen.
  lessonEyebrow: (n: number, steps: number, min: number, withEntry = false) =>
    `Урок ${n} · ${stepCountText(steps)}${withEntry ? ENTRY_TEST_COPY.withEntry : ""} · ${durationText(min)}`,
  stepsLabel: "Шаги урока",
  /** EARS-59, EARS-60 — the events of a lesson. */
  event: {
    live: "Идёт сейчас",
    cancelled: "Отменено",
    recorded: "Есть запись",
    past: "Прошло · без записи",
    registered: "Вы записаны",
    /** The state in the name of the path's link. */
    spoken: {
      upcoming: "",
      live: "Идёт сейчас",
      cancelled: "Отменено",
      recorded: "Есть запись",
      past: "Прошло, без записи",
    },
    heading: (n: number) => (n > 1 ? "События к уроку" : "Событие к уроку"),
    optional: "Участие по желанию: в зачёт урока не входит.",
    /** EARS-64 — the mark of a required event. */
    mark: {
      must: "Участие обязательно",
      done: "Вы участвовали",
      missed: "Участие не отмечено",
    },
    /** EARS-64 — what the event means for the course, beside its mark on the step screen. */
    note: {
      must: "Без участия курс не завершится. Урок можно пройти и без него.",
      met: "Участие в событии засчитано для завершения курса.",
      missed: "Курс завершится после участия. Урок можно пройти и без него.",
      awaiting: "Вместо отменённого события назначат другое. Урок можно пройти и без него.",
    },
    /** The notes the path shows, shorter. */
    pathNote: {
      missed: "Курс завершится после участия.",
      awaiting: "Вместо него назначат другое событие.",
    },
    /** EARS-64 — every lesson is done and `n` required events are not; `document` — the course leads to one. */
    left: (n: number, document: boolean) =>
      `Все уроки пройдены. Курс завершится после участия в ${n > 1 ? "обязательных событиях" : "обязательном событии"}${
        document ? " — тогда документ станет доступен" : ""
      }.`,
  },
  /** «Шаг 2 из 3 · Тест · 10 вопросов · порог 80 %» (`doctor-lesson.dc.html` `sv.kicker`). */
  stepKicker: (
    no: number,
    of: number,
    step: Pick<LearningPathStep, "type" | "durationMin" | "test" | "file" | "cardCount">,
    seriesOptions?: number,
  ) => [`Шаг ${no} из ${of}`, stepTypeLabel(step), ...stepMetaParts(step, seriesOptions)].join(" · "),
  stepLoading: "Шаг загружается",
  errorStep: {
    title: "Не удалось загрузить шаг.",
    description: "Обновите страницу или попробуйте позже. Пройденное сохранено.",
  },
  gate: "Чтобы пройти урок, нужна регистрация. Вернём вас сюда.",
  gateAction: "Зарегистрироваться",
  next: "Дальше",
  back: "Назад",
  toPath: "К пути курса",
  // Video.
  watch: "Смотреть видео",
  watched: (pct: number) => `Просмотрено ${pct}\u00a0%`,
  videoKind: STEP_TYPE_LABEL.video,
  videoUnavailable: {
    title: "Видео временно недоступно",
    body: "Пройденное сохранено. Попробуйте ещё раз через минуту.",
    retry: "Попробовать ещё раз",
  },
  // Download.
  download: "Скачать",
  opened: "Материал открыт",
  /** «PDF · 1,2 МБ» under the file name; the size alone when the read names no format. */
  fileMeta: (format: string | null, bytes: number) =>
    format ? `${format} · ${fileSizeText(bytes)}` : fileSizeText(bytes),
  // 024 EARS-16 — a report the server did not take.
  resend: "Отправить ещё раз",
  reloadPage: "Обновить страницу",
  factRefused: "Отметка не принята. Обновите страницу.",
  stepChanged: "Отметка не принята: шаг изменился. Обновите страницу.",
  // EARS-10 — the screen's person is not the one signed in any more.
  readerGone: {
    changed: "В этом браузере вошли под другим профилем. Обновите страницу, чтобы продолжить.",
    "signed-out": "Сеанс завершён. Обновите страницу, чтобы войти и продолжить.",
  },
  // Cards.
  card: (i: number, of: number) => `Карточка ${i} из ${of}`,
  cardPrev: "Предыдущая карточка",
  cardNext: "Следующая карточка",
  cardLost: "Не удалось отметить просмотренные карточки. Проверьте связь и отправьте отметку ещё раз.",
  // Clinical case.
  caseScreen: (i: number, of: number) => `Экран ${i} из ${of}`,
  casePrev: "Предыдущий экран",
  caseNext: "Следующий экран",
  caseFinish: "Завершить случай",
  caseAgain: "Читать случай с начала",
  caseStored: "Ответ сохранён. Разбор ответа — на следующем экране случая.",
  caseStoredLast: "Ответ сохранён.",
  caseEnded: "Случай завершён.",
  caseAnswerLost: "Ответ не отправился. Проверьте связь и отправьте его ещё раз.",
  caseEndLost: "Не удалось завершить случай. Проверьте связь и отправьте отметку ещё раз.",
  // Test.
  testIntro: (questions: number, threshold: number) => testMetaParts(questions, threshold).join(" · "),
  startTest: "Начать тест",
  question: (i: number, of: number) => `Вопрос ${i} из ${of}`,
  optionsLabel: "Варианты ответа",
  answer: "Ответить",
  // 024 EARS-34 — the six formats (`doctor-lesson.dc.html` «Тест»).
  formatHint: {
    multi: "Отметьте все верные варианты",
    order: "Переставьте пункты стрелками вверх и\u00a0вниз.",
    match: "Нажмите пункт слева, затем подходящий справа. Нажмите пункт пары ещё раз, чтобы её разорвать.",
  } as Partial<Record<string, string>>,
  incomplete: {
    choice: "Выберите ответ",
    "image-choice": "Выберите ответ",
    statement: "Выберите «Верно» или «Неверно»",
    multi: "Отметьте хотя бы один вариант",
  } as Partial<Record<string, string>>,
  matchLeftToPair: (n: number) => `Осталось сопоставить: ${n}`,
  statementTrue: "Верно",
  statementFalse: "Неверно",
  /** EARS-19 — a statement answer in the result, never the bare verdict word. */
  statementAnswer: (value: boolean) => (value ? "Утверждение верно" : "Утверждение неверно"),
  orderLabel: "Порядок действий",
  orderUp: (item: string) => `Поднять выше: ${item}`,
  orderDown: (item: string) => `Опустить ниже: ${item}`,
  matchLabel: "Пункты для сопоставления",
  matchLeft: (text: string, pair: number | null, selected: boolean) =>
    pair !== null ? pairedItem(text, pair) : `${text} — ${selected ? "выбран, нажмите пару справа." : "выбрать."}`,
  matchRight: (text: string, pair: number | null, leftSelected: boolean) =>
    pair !== null ? pairedItem(text, pair) : `${text} — ${leftSelected ? "соединить с выбранным пунктом слева." : "сначала выберите пункт слева."}`,
  // 024 EARS-19 — the per-question result «Ответы по вопросам».
  results: "Ответы по вопросам",
  resultNo: (n: number) => `Вопрос ${n}`,
  right: "Верно",
  wrong: "Неверно",
  yourAnswer: "Ваш ответ",
  correctAnswer: "Правильный ответ",
  explanation: "Пояснение",
  noAnswer: "Ответа нет",
  fixEyebrow: "Разбор по\u00a0этой ошибке",
  fixAction: "Посмотреть разбор",
  passed: (score: number, threshold: number) =>
    `Тест сдан: ${score}\u00a0% при пороге ${threshold}\u00a0%`,
  /** 024 EARS-24 — the last attempt after a rule change raised the pass mark (no «не сдан»: it passed under its own rules). */
  rejudged: (score: number, threshold: number) => `Ваш результат ${score}\u00a0% — теперь нужно ${threshold}\u00a0%.`,
  failed: (score: number, threshold: number) =>
    `Тест не сдан: ${score}\u00a0% при пороге ${threshold}\u00a0%. Пройденные шаги сохранены.`,
  lessonDone: "Урок пройден",
  /** EARS-23 — a test passed WHILE the lesson is not done. */
  stepDone: "Шаг пройден",
  attemptsLeft: (n: number | null) =>
    n === null ? "" : `Осталось попыток: ${n}.`,
  nextAttemptAt: (at: string) =>
    `Следующая попытка — ${DATE_TIME.format(new Date(at))}.`,
  // 024 EARS-23 — the lesson rating (`doctor-lesson.dc.html`).
  rateLesson: "Как вам урок?",
  ratingLabel: "Оценка урока",
  ratingStar: (n: number) => `Оценка ${n} из 5`,
  // 024 EARS-23 — the feedback on a partner's material (`doctor-lesson.dc.html`).
  feedbackOpen: "Оставить отзыв о материале",
  feedbackLabel: "Ваш отзыв о материале",
  feedbackPlaceholder: "Что пригодилось в практике, чего не хватило",
  feedbackNote:
    "Отзыв читают сотрудники Doctor.School. Партнёр получает только обезличенную сводку — без вашего имени и текста.",
  feedbackSend: "Отправить отзыв",
  feedbackCancel: "Отмена",
  feedbackTooLong: (max: number, over: number) => `Отзыв длиннее ${max} символов. Сократите его на ${over}.`,
  feedbackFailed: "Отзыв не отправился. Текст сохранён — попробуйте ещё раз.",
  feedbackLimit: "Вы уже отправили много отзывов об этом материале. Попробуйте завтра.",
  feedbackSent: "Спасибо, отзыв отправлен. Его прочитают сотрудники Doctor.School.",
  retryTest: "Повторить тест",
  unavailableTest: "Новая попытка сейчас недоступна.",
  actionFailed: "Не получилось. Попробуйте ещё раз.",
} as const;

/** «7 и 8», «2, 5 и 8»; three or more in a row as a range: «2 и 5–8». */
function lessonNumbers(numbers: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < numbers.length; ) {
    let j = i;
    while (numbers[j + 1] === numbers[j]! + 1) j += 1;
    if (j - i >= 2) parts.push(`${numbers[i]}–${numbers[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(numbers[k]));
    i = j + 1;
  }
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} и ${parts.at(-1)}` : (parts[0] ?? "");
}

/** «урока 8», «уроков 7 и 8». */
const ofLessons = (numbers: readonly number[]): string =>
  `${numbers.length > 1 ? "уроков" : "урока"} ${lessonNumbers(numbers)}`;

const counted = (n: number, one: string, few: string, many: string): string =>
  n > 0 ? `${n}\u00a0${plural(n, one, few, many)}` : "";

/**
 * 024 EARS-20 — the test-out's copy, verbatim from
 * `design-source/doctor-course.dc.html` and `design-source/doctor-lesson.dc.html`;
 * the canvas sample values are the read's. `lessons` are the numbers of the
 * earlier lessons whose skipped steps a pass credits; none — no word of them.
 */
export const TEST_OUT_COPY = {
  title: "Досрочная сдача",
  nodeLink: "Перейти сюда — сдать тест по пропущенному",
  intro: (lesson: number, questions: number, threshold: number) =>
    `Знаете тему урока ${lesson}? Сдайте его тест досрочно: ${testMetaParts(questions, threshold).join(", ")}. Сдадите — урок ${lesson} и пропущенные шаги до него засчитаются. Не сдадите — на пути ничего не изменится.`,
  start: "Начать досрочную сдачу",
  passedBadge: "Засчитан досрочно",
  scoreLine: (score: number, threshold: number) =>
    `Досрочная сдача: ${score}\u00a0% при пороге ${threshold}\u00a0%.`,
  failedScoreLine: (score: number, threshold: number) =>
    `Досрочная сдача не засчитана: ${score}\u00a0% при пороге ${threshold}\u00a0%.`,
  /** The summary's line; with the lesson's number, the screen's. */
  creditedLine: (lessons: readonly number[], lesson?: number) =>
    lessons.length > 0
      ? `Вместе с уроком${lesson ? ` ${lesson}` : ""} засчитаны пропущенные шаги ${ofLessons(lessons)}.`
      : "",
  /** «через 60 минут», «через 1 час 30 минут», «через 3 дня». */
  inTime: (min: number) => {
    if (min <= 60) return `через ${counted(min, "минуту", "минуты", "минут")}`;
    const days = Math.floor(min / 1440);
    const hours = Math.floor((min % 1440) / 60);
    return [
      "через",
      counted(days, "день", "дня", "дней"),
      counted(hours, "час", "часа", "часов"),
      // Beside whole days the minutes say nothing.
      days > 0 ? "" : counted(min % 60, "минуту", "минуты", "минут"),
    ]
      .filter(Boolean)
      .join(" ");
  },
  nextAttempt: (min: number) => `Следующая попытка досрочной сдачи — ${TEST_OUT_COPY.inTime(min)}.`,
  nodePaused: (min: number) => `Досрочная сдача — снова ${TEST_OUT_COPY.inTime(min)}`,
  lessonPassed: (lesson: number) => `Урок ${lesson} засчитан`,
  bandPassed: (score: number, threshold: number, lesson: number, lessons: readonly number[]) =>
    `${TEST_OUT_COPY.scoreLine(score, threshold)} ` +
    (lessons.length > 0
      ? `Засчитаны урок ${lesson} и пропущенные шаги ${ofLessons(lessons)}.`
      : `Засчитан урок ${lesson}.`),
  bandFailed: (score: number, threshold: number, lesson: number, min: number, here: number | null) =>
    `Досрочная сдача урока ${lesson} не засчитана: ${score}\u00a0% при пороге ${threshold}\u00a0%. Следующая попытка — ${TEST_OUT_COPY.inTime(min)}` +
    (here ? `; продолжайте с урока ${here}.` : "."),
  // The test's own screen.
  eyebrow: (lesson: number, module: number | undefined) =>
    `Досрочная сдача · урок ${lesson}${module ? ` · модуль ${module}` : ""}`,
  lead: (lesson: number, lessons: readonly number[], here: { lesson: number; step: number } | null) =>
    `Сдайте тест по уроку ${lesson} — и урок засчитается без прохождения шагов` +
    (lessons.length > 0 ? `, вместе с пропущенными шагами ${ofLessons(lessons)}.` : ".") +
    (here ? ` Ваше место на пути сохранено: урок ${here.lesson}, шаг ${here.step}.` : ""),
  kicker: (questions: number, threshold: number) =>
    ["Досрочная сдача", ...testMetaParts(questions, threshold)].join(" · "),
  testTitle: (lesson: number) => `Тест по уроку ${lesson}`,
  rule: (threshold: number, lesson: number, lessons: readonly number[]) =>
    `Сдадите не ниже ${threshold}\u00a0% — ` +
    (lessons.length > 0
      ? `засчитаются урок ${lesson} и пропущенные шаги ${ofLessons(lessons)}.`
      : `засчитается урок ${lesson}.`) +
    " Не сдадите — на пути ничего не изменится.",
  goesOn: (lesson: number) => `Дальше по пути — урок ${lesson}.`,
  toPathAt: (lesson: number | null) => (lesson ? `К пути курса — урок ${lesson}` : "К пути курса"),
  failedBody: "Досрочная сдача не засчитана — на пути ничего не изменилось.",
  continueFrom: (lesson: number, step: number) => `Продолжить с урока ${lesson}, шаг ${step}`,
  unreachable: (lesson: number) => `Досрочная сдача урока ${lesson} сейчас недоступна.`,
  alreadyOpen: (lesson: number) => `Урок ${lesson} уже открыт — проходите его по шагам.`,
  alreadyDone: (lesson: number) => `Урок ${lesson} уже пройден.`,
  loading: "Тест загружается",
  error: {
    title: "Не удалось загрузить тест.",
    description: "Обновите страницу или попробуйте позже. Пройденное сохранено.",
  },
} as const;

/** 023 EARS-5, EARS-11 — what a course leads to, by its document kind; null = the surface names no document. */
export const DOCUMENT_LABEL = {
  certificate: "Сертификат",
  "certificate-nmo": "Сертификат и НМО",
  none: null,
} as const;

/**
 * 023 EARS-4…8, EARS-11, EARS-22, EARS-23 — the RU copy of the school screen and
 * the course header. Every count and duration is a parameter from the read; no
 * text names money, who pays, «проект», «сериал» or a rules preset.
 */
export const SCHOOL_UI_COPY = {
  eyebrow: "Школа",
  loading: "Школа загружается",
  /** Canvas `heroBadge`: «3 курса · 18 уроков». */
  counts: (courses: number, lessons: number) =>
    `${courseCountText(courses)} · ${lessonCountText(lessons)}`,
  expert: "Ведущий эксперт",
  aboutHeading: "О школе",
  coursesHeading: "Курсы школы",
  courseKicker: "Курс",
  lessonsWord: (n: number) => plural(n, "урок", "урока", "уроков"),
  cta: {
    /** Canvas `doctor-school.dc.html`: a done card opens the course path. */
    done: "Открыть путь курса →",
    /** The doctor's next lesson (023-design §4); never a percent. */
    started: (lesson: number | null) =>
      lesson === null ? "Продолжить →" : `Продолжить — урок ${lesson} →`,
    open: "Открыть путь курса →",
  },
  /** 023 EARS-5 — more than six courses (canvas «много курсов»). */
  list: {
    mine: "Вы учитесь",
    all: (n: number) => `Все курсы школы · ${n}`,
    rest: (n: number) => `Остальные курсы школы · ${n}`,
    search: "Найти курс",
    searchPlaceholder: "Название или тема",
    noMatch: (q: string) =>
      `По запросу «${q}» курсов в этой школе нет. Попробуйте другое слово.`,
    more: (next: number, left: number) => `Показать ещё ${next} · осталось ${left}`,
  },
  /**
   * 023 EARS-6, EARS-7 — the «скоро» school (canvas `doctor-school.dc.html`
   * «школа готовится»: the badge, the courses state and the empty events and
   * reviews sections). The interest capture has no canvas frame of its own —
   * its copy is the lead's draft over the canvas block; no date or season is
   * fixed copy (the school's own `soon_note` carries it).
   */
  soon: {
    badge: "Скоро",
    title: "Школа готовится",
    capture: {
      text: "Сообщим на почту, когда выйдет первый курс школы.",
      action: "Сообщить об открытии",
    },
    listed: {
      title: "Вы в списке",
      text: "Напишем один раз — когда выйдет первый курс.",
      withdraw: "Не сообщать",
    },
    error: {
      register: "Не удалось записать вас в список. Попробуйте ещё раз.",
      withdraw: "Не удалось убрать вас из списка. Попробуйте ещё раз.",
    },
    eventsEmpty:
      "Событий школы пока нет — они появятся вместе с первыми курсами.",
    reviewsHeading: "Отзывы выпускников",
    reviewsEmpty:
      "Отзывов пока нет. Отзыв можно оставить после прохождения курса.",
  },
  /** 023 EARS-15 — the heading over upcoming and ended events alike. */
  eventsHeading: "Вебинары-разборы",
  /** 023 EARS-16 — the offers themselves are the school's data. */
  mentoring: {
    heading: "Наставничество и стажировка",
    internshipLabel: "Для лучших выпускников",
    action: "Хочу к наставнику",
    /** `school.mentoringEligibility` = `course-done`, the one value that holds the button back. */
    opensAfterCourse: "Наставничество открывается после полного прохождения курса",
    sent: {
      title: "Заявка отправлена",
      at: (iso: string) => `Дата заявки: ${DAY.format(new Date(iso))}`,
    },
    sendFailed: "Заявка не отправилась. Попробуйте ещё раз.",
    signedOut: "Вы вышли из аккаунта. Войдите и отправьте заявку ещё раз.",
    signIn: "Войти",
  },
  /** 023 EARS-17 — the data holds a link and no title: the title is the school's. */
  community: {
    heading: "Сообщество школы",
    title: (school: string) =>
      `Сообщество «${school}» — стандарты лечения, консенсусы, коллеги по направлению`,
    action: "Перейти в сообщество →",
  },
  /** 023 EARS-18, EARS-20 — «Отзывы выпускников» (`doctor-school.dc.html`). */
  reviews: {
    heading: "Отзывы выпускников",
    summary: (average: number, count: number) =>
      `${average.toFixed(1).replace(".", ",")} из 5 · ${count} ${plural(count, "отзыв", "отзыва", "отзывов")}`,
    all: "Все отзывы →",
    more: (next: number, left: number) => `Показать ещё ${next} · осталось ${left}`,
    moreFailed: "Не удалось загрузить ещё отзывы. Попробуйте ещё раз.",
    empty: "Отзывов пока нет. Отзыв можно оставить после прохождения курса.",
    emptyGraduate: "Отзывов пока нет — ваш может стать первым.",
    failed: "Не удалось загрузить отзывы. Остальная страница работает.",
    ownFailed: "Не удалось загрузить ваш отзыв. Остальная страница работает.",
    retry: "Повторить",
    /** The author line: what the profile holds, never the name. */
    author: reviewAuthorLine,
    own: {
      heading: "Ваш отзыв о курсе",
      course: "О каком курсе",
      stars: "Ваша оценка",
      starsLabel: "Оценка курса",
      star: (n: number) => `Оценка ${n} из 5`,
      given: (n: number) => `Ваша оценка: ${n} из 5`,
      starsMissing: "Поставьте оценку — от одной до пяти звёзд.",
      text: "Что курс дал вам в практике",
      placeholder: "Что применяете на приёме, чего не хватило",
      textMissing: "Напишите отзыв — хватит одного предложения.",
      tooLong: (max: number, over: number) =>
        `Отзыв длиннее ${max} символов. Сократите его на ${over}.`,
      note: "Отзыв появится на странице после проверки. Рядом будут ваша специальность и город — имя не показывается.",
      notePublished:
        "После отправки отзыв снова пройдёт проверку, до неё он не виден на странице.",
      send: "Отправить отзыв",
      cancel: "Отмена",
      sendFailed: "Отзыв не отправился. Текст сохранён — попробуйте ещё раз.",
      signedOut:
        "Вы вышли из аккаунта. Войдите в новой вкладке и отправьте отзыв ещё раз — текст останется здесь.",
      signIn: "Войти",
      edit: "Изменить отзыв",
      another: "Отзыв о другом курсе",
      state: {
        pending: "На проверке",
        published: "Опубликован",
        rejected: "Не опубликован",
      },
      stateNote: {
        pending:
          "Отзыв появится на этой странице после проверки. Рядом будут ваша специальность и город — имя не показывается.",
        published:
          "Отзыв виден всем. Рядом — ваша специальность и город, имя не показывается.",
        rejected:
          "Отзыв не прошёл проверку и виден только вам. Его можно изменить и отправить снова.",
      },
    },
  },
  gate: {
    title: "Начать урок — нужна регистрация. Вернём вас сюда.",
    text: "Описание школы, курсы и их путь открыты. Достаточно почты с подтверждением — диплом на входе не нужен.",
    action: "Зарегистрироваться",
  },
} as const;

export const COURSE_HEADER_COPY = {
  author: "Ведущий эксперт",
  document: "Документ по итогам",
  prerequisites: "Что нужно для документа",
  rules: "Как проходить курс",
} as const;

/** «02:40» — a part's clock, minutes and seconds (`doctor-series.dc.html`). */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** «Кривов М.М., стандартный подход» — an option in a sentence; the name stays in the nominative (EARS-39). */
function optionPhrase(name: string | null, approach: string): string {
  const a = approach.charAt(0).toLowerCase() + approach.slice(1);
  return name ? `${name}, ${a}` : approach;
}

/** 024 EARS-39…41 — the interactive series step (`design-source/doctor-series.dc.html`). */
export const SERIES_COPY = {
  playerKind: STEP_TYPE_LABEL["interactive-series"],
  watch: "Смотреть серию",
  region: "Видео серии",
  intro: "Вступление",
  optionLabel: (no: number, of: number) => `Мнение ${no} из ${of}`,
  paused: "Пауза",
  parts: "Части серии",
  introMeta: (sec: number) => `видео · ${clockText(sec)}`,
  optionMeta: (sec: number) => `мнение · ${clockText(sec)}`,
  partTitle: (name: string | null, approach: string) =>
    name ? `${name} — ${approach.charAt(0).toLowerCase()}${approach.slice(1)}` : approach,
  state: {
    now: "Идёт",
    done: "Просмотрено",
    paused: (sec: number) => `Остановились на ${clockText(sec)}`,
    none: "Не просмотрено",
  },
  side: {
    intro:
      "Сначала вступление: клиническая ситуация, в которой врачи расходятся во мнениях. В конце вступления вы выберете, чьё мнение услышать.",
    choice:
      "Вступление закончилось. Выберите врача — его мнение откроется следующим видео. Другое мнение можно посмотреть потом.",
    branch: (name: string | null, approach: string) =>
      `Вы смотрите мнение: ${optionPhrase(name, approach)}. Досмотрите его до конца, чтобы шаг засчитался.`,
  },
  watched: (pct: number) => `Просмотрено ${pct}\u00a0%`,
  pick: (name: string | null, approach: string) => `Выбрать мнение: ${optionPhrase(name, approach)}`,
  photo: "Фото эксперта",
  expand: "На весь экран",
  collapse: "Свернуть",
  collapseLabel: "Свернуть — вернуться к шагу урока",
  immersiveKicker: (lesson: number, no: number, of: number) =>
    `Урок ${lesson} · шаг ${no} из ${of} · ${STEP_TYPE_LABEL["interactive-series"]}`,
  closing: {
    counted: "Шаг засчитан",
    notCounted: "Шаг пока не засчитан",
    rule: "Шаг засчитается, когда вы досмотрите одно из мнений.",
    heard: "Мнения врачей",
    allTitle: (n: number) => (n === 2 ? "Вы услышали оба мнения" : "Вы услышали все мнения"),
    allText: (n: number) =>
      n === 2
        ? "Вы досмотрели оба мнения и можете сравнить подходы."
        : "Вы досмотрели все мнения и можете сравнить подходы.",
    oneTitle: "Вы услышали одно мнение",
    oneText: (name: string | null, approach: string, other: { name: string | null; approach: string } | null) =>
      `Вы досмотрели мнение: ${optionPhrase(name, approach)}.` +
      (other
        ? ` Другое мнение — ${optionPhrase(other.name, other.approach)}: посмотрите его, чтобы сравнить тактики.`
        : " Посмотрите другие мнения, чтобы сравнить тактики."),
    resumeTitle: "Мнение не досмотрено",
    resumeText: (sec: number, name: string | null, approach: string) =>
      `Вы остановились на ${clockText(sec)} · ${optionPhrase(name, approach)}. Продолжите с этого места или посмотрите другое мнение.`,
    notWatchedText: (name: string | null, approach: string) =>
      `Вы ещё не досмотрели мнение: ${optionPhrase(name, approach)}.`,
    resume: (sec: number) => `Продолжить с ${clockText(sec)}`,
    other: "Посмотреть другое мнение",
    choose: "Выбрать другое мнение",
  },
} as const;
