import {
  formatEventTime,
  LEARNING_LESSON_EVENT_REFUSALS as EVENT_REFUSED,
  MOSCOW_TIME_ZONE,
} from "@ds/schemas";
import type {
  LearningLessonEventAction,
  LearningLessonEventAdmin,
  LearningConditionType,
  LearningEventParticipation,
  LearningLessonEventHiddenReason,
  LearningQuestionFormat,
  LearningRuleNode,
  LearningScopeKind,
  LearningSettingKey,
  LearningState,
} from "@ds/schemas";

import { reviewAuthorLine } from "../copy/review-author";

// 024 EARS-28, EARS-29 — the staff screens' RU copy. The setting and condition
// vocabularies are keyed by the `@ds/schemas` key types, so a key added to the
// catalog without words here fails the typecheck instead of rendering a slug.

export const SETTING_LABEL: Record<LearningSettingKey, string> = {
  "completion.step": "Когда шаг пройден",
  "completion.lesson": "Когда урок пройден",
  "completion.module": "Когда модуль пройден",
  "completion.course": "Когда курс пройден",
  "viewed.video.percent": "Видео просмотрено от",
  "viewed.podcast.percent": "Подкаст прослушан от",
  unlock: "Открытие",
  order: "Порядок шагов",
  lockedVisibility: "Закрытые шаги",
  "test.threshold": "Порог теста",
  "test.attempts": "Попыток теста",
  "test.pauseMin": "Пауза между попытками",
  "test.questions": "Вопросов в попытке",
  "test.exitRequired": "Итоговый тест обязателен",
  "test.entryRequired": "Входной тест обязателен",
  "test.entryCounts": "Входной тест засчитывается",
  "testOut.allowed": "Досрочная сдача",
  "testOut.pauseMin": "Пауза перед новой досрочной сдачей",
  "repeat.allowed": "Повторное прохождение",
  "progress.maxPlaybackRate": "Наибольшая засчитываемая скорость",
  "progress.slackSec": "Запас позиции видео",
  "course.deliveryMode": "Формат курса",
  "course.moduleSize": "Уроков в модуле",
  "course.closingClub": "Закрывающий клуб",
  "course.clubInCompletion": "Клуб входит в прохождение",
  "club.onlinePresenceShare": "Участие онлайн засчитывается от",
  "module.reward": "Награда за модуль",
  "school.mentoringEligibility": "Кто может просить наставника",
};

export const CONDITION_LABEL: Record<LearningConditionType, string> = {
  viewed: "шаг просмотрен",
  "watched-at-least": "видео просмотрено",
  opened: "материал открыт",
  "listened-at-least": "подкаст прослушан",
  "test-passed": "тест сдан",
  "club-attended": "клуб посещён",
  "required-events-attended": "участие в обязательных событиях",
  "manual-mark": "отметка куратора",
  "all-steps-done": "все шаги пройдены",
  "lessons-done": "все уроки пройдены",
};

const TEST_KIND: Record<string, string> = {
  exit: "итоговый тест сдан",
  entry: "входной тест сдан",
};

const yesNo = (v: unknown) => (v === true ? "да" : "нет");
const minutes = (v: unknown) => `${String(v)} мин`;
const percent = (v: unknown) => `${String(v)}\u00a0%`;

const ENUM_WORDS: Partial<Record<LearningSettingKey, Record<string, string>>> =
  {
    order: { strict: "строго по порядку", free: "в любом порядке" },
    lockedVisibility: { hidden: "скрыты", locked: "видны закрытыми" },
    "course.deliveryMode": {
      online: "онлайн",
      offline: "очно",
      open: "открытый",
    },
    "module.reward": {
      points: "Баллы",
      document: "Документ",
      both: "Баллы и документ",
    },
    "school.mentoringEligibility": {
      "course-done": "врач, прошедший курс школы",
      "any-doctor": "любой врач",
    },
  };

const UNLOCK_WORDS: Record<string, string> = {
  immediate: "сразу",
  "after-previous": "после предыдущего",
  "from-date": "с даты",
  expression: "по условию",
};

/** A completion or unlock rule tree in words. */
export function ruleInWords(node: LearningRuleNode): string {
  if ("all" in node)
    return `все условия — ${node.all.map(ruleInWords).join("; ")}`;
  if ("any" in node)
    return `любое из — ${node.any.map(ruleInWords).join("; ")}`;
  if ("nOf" in node)
    return `${node.nOf.n} из ${node.nOf.of.length} — ${node.nOf.of.map(ruleInWords).join("; ")}`;
  if (node.condition === "test-passed" && node.test && TEST_KIND[node.test])
    return TEST_KIND[node.test]!;
  const label =
    CONDITION_LABEL[node.condition as LearningConditionType] ?? node.condition;
  return node.percent ? `${label} от ${node.percent}\u00a0%` : label;
}

/** One setting's value in words. */
export function settingValueInWords(
  key: LearningSettingKey,
  value: unknown,
): string {
  if (value === undefined || value === null) return "—";
  if (key.startsWith("completion."))
    return ruleInWords(value as LearningRuleNode);
  if (key === "unlock") {
    const u = value as {
      kind: string;
      instant?: string;
      rule?: LearningRuleNode;
    };
    const head = UNLOCK_WORDS[u.kind] ?? u.kind;
    if (u.kind === "from-date" && u.instant)
      return `${head} ${u.instant.slice(0, 10)}`;
    if (u.kind === "expression" && u.rule)
      return `${head}: ${ruleInWords(u.rule)}`;
    return head;
  }
  if (ENUM_WORDS[key]) return ENUM_WORDS[key]![String(value)] ?? String(value);
  if (typeof value === "boolean") return yesNo(value);
  if (value === "unlimited") return "без ограничений";
  if (value === "all") return "все";
  if (
    key.endsWith(".percent") ||
    key === "test.threshold" ||
    key === "club.onlinePresenceShare"
  )
    return percent(value);
  if (key.endsWith("pauseMin")) return minutes(value);
  if (key === "progress.slackSec") return `${String(value)} с`;
  if (key === "progress.maxPlaybackRate") return `×${String(value)}`;
  return String(value);
}

export const LESSON_STATE_LABEL: Record<LearningState, string> = {
  draft: "Черновик",
  published: "Опубликован",
};

/** The request field a refusal names → the field's label on these screens. */
export const FIELD_LABEL: Record<string, string> = {
  title: "Название",
  description: "Описание",
  teaser: "Анонс",
  durationMin: "Длительность шага",
  type: "Тип шага",
  payload: "Содержимое шага",
  provider: "Площадка",
  embedRef: "Ссылка или идентификатор видео",
  file: "Файл",
  presetId: "Пресет",
  moduleId: "Модуль",
  courseId: "Курс",
  stepIds: "Порядок шагов",
  questions: "Вопросы",
  slug: "Адрес",
  facts: "Факты «О школе»",
  soonNote: "Пометка «скоро»",
  communityUrl: "Ссылка на сообщество",
  mentoringOffer: "Наставничество",
  internshipOffer: "Стажировка",
  academicHours: "Академических часов",
  documentKind: "Документ",
  documentPrerequisites: "Что нужно для документа",
  partnerOrganisationId: "Партнёр",
  courseIds: "Порядок курсов",
  moduleIds: "Порядок модулей",
  directionId: "Направление",
  leadExpertId: "Ведущий эксперт",
  projectId: "Проект",
  schoolId: "Школа",
  clubEventId: "Клуб модуля",
};

/** 024 EARS-32 — a question format in the staff member's words. */
export const QUESTION_FORMAT_LABEL: Record<LearningQuestionFormat, string> = {
  choice: "Один верный ответ",
  multi: "Несколько верных ответов",
  statement: "Верно или неверно",
  order: "Расставить по порядку",
  match: "Сопоставить пары",
  "image-choice": "Выбор по картинке",
};

/**
 * 024 EARS-32 — what a refused question field needs, by the field the API
 * names (`payload.questions.<i>.<field>`) and the question's format.
 */
export function questionFieldNeed(
  field: string,
  format: LearningQuestionFormat | null,
): string {
  switch (field) {
    case "text":
      return "Текст вопроса — от 1 до 2000 символов";
    case "context":
      return "Контекст — до 200 символов";
    case "correctiveText":
      return "Пояснение — до 4000 символов";
    case "correctiveStepId":
      return "Разбор — шаг этого курса, кроме самого теста";
    case "options":
      return format === "multi"
        ? "От 2 до 10 вариантов без пустых, хотя бы один верный"
        : "От 2 до 10 вариантов без пустых, ровно один верный";
    case "statementTrue":
      return "Отметьте, верно утверждение или нет";
    case "items":
      return "От 3 до 10 пунктов, без пустых и повторов";
    case "pairs":
      return "От 3 до 10 пар, без пустых частей и повторов слева и справа";
    case "image":
      return "Загрузите картинку с описанием";
    case "format":
      return "Выберите формат вопроса";
    default:
      return "Проверьте вопрос";
  }
}

export const ADMIN_COPY = {
  busy: "Не сохранено: сейчас сохраняются другие изменения. Ничего не изменилось — повторите через несколько секунд.",
  back: "К курсу",
  lessonDuration: (min: number) => `Длительность урока: ${min} мин`,
  stepsHeading: "Шаги урока",
  noSteps: "В уроке пока нет шагов.",
  stepLine: (no: number, type: string, title: string, min: number) =>
    `Шаг ${no} · ${type} · ${title} · ${min} мин`,
  up: "Выше",
  down: "Ниже",
  remove: "Удалить",
  upLabel: (no: number) => `Поднять шаг ${no}`,
  downLabel: (no: number) => `Опустить шаг ${no}`,
  removeLabel: (no: number) => `Удалить шаг ${no}`,
  provider: "Площадка",
  embedRef: "Ссылка или идентификатор видео",
  saveSource: "Сохранить источник",
  sourceSet: (provider: string, ref: string) =>
    `Источник: ${provider} · ${ref}`,
  noSource: "Источник видео не задан.",
  file: "Файл",
  upload: "Загрузить файл",
  noFile: "Файл не загружен.",
  fileSet: (type: string, bytes: number) =>
    `Файл загружен: ${type}, ${Math.max(1, Math.round(bytes / 1024))} КБ`,
  testLine: (questions: number, threshold: number | null) =>
    threshold === null
      ? `Вопросов: ${questions}`
      : `Вопросов: ${questions} · порог сдачи ${threshold}\u00a0% (из правил курса)`,
  newStep: "Новый шаг",
  newStepHint:
    "Видео загружают в Kinescope, а файл материала прикрепляют уже в списке шагов.",
  stepType: "Тип шага",
  /** EARS-8 / EARS-18 — a lesson test step is its exit test or its entry test. */
  testKind: "Вид теста",
  testKindHint:
    "Если правила требуют входной тест, шаги после него ждут, пока врач отправит ответы, а шаги до него открываются как обычно. В уроке один входной тест.",
  testKindLabel: { exit: "Итоговый тест", entry: "Входной тест" } as const,
  secondEntryTest: "В уроке уже есть входной тест — второй сделайте итоговым.",
  stepTitle: "Название шага",
  stepDuration: "Длительность шага, мин",
  videoLength: "Длина видео, секунд",
  fileName: "Имя файла у врача",
  question: (q: number) => `Вопрос ${q}`,
  option: (q: number, o: number) => `Вопрос ${q}, вариант ${o}`,
  optionCorrect: (q: number, o: number) => `Вопрос ${q}, вариант ${o} — верный`,
  correctLegend: (q: number) => `Верный ответ на вопрос ${q}`,
  correctLegendMulti: (q: number) =>
    `Верные ответы на вопрос ${q} — отметьте все`,
  addOption: "Добавить вариант",
  addOptionLabel: (q: number) => `Добавить вариант к вопросу ${q}`,
  removeOption: (q: number, o: number) => `Убрать вариант ${o} вопроса ${q}`,
  addQuestion: "Добавить вопрос",
  removeQuestion: (q: number) => `Убрать вопрос ${q}`,
  // 024 EARS-32 — the question formats.
  questionFormat: (q: number) => `Вопрос ${q}: формат`,
  questionContext: (q: number) => `Вопрос ${q}: контекст (необязательно)`,
  questionExplanation: (q: number) =>
    `Вопрос ${q}: пояснение после ответа (необязательно)`,
  questionCorrectiveStep: (q: number) => `Вопрос ${q}: разбор при ошибке`,
  noCorrectiveStep: "Без разбора",
  statementLegend: (q: number) => `Утверждение вопроса ${q}`,
  statementTrue: "Верно",
  statementFalse: "Неверно",
  statementTrueLabel: (q: number) => `Вопрос ${q}: верно`,
  statementFalseLabel: (q: number) => `Вопрос ${q}: неверно`,
  orderLegend: (q: number) =>
    `Пункты вопроса ${q} в верном порядке — врач увидит их перемешанными`,
  item: (q: number, i: number) => `Вопрос ${q}, пункт ${i}`,
  itemUp: (q: number, i: number) => `Поднять пункт ${i} вопроса ${q}`,
  itemDown: (q: number, i: number) => `Опустить пункт ${i} вопроса ${q}`,
  removeItem: (q: number, i: number) => `Убрать пункт ${i} вопроса ${q}`,
  addItem: "Добавить пункт",
  addItemLabel: (q: number) => `Добавить пункт к вопросу ${q}`,
  matchLegend: (q: number) =>
    `Пары вопроса ${q} — врач соединит левые части с правыми`,
  pairLeft: (q: number, p: number) => `Вопрос ${q}, пара ${p} — слева`,
  pairRight: (q: number, p: number) => `Вопрос ${q}, пара ${p} — справа`,
  removePair: (q: number, p: number) => `Убрать пару ${p} вопроса ${q}`,
  addPair: "Добавить пару",
  addPairLabel: (q: number) => `Добавить пару к вопросу ${q}`,
  imageAfterSave:
    "Картинку загрузите после сохранения теста — рядом с вопросом.",
  questionLine: (q: number, format: string, text: string) =>
    `Вопрос ${q} · ${format} · ${text}`,
  editQuestions: "Изменить вопросы",
  editQuestionsLabel: (no: number) => `Изменить вопросы шага ${no}`,
  saveQuestions: "Сохранить вопросы",
  cancelEdit: "Отмена",
  imageMissing: "нужна картинка",
  imageSet: (alt: string) => `Картинка загружена: ${alt}`,
  imageFile: (q: number) => `Вопрос ${q}: картинка`,
  imageAlt: (q: number) => `Вопрос ${q}: описание картинки`,
  imageUpload: "Загрузить картинку",
  imageUploadLabel: (q: number) => `Загрузить картинку к вопросу ${q}`,
  // 024 EARS-28 — the 032 organisation a step's material belongs to.
  savePartner: "Сохранить партнёра",
  partnerMaterial: "Партнёрский материал",
  partnerUnknown: "Такой организации нет в реестре — выберите другую.",
  addStep: "Добавить шаг",
  publish: "Опубликовать урок",
  unpublish: "Снять с публикации",
  publishRefused: "Урок пока нельзя опубликовать:",
  writeRefused: "Изменение не сохранено:",
  publishedReadOnly:
    "Урок опубликован: его шаги и тест досрочной сдачи не меняются. Чтобы изменить их, снимите урок с публикации.",
  providersWithoutClock: (names: string) =>
    `Площадка ${names} для шагов недоступна: её плеер не сообщает, сколько видео просмотрено.`,
  stale: "Урок изменили в другом окне — показана текущая версия.",
  failed: "Не удалось сохранить. Попробуйте ещё раз.",
  loadFailed: "Не удалось загрузить данные.",
  retry: "Повторить",
  loading: "Загрузка…",
  // Course screen
  modulesHeading: "Модули и уроки",
  moduleHeading: (no: number, title: string) => `Модуль ${no}. ${title}`,
  lessonLink: (no: number, title: string) => `Урок ${no}. ${title}`,
  lessonMeta: (state: string, min: number) => `${state} · ${min} мин`,
  noLessons: "В модуле пока нет уроков.",
  noModules: "В курсе пока нет модулей.",
  moduleTitle: "Название модуля",
  addModule: "Добавить модуль",
  lessonTitle: "Название урока",
  lessonDescription: "Описание",
  lessonTeaser: "Анонс",
  addLesson: "Добавить урок",
  presetHeading: "Пресет правил курса",
  presetHint:
    "Пресет задаёт правила курса одним выбором. Настройки, заданные в модулях, уроках и шагах, остаются.",
  presetApplied: (name: string) => `Применён: ${name}`,
  applyPreset: "Применить пресет",
  presetDone: (name: string, scope: "school" | "course" = "course") =>
    scope === "school"
      ? `Пресет «${name}» применён к школе. Настройки, заданные в курсах, модулях, уроках и шагах, сохранены.`
      : `Пресет «${name}» применён к курсу. Настройки, заданные в модулях, уроках и шагах, сохранены.`,
  presetEmpty: "Пресеты не найдены.",
} as const;

/** 024 EARS-20 — the lesson's test-out test, a section beside the steps. */
export const TEST_OUT_COPY = {
  heading: SETTING_LABEL["testOut.allowed"],
  about:
    "Врач сдаёт этот тест и получает зачёт за урок и пропущенные шаги до него.",
  off: `Врач не увидит этот тест, пока в правилах не включена настройка «${SETTING_LABEL["testOut.allowed"]}».`,
  add: "Добавить тест",
  newTest: "Новый тест",
  editLabel: "Изменить вопросы досрочной сдачи",
  remove: "Удалить тест",
  removeTitle: "Удалить тест досрочной сдачи?",
  removeText:
    "Вопросы теста удалятся. Зачёты, которые врачи уже получили по нему, останутся.",
  publishHead: (q: number) => `Досрочная сдача, вопрос ${q}`,
} as const;

/** EARS-5 — a scope level in words («Унаследовано от: курс»). */
export const LEVEL_LABEL: Record<LearningScopeKind, string> = {
  platform: "платформа",
  school: "школа",
  course: "курс",
  module: "модуль",
  lesson: "урок",
  step: "шаг",
};

/** EARS-6…8 — the editor's sections, each with its settings in reading order. */
export const SETTING_SECTIONS: readonly {
  title: string;
  keys: readonly LearningSettingKey[];
  /** The scopes that show the section; every scope without it. */
  levels?: readonly LearningScopeKind[];
}[] = [
  {
    title: "Прохождение",
    keys: [
      "completion.step",
      "completion.lesson",
      "completion.module",
      "completion.course",
      "viewed.video.percent",
      "viewed.podcast.percent",
    ],
  },
  {
    title: "Открытие и порядок",
    keys: ["unlock", "order", "lockedVisibility"],
  },
  {
    title: "Тесты",
    keys: [
      "test.threshold",
      "test.attempts",
      "test.pauseMin",
      "test.questions",
      "test.exitRequired",
      "test.entryRequired",
      "test.entryCounts",
      "testOut.allowed",
      "testOut.pauseMin",
      "repeat.allowed",
    ],
  },
  {
    title: "Засчитывание просмотра",
    keys: ["progress.maxPlaybackRate", "progress.slackSec"],
  },
  {
    title: "Курс",
    keys: [
      "course.deliveryMode",
      "course.moduleSize",
      "course.closingClub",
      "course.clubInCompletion",
      "club.onlinePresenceShare",
      "module.reward",
    ],
  },
  {
    title: "Школа",
    keys: ["school.mentoringEligibility"],
    levels: ["platform", "school"],
  },
];

/** The words of one enum setting's options, for its select. */
/**
 * The enum settings' choices in words — one source for the editor's select
 * and the value shown in a row (`settingValueInWords`).
 */
export const SETTING_OPTIONS = ENUM_WORDS;

export const UNLOCK_KIND_LABEL: Record<string, string> = {
  immediate: "сразу",
  "after-previous": "после предыдущего",
  "from-date": "с даты",
  expression: "по условию",
};

const doctorsGenitive = (n: number) =>
  n % 10 === 1 && n % 100 !== 11 ? "врача" : "врачей";

export const RULES_COPY = {
  heading: (kind: LearningScopeKind) =>
    ({
      platform: "Правила платформы",
      school: "Правила школы",
      course: "Правила курса",
      module: "Правила модуля",
      lesson: "Правила урока",
      step: "Правила шага",
    })[kind],
  hint: "Каждая настройка действует от ближайшего уровня, где она задана: шаг → урок → модуль → курс → школа → платформа.",
  setHere: "Задано здесь",
  inherited: (level: LearningScopeKind, preset: string | null) =>
    `Унаследовано от: ${LEVEL_LABEL[level]}${preset ? ` · пресет «${preset}»` : ""}`,
  willInherit: "Станет унаследованным после сохранения",
  edit: (label: string) => `Изменить: ${label}`,
  revert: (label: string) => `Вернуть унаследованное: ${label}`,
  editShort: "Изменить",
  revertShort: "Вернуть унаследованное",
  save: "Сохранить правила",
  discard: "Отменить изменения",
  presetHeldByDraft:
    "Сохраните или отмените изменения настроек, чтобы применить пресет.",
  saved: "Правила сохранены.",
  refused: "Правила не сохранены:",
  // A refused setting in words: the validator's own text is for API clients.
  invalidRule: "правило составлено неверно — проверьте условия.",
  invalidNumber: (min: number, max: number, integer: boolean) =>
    `укажите ${integer ? "целое " : ""}число от ${min} до ${max}.`,
  invalidValue: "такое значение не подходит.",
  stale: "Правила изменили в другом окне — показана текущая версия.",
  readOnly: {
    platform:
      "Правила платформы и пресеты меняет только редактор правил обучения.",
    published:
      "Правила опубликованного курса меняет только редактор правил обучения.",
    draft:
      "Правила курса-черновика меняют сотрудники, которые редактируют курс.",
  },
  unlimited: "без ограничений",
  allQuestions: "все",
  date: "Дата открытия",
  unlockKind: "Как открывается",
  // The completion-rule builder (EARS-6).
  ruleKind: "Вид правила",
  ruleKinds: {
    condition: "одно условие",
    all: "все условия",
    any: "любое из условий",
    nOf: "N из M",
  } as Record<string, string>,
  nOfN: "Сколько условий",
  condition: (path: string) => `Условие ${path}`,
  conditionPercent: (path: string) => `Условие ${path}, процент`,
  conditionTest: (path: string) => `Условие ${path}, тест`,
  groupKind: (path: string) => `Группа ${path}, вид`,
  removeCondition: (path: string) => `Убрать условие ${path}`,
  addCondition: "Добавить условие",
  addGroup: "Добавить группу",
  testKinds: { exit: "итоговый", entry: "входной" } as Record<string, string>,
  // The change dialog (EARS-31, owner D16).
  dialogTitle: "Изменение правил опубликованного курса",
  impact: (n: number) =>
    n === 0
      ? "Статус врачей не изменится."
      : `Изменится статус у ${n} ${doctorsGenitive(n)}.`,
  impactDetail: (toDone: number, toNotDone: number) =>
    `Станут пройденными: ${toDone} · перестанут быть пройденными: ${toNotDone}.`,
  /** 023 EARS-16 — a change that decides no completion: no question about it. */
  withoutChoice: "Эта настройка не влияет на прохождение: всё пройденное сохранится.",
  earnedLegend: "Что сделать с уже пройденным",
  keep: "Сохранить заработанные зачёты",
  keepHint: "Врачи, уже прошедшие элемент, сохраняют зачёт.",
  requireAgain: "Потребовать заново",
  requireAgainHint:
    "Зачёт решают новые правила: врачу может понадобиться пройти элемент снова.",
  apply: "Применить изменение",
  cancel: "Отмена",
  previewFailed:
    "Не удалось посчитать, кого затронет изменение. Попробуйте ещё раз.",
  // Presets on the platform scope (EARS-9, EARS-29).
  presetsHeading: "Пресеты",
  presetsHint:
    "Изменение пресета действует на следующие применения; курсы и школы, где он уже применён, не меняются.",
  editPreset: (name: string) => `Изменить пресет «${name}»`,
  savePreset: "Сохранить пресет",
  presetSaved: (name: string) => `Пресет «${name}» сохранён.`,
  removeFromPreset: (label: string) => `Убрать из пресета: ${label}`,
  addToPreset: "Добавить настройку",
  addToPresetNone: "Выберите настройку",
  stepRules: (no: number) => `Правила шага ${no}`,
} as const;

const RU_PLURAL = new Intl.PluralRules("ru-RU");
const DOCTORS: Partial<Record<Intl.LDMLPluralRule, string>> & { many: string } =
  {
    one: "врач",
    few: "врача",
    many: "врачей",
  };

/** An instant in Moscow time (the platform's clock, 020): «3 декабря 2026, 18:00». */
const MOSCOW_DATE_TIME = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
function moscowDateTime(iso: string): string {
  const part = Object.fromEntries(
    MOSCOW_DATE_TIME.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return `${part.day} ${part.month} ${part.year}, ${part.hour}:${part.minute}`;
}

const EVENT_HIDDEN_REASON: Record<LearningLessonEventHiddenReason, string> = {
  draft: "событие не опубликовано",
  hidden: "событие скрыто",
  "cancelled-before-publication": "событие отменено до публикации",
  removed: "событие удалено",
  "experts-only": "событие только для экспертов",
};

/**
 * The start of an event as the admin shows it (004 EARS-12): in person in the
 * time of its city, otherwise in МСК, always with the label.
 */
type EventStart = Pick<
  LearningLessonEventAdmin["event"],
  "startsAt" | "format" | "venueTimeZone"
>;
function eventStart({ startsAt, format, venueTimeZone }: EventStart): string {
  const { fullDate, time, zoneLabel } = formatEventTime({
    startsAt,
    participationFormat: format,
    venueTimeZone,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return `${fullDate}, ${time} ${zoneLabel}`;
}

type EventNamed = EventStart & { title: string };
/** Two events of one lesson may share a title: the date tells them apart. */
const eventNamed = (event: EventNamed): string =>
  `«${event.title}», ${eventStart(event)}`;

const MALFORMED_EMAIL = "Проверьте адрес почты.";

/** 024 EARS-61, EARS-65 — the events of a lesson on the composition screen. */
/** EARS-65 — a lesson published before and hidden now: shown before a click, and as the server's refusal. */
const LESSON_UNPUBLISHED =
  "Урок снят с публикации. Опубликуйте его, чтобы изменить обязательные события.";

export const LESSON_EVENT_COPY = {
  heading: "События урока",
  hint: "Врачи видят события после шагов урока. Изменения сразу видны и в опубликованном уроке.",
  requiredHint:
    "Без участия в обязательном событии курс не завершится; уроки от события не зависят.",
  /** EARS-65 — the staff member may not change what an ever-published course requires. */
  readOnly:
    "Обязательные события курса, который уже публиковали, меняет только редактор правил обучения.",
  lessonUnpublished: LESSON_UNPUBLISHED,
  /** EARS-65 — a lesson never published: the dialog has no choice about earned completions. */
  withoutChoice:
    "Обязательные события урока начнут действовать после его публикации. Врачи, которые к этому времени завершили курс, сохранят завершение.",
  none: "В уроке пока нет событий.",
  line: (no: number, title: string) => `${no} · ${title}`,
  facts: (event: EventStart, kind: string, format: string) =>
    `${eventStart(event)} · ${kind} · ${format}`,
  participation: {
    optional: "Участие по желанию",
    required: "Участие обязательно",
  } satisfies Record<LearningEventParticipation, string>,
  standsFor: (event: EventNamed) =>
    `Назначено вместо события ${eventNamed(event)}`,
  participationField: (no: number) => `Участие в событии ${no}`,
  addParticipation: "Участие в новом событии",
  option: {
    optional: "По желанию",
    required: "Обязательно",
    insteadOf: (event: EventNamed) => `Вместо события ${eventNamed(event)}`,
  },
  apply: "Изменить",
  applyLabel: (no: number) => `Изменить участие в событии ${no}`,
  needsAction: "Врачам, которые не участвовали, сейчас не в чем участвовать.",
  needsActionReason: {
    draft: "Событие не опубликовано. Опубликуйте его.",
    cancelled: "Событие отменено, другого вместо него нет.",
    hidden: "Событие скрыто.",
    removed: "Событие удалено.",
    "experts-only": "Событие только для экспертов.",
    passed: "Событие прошло.",
    "still-on-air":
      "Событие должно было закончиться, но всё ещё в эфире. Завершите его.",
  } satisfies Record<LearningLessonEventAction["reason"], string>,
  substitute: "Назначить другое событие",
  /** EARS-65 — one doctor's participation recorded by hand. */
  mark: {
    field: "Отметить участие врача: почта его аккаунта",
    hint: "Точный адрес, с которым врач входит на сайт.",
    /** Not the shape of an address; the server's refusal of one reads the same. */
    malformed: MALFORMED_EMAIL,
    open: "Отметить участие",
    confirmTitle: "Отметить участие врача?",
    confirm: (email: string, title: string) =>
      `Врачу ${email} будет засчитано участие в событии «${title}». Снять отметку нельзя.`,
    apply: "Отметить",
    cancel: "Отмена",
    recorded: (email: string, title: string) =>
      `Участие врача ${email} в событии «${title}» отмечено.`,
    already: (email: string, title: string) =>
      `Участие врача ${email} в событии «${title}» уже было отмечено вручную. Ничего не изменилось.`,
  },
  shown: "Врачи видят событие.",
  /** Cancelled after publication: it stays in the lesson and its page opens. */
  shownCancelled: "Врачи видят событие с пометкой «Отменено».",
  hiddenFrom: (reason: LearningLessonEventHiddenReason) =>
    `Врачи не видят событие: ${EVENT_HIDDEN_REASON[reason]}.`,
  up: "Выше",
  down: "Ниже",
  remove: "Убрать",
  upLabel: (no: number) => `Поднять событие ${no}`,
  downLabel: (no: number) => `Опустить событие ${no}`,
  removeLabel: (no: number) => `Убрать событие ${no} из урока`,
  field: "Событие",
  add: "Добавить событие",
  /** EARS-57 — the server's refusal messages in staff words. */
  refused: {
    [EVENT_REFUSED.unknown]: "Такого события нет — выберите другое.",
    [EVENT_REFUSED.removed]: "Событие удалено — выберите другое.",
    [EVENT_REFUSED.expertsOnly]:
      "Событие только для экспертов: врачам его показать нельзя.",
    [EVENT_REFUSED.hidden]: "Событие скрыто — сначала верните его.",
    [EVENT_REFUSED.cancelled]: "Событие отменено — выберите другое.",
    [EVENT_REFUSED.alreadyInLesson]: "Это событие уже есть в уроке.",
    [EVENT_REFUSED.substituteTargetUnknown]:
      "Обязательного события, которое нужно заменить, в уроке уже нет — обновите страницу.",
    [EVENT_REFUSED.substituteOfItself]:
      "Событие не может заменять само себя — выберите другое.",
    [EVENT_REFUSED.substituteTargetOptional]:
      "Это событие необязательное, замена ему не нужна.",
    [EVENT_REFUSED.substituteTargetIsSubstitute]:
      "Это событие само назначено вместо другого — замену назначают обязательному событию.",
    [EVENT_REFUSED.substituteHasSubstitutes]:
      "Вместо этого события уже назначены другие — сначала открепите их.",
    [EVENT_REFUSED.requiredStillAttendable]:
      "В обязательном событии ещё можно участвовать — замену назначают, когда оно прошло или отменено.",
    [EVENT_REFUSED.substituteStillAttendable]:
      "В назначенной замене ещё можно участвовать — новую назначают, когда она прошла или отменена.",
    [EVENT_REFUSED.substitutesAttached]:
      "Вместо этого события назначены другие — сначала открепите их.",
    [EVENT_REFUSED.lessonUnpublished]: LESSON_UNPUBLISHED,
    [EVENT_REFUSED.accountUnknown]:
      "Аккаунта с такой почтой нет — проверьте адрес.",
    [EVENT_REFUSED.markOfNotRequired]:
      "Участие отмечают вручную только у обязательного события.",
  } as Record<string, string>,
  /** A refusal with no words of its own, by the control it concerns. */
  refusedOther: {
    event: "Это событие нельзя добавить — выберите другое.",
    participation: "Такое участие сейчас нельзя задать — обновите страницу.",
    email: MALFORMED_EMAIL,
  },
};

/**
 * 023 EARS-26, EARS-27 — the school and course structure editor in staff
 * words. Never a price, a preset name or «бесплатно» (EARS-23 holds for the
 * doctor screens; the editor follows the same vocabulary).
 */
export const STRUCTURE_COPY = {
  // School editor
  schoolState: { draft: "Черновик", published: "Опубликована" },
  publishSchool: "Опубликовать школу",
  unpublishSchool: "Снять школу с публикации",
  schoolPublishedHint:
    "Школа видна врачам на сайте. Пока в ней нет опубликованного курса, врачи видят её как «скоро».",
  schoolOpenHint:
    "Школа видна врачам на сайте и открыта: в ней есть опубликованный курс.",
  schoolDraftHint: "Школа — черновик: врачи её не видят.",
  interestCount: (n: number) =>
    `Интерес к школе: ${n} ${DOCTORS[RU_PLURAL.select(n)] ?? DOCTORS.many}`,
  detailsHeading: "Данные школы",
  schoolTitle: "Название школы",
  schoolDescription: "Описание",
  soonNote: "Пометка «скоро»",
  soonNoteHint: "Видна врачам, пока в школе нет опубликованного курса.",
  communityUrl: "Ссылка на сообщество (https)",
  mentoringOffer: "Наставничество — текст предложения",
  internshipOffer: "Стажировка — текст предложения",
  factsLegend: "Факты «О школе» (до четырёх)",
  factLabel: (no: number) => `Факт ${no} — заголовок`,
  factText: (no: number) => `Факт ${no} — текст`,
  addFact: "Добавить факт",
  removeFact: (no: number) => `Убрать факт ${no}`,
  save: "Сохранить",
  saved: "Сохранено.",
  coursesHeading: "Курсы школы",
  noCourses: "В школе пока нет курсов.",
  courseUp: (title: string) => `Поднять курс «${title}»`,
  courseDown: (title: string) => `Опустить курс «${title}»`,
  newCourseHeading: "Новый курс",
  courseTitle: "Название курса",
  courseSlug: "Адрес курса (латиница, цифры и дефисы)",
  addCourse: "Создать курс",
  // Course editor
  toSchool: "К школе",
  courseDetailsHeading: "Данные курса",
  courseDescription: "Описание курса",
  academicHours: "Академических часов",
  documentLegend: "Документ по окончании курса",
  documentKind: {
    certificate: "Сертификат",
    "certificate-nmo": "Сертификат с баллами НМО",
    none: "Без документа",
  },
  documentPrerequisites: "Что нужно для документа",
  publishCourse: "Опубликовать курс",
  unpublishCourse: "Снять курс с публикации",
  courseState: { draft: "Черновик", published: "Опубликован" },
  moduleRename: (no: number) => `Новое название модуля ${no}`,
  rename: "Переименовать",
  moduleUp: (no: number) => `Поднять модуль ${no}`,
  moduleDown: (no: number) => `Опустить модуль ${no}`,
  // 023 EARS-1 / EARS-27 — the module's club (a 020 event)
  moduleClub: "Клуб модуля",
  moduleClubNone: "Клуб не выбран",
  moduleClubEvent: (event: EventNamed) =>
    `${event.title} · ${eventStart(event)}`,
  moduleClubRemoved: "Событие клуба удалено — выберите другое",
  pickClub: "Выберите событие",
  saveClub: "Сохранить клуб",
  clearClub: "Убрать клуб",
  clubEventRefused:
    "Клуб модуля: такого события нет или оно удалено — выберите другое.",
  // Refusals
  coursePublishRefused:
    "Курс нельзя опубликовать: в нём нет опубликованного урока. Опубликуйте хотя бы один урок.",
  slugTaken: "Этот адрес уже занят — выберите другой.",
  stale:
    "Данные изменили в другом окне — показана текущая версия, повторите изменение.",
  alreadyInState: "Состояние уже изменено — показана текущая версия.",
} as const;

/** 023 EARS-16, EARS-26 — the mentoring part of the school editor. */
export const MENTORING_COPY = {
  heading: "Наставничество",
  requestsHeading: "Заявки к наставнику",
  requests: (n: number) => `Заявки к наставнику: ${n}`,
  name: "Врач",
  noName: "Имя не указано",
  email: "Почта",
  requestedAt: "Дата заявки",
  at: (iso: string) => `${moscowDateTime(iso)} МСК`,
  empty: "Заявок пока нет",
  emptyHint:
    "Врач просит наставника на странице школы, когда в её данных есть предложение наставничества или стажировки.",
  loadFailed: "Не удалось загрузить заявки.",
  pages: "Страницы заявок",
  previous: "Назад",
  next: "Вперёд",
  page: (n: number) => `Страница ${n}`,
} as const;

/** 023 EARS-19 — the moderation of the graduate reviews. */
export const REVIEW_COPY = {
  heading: "Отзывы выпускников",
  hint: "После публикации отзыв виден всем на странице школы: рядом стоят специальность и город врача, имени нет. Опубликованный отзыв можно снять.",
  state: "Состояние",
  /** What the filter offers: the queue and what stands on the school pages. */
  states: { pending: "Ждут проверки", published: "Опубликованные" },
  total: {
    pending: (n: number) => `Ждут проверки: ${n}`,
    published: (n: number) => `Опубликовано: ${n}`,
  },
  at: (iso: string) => moscowDateTime(iso),
  stars: (n: number) => `Оценка: ${n} из 5`,
  author: (specialty: string | null, city: string | null) =>
    `Подпись на странице: ${reviewAuthorLine(specialty, city)}`,
  publish: "Опубликовать",
  reject: "Не публиковать",
  takeDown: "Снять с публикации",
  published: "Отзыв опубликован.",
  rejected: "Отзыв не опубликован. Врач может изменить его и отправить снова.",
  takenDown:
    "Отзыв снят с публикации. Врач может изменить его и отправить снова.",
  stale:
    "Врач изменил отзыв, пока вы его читали. Решение не сохранено: прочитайте новый текст.",
  decided: "Этот отзыв уже проверил другой сотрудник. Список обновлён.",
  failed: "Не удалось сохранить решение. Попробуйте ещё раз.",
  empty: {
    pending: "Все отзывы проверены",
    published: "Опубликованных отзывов нет",
  },
  emptyHint: {
    pending: "Новый отзыв появится здесь, когда его отправит врач, прошедший курс.",
    published: "Отзыв появится здесь после публикации.",
  },
  loadFailed: "Не удалось загрузить отзывы",
  pages: "Страницы отзывов",
  previous: "Назад",
  next: "Вперёд",
  page: (n: number) => `Страница ${n}`,
} as const;

/** 024 EARS-23 / EARS-28 — the doctors' feedback on the lesson's partner steps. */
export const FEEDBACK_COPY = {
  heading: "Отзывы врачей",
  hint: "Отзывы о партнёрских материалах урока, новые сверху. Имена врачей не показываются.",
  empty: "Отзывов пока нет",
  emptyHint: "Врачи оставляют отзывы на шагах с партнёрским материалом.",
  loadFailed: "Не удалось загрузить отзывы",
  total: (n: number) => `Всего отзывов: ${n}`,
  at: (iso: string) => moscowDateTime(iso),
  pages: "Страницы отзывов",
  previous: "Назад",
  next: "Вперёд",
  page: (n: number) => `Страница ${n}`,
} as const;

/** 024 EARS-42 (#4517) — the `interactive-series` editor on the lesson composition screen. */
export const SERIES_ADMIN_COPY = {
  heading: "Серия",
  intro: "Вступление",
  choiceHeading: "Заголовок выбора",
  prompt: "Строка подсказки",
  optionsLegend: "Варианты",
  optionsHint:
    "От двух до четырёх вариантов: эксперт из реестра и его подход в одну строку.",
  option: (n: number) => `Вариант ${n}`,
  expert: (n: number) => `Эксперт варианта ${n}`,
  approach: (n: number) => `Подход варианта ${n}`,
  expertPlaceholder: "Выберите эксперта",
  expertSearch: "Поиск эксперта",
  expertSearchHint: "Фамилия или имя",
  expertsEmpty: "Никого не нашли среди опубликованных экспертов.",
  expertsLoading: "Ищем…",
  expertsFailed: "Не удалось загрузить экспертов — попробуйте ещё раз.",
  expertRemoved: "[удалён]",
  noPhoto: "Нет фото в реестре",
  noPhotoHint:
    "Для публикации нужно фото эксперта — добавьте его в карточке эксперта.",
  optionUp: (n: number) => `Вариант ${n} выше`,
  optionDown: (n: number) => `Вариант ${n} ниже`,
  removeOption: (n: number) => `Удалить вариант ${n}`,
  addOption: "Добавить вариант",
  atMost: "В серии не больше четырёх вариантов.",
  atLeast: "В серии не меньше двух вариантов.",
  published:
    "Урок опубликован: варианты серии нельзя удалить или добавить — снимите урок с публикации, чтобы добавить вариант.",
  played: "Этот вариант уже смотрели врачи — удалить его нельзя.",
  save: "Сохранить серию",
  sources: "Видео частей",
  sourcesHint: "Видео каждой части задаётся после сохранения серии.",
  branch: (n: number) => `Ветка варианта ${n}`,
  partSource: (provider: string, ref: string, sec: number) =>
    `Видео: ${provider}, ${ref}, ${sec} с`,
  partNoSource: "Видео не задано",
  savedOptionFirst: "Сохраните серию, чтобы задать видео этой ветки.",
  preview: "Предпросмотр",
  hidePreview: "Скрыть предпросмотр",
  previewUnavailable:
    "Предпросмотр появится, когда у вступления и у каждой ветки будет видео.",
  previewHint:
    "Так шаг увидит врач. Выбор в предпросмотре ничего не записывает.",
  /** EARS-36 — what a refused publish still needs of a series step. */
  publishNeed: {
    introSource: "укажите площадку, ссылку и длину видео вступления.",
    heading: "напишите заголовок выбора.",
    prompt: "напишите строку подсказки.",
    options: "добавьте хотя бы два варианта.",
    expertUnpublished: "выберите опубликованного эксперта из реестра.",
    expertNoPhoto:
      "у эксперта нет фото в реестре — добавьте его в карточке эксперта.",
    approach: "напишите подход.",
    branchSource: "укажите площадку, ссылку и длину видео ветки.",
  },
  /** EARS-35 — what a refused series write needs, by field. */
  writeNeed: {
    expertId: "выберите опубликованного эксперта из реестра",
    approach: "напишите подход в одну строку, до 120 знаков",
    partId: "часть не из этой серии — обновите страницу",
    removal:
      "вариант, который уже смотрели врачи или который есть в опубликованном уроке, удалить нельзя",
  },
} as const;

/**
 * 024 EARS-45 / EARS-46 — the `VideoUpload` field of a `video` step and of a
 * series part: the upload, its handoff to Kinescope, and why it failed.
 */
export const VIDEO_UPLOAD_COPY = {
  legend: "Видео в Kinescope",
  pick: "Видеофайл",
  start: "Загрузить видео",
  hint: "Файл уходит в хранилище платформы и оттуда в Kinescope. Прежний источник играет, пока новое видео не будет готово.",
  none: "Видео ещё не загружали.",
  file: (name: string, bytes: number) =>
    `${name} · ${bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace(".", ",")} ГБ` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} МБ`}`,
  state: {
    uploading: "Загружается в хранилище",
    sending: "Передаётся в Kinescope",
    processing: "Kinescope обрабатывает видео",
    done: "Готово — видео играет в уроке",
    error: "Ошибка",
  },
  uploadedShare: (percent: number) => `Загружено ${percent}\u00a0%`,
  reason: {
    abandoned: "загрузка не завершилась — загрузите файл заново",
    refused: "Kinescope не принял видео",
    "processing-failed": "Kinescope не смог обработать видео",
    "gave-up": "Kinescope не закончил обработку за отведённое время",
  },
  resend: "Отправить заново",
  refresh: "Обновить состояние",
  failed: {
    start: "Загрузку не удалось начать.",
    part: "Файл не загрузился в хранилище — проверьте соединение и загрузите заново.",
    complete: "Хранилище не подтвердило файл — загрузите заново.",
    resend: "Повторную отправку не удалось начать.",
  },
  field: {
    contentType: "Это не видеофайл — выберите файл с видео.",
    sizeBytes: "Файл больше допустимого размера.",
    parts: "Хранилище приняло файл не целиком — загрузите заново.",
  } as Record<string, string>,
  publishNeed: "видео ещё не готово в Kinescope — дождитесь «Готово».",
} as const;
