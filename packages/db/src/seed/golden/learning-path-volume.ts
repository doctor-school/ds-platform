// #4172 — the long learning paths at volume.
//
// The school volumes (`learning-volume.ts`, #4164) give every course ONE module,
// so a slot could not show the canvas path «с десятками шагов и дюжиной
// модулей»: the module headers, the long scroll, a locked tail. This published
// school carries two courses at the canvas volume switches — 12 and 30 modules,
// two or three lessons each — written as the admin path writes them: a video
// (the golden course's provider source), on every other lesson the golden memo
// download (no new media object), and an exit test closing every lesson, its
// questions and options as `learning_tests` / `learning_questions` /
// `learning_options` rows (`createStep` → `writeTest`). The course layer carries
// the volume courses' own values (`GOLDEN_VOLUME_COURSE_RULES`), which makes the
// lessons publishable (held by `packages/learning/src/golden-school-volume.test.ts`).
//
// No facts: a fresh doctor opens the path from its first step.
//
// Ordinals continue the scheme of `goldenLearningVolumeOrdinal` as school index
// 4 (`5001`, `5002` for the courses) with one more decimal level for the module,
// so no id meets a #4164 one: module `course·100 + m`, lesson `module·10 + l`,
// step `lesson·10 + s`, question `step·10 + q`, option `question·10 + o`.

import type {
  learningCourses,
  learningLessons,
  learningModules,
  learningOptions,
  learningQuestionItems,
  learningQuestionPairs,
  learningQuestions,
  learningSchools,
  learningSteps,
  learningTests,
} from "../../schema/learning.js";
import { golden, goldenUuid, GOLDEN_GROUP } from "./ids.js";
import {
  goldenCourseMemoPdf,
  GOLDEN_COURSE_MEMO_CONTENT_TYPE,
  GOLDEN_COURSE_MEMO_KEY,
  GOLDEN_EXIT_QUESTIONS,
} from "./learning.js";
import {
  goldenDirectionId,
  goldenVolumeExpertId,
  GOLDEN_VOLUME_ORDINAL_BASE,
} from "./volume.js";

/** The long-path school: a volume ordinal of its group (named schools are 1, 11–14). */
export const GOLDEN_LEARNING_PATH_SCHOOL = Object.freeze({
  id: goldenUuid(GOLDEN_GROUP.learningSchools, GOLDEN_VOLUME_ORDINAL_BASE + 5),
  slug: "golden-school-clinical-cardiology",
});

/** The two long courses: the canvas switches «дюжина модулей» and 30. */
export const GOLDEN_LEARNING_PATH_COURSES = Object.freeze([
  Object.freeze({
    id: goldenUuid(GOLDEN_GROUP.learningCourses, 5001),
    slug: "golden-course-clinical-cardiology-12",
    modules: 12,
  }),
  Object.freeze({
    id: goldenUuid(GOLDEN_GROUP.learningCourses, 5002),
    slug: "golden-course-clinical-cardiology-30",
    modules: 30,
  }),
]);

/** Module topics, walked in order; a 30-module course takes them twice with a part number. */
const MODULE_TOPICS = [
  "Анатомия и физиология сердца",
  "ЭКГ: основы",
  "ЭКГ: нарушения ритма",
  "Артериальная гипертензия",
  "Ишемическая болезнь сердца",
  "Острый коронарный синдром",
  "Сердечная недостаточность",
  "Фибрилляция предсердий",
  "Клапанные пороки",
  "Кардиомиопатии",
  "Дислипидемии",
  "Профилактика и реабилитация",
  "Лёгочная гипертензия",
  "Миокардиты и перикардиты",
  "Синкопальные состояния",
] as const;

const LESSON_TITLES = [
  "Ключевые понятия",
  "Диагностика",
  "Лечение и наблюдение",
] as const;

/** Two lessons, then three, alternating down the course. */
export function goldenLearningPathLessonCount(module: number): number {
  return 2 + (module % 2);
}

export interface GoldenLearningPathVolume {
  learningSchools: (typeof learningSchools.$inferInsert)[];
  learningCourses: (typeof learningCourses.$inferInsert)[];
  learningModules: (typeof learningModules.$inferInsert)[];
  learningLessons: (typeof learningLessons.$inferInsert)[];
  learningSteps: (typeof learningSteps.$inferInsert)[];
  learningTests: (typeof learningTests.$inferInsert)[];
  learningQuestions: (typeof learningQuestions.$inferInsert)[];
  learningOptions: (typeof learningOptions.$inferInsert)[];
  /** 024 EARS-32 — the `order` items and `match` pairs (`GOLDEN_FORMAT_QUESTIONS`). */
  learningQuestionItems: (typeof learningQuestionItems.$inferInsert)[];
  learningQuestionPairs: (typeof learningQuestionPairs.$inferInsert)[];
  /** The course ids whose own layer the caller writes (`GOLDEN_VOLUME_COURSE_RULES`). */
  ownLayerCourseIds: string[];
}

/** Builds the long-path school; `created` is the dataset's creation instant. */
export function buildGoldenLearningPathVolume(
  created: Date,
): GoldenLearningPathVolume {
  const projectId = golden.projects.publishedSchool.id;
  const stamps = { version: 1, createdAt: created, updatedAt: created };
  const memoBytes = goldenCourseMemoPdf().byteLength;
  const out: GoldenLearningPathVolume = {
    learningSchools: [
      {
        id: GOLDEN_LEARNING_PATH_SCHOOL.id,
        directionId: goldenDirectionId("cardiology"),
        // The named cardiology school already holds (cardiology, the published
        // expert), and `learning_schools_direction_expert_key` allows one school
        // per pair: the long paths are led by the first volume expert, a head of
        // cardiology (`VOLUME_EXPERTS[0]`).
        leadExpertId: goldenVolumeExpertId(0),
        projectId,
        slug: GOLDEN_LEARNING_PATH_SCHOOL.slug,
        title: "Школа клинической кардиологии",
        state: "published",
        description:
          "Два больших курса по кардиологии: от ЭКГ и гипертензии до сердечной недостаточности и реабилитации — с тестом после каждого урока.",
        facts: [
          { label: "Формат", text: "Видеоуроки, памятки и тесты" },
          { label: "Для кого", text: "Кардиологи и терапевты" },
          { label: "Документ", text: "Сертификат с баллами НМО" },
        ],
        ...stamps,
      },
    ],
    learningCourses: [],
    learningModules: [],
    learningLessons: [],
    learningSteps: [],
    learningTests: [],
    learningQuestions: [],
    learningOptions: [],
    learningQuestionItems: [],
    learningQuestionPairs: [],
    ownLayerCourseIds: [],
  };

  GOLDEN_LEARNING_PATH_COURSES.forEach((course, c) => {
    const courseOrdinal = 5001 + c;
    const lessonsTotal = Array.from({ length: course.modules }, (_, m) =>
      goldenLearningPathLessonCount(m),
    ).reduce((a, b) => a + b, 0);
    out.learningCourses.push({
      id: course.id,
      schoolId: GOLDEN_LEARNING_PATH_SCHOOL.id,
      projectId,
      slug: course.slug,
      title:
        course.modules === 12
          ? "Кардиология для терапевта: базовый курс"
          : "Клиническая кардиология: полный курс",
      state: "published",
      description: `${course.modules} модулей и ${lessonsTotal} уроков: видеолекции, памятки и тест после каждого урока — по действующим клиническим рекомендациям.`,
      academicHours: lessonsTotal * 2,
      documentKind: "certificate-nmo",
      documentPrerequisites:
        "Действующее свидетельство об аккредитации специалиста",
      partnerOrganisationId: null,
      position: c + 1,
      // Published when created: before every seeded result and the 40 → 50 %
      // rule change, so a rules editor's raise is a rule change (024 EARS-30).
      firstPublishedAt: created,
      ...stamps,
    });
    out.ownLayerCourseIds.push(course.id);

    for (let m = 0; m < course.modules; m++) {
      const moduleOrdinal = courseOrdinal * 100 + m + 1;
      const moduleId = goldenUuid(GOLDEN_GROUP.learningModules, moduleOrdinal);
      const round = Math.floor(m / MODULE_TOPICS.length);
      const topic = MODULE_TOPICS[m % MODULE_TOPICS.length]!;
      out.learningModules.push({
        id: moduleId,
        courseId: course.id,
        position: m + 1,
        title: round === 0 ? topic : `${topic}. Часть ${round + 1}`,
        ...stamps,
      });
      for (let l = 0; l < goldenLearningPathLessonCount(m); l++) {
        const lessonOrdinal = moduleOrdinal * 10 + l + 1;
        const lessonId = goldenUuid(
          GOLDEN_GROUP.learningLessons,
          lessonOrdinal,
        );
        const lessonTitle = LESSON_TITLES[l]!;
        out.learningLessons.push({
          id: lessonId,
          moduleId,
          projectId,
          position: l + 1,
          title: lessonTitle,
          description: "",
          teaser: "",
          state: "published",
          ...stamps,
        });
        const stepOrdinal = (s: number) => lessonOrdinal * 10 + s + 1;
        const stepId = (s: number) =>
          goldenUuid(GOLDEN_GROUP.learningSteps, stepOrdinal(s));
        const subject = lessonTitle.toLowerCase();
        let position = 1;
        out.learningSteps.push({
          id: stepId(0),
          lessonId,
          position: position++,
          type: "video",
          title: `Видеолекция: ${subject}`,
          durationMin: 1,
          payload: { durationSec: 60 },
          provider: "youtube",
          embedRef: "dQw4w9WgXcQ",
          ...stamps,
        });
        if ((m + l) % 2 === 1) {
          out.learningSteps.push({
            id: stepId(1),
            lessonId,
            position: position++,
            type: "download",
            title: `Памятка: ${subject}`,
            durationMin: 2,
            payload: { fileName: "memo.pdf" },
            mediaRef: GOLDEN_COURSE_MEMO_KEY,
            mediaContentType: GOLDEN_COURSE_MEMO_CONTENT_TYPE,
            mediaSizeBytes: memoBytes,
            ...stamps,
          });
        }
        const testId = stepId(2);
        out.learningSteps.push({
          id: testId,
          lessonId,
          position: position++,
          type: "test",
          title: "Итоговый тест урока",
          durationMin: 3,
          payload: { kind: "exit" },
          ...stamps,
        });
        out.learningTests.push({ stepId: testId, kind: "exit", ...stamps });
        GOLDEN_EXIT_QUESTIONS.forEach((q, qi) => {
          const questionOrdinal = stepOrdinal(2) * 10 + qi + 1;
          const questionId = goldenUuid(
            GOLDEN_GROUP.learningQuestions,
            questionOrdinal,
          );
          out.learningQuestions.push({
            id: questionId,
            testId,
            position: qi + 1,
            text: q.text,
            correctiveText: null,
            createdAt: created,
          });
          q.options.forEach((o, oi) => {
            out.learningOptions.push({
              id: goldenUuid(
                GOLDEN_GROUP.learningOptions,
                questionOrdinal * 10 + oi + 1,
              ),
              questionId,
              position: oi + 1,
              text: o.text,
              correct: o.correct,
              createdAt: created,
            });
          });
        });
      }
      if (c === GOLDEN_FORMAT_COURSE && m === course.modules - 1) {
        // The draft lesson after the module's published ones (ordinal l = its
        // published lesson count): one exit test of the format questions.
        const lessonOrdinal =
          moduleOrdinal * 10 + goldenLearningPathLessonCount(m) + 1;
        const lessonId = goldenUuid(
          GOLDEN_GROUP.learningLessons,
          lessonOrdinal,
        );
        out.learningLessons.push({
          id: lessonId,
          moduleId,
          projectId,
          position: goldenLearningPathLessonCount(m) + 1,
          title: GOLDEN_FORMAT_LESSON_TITLE,
          description: "",
          teaser: "",
          state: "draft",
          ...stamps,
        });
        const stepOrdinal = lessonOrdinal * 10 + 1;
        const testId = goldenUuid(GOLDEN_GROUP.learningSteps, stepOrdinal);
        out.learningSteps.push({
          id: testId,
          lessonId,
          position: 1,
          type: "test",
          title: "Итоговый тест урока",
          durationMin: 3,
          payload: { kind: "exit" },
          ...stamps,
        });
        out.learningTests.push({ stepId: testId, kind: "exit", ...stamps });
        GOLDEN_FORMAT_QUESTIONS.forEach((q, qi) => {
          const questionOrdinal = stepOrdinal * 10 + qi + 1;
          const questionId = goldenUuid(
            GOLDEN_GROUP.learningQuestions,
            questionOrdinal,
          );
          out.learningQuestions.push({
            id: questionId,
            testId,
            position: qi + 1,
            format: q.format,
            text: q.text,
            correctiveText: null,
            createdAt: created,
          });
          if (q.format === "order")
            q.items.forEach((text, ii) =>
              out.learningQuestionItems.push({
                id: goldenUuid(
                  GOLDEN_GROUP.learningQuestionItems,
                  questionOrdinal * 10 + ii + 1,
                ),
                questionId,
                position: ii + 1,
                text,
                createdAt: created,
              }),
            );
          else
            q.pairs.forEach(([leftText, rightText], pi) =>
              out.learningQuestionPairs.push({
                id: goldenUuid(
                  GOLDEN_GROUP.learningQuestionPairs,
                  questionOrdinal * 10 + pi + 1,
                ),
                questionId,
                position: pi + 1,
                leftText,
                rightText,
                createdAt: created,
              }),
            );
        });
      }
    }
  });
  return out;
}

/**
 * 024 EARS-32 (#4272) — the `order` and `match` questions live in ONE draft
 * lesson closing the 30-module course's last module. A draft lesson is off
 * every doctor read (024 EARS-4), so no storefront path meets a format it
 * cannot render yet (#4272 slice 3); staff see and author it in the admin
 * (slice 2). Every published lesson's test stays `choice` (held by golden.spec).
 */
const GOLDEN_FORMAT_COURSE = 1;
export const GOLDEN_FORMAT_LESSON_TITLE = "Форматы вопросов (черновик)";
const GOLDEN_FORMAT_QUESTIONS: readonly (
  | { format: "order"; text: string; items: readonly string[] }
  | {
      format: "match";
      text: string;
      pairs: readonly (readonly [string, string])[];
    }
)[] = [
  {
    format: "order",
    text: "Расставьте действия при остановке кровообращения по порядку",
    items: [
      "Убедиться в безопасности",
      "Проверить сознание и дыхание",
      "Вызвать помощь",
      "Начать компрессии грудной клетки",
    ],
  },
  {
    format: "match",
    text: "Сопоставьте препарат и его класс",
    pairs: [
      ["Бисопролол", "Бета-адреноблокатор"],
      ["Амлодипин", "Блокатор кальциевых каналов"],
      ["Периндоприл", "Ингибитор АПФ"],
    ],
  },
];
