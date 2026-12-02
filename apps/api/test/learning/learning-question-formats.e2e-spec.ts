import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  doctor,
  multipartFile,
  publish,
  setRules,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 EARS-4, EARS-18, EARS-19, EARS-32, EARS-33 (#4272) — the question
// formats over HTTP: per-format admin writes and their refusals, the
// question-media upload and its publish gate, the attempt payload with opaque
// served ids, the submit's shape checks, per-format grading and the result,
// and a question / attempt stored before the formats (V-16).

type Served = { id: string; text: string };
type AttemptQuestion = {
  id: string;
  format: string;
  context: string | null;
  text: string;
  options?: Served[];
  items?: Served[];
  lefts?: Served[];
  rights?: Served[];
  image?: { url: string; alt: string };
};
type Attempt = { attemptId: string; questions: AttemptQuestion[] };
type ResultQuestion = {
  questionId: string;
  format: string;
  right: boolean;
  answer: Record<string, unknown> | null;
  correctAnswer: Record<string, unknown>;
  explanation: string | null;
  correctiveStepId: string | null;
  image: { url: string; alt: string } | null;
};
type Result = {
  score: number;
  passed: boolean;
  questions: ResultQuestion[];
};
type AdminQuestion = {
  id: string;
  format: string;
  text: string;
  options?: { id: string; text: string; correct: boolean }[];
  items?: { id: string; text: string }[];
  pairs?: { id: string; left: string; right: string }[];
  image?: { alt: string } | null;
};
type Step = { id: string; version: number; questions: AdminQuestion[] | null };

const opt = (text: string, correct = false) => ({ text, correct });

/** One question of each of the six formats, in this order. */
const MIXED = [
  {
    format: "choice",
    context: "Пациент 34 лет, травма колена",
    text: "Какой тест первым?",
    correctiveText: "Тест Лахмана чувствительнее переднего выдвижного ящика.",
    options: [opt("Лахмана", true), opt("Мак-Мюррея"), opt("Апли")],
  },
  {
    format: "multi",
    text: "Признаки разрыва ПКС?",
    options: [opt("Гемартроз", true), opt("Щелчок", true), opt("Лихорадка")],
  },
  { format: "statement", text: "Лахман выполняют при 20–30°.", statementTrue: true },
  {
    format: "order",
    text: "Этапы реабилитации",
    items: ["Покой", "Объём движений", "Сила", "Спорт"],
  },
  {
    format: "match",
    text: "Сопоставьте тест и структуру",
    pairs: [
      { left: "Лахман", right: "ПКС" },
      { left: "Мак-Мюррей", right: "Мениск" },
      { left: "Вальгус", right: "МКС" },
    ],
  },
  {
    format: "image-choice",
    text: "Что на снимке?",
    options: [opt("Разрыв ПКС", true), opt("Норма")],
  },
];

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000",
  "hex",
);

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — question formats (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    });
    afterAll(async () => {
      await h?.close();
    });

    const lessonSteps = async (lessonId: string) =>
      (await admin<{ steps: Step[] }>(h, "GET", `/lessons/${lessonId}`)).body
        .steps;
    const testStep = async (c: BuiltCourse) =>
      (await lessonSteps(c.lessonId)).find((s) => s.id === c.testId)!;
    const writeQuestions = async (c: BuiltCourse, questions: unknown[]) => {
      const step = await testStep(c);
      return admin<Step & Problem>(h, "PATCH", `/steps/${c.testId}`, {
        payload: { payload: { kind: "exit", questions } },
        ifMatch: `W/"${step.version}"`,
      });
    };
    const uploadImage = async (c: BuiltCourse, questionId: string, alt?: string) => {
      const step = await testStep(c);
      return admin<Step & Problem>(h, "PUT", `/questions/${questionId}/media`, {
        raw: multipartFile({
          field: "file",
          filename: "knee.png",
          contentType: "image/png",
          body: PNG,
          ...(alt === undefined ? {} : { fields: { alt } }),
        }),
        ifMatch: `W/"${step.version}"`,
      });
    };

    /** A published course whose exit test is the six formats, the image uploaded. */
    const mixedCourse = async () => {
      const c = await buildCourse(h, { publish: false });
      const w = await writeQuestions(c, MIXED);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      const image = w.body.questions!.find((q) => q.format === "image-choice")!;
      const up = await uploadImage(c, image.id, "МРТ коленного сустава");
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      // EARS-4 — every format publishes through the admin API like any lesson.
      await publishOpen(c);
      return { c, questions: (await testStep(c)).questions! };
    };
    const publishLesson = async (c: BuiltCourse) => {
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      return admin<Problem>(h, "POST", `/lessons/${c.lessonId}/publish`, {
        ifMatch: lesson.etag!,
      });
    };

    /** Publish with the order free, so the test opens without the content steps. */
    const publishOpen = async (c: BuiltCourse) => {
      const r = await setRules(h, "course", c.courseId, { order: "free" });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await publish(h, c);
    };
    /** A published course of two `choice` questions, its test open. */
    const openChoiceCourse = async () => {
      const c = await buildCourse(h, { publish: false });
      await publishOpen(c);
      return c;
    };

    const attemptFacts = async (personId: string, testId: string) =>
      (
        await h.pool.query(
          "SELECT id FROM learning_facts WHERE person_id = $1 AND step_id = $2 AND kind = 'attempt-submitted'",
          [personId, testId],
        )
      ).rows.length;

    // ── Admin writes (EARS-32) ────────────────────────────────────────────

    it("EARS-32: a test mixing the six formats is saved and read back by format", async () => {
      const c = await buildCourse(h, { publish: false });
      const w = await writeQuestions(c, MIXED);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      const read = (await testStep(c)).questions!;
      expect(read.map((q) => q.format)).toEqual(MIXED.map((q) => q.format));
      expect(read[3]!.items!.map((i) => i.text)).toEqual(MIXED[3]!.items);
      expect(read[4]!.pairs!.map((p) => p.right)).toEqual(["ПКС", "Мениск", "МКС"]);
      expect(read[5]!.image).toBeNull();
    });

    it.each([
      ["choice", { options: [opt("А", true), opt("Б", true)] }, "options"],
      ["choice", { options: [opt("А", true)] }, "options"],
      ["multi", { options: [opt("А"), opt("Б")] }, "options"],
      ["multi", { options: Array.from({ length: 11 }, (_, i) => opt(`${i}`, i === 0)) }, "options"],
      ["statement", {}, "statementTrue"],
      ["order", { items: ["А", "Б", "А"] }, "items"],
      ["order", { items: ["А", "Б"] }, "items"],
      [
        "match",
        { pairs: [{ left: "А", right: "1" }, { left: "Б", right: "1" }, { left: "В", right: "3" }] },
        "pairs",
      ],
      ["match", { pairs: [{ left: "А", right: "1" }, { left: "Б", right: "2" }] }, "pairs"],
    ])(
      "EARS-32: a %s question with a defect is refused naming %o and nothing changes",
      async (format, defect, field) => {
        const c = await buildCourse(h, { publish: false });
        const before = await testStep(c);
        const r = await writeQuestions(c, [{ format, text: "Вопрос", ...defect }]);
        expect(r.status).toBe(400);
        expect(r.body.errorCode).toBe("VALIDATION_FAILED");
        expect(r.body.errors?.map((e) => e.path)).toContain(
          `payload.questions.0.${field}`,
        );
        const after = await testStep(c);
        expect(after.version).toBe(before.version);
        expect(after.questions).toEqual(before.questions);
      },
    );

    // ── The corrective step (EARS-28, EARS-19) ────────────────────────────

    const choice = (text: string, extra: Record<string, unknown> = {}) => ({
      text,
      options: [opt("Верно", true), opt("Неверно")],
      ...extra,
    });
    type CourseStep = {
      id: string;
      moduleTitle: string;
      lessonTitle: string;
      title: string;
    };
    const courseSteps = async (lessonId: string) =>
      (
        await admin<{ courseSteps: CourseStep[] }>(h, "GET", `/lessons/${lessonId}`)
      ).body.courseSteps;

    it("EARS-28: the lesson read lists the course's live steps by module and lesson, a question names one of them as its corrective step and reads it back", async () => {
      const c = await buildCourse(h, { publish: false, lessons: 2 });
      const second = c.lessons[1]!;
      const steps = await courseSteps(c.lessonId);
      expect(steps.map((s) => s.id)).toEqual([
        c.videoId,
        c.downloadId,
        c.testId,
        second.videoId,
        second.downloadId,
        second.testId,
      ]);
      expect(steps[3]).toMatchObject({
        moduleTitle: "Модуль 1",
        lessonTitle: "Урок 2",
        title: "Видео",
      });
      const w = await writeQuestions(c, [
        choice("Тот же урок", { correctiveStepId: c.videoId }),
        choice("Другой урок курса", { correctiveStepId: second.downloadId }),
        choice("Без разбора", { correctiveStepId: null }),
      ]);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      const read = (await testStep(c)).questions! as (AdminQuestion & {
        correctiveStepId: string | null;
      })[];
      expect(read.map((q) => q.correctiveStepId)).toEqual([
        c.videoId,
        second.downloadId,
        null,
      ]);
    });

    it.each([
      ["a step of another course", "foreign"],
      ["the test's own step", "self"],
      ["an unknown step", "unknown"],
      ["a removed step of the course", "removed"],
    ])(
      "EARS-28: a corrective step naming %s is refused on its field and nothing changes",
      async (_label, kind) => {
        const c = await buildCourse(h, { publish: false });
        let target: string;
        if (kind === "foreign")
          target = (await buildCourse(h, { publish: false })).videoId;
        else if (kind === "self") target = c.testId;
        else if (kind === "unknown") target = randomUUID();
        else {
          const video = (await lessonSteps(c.lessonId)).find(
            (s) => s.id === c.videoId,
          )!;
          const del = await admin(h, "DELETE", `/steps/${c.videoId}`, {
            ifMatch: `W/"${video.version}"`,
          });
          expect(del.status, JSON.stringify(del.body)).toBe(200);
          target = c.videoId;
        }
        const before = await testStep(c);
        const r = await writeQuestions(c, [
          choice("Первый"),
          choice("Второй", { correctiveStepId: target }),
        ]);
        expect(r.status, JSON.stringify(r.body)).toBe(400);
        expect(r.body.errorCode).toBe("VALIDATION_FAILED");
        expect(r.body.errors?.map((e) => e.path)).toEqual([
          "payload.questions.1.correctiveStepId",
        ]);
        const after = await testStep(c);
        expect(after.version).toBe(before.version);
        expect(after.questions).toEqual(before.questions);
      },
    );

    it("EARS-28: a new test step naming a step of another course is refused and no step is added", async () => {
      const c = await buildCourse(h, { publish: false });
      const other = await buildCourse(h, { publish: false });
      const before = (await lessonSteps(c.lessonId)).length;
      const r = await admin<Problem>(h, "POST", "/steps", {
        payload: {
          lessonId: c.lessonId,
          type: "test",
          title: "Ещё тест",
          durationMin: 1,
          payload: {
            kind: "exit",
            questions: [choice("Вопрос", { correctiveStepId: other.videoId })],
          },
        },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.errors?.map((e) => e.path)).toEqual([
        "payload.questions.0.correctiveStepId",
      ]);
      expect((await lessonSteps(c.lessonId)).length).toBe(before);
    });

    it("EARS-19: a wrong answer to a question whose corrective step was authored in the admin offers that step in the result; a right one does not", async () => {
      const c = await buildCourse(h, { publish: false });
      const w = await writeQuestions(c, [
        choice("Первый", { correctiveStepId: c.videoId }),
        choice("Второй", { correctiveStepId: c.downloadId }),
      ]);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      await publishOpen(c);
      const known = (await testStep(c)).questions!;
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      // The first answered wrong, the second right.
      const answers = a.questions.map((q) => {
        const k = known.find((x) => x.text === q.text)!;
        const pick = k.options!.findIndex((o) => o.correct === (k.text === "Второй"));
        return { questionId: q.id, optionId: q.options![pick]!.id };
      });
      const r = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const byText = new Map(
        r.body.questions.map((q) => [
          a.questions.find((x) => x.id === q.questionId)!.text,
          q,
        ]),
      );
      expect(byText.get("Первый")).toMatchObject({ right: false, correctiveStepId: c.videoId });
      expect(byText.get("Второй")).toMatchObject({ right: true, correctiveStepId: null });
    });

    /** Publish one lesson of the course (by its admin etag). */
    const publishOneLesson = async (lessonId: string) => {
      const lesson = await admin(h, "GET", `/lessons/${lessonId}`);
      const r = await admin(h, "POST", `/lessons/${lessonId}/publish`, {
        ifMatch: lesson.etag!,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };
    /** A doctor answers every question of the course's test wrong; the result. */
    const answerAllWrong = async (c: BuiltCourse) => {
      const known = (await testStep(c)).questions!;
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      const answers = a.questions.map((q) => {
        const k = known.find((x) => x.text === q.text)!;
        const wrong = k.options!.findIndex((o) => !o.correct);
        return { questionId: q.id, optionId: q.options![wrong]!.id };
      });
      const r = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.questions;
    };

    it.each([
      ["removed after the test was saved", "removed"],
      ["in a lesson doctors cannot read (unpublished)", "unpublished"],
    ])(
      "EARS-19: a corrective step %s is not offered in the result; a live published step still is",
      async (_label, kind) => {
        const c = await buildCourse(h, { publish: false, lessons: 2 });
        const second = c.lessons[1]!;
        const w = await writeQuestions(c, [
          choice("Недоступный", { correctiveStepId: second.videoId }),
          choice("Живой", { correctiveStepId: c.videoId }),
        ]);
        expect(w.status, JSON.stringify(w.body)).toBe(200);
        const r0 = await setRules(h, "course", c.courseId, { order: "free" });
        expect(r0.status, JSON.stringify(r0.body)).toBe(200);
        await publishOneLesson(c.lessonId);
        if (kind === "removed") {
          // Staff removes the picked step of a draft lesson, then publishes it.
          const video = (await lessonSteps(second.lessonId)).find(
            (s) => s.id === second.videoId,
          )!;
          const del = await admin(h, "DELETE", `/steps/${second.videoId}`, {
            ifMatch: `W/"${video.version}"`,
          });
          expect(del.status, JSON.stringify(del.body)).toBe(200);
          await publishOneLesson(second.lessonId);
        }
        const course = await admin(h, "GET", `/courses/${c.courseId}`);
        const pc = await admin(h, "POST", `/courses/${c.courseId}/publish`, {
          ifMatch: course.etag!,
        });
        expect(pc.status, JSON.stringify(pc.body)).toBe(200);
        const result = await answerAllWrong(c);
        const known = (await testStep(c)).questions!;
        const byText = new Map(
          result.map((q) => [known.find((k) => k.id === q.questionId)?.text, q]),
        );
        expect(byText.get("Недоступный")).toMatchObject({ right: false, correctiveStepId: null });
        expect(byText.get("Живой")).toMatchObject({ right: false, correctiveStepId: c.videoId });
      },
    );

    // ── Question media and the publish gate (EARS-4) ──────────────────────

    it("EARS-4: an image-choice question saved without its image blocks the publish until the image and alt text are uploaded", async () => {
      const c = await buildCourse(h, { publish: false });
      const w = await writeQuestions(c, [MIXED[5]]);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      const qid = w.body.questions![0]!.id;
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      const refused = await admin<Problem>(h, "POST", `/lessons/${c.lessonId}/publish`, {
        ifMatch: lesson.etag!,
      });
      expect(refused.status).toBe(409);
      expect(refused.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(refused.body.errors?.map((e) => e.path)).toContain(
        "steps.2.payload.questions.0.image",
      );
      // No alt text — refused, nothing stored.
      const noAlt = await uploadImage(c, qid);
      expect(noAlt.status).toBe(400);
      expect(noAlt.body.errors?.map((e) => e.path)).toEqual(["alt"]);
      const up = await uploadImage(c, qid, "Снимок колена");
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      expect(up.body.questions![0]!.image).toEqual({ alt: "Снимок колена" });
      // The image and its alt text in place, the lesson publishes.
      const again = await publishLesson(c);
      expect(again.status, JSON.stringify(again.body)).toBe(200);
    });

    it("EARS-4: a test mixing the six formats publishes through the API, and the lesson reads published", async () => {
      const c = await buildCourse(h, { publish: false });
      const w = await writeQuestions(c, MIXED);
      expect(w.status, JSON.stringify(w.body)).toBe(200);
      const image = w.body.questions!.find((q) => q.format === "image-choice")!;
      expect((await uploadImage(c, image.id, "МРТ")).status).toBe(200);
      const published = await publishLesson(c);
      expect(published.status, JSON.stringify(published.body)).toBe(200);
      const lesson = await admin<{ state: string }>(h, "GET", `/lessons/${c.lessonId}`);
      expect(lesson.body.state).toBe("published");
    });

    it("EARS-32: the question-media endpoint refuses a question of another format and a non-image file", async () => {
      const c = await buildCourse(h, { publish: false });
      const choice = c.questions[0]!.id;
      const r = await uploadImage(c, choice, "alt");
      expect(r.status).toBe(400);
      const w = await writeQuestions(c, [MIXED[5]]);
      const step = await testStep(c);
      const pdf = await admin<Problem>(h, "PUT", `/questions/${w.body.questions![0]!.id}/media`, {
        raw: multipartFile({
          field: "file",
          filename: "x.pdf",
          contentType: "application/pdf",
          body: Buffer.from("%PDF-1.4"),
          fields: { alt: "alt" },
        }),
        ifMatch: `W/"${step.version}"`,
      });
      expect(pdf.status).toBe(400);
      expect(pdf.body.errorCode).toBe("MEDIA_INVALID");
    });

    // ── The attempt payload (EARS-33) ─────────────────────────────────────

    it("EARS-33: the attempt payload carries no correct flag, truth value, correct order, pairing or explanation, and every served id is opaque", async () => {
      const { c, questions } = await mixedCourse();
      const d = await doctor(h);
      const a = await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers);
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      const json = JSON.stringify(a.body);
      expect(json).not.toContain("correct");
      expect(json).not.toContain("statementTrue");
      expect(json).not.toContain("Тест Лахмана чувствительнее");
      const byFormat = new Map(a.body.questions.map((q) => [q.format, q]));
      expect(byFormat.get("choice")!.context).toBe("Пациент 34 лет, травма колена");
      // Options keep the author's order.
      expect(byFormat.get("choice")!.options!.map((o) => o.text)).toEqual([
        "Лахмана",
        "Мак-Мюррея",
        "Апли",
      ]);
      expect(byFormat.get("order")!.items!.map((i) => i.text)).not.toEqual(MIXED[3]!.items);
      expect(byFormat.get("match")!.lefts!.map((l) => l.text)).toEqual([
        "Лахман",
        "Мак-Мюррей",
        "Вальгус",
      ]);
      expect(byFormat.get("image-choice")!.image).toMatchObject({
        alt: "МРТ коленного сустава",
      });
      // A signed GET for the question's stored object — driver-neutral: the
      // S3 driver signs X-Amz-Signature, the in-memory fake X-Fake-Signature.
      const imageUrl = byFormat.get("image-choice")!.image!.url;
      expect(imageUrl).toContain("learning/questions/");
      expect(imageUrl).toMatch(/[?&]X-(Amz|Fake)-Signature=[^&]+/);
      // Served ids: unique, none a stored row id, no right equal to a left.
      const served = a.body.questions.flatMap((q) => [
        ...(q.options ?? []),
        ...(q.items ?? []),
        ...(q.lefts ?? []),
        ...(q.rights ?? []),
      ]);
      const rowIds = new Set(
        questions.flatMap((q) => [
          ...(q.options ?? []).map((o) => o.id),
          ...(q.items ?? []).map((i) => i.id),
          ...(q.pairs ?? []).map((p) => p.id),
        ]),
      );
      expect(new Set(served.map((s) => s.id)).size).toBe(served.length);
      for (const s of served) expect(rowIds.has(s.id)).toBe(false);
      // A second doctor's attempt mints new ids.
      const other = await call<Attempt>(
        h,
        "POST",
        `/me/learning/tests/${c.testId}/attempts`,
        (await doctor(h)).headers,
      );
      const otherIds = new Set(
        other.body.questions.flatMap((q) => [...(q.options ?? []), ...(q.items ?? [])]).map((s) => s.id),
      );
      for (const s of served) expect(otherIds.has(s.id)).toBe(false);
    });

    // ── Submit, grading and the result (EARS-18, 19, 33) ──────────────────

    /** The right answer to each served question, by the admin read's rows. */
    type Answer = {
      questionId: string;
      optionId?: string;
      optionIds?: string[];
      value?: boolean;
      itemIds?: string[];
      pairs?: Record<string, string>;
    };
    const rightAnswers = (attempt: Attempt, questions: AdminQuestion[]): Answer[] =>
      attempt.questions.map((q) => {
        const known = questions.find((k) => k.id === q.id)!;
        const byText = (list: Served[] | undefined, text: string) =>
          list!.find((s) => s.text === text)!.id;
        switch (q.format) {
          case "choice":
          case "image-choice":
            return {
              questionId: q.id,
              optionId: byText(q.options, known.options!.find((o) => o.correct)!.text),
            };
          case "multi":
            return {
              questionId: q.id,
              optionIds: known.options!.filter((o) => o.correct).map((o) => byText(q.options, o.text)),
            };
          case "statement":
            return { questionId: q.id, value: true };
          case "order":
            return { questionId: q.id, itemIds: known.items!.map((i) => byText(q.items, i.text)) };
          default:
            return {
              questionId: q.id,
              pairs: Object.fromEntries(
                known.pairs!.map((p) => [byText(q.lefts, p.left), byText(q.rights, p.right)]),
              ),
            };
        }
      });

    it("EARS-33: an answer of another shape, naming another question's id or repeating an id is refused 422 and nothing is stored", async () => {
      const { c, questions } = await mixedCourse();
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      const right = rightAnswers(a, questions);
      const q = (format: string) => a.questions.find((x) => x.format === format)!;
      const idx = (format: string) => a.questions.findIndex((x) => x.format === format);
      const cases: [Record<string, unknown>[], string][] = [
        [
          right.map((r) => (r.questionId === q("statement").id ? { questionId: r.questionId, optionId: q("choice").options![0]!.id } : r)),
          `answers.${idx("statement")}.optionId`,
        ],
        [
          right.map((r) => (r.questionId === q("multi").id ? { questionId: r.questionId, optionIds: [q("choice").options![0]!.id] } : r)),
          `answers.${idx("multi")}.optionIds`,
        ],
        [
          right.map((r) => {
            if (r.questionId !== q("order").id) return r;
            const items = q("order").items!;
            return { questionId: r.questionId, itemIds: [items[0]!.id, ...items.slice(0, -1).map((i) => i.id)] };
          }),
          `answers.${idx("order")}.itemIds`,
        ],
        [
          right.map((r) => {
            if (r.questionId !== q("match").id) return r;
            const m = q("match");
            return {
              questionId: r.questionId,
              pairs: { [m.lefts![0]!.id]: m.rights![0]!.id, [m.lefts![1]!.id]: m.rights![0]!.id },
            };
          }),
          `answers.${idx("match")}.pairs`,
        ],
      ];
      for (const [answers, path] of cases) {
        const r = await call<Problem>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
        expect(r.status, JSON.stringify(r.body)).toBe(422);
        expect(r.body.errorCode).toBe("LEARNING_ANSWER_INVALID");
        expect(r.body.errors?.map((e) => e.path)).toEqual([path]);
      }
      expect(await attemptFacts(d.personId, c.testId)).toBe(0);
      // The attempt is still open: a well-formed submit is accepted.
      const ok = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers: right });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.score).toBe(100);
    });

    it("EARS-18/19: the score counts whole questions over the mixed formats; the result shows every answer, correct answer and explanation", async () => {
      const { c, questions } = await mixedCourse();
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      const right = rightAnswers(a, questions);
      const multi = a.questions.find((x) => x.format === "multi")!;
      // `multi` with one correct option missing is wrong as a whole.
      const answers = right.map((r) =>
        r.questionId === multi.id ? { questionId: r.questionId, optionIds: r.optionIds!.slice(0, 1) } : r,
      );
      const r = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.score).toBe(Math.round((5 / 6) * 100));
      expect(r.body.questions.map((q) => q.questionId)).toEqual(a.questions.map((q) => q.id));
      const res = new Map(r.body.questions.map((q) => [q.format, q]));
      expect(res.get("multi")).toMatchObject({ right: false, answer: { optionIds: answers.find((x) => x.questionId === multi.id)!.optionIds } });
      expect(res.get("multi")!.correctAnswer.optionIds).toEqual(right.find((x) => x.questionId === multi.id)!.optionIds);
      expect(res.get("choice")).toMatchObject({
        right: true,
        explanation: "Тест Лахмана чувствительнее переднего выдвижного ящика.",
        correctiveStepId: null,
      });
      expect(res.get("statement")).toMatchObject({ right: true, answer: { value: true }, correctAnswer: { value: true } });
      expect(res.get("order")!.correctAnswer).toEqual({ itemIds: right.find((x) => "itemIds" in x)!.itemIds });
      expect(res.get("match")!.right).toBe(true);
      expect(res.get("multi")!.explanation).toBeNull();
      // EARS-34 — the image-choice result carries its image (a fresh signed URL + alt); no other format does.
      const img = res.get("image-choice")!.image!;
      expect(img.alt).toBe("МРТ коленного сустава");
      expect(img.url).toContain("learning/questions/");
      expect(img.url).toMatch(/[?&]X-(Amz|Fake)-Signature=[^&]+/);
      for (const f of ["choice", "multi", "statement", "order", "match"]) expect(res.get(f)!.image).toBeNull();
      expect(await attemptFacts(d.personId, c.testId)).toBe(1);
    });

    // ── Stored before the formats (EARS-32, EARS-33) ──────────────────────

    it("EARS-32/33: a question stored with no format is served and graded as choice", async () => {
      const c = await openChoiceCourse();
      await h.pool.query(
        "UPDATE learning_questions SET format = NULL WHERE test_id = $1",
        [c.testId],
      );
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      expect(a.questions.map((q) => q.format)).toEqual(["choice", "choice"]);
      const answers = a.questions.map((q) => {
        const known = c.questions.find((k) => k.id === q.id)!;
        return { questionId: q.id, optionId: q.options![known.options.findIndex((o) => o.correct)]!.id };
      });
      const r = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.questions.map((q) => [q.format, q.right])).toEqual([
        ["choice", true],
        ["choice", true],
      ]);
    });

    it("EARS-33: an attempt started before the formats (no served record) grades the stored option ids it answers", async () => {
      const c = await openChoiceCourse();
      const d = await doctor(h);
      const a = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      await h.pool.query(
        "UPDATE learning_attempts SET presented = NULL WHERE id = $1",
        [a.attemptId],
      );
      // The open attempt reads back with the stored option ids.
      const again = (
        await call<Attempt>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, d.headers)
      ).body;
      expect(again.attemptId).toBe(a.attemptId);
      const rowIds = c.questions.flatMap((q) => q.options.map((o) => o.id));
      for (const o of again.questions.flatMap((q) => q.options!)) expect(rowIds).toContain(o.id);
      const answers = c.questions.map((q, i) => ({
        questionId: q.id,
        optionId: q.options.find((o) => o.correct === (i === 0))!.id,
      }));
      const r = await call<Result>(h, "POST", `/me/learning/attempts/${a.attemptId}/submit`, d.headers, { answers });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.score).toBe(50);
    });
  },
);
