import {
  LEARNING_CARDS_MAX,
  LEARNING_CASE_OPTIONS_MAX,
  LEARNING_CASE_OPTIONS_MIN,
  LEARNING_CASE_STAGES_MAX,
  LEARNING_PODCAST_MEDIA_MAX_BYTES,
} from "@ds/schemas";

import { QUESTION_IMAGE } from "../catalog/question-formats";
import { plural } from "../ui/learning-ui-copy";

// 024 EARS-28 — the staff words of the card, case and podcast steps.

const mb = (bytes: number) => Math.round(bytes / 1024 ** 2);

/** «12 мин 5 с» — a podcast's stored length. */
const lengthText = (sec: number) =>
  [
    sec >= 60 ? `${Math.floor(sec / 60)} мин` : "",
    sec % 60 ? `${sec % 60} с` : "",
  ]
    .filter(Boolean)
    .join(" ");

export const CONTENT_COPY = {
  charactersLeft: (left: number) =>
    left < 0 ? `Лишних знаков: ${-left}` : `Осталось знаков: ${left}`,
  unsaved: "Есть несохранённые изменения.",
  revert: "Вернуть сохранённое",
  staleStep:
    "Этот шаг изменили в другом окне, поэтому ваше изменение не сохранено. Проверьте шаг и повторите.",
  staleDraft:
    "Этот шаг изменили в другом окне, а ваша правка осталась в форме. Если сохраните её, она заменит изменение из другого окна. Чтобы увидеть то изменение, нажмите «Вернуть сохранённое» — ваша правка пропадёт.",
  preview: "Предпросмотр",
  hidePreview: "Скрыть предпросмотр",
  previewHint:
    "Так врач увидит последнюю сохранённую версию шага. Предпросмотр ничего не записывает.",
  previewNoImages: "Картинки карточек в предпросмотре не показываются.",

  // Cards.
  cardsSize: (n: number) =>
    `${n} ${plural(n, "карточка", "карточки", "карточек")}`,
  cardsLegend: "Карточки",
  cardsHint: `От одной до ${LEARNING_CARDS_MAX} карточек. Врач листает их по одной в этом порядке.`,
  card: (n: number) => `Карточка ${n}`,
  cardTitle: (n: number) => `Карточка ${n}: заголовок`,
  cardText: (n: number) => `Карточка ${n}: текст`,
  cardUp: (n: number) => `Поднять карточку ${n}`,
  cardDown: (n: number) => `Опустить карточку ${n}`,
  removeCard: (n: number) => `Удалить карточку ${n}`,
  addCard: "Добавить карточку",
  cardsAtMost: `В шаге не больше ${LEARNING_CARDS_MAX} карточек.`,
  cardsAtLeast: "В шаге должна быть хотя бы одна карточка.",
  saveCards: "Сохранить карточки",
  cardImageAfterSave:
    "Картинку можно добавить после сохранения карточки — в списке шагов.",
  cardImageNone: "Без картинки",
  cardImageSet: (alt: string) => `Картинка: ${alt}`,
  cardImageFile: (n: number) => `Карточка ${n}: картинка (необязательно)`,
  cardImageAlt: (n: number) => `Карточка ${n}: описание картинки`,
  cardImageAltHint:
    "К картинке нужно описание: его услышит врач, который пользуется программой чтения с экрана.",
  cardImageUpload: "Загрузить картинку",
  cardImageReplace: "Заменить картинку",
  cardImageUploadLabel: (n: number) => `Загрузить картинку карточки ${n}`,
  cardImageReplaceLabel: (n: number) => `Заменить картинку карточки ${n}`,
  cardImageRemove: "Убрать картинку",
  cardImageRemoveLabel: (n: number) => `Убрать картинку карточки ${n}`,

  // Clinical case.
  caseSize: (n: number) => `${n} ${plural(n, "этап", "этапа", "этапов")}`,
  stagesLegend: "Этапы случая",
  stagesHint: `От одного до ${LEARNING_CASE_STAGES_MAX} этапов. Врач видит их по одному в этом порядке.`,
  stage: (n: number) => `Этап ${n}`,
  stageText: (n: number) => `Этап ${n}: текст`,
  stageAsks: (n: number) => `Этап ${n}: задать врачу вопрос`,
  stageReview:
    "Верный вариант здесь не отмечают: разбор ответа напишите в тексте следующего этапа.",
  stageReviewMissing:
    "Это последний этап. Добавьте после него этап с разбором, иначе врач разбора не увидит.",
  stagePrompt: (n: number) => `Этап ${n}: вопрос`,
  stageOptions: (n: number) => `Этап ${n}: варианты ответа`,
  stageOptionsHint: `От ${LEARNING_CASE_OPTIONS_MIN} до ${LEARNING_CASE_OPTIONS_MAX} вариантов.`,
  stageOption: (n: number, o: number) => `Этап ${n}, вариант ${o}`,
  stageUp: (n: number) => `Поднять этап ${n}`,
  stageDown: (n: number) => `Опустить этап ${n}`,
  removeStage: (n: number) => `Удалить этап ${n}`,
  addStage: "Добавить этап",
  addStageOption: "Добавить вариант",
  addStageOptionLabel: (n: number) => `Добавить вариант к этапу ${n}`,
  removeStageOption: (n: number, o: number) =>
    `Удалить вариант ${o} этапа ${n}`,
  stagesAtMost: `В случае не больше ${LEARNING_CASE_STAGES_MAX} этапов.`,
  stagesAtLeast: "В случае должен быть хотя бы один этап.",
  saveCase: "Сохранить случай",

  // Podcast.
  podcastSize: (sec: number) => `Запись: ${lengthText(sec)}`,
  podcastFile: "Аудиофайл",
  podcastFileHint: `MP3 или M4A, до ${mb(LEARNING_PODCAST_MEDIA_MAX_BYTES)} МБ. Файл можно загрузить и позже, но без него урок не опубликовать.`,
  podcastPicked: (name: string, bytes: number) =>
    `Выбран файл: ${name}, ${Math.max(1, mb(bytes))} МБ`,
  podcastLength: "Длина записи, секунд",
  podcastLengthHint:
    "Подставится из файла, когда вы его выберете; число можно исправить.",
  podcastLengthUnread:
    "Не удалось прочитать длину из файла — укажите её сами.",
  companion: "Подкаст к уроку",
  companionHint:
    "Такой подкаст врач слушает на любом шаге урока. В уроке он может быть только один.",
  savePodcast: "Сохранить подкаст",
  uploading: "Файл загружается",
  uploaded: (pct: number) => `${pct}\u00a0%`,
  podcastUploadFailed:
    "Файл не загрузился. Он остался выбранным в шаге — загрузите его ещё раз.",
  addedWithoutFile: "Шаг добавлен, но файл не принят:",
  savedWithoutFile: "Шаг сохранён, но файл не принят:",
} as const;

const IMAGE_NEED = `нужна картинка PNG, JPEG или WebP до ${mb(QUESTION_IMAGE.maxBytes)} МБ`;
const AUDIO_NEED = `нужен файл MP3 или M4A до ${mb(LEARNING_PODCAST_MEDIA_MAX_BYTES)} МБ`;
const FOREIGN = "обновите страницу: состав шага изменили в другом окне";

/** A refused field: its name on the form and what it needs. */
interface FieldNeed {
  label: string;
  need: string;
}

function fieldNeed(path: string): FieldNeed | null {
  const c = CONTENT_COPY;
  if (path === "companion")
    return {
      label: c.companion,
      need: "в уроке уже есть такой подкаст — сначала снимите отметку с него",
    };
  if (path === "payload.cards")
    return { label: c.cardsLegend, need: `нужно от одной до ${LEARNING_CARDS_MAX}` };
  const card = /^payload\.cards\.(\d+)(?:\.(\w+))?$/.exec(path);
  if (card) {
    const n = Number(card[1]) + 1;
    if (card[2] === "title")
      return { label: c.cardTitle(n), need: "напишите заголовок, до 200 знаков" };
    if (card[2] === "text")
      return { label: c.cardText(n), need: "напишите текст, до 2000 знаков" };
    return { label: c.card(n), need: FOREIGN };
  }
  if (path === "payload.stages")
    return { label: c.stagesLegend, need: `нужно от одного до ${LEARNING_CASE_STAGES_MAX}` };
  const stage = /^payload\.stages\.(\d+)(?:\.(.+))?$/.exec(path);
  if (stage) {
    const n = Number(stage[1]) + 1;
    const field = stage[2] ?? "";
    if (field === "text")
      return { label: c.stageText(n), need: "напишите текст, до 4000 знаков" };
    if (field === "question.prompt")
      return { label: c.stagePrompt(n), need: "напишите вопрос, до 500 знаков" };
    if (field === "question.options")
      return {
        label: c.stageOptions(n),
        need: `нужно от ${LEARNING_CASE_OPTIONS_MIN} до ${LEARNING_CASE_OPTIONS_MAX}`,
      };
    const option = /^question\.options\.(\d+)\.label$/.exec(field);
    if (option)
      return {
        label: c.stageOption(n, Number(option[1]) + 1),
        need: "напишите вариант, до 300 знаков",
      };
    return { label: c.stage(n), need: FOREIGN };
  }
  return null;
}

/** The form a refused write came from, where the path alone does not tell: a podcast, or a card's image. */
export type ContentForm = "podcast" | { cardNo: number };

function formNeed(path: string, form: ContentForm): FieldNeed | null {
  const c = CONTENT_COPY;
  if (form === "podcast") {
    if (path === "file") return { label: c.podcastFile, need: AUDIO_NEED };
    if (path === "payload.durationSec")
      return {
        label: c.podcastLength,
        need: "укажите целое число секунд, от 1 до 86\u00a0400",
      };
    return null;
  }
  if (path === "file")
    return { label: c.cardImageFile(form.cardNo), need: IMAGE_NEED };
  if (path === "alt")
    return {
      label: c.cardImageAlt(form.cardNo),
      need: "напишите описание, до 500 знаков",
    };
  return null;
}

const needOf = (path: string, form?: ContentForm): FieldNeed | null =>
  (form ? formNeed(path, form) : null) ?? fieldNeed(path);

/** «Поле: что нужно» of a refused field, or null for a field of another form. */
export function contentRefusalLine(
  path: string,
  form?: ContentForm,
): string | null {
  const at = needOf(path, form);
  return at ? `${at.label}: ${at.need}` : null;
}

/** One form's refused fields: what each needs, by the server's path. */
export type ContentErrors = Readonly<Record<string, string>>;

export function contentErrorsOf(
  fieldErrors: readonly { path: string }[],
  form?: ContentForm,
): ContentErrors {
  return Object.fromEntries(
    fieldErrors.flatMap(({ path }) => {
      const at = needOf(path, form);
      return at
        ? [[path, `${at.need.charAt(0).toUpperCase()}${at.need.slice(1)}.`]]
        : [];
    }),
  );
}
