import {
  LEARNING_SETTING_SCHEMAS,
  type LearningQuestionFormat,
  type LearningScopeKind,
  type LearningSettingKey,
  type LearningStepAdmin,
} from "@ds/schemas";
import { z } from "zod";

import {
  ADMIN_COPY,
  LESSON_EVENT_COPY,
  VIDEO_UPLOAD_COPY,
  FIELD_LABEL,
  questionFieldNeed,
  RULES_COPY,
  SERIES_ADMIN_COPY as SC,
  SETTING_LABEL,
  STRUCTURE_COPY,
  TEST_OUT_COPY,
} from "./admin-copy";
import { contentRefusalLine, type ContentForm } from "./content-copy";
import { asRefusal } from "./transport";

// 024 EARS-4 / EARS-28 — a refusal in the staff member's words. The server
// names each missing item of a publish (`409 PUBLISH_REQUIREMENTS_NOT_MET`) by
// path: `steps`, `steps.<i>.media`, `steps.<i>.source`, `steps.<i>.<payload
// field>`, `exitTest`, `entryTest`, `testOut.questions.<i>.<field>`; every other refusal names its field errors.

const PARTNER_PATH = "partnerOrganisationId";

/**
 * A question's field in a refusal: of a test step (`payload.questions.…`), of a
 * test-out test's write (`questions.…`) or of its publish (`testOut.questions.…`).
 */
export const QUESTION_PATH =
  /^(?:payload\.|testOut\.)?questions\.(\d+)\.([A-Za-z]+)/;

/** EARS-4 / EARS-32 — what a publish needs of a test question; null for any other path. */
function questionPublishNeed(
  path: string,
  head: (no: number) => string,
): string | null {
  const q = QUESTION_PATH.exec(path);
  if (!q) return null;
  const need =
    q[2] === "image"
      ? "загрузите картинку с описанием"
      : questionFieldNeed(q[2]!, null);
  return `${head(Number(q[1]) + 1)}: ${need}.`;
}

/** 024 EARS-28 — the partner field's own error of a refused step write, or null. */
export function partnerRefusal(error: unknown): string | null {
  const refused = (asRefusal(error).fieldErrors ?? []).some(
    ({ path }) => path === PARTNER_PATH,
  );
  return refused ? ADMIN_COPY.partnerUnknown : null;
}

/** The control of the lesson's events each field error concerns (EARS-57, EARS-65). */
const LESSON_EVENT_FIELD = {
  eventId: "event",
  participation: "participation",
  substituteForId: "participation",
  email: "email",
  lessonEventId: "email",
} as const;

/** 024 EARS-57, EARS-61, EARS-65 — a refused change of a lesson's events: its control and why, in staff words. */
export interface LessonEventRefusal {
  field: (typeof LESSON_EVENT_FIELD)[keyof typeof LESSON_EVENT_FIELD];
  text: string;
}

function lessonEventFieldError(
  path: string,
  message: string,
): LessonEventRefusal | null {
  if (!Object.hasOwn(LESSON_EVENT_FIELD, path)) return null;
  const field = LESSON_EVENT_FIELD[path as keyof typeof LESSON_EVENT_FIELD];
  const { refused, refusedOther } = LESSON_EVENT_COPY;
  return { field, text: refused[message] ?? refusedOther[field] };
}

/** Null for any other refusal. */
export function lessonEventRefusal(error: unknown): LessonEventRefusal | null {
  for (const { path, message } of asRefusal(error).fieldErrors ?? []) {
    const refusal = lessonEventFieldError(path, message);
    if (refusal) return refusal;
  }
  return null;
}

/** The items of a refused publish, or null for any other refusal. */
export function publishRefusalItems(
  error: unknown,
  steps: readonly LearningStepAdmin[],
): string[] | null {
  const r = asRefusal(error);
  if (r.errorCode !== "PUBLISH_REQUIREMENTS_NOT_MET") return null;
  return (r.fieldErrors ?? []).map(({ path, message }) => {
    if (path === "steps") return "В уроке нет ни одного шага.";
    if (path === "exitTest")
      return "Правила курса требуют итоговый тест — добавьте шаг «Тест».";
    if (path === "entryTest") return "Правила курса требуют входной тест.";
    const m = /^steps\.(\d+)\.(.+)$/.exec(path);
    if (m) {
      const i = Number(m[1]);
      const head = `Шаг ${i + 1}${steps[i] ? ` «${steps[i]!.title}»` : ""}`;
      if (m[2] === "media") return `${head}: загрузите файл.`;
      if (m[2] === "source")
        return `${head}: укажите площадку и ссылку на видео.`;
      // EARS-4 / EARS-36 — a video upload not yet `done` (the step's or a part's).
      if (m[2] === "videoUpload" || m[2]!.startsWith("partVideoUploads."))
        return `${head}: ${VIDEO_UPLOAD_COPY.publishNeed}`;
      const series = seriesPublishNeed(m[2]!, message);
      if (series) return `${head}${series}`;
      // EARS-4 / EARS-32 — a test question: its image or one of its fields.
      return (
        questionPublishNeed(m[2]!, (no) => `${head}, вопрос ${no}`) ??
        `${head}: проверьте содержимое шага (${message}).`
      );
    }
    return questionPublishNeed(path, TEST_OUT_COPY.publishHead) ?? message;
  });
}

/**
 * The field errors of a refused write, each as «Поле: сообщение»; a test
 * question's field ({@link QUESTION_PATH}) as «Вопрос N: what it needs».
 */
export function refusedFieldLines(
  error: unknown,
  formatAt: (qi: number) => LearningQuestionFormat | null = () => null,
  form?: ContentForm,
): string[] {
  const r = asRefusal(error);
  if (r.errorCode === "RESOURCE_BUSY") return [ADMIN_COPY.busy];
  return (r.fieldErrors ?? []).map(({ path, message }) => {
    const content = contentRefusalLine(path, form);
    if (content) return content;
    const q = QUESTION_PATH.exec(path);
    if (q) {
      const qi = Number(q[1]);
      return `Вопрос ${qi + 1}: ${questionFieldNeed(q[2]!, formatAt(qi))}`;
    }
    const series = seriesWriteLine(path, message);
    if (series) return series;
    const event = lessonEventFieldError(path, message);
    if (event) return event.text;
    // EARS-18 — a lesson holds one entry test.
    if (path === "payload.kind") return ADMIN_COPY.secondEntryTest;
    // 023 EARS-22 / 024 EARS-28 — the picked partner left the 032 registry.
    const field = path.split(".")[0] ?? path;
    if (path === PARTNER_PATH && message === "unknown organisation")
      return `${FIELD_LABEL[path]}: ${ADMIN_COPY.partnerUnknown}`;
    return `${FIELD_LABEL[field] ?? path}: ${message}`;
  });
}

/**
 * EARS-36 — a missing series item of a publish (`payload.intro.source`,
 * `payload.choice.*`, `payload.options[.<i>.<field>]`), as the tail after
 * «Шаг N «…»»; null for any other path.
 */
function seriesPublishNeed(path: string, message: string): string | null {
  const need = SC.publishNeed;
  if (path === "payload.intro.source") return `: ${need.introSource}`;
  if (path === "payload.choice.heading") return `: ${need.heading}`;
  if (path === "payload.choice.prompt") return `: ${need.prompt}`;
  if (path === "payload.options") return `: ${need.options}`;
  const o = /^payload\.options\.(\d+)\.(expertId|approach|source)$/.exec(path);
  if (!o) return null;
  const tail =
    o[2] === "approach"
      ? need.approach
      : o[2] === "source"
        ? need.branchSource
        : message.includes("photo")
          ? need.expertNoPhoto
          : need.expertUnpublished;
  return `, ${SC.option(Number(o[1]) + 1).toLowerCase()}: ${tail}`;
}

/** EARS-35 — a refused series write's field error in words; null for any other path. */
function seriesWriteLine(path: string, message: string): string | null {
  if (path === "payload.choice.heading")
    return `${SC.choiceHeading}: ${message}`;
  if (path === "payload.choice.prompt") return `${SC.prompt}: ${message}`;
  if (path === "payload.options")
    return `${SC.optionsLegend}: ${SC.writeNeed.removal}`;
  const o = /^payload\.options\.(\d+)\.(expertId|approach|partId)$/.exec(path);
  if (o) {
    const n = Number(o[1]) + 1;
    if (o[2] === "expertId")
      return `${SC.option(n)}, эксперт: ${SC.writeNeed.expertId}`;
    if (o[2] === "approach")
      return `${SC.option(n)}, подход: ${SC.writeNeed.approach}`;
    return `${SC.option(n)}: ${SC.writeNeed.partId}`;
  }
  if (path === "payload.intro.partId")
    return `${SC.intro}: ${SC.writeNeed.partId}`;
  return null;
}

/** A step write refused because the lesson is published (EARS-4). */
export function isPublishedRefusal(error: unknown): boolean {
  return asRefusal(error).errorCode === "INVALID_TRANSITION";
}

export function isStale(error: unknown): boolean {
  const r = asRefusal(error);
  return r.statusCode === 412 || r.errorCode === "PRECONDITION_FAILED";
}

/**
 * EARS-29 — a refused rules write in the staff member's words: the validator
 * names `values.<setting key>[.<node path>]`, and setting keys hold dots
 * themselves, so the longest key the path starts with names the setting.
 */
export function rulesRefusalLines(error: unknown): string[] {
  if (asRefusal(error).errorCode === "RESOURCE_BUSY") return [ADMIN_COPY.busy];
  const keys = (Object.keys(SETTING_LABEL) as LearningSettingKey[]).sort(
    (a, b) => b.length - a.length,
  );
  return (asRefusal(error).fieldErrors ?? []).map(({ path, message }) => {
    const rest = path.startsWith("values.") ? path.slice(7) : path;
    const key = keys.find((k) => rest === k || rest.startsWith(`${k}.`));
    if (key) return `${SETTING_LABEL[key]}: ${settingRefusal(key)}`;
    return `${FIELD_LABEL[rest.split(".")[0] ?? rest] ?? path}: ${message}`;
  });
}

/** What a refused setting needs, read from its value schema. */
function settingRefusal(key: LearningSettingKey): string {
  if (key.startsWith("completion.")) return RULES_COPY.invalidRule;
  const schema = LEARNING_SETTING_SCHEMAS[key];
  if (
    schema instanceof z.ZodNumber &&
    schema.minValue !== null &&
    schema.maxValue !== null
  )
    return RULES_COPY.invalidNumber(
      schema.minValue,
      schema.maxValue,
      schema.isInt,
    );
  return RULES_COPY.invalidValue;
}

/**
 * EARS-30 — a write refused for the scope's authority (403), as the one-line
 * reason the editor shows read-only; null for any other refusal.
 */
export function authorityRefusal(
  error: unknown,
  scopeKind: LearningScopeKind,
): string | null {
  const code = asRefusal(error).errorCode;
  if (code === "LEARNING_RULES_EDITOR_REQUIRED")
    return scopeKind === "platform"
      ? RULES_COPY.readOnly.platform
      : RULES_COPY.readOnly.published;
  if (code === "PLATFORM_ADMIN_REQUIRED") return RULES_COPY.readOnly.draft;
  return null;
}

/**
 * 023 EARS-26…EARS-28 — a refused structure write (school, course, module) in
 * the staff member's words: a stale version, a taken slug, an empty course's
 * publish, an already-made transition, a module club's unknown or removed
 * event; otherwise its field errors.
 */
export function structureRefusalLines(error: unknown): string[] {
  const r = asRefusal(error);
  if (isStale(error)) return [STRUCTURE_COPY.stale];
  if (r.errorCode === "SLUG_CONFLICT") return [STRUCTURE_COPY.slugTaken];
  if (r.errorCode === "PUBLISH_REQUIREMENTS_NOT_MET")
    return [STRUCTURE_COPY.coursePublishRefused];
  if (r.errorCode === "INVALID_TRANSITION")
    return [STRUCTURE_COPY.alreadyInState];
  if ((r.fieldErrors ?? []).some(({ path }) => path === "clubEventId"))
    return [STRUCTURE_COPY.clubEventRefused];
  return refusedFieldLines(error);
}
