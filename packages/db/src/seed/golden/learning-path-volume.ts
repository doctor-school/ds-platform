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
import {
  goldenQuestionImageKey,
  type GoldenFeedImageName,
} from "./feed-volume.js";
import { golden, goldenUuid, GOLDEN_GROUP } from "./ids.js";
import {
  goldenCourseMemoPdf,
  GOLDEN_COURSE_MEMO_CONTENT_TYPE,
  GOLDEN_COURSE_MEMO_KEY,
  GOLDEN_EXIT_QUESTIONS,
} from "./learning.js";
import {
  buildGoldenContentStepsCourse,
  GOLDEN_CONTENT_STEPS_COURSE,
} from "./learning-content-steps.js";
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

/**
 * 024 EARS-32/34 (#4272) — the short course of the same school whose one lesson
 * (`GOLDEN_FORMAT_LESSON_TITLE`) holds a question of every format. Not a long
 * path: no seeded result walks it, so every doctor opens its test fresh.
 */
export const GOLDEN_FORMAT_COURSE = Object.freeze({
  id: goldenUuid(GOLDEN_GROUP.learningCourses, 5003),
  slug: "golden-course-question-formats",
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
    }
  });

  // 024 EARS-32/34 (#4272) — the format course: one module, one lesson, its
  // exit test the course's only step, so a fresh doctor opens it at once.
  {
    const course = GOLDEN_FORMAT_COURSE;
    const courseOrdinal = 5001 + GOLDEN_LEARNING_PATH_COURSES.length;
    out.learningCourses.push({
      id: course.id,
      schoolId: GOLDEN_LEARNING_PATH_SCHOOL.id,
      projectId,
      slug: course.slug,
      title: "Форматы тестовых вопросов",
      state: "published",
      description:
        "Короткий курс из одного урока: итоговый тест с вопросами всех шести форматов — выбор ответа, несколько ответов, утверждение, порядок, соответствие и вопрос по изображению.",
      academicHours: 1,
      documentKind: "certificate-nmo",
      documentPrerequisites:
        "Действующее свидетельство об аккредитации специалиста",
      partnerOrganisationId: null,
      position: GOLDEN_LEARNING_PATH_COURSES.length + 1,
      firstPublishedAt: created,
      ...stamps,
    });
    out.ownLayerCourseIds.push(course.id);
    const moduleOrdinal = courseOrdinal * 100 + 1;
    const moduleId = goldenUuid(GOLDEN_GROUP.learningModules, moduleOrdinal);
    out.learningModules.push({
      id: moduleId,
      courseId: course.id,
      position: 1,
      title: "Тестовые вопросы",
      ...stamps,
    });
    const lessonOrdinal = moduleOrdinal * 10 + 1;
    const lessonId = goldenUuid(GOLDEN_GROUP.learningLessons, lessonOrdinal);
    out.learningLessons.push({
      id: lessonId,
      moduleId,
      projectId,
      position: 1,
      title: GOLDEN_FORMAT_LESSON_TITLE,
      description: "",
      teaser: "",
      state: "published",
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
        statementTrue: q.format === "statement" ? q.statementTrue : null,
        mediaRef:
          q.format === "image-choice"
            ? goldenQuestionImageKey(questionId, q.image)
            : null,
        mediaAlt: q.format === "image-choice" ? q.alt : null,
        correctiveText: q.explanation,
        createdAt: created,
      });
      if (
        q.format === "choice" ||
        q.format === "multi" ||
        q.format === "image-choice"
      )
        q.options.forEach((o, oi) =>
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
          }),
        );
      else if (q.format === "order")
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
      else if (q.format === "match")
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

  // 024 EARS-2/16 (#4013) — the card, podcast and clinical-case steps.
  const content = buildGoldenContentStepsCourse(
    created,
    GOLDEN_LEARNING_PATH_SCHOOL.id,
    GOLDEN_LEARNING_PATH_COURSES.length + 2,
  );
  out.learningCourses.push(content.course);
  out.learningModules.push(content.module);
  out.learningLessons.push(...content.lessons);
  out.learningSteps.push(...content.steps);
  out.ownLayerCourseIds.push(GOLDEN_CONTENT_STEPS_COURSE.id);
  return out;
}

/**
 * 024 EARS-32/34 (#4272) — one question of each of the six formats, each with
 * its explanation, in the one published lesson of `GOLDEN_FORMAT_COURSE`: its
 * exit test is the course's first and only step, so a fresh doctor opens it
 * with no step before it under any order rule. Staff author the same rows in
 * the admin. The `image-choice` image is a committed golden picture
 * (`media/feed/photo-1.webp`, an эфир card) stored under the admin upload's key
 * (`goldenQuestionImageKey`), so the media plan uploads it like a feed image.
 */
export const GOLDEN_FORMAT_LESSON_TITLE = "Форматы вопросов";
interface GoldenFormatOption {
  text: string;
  correct: boolean;
}
const GOLDEN_FORMAT_QUESTIONS: readonly (
  | {
      format: "choice" | "multi";
      text: string;
      options: readonly GoldenFormatOption[];
      explanation: string;
    }
  | {
      format: "statement";
      text: string;
      statementTrue: boolean;
      explanation: string;
    }
  | {
      format: "order";
      text: string;
      items: readonly string[];
      explanation: string;
    }
  | {
      format: "match";
      text: string;
      pairs: readonly (readonly [string, string])[];
      explanation: string;
    }
  | {
      format: "image-choice";
      text: string;
      image: GoldenFeedImageName;
      alt: string;
      options: readonly GoldenFormatOption[];
      explanation: string;
    }
)[] = [
  {
    format: "choice",
    text: "Какой класс препаратов относится к основным для стартовой терапии артериальной гипертензии?",
    options: [
      { text: "Ингибиторы АПФ", correct: true },
      { text: "Альфа-адреноблокаторы", correct: false },
      { text: "Препараты центрального действия", correct: false },
    ],
    explanation:
      "Ингибиторы АПФ входят в основные классы стартовой терапии; альфа-адреноблокаторы и препараты центрального действия остаются резервом.",
  },
  {
    format: "multi",
    text: "Какие факторы сердечно-сосудистого риска можно скорректировать?",
    options: [
      { text: "Курение", correct: true },
      { text: "Дислипидемия", correct: true },
      { text: "Возраст", correct: false },
      { text: "Мужской пол", correct: false },
    ],
    explanation:
      "Курение и дислипидемию можно скорректировать; возраст и пол — немодифицируемые факторы.",
  },
  {
    format: "statement",
    text: "Бета-адреноблокаторы снижают частоту сердечных сокращений.",
    statementTrue: true,
    explanation:
      "Блокада бета-1-рецепторов синусового узла уменьшает ЧСС — на этом основан их антиангинальный эффект.",
  },
  {
    format: "order",
    text: "Расставьте действия при остановке кровообращения по порядку",
    items: [
      "Убедиться в безопасности",
      "Проверить сознание и дыхание",
      "Вызвать помощь",
      "Начать компрессии грудной клетки",
    ],
    explanation:
      "Сначала безопасность спасающего, затем оценка пострадавшего, вызов помощи и без промедления — компрессии.",
  },
  {
    format: "match",
    text: "Сопоставьте препарат и его класс",
    pairs: [
      ["Бисопролол", "Бета-адреноблокатор"],
      ["Амлодипин", "Блокатор кальциевых каналов"],
      ["Периндоприл", "Ингибитор АПФ"],
    ],
    explanation:
      "Бисопролол — кардиоселективный бета-адреноблокатор, амлодипин — дигидропиридиновый блокатор кальциевых каналов, периндоприл — ингибитор АПФ.",
  },
  {
    format: "image-choice",
    text: "Какой теме посвящён эфир на карточке?",
    image: "photo-1",
    alt: "Карточка эфира «Сердечная недостаточность: ранняя диагностика» на синем фоне",
    options: [
      { text: "Сердечная недостаточность", correct: true },
      { text: "Фибрилляция предсердий", correct: false },
      { text: "Артериальная гипертензия", correct: false },
    ],
    explanation:
      "На карточке — эфир «Сердечная недостаточность: ранняя диагностика».",
  },
];
