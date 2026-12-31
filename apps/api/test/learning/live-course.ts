import { randomUUID } from "node:crypto";
import type pg from "pg";
import { seedTaxonomy } from "./fixtures.js";

// #5257 — the live course «Ортобиология» in the shape production had on 2026-12-30
// (its public path, PR #5270): 4 modules of 2, 4, 5 and 1 lessons, 20 steps. The
// course, the last module and the last lesson have their production ids, the other
// items an id of the run. The titles of the videos and of the tests after them are
// made up. Written as rows, because the admin API gives every item an id of its own.

export const LIVE_COURSE = "6d55b100-7600-42b9-84cc-19c27a2d1249";
export const KEPT_MODULE = "4006ca7d-ce09-4e2e-ba23-bdc34df3d1d4";
export const KEPT_LESSON = "810a7b4e-763e-4cc8-b60a-8530bd0c6aa5";

const DESCRIPTION =
  "Ортобиология в лечении переломов — от диагностики до красных флагов несращения. Вы разберёте, почему рентген может обмануть, какие методы исследования нужны, как идёт репарация кости и какую тактику лечения выбрать. Отдельный модуль посвящён PRP: технология и классификация, показания, доказательная и правовая база, полное руководство в PDF. В курсе входной тест, 8 видеоуроков и тест после каждого урока.";

/** The media length of every video and series part: one report within the slack ends it. */
export const LIVE_VIDEO_SEC = 20;

type Kind = "series" | "entry" | "video" | "exit" | "download";
/** The steps of each lesson, by module, in the order of the public path. */
export const LIVE_SHAPE: readonly (readonly (readonly Kind[])[])[] = [
  [["series"], ["entry"]],
  Array.from({ length: 4 }, () => ["video", "exit"] as const),
  [
    ["video", "exit"],
    ["download"],
    ["exit"],
    ["video", "exit"],
    ["video", "exit"],
  ],
  [["video", "exit"]],
];
const MODULES = [
  "Онбординг",
  "Диагностика и лечение переломов",
  "PRP: от технологии к практике",
  "Красные флаги несращения",
];
const LESSONS = [
  "Серия 1",
  "Пре-тест: слепая проверка",
  "Рентген обманул",
  "Методы исследования",
  "Репарация кости",
  "Тактика лечения",
  "Что такое PRP",
  "PRP. Полное руководство",
  "Технологии и классификация PRP",
  "Когда использовать PRP",
  "Доказательная и правовая база",
  "Красные флаги несращения",
];

export interface LiveStep {
  id: string;
  kind: Kind;
  title: string;
  lessonId: string;
  /** A test's questions, as `answersFor` of the harness reads them. */
  questions: { id: string; options: { id: string; correct: boolean }[] }[];
  /** The branch of a series to choose and watch. */
  branch: string | null;
}

export interface LiveCourse {
  schoolId: string;
  schoolSlug: string;
  courseSlug: string;
  directionId: string;
  modules: string[];
  lessons: string[];
  /** The 20 steps in the order of the public path. */
  steps: LiveStep[];
}

export async function seedLiveCourse(
  pool: pg.Pool,
  /** Sources of the videos and the brochure, for a stand that shows them. */
  media: { provider?: string; embedRef?: string; brochureKey?: string } = {},
): Promise<LiveCourse> {
  const f = await seedTaxonomy(pool);
  const add = async (
    table: string,
    row: Record<string, unknown>,
  ): Promise<string> => {
    const id = (row["id"] as string | undefined) ?? randomUUID();
    const values = { ...row, id };
    const names = Object.keys(values);
    await pool.query(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(values),
    );
    return id;
  };
  const published = { state: "published", first_published_at: new Date() };
  const source = {
    provider: media.provider ?? "youtube",
    embedRef: media.embedRef ?? "dQw4w9WgXcQ",
  };
  const part = () => ({
    partId: randomUUID(),
    ...source,
    durationSec: LIVE_VIDEO_SEC,
  });

  const schoolSlug = `live-school-${f.suffix}`;
  const courseSlug = `ortobiologiya-${f.suffix}`;
  const schoolId = await add("learning_schools", {
    direction_id: f.directionId,
    lead_expert_id: f.expertId,
    project_id: f.projectId,
    slug: schoolSlug,
    title: "ОртоБиоШкола",
    state: "published",
  });
  await add("learning_courses", {
    id: LIVE_COURSE,
    school_id: schoolId,
    project_id: f.projectId,
    slug: courseSlug,
    title: "Ортобиология",
    description: DESCRIPTION,
    document_kind: "none",
    ...published,
  });
  const layer = (kind: string, id: string, values: Record<string, unknown>) =>
    add("learning_rule_layers", { scope_kind: kind, scope_id: id, values });
  await layer("course", LIVE_COURSE, { "course.closingClub": false });

  const course: LiveCourse = {
    schoolId,
    schoolSlug,
    courseSlug,
    directionId: f.directionId,
    modules: [],
    lessons: [],
    steps: [],
  };
  const addStep = async (kind: Kind, lessonId: string, position: number) => {
    const n = course.steps.length;
    const isTest = kind === "entry" || kind === "exit";
    const title =
      kind === "series"
        ? "Серия 1"
        : kind === "entry"
          ? "Пре-тест: слепая проверка"
          : kind === "download"
            ? "PRP. Полное руководство"
            : `${kind === "video" ? "Видео" : "Тест"} ${n + 1}`;
    const branch = kind === "series" ? part() : null;
    const id = await add("learning_steps", {
      lesson_id: lessonId,
      position,
      type: isTest ? "test" : kind === "series" ? "interactive-series" : kind,
      title,
      duration_min: 3,
      payload: isTest
        ? { kind }
        : kind === "video"
          ? { durationSec: LIVE_VIDEO_SEC }
          : kind === "download"
            ? { fileName: "prp.pdf" }
            : {
                intro: part(),
                choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
                options: [
                  { ...branch, expertId: f.expertId, approach: "Первый" },
                  { ...part(), expertId: f.expertId, approach: "Второй" },
                ],
              },
      ...(kind === "video"
        ? { provider: source.provider, embed_ref: source.embedRef }
        : {}),
      ...(kind === "download"
        ? {
            media_ref: media.brochureKey ?? `live-course/${randomUUID()}.pdf`,
            media_content_type: "application/pdf",
            media_size_bytes: 2_323_644,
          }
        : {}),
    });
    const questions: LiveStep["questions"] = [];
    if (isTest) {
      await pool.query(
        "INSERT INTO learning_tests (step_id, kind) VALUES ($1, $2)",
        [id, kind],
      );
      for (const q of [1, 2]) {
        const questionId = await add("learning_questions", {
          test_id: id,
          position: q,
          text: `Вопрос ${q}`,
        });
        const options = [];
        for (const correct of [true, false])
          options.push({
            id: await add("learning_options", {
              question_id: questionId,
              position: options.length + 1,
              text: correct ? "Верно" : "Неверно",
              correct,
            }),
            correct,
          });
        questions.push({ id: questionId, options });
      }
    }
    course.steps.push({
      id,
      kind,
      title,
      lessonId,
      questions,
      branch: branch?.partId ?? null,
    });
  };

  for (const [m, lessons] of LIVE_SHAPE.entries()) {
    const lastModule = m === LIVE_SHAPE.length - 1;
    const moduleId = await add("learning_modules", {
      ...(lastModule ? { id: KEPT_MODULE } : {}),
      course_id: LIVE_COURSE,
      position: m + 1,
      title: MODULES[m],
    });
    course.modules.push(moduleId);
    for (const [l, kinds] of lessons.entries()) {
      const lessonId = await add("learning_lessons", {
        ...(lastModule && l === lessons.length - 1 ? { id: KEPT_LESSON } : {}),
        module_id: moduleId,
        project_id: f.projectId,
        position: l + 1,
        title: LESSONS[course.lessons.length],
        ...published,
      });
      course.lessons.push(lessonId);
      for (const [s, kind] of kinds.entries())
        await addStep(kind, lessonId, s + 1);
      if (!kinds.includes("exit"))
        await layer("lesson", lessonId, { "test.exitRequired": false });
    }
  }
  return course;
}

/**
 * Take the course out again: its ids are fixed, so a second run on one database
 * would meet the first one's rows. The facts are append-only by a trigger, which
 * only this teardown of a test database goes around.
 */
export async function removeLiveCourse(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      `CREATE TEMP TABLE live_items ON COMMIT DROP AS
         SELECT $1::uuid AS id
         UNION ALL SELECT id FROM learning_modules WHERE course_id = $1
         UNION ALL SELECT l.id FROM learning_lessons l JOIN learning_modules m ON m.id = l.module_id WHERE m.course_id = $1
         UNION ALL SELECT s.id FROM learning_steps s JOIN learning_lessons l ON l.id = s.lesson_id
                     JOIN learning_modules m ON m.id = l.module_id WHERE m.course_id = $1`,
      [LIVE_COURSE],
    );
    const mine = "(SELECT id FROM live_items)";
    const questions = `(SELECT id FROM learning_questions WHERE test_id IN ${mine})`;
    for (const statement of [
      `learning_facts WHERE step_id IN ${mine} OR item_ref IN ${mine}`,
      `learning_attempts WHERE test_id IN ${mine}`,
      `learning_options WHERE question_id IN ${questions}`,
      `learning_questions WHERE test_id IN ${mine}`,
      `learning_tests WHERE id IN ${mine}`,
      `learning_node_status WHERE item_id IN ${mine}`,
      `learning_lesson_ratings WHERE lesson_id IN ${mine}`,
      `learning_rule_layers WHERE scope_id IN (SELECT id::text FROM live_items)`,
      `learning_steps WHERE id IN ${mine}`,
      `learning_lessons WHERE id IN ${mine}`,
      `learning_modules WHERE id IN ${mine}`,
      `learning_courses WHERE id IN ${mine}`,
    ])
      await client.query(`DELETE FROM ${statement}`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
