// 023 EARS-18…EARS-20 (#4021) — the graduate reviews at volume.
//
// The school screen's reviews section holds one of four volumes per volume
// school (`golden.learning.volumeSchools`): 0, 2, 26 and 200 published reviews
// with short and long texts, and the staff queue holds the pending ones beside
// a few rejected. A review comes only from a doctor who has done the course,
// after the fact that finished it, as the endpoint would have stored it — so
// the reviewers' facts on the one-lesson courses are written here too.
//
// The login doctors (the worker pool) have done a course of the second and the
// third volume school and hold no review, so a drive starts there from the open
// form. On the fourth their finished course still waits for a required event.

import type { learningFacts, learningReviews } from "../../schema/learning.js";
import { golden, goldenLearningVolumeOrdinal, goldenUuid, GOLDEN_GROUP } from "./ids.js";
import { GOLDEN_LEARNERS, goldenLearnerId } from "./learning-results.js";

/**
 * The volumes per volume school (its index), and the one-lesson courses the
 * reviewers did: a doctor reviews each of them at most once.
 */
export const GOLDEN_REVIEW_SCHOOLS = Object.freeze([
  Object.freeze({ school: 0, courses: [1], published: 2, pending: 1, rejected: 1 }),
  Object.freeze({ school: 1, courses: [5, 7, 13], published: 26, pending: 3, rejected: 2 }),
  Object.freeze({ school: 2, courses: [5], published: 0, pending: 1, rejected: 1 }),
  Object.freeze({ school: 3, courses: [5, 7, 13], published: 200, pending: 20, rejected: 6 }),
]);

/**
 * The cities of the reviewers' profiles. The settlement book is the GAR
 * loader's alone, so the seed links a city only where the book holds it
 * (`linkGoldenReviewerCities`); every fifth reviewer names none.
 */
const CITIES = [
  "Москва",
  "Казань",
  "Санкт-Петербург",
  "Нижний Новгород",
  "Екатеринбург",
  "Самара",
  "Томск",
] as const;

export const goldenReviewerCities = (): { personId: string; city: string }[] =>
  Array.from({ length: GOLDEN_LEARNERS }, (_, i) => ({
    personId: goldenLearnerId(i),
    city: CITIES[i % CITIES.length]!,
  })).filter((_, i) => i % 5 !== 4);

const FACT_ORDINAL_BASE = 4_021_000_000_000;
const REVIEW_ORDINAL_BASE = 4_021_000;
const DAY = 86_400_000;
/** The first reviewer finished the course on this day after the creation. */
const FIRST_DAY = 75;

const TEXTS = [
  "Разбор случаев — лучшая часть курса.",
  "Хочу больше практики",
  "После курса пересмотрел показания: раньше предлагал процедуру почти всем, теперь начинаю с осмотра и снимков. Пациентам стало проще объяснять, чего ждать и через какой срок.",
  "Полезны разборы случаев, а не лекции.",
  "Памятку распечатал и держу в кабинете.",
  "Не хватило темы осложнений.",
  "Коротко, по делу, без рекламы препаратов. Прошёл за один вечер после дежурства.",
  "Работаю в районной поликлинике, приём — двенадцать минут на пациента. Курс собран так, что его можно применить в таких условиях: сначала тревожные признаки, потом минимум обследований, потом решение — лечить самому или направлять.\n\nЧто уже изменил: стал записывать исходный объём движений и просить пациента вести короткий дневник. На повторном приёме видно, есть ли сдвиг, и разговор идёт по фактам.\n\nЧего не хватило: примеров, когда первая тактика не сработала, и разбора пациентов старше семидесяти пяти лет, у которых несколько хронических болезней и длинный список препаратов.",
  "Ожидал большего от раздела о диагностике, остальное хорошо.",
  "Спасибо!",
  "Понравилось, что у каждого тезиса есть ссылка на клинические рекомендации: можно открыть и проверить.",
] as const;

/** Most graduates give four or five stars; each value occurs. */
const STARS = [5, 5, 4, 5, 3, 5, 5, 4, 5, 2, 5, 4, 1] as const;

export interface GoldenLearningReviews {
  learningFacts: (typeof learningFacts.$inferInsert)[];
  learningReviews: (typeof learningReviews.$inferInsert)[];
}

/** When reviewer `i` of a volume school finished the course they review. */
export const goldenReviewerFinishedAt = (
  created: Date,
  school: number,
  i: number,
): Date =>
  new Date(
    created.getTime() + FIRST_DAY * DAY + school * 3_600_000 + i * 5_400_000,
  );

/** Builds the reviews and the facts that finished their courses. */
export function buildGoldenLearningReviews(
  created: Date,
  moderatorSub: string | null,
): GoldenLearningReviews {
  const out: GoldenLearningReviews = { learningFacts: [], learningReviews: [] };
  let fact = 0;
  let ordinal = 0;
  for (const spec of GOLDEN_REVIEW_SCHOOLS) {
    const total = spec.published + spec.pending + spec.rejected;
    for (let i = 0; i < total; i++) {
      const learner = i % GOLDEN_LEARNERS;
      const course = spec.courses[i % spec.courses.length]!;
      const personId = goldenLearnerId(learner);
      const finished = goldenReviewerFinishedAt(created, spec.school, i);
      // Course 6 is one download; the other one-lesson courses add a video.
      const steps = course === 5 ? (["download"] as const) : (["download", "video"] as const);
      steps.forEach((type, s) => {
        const stepId = goldenUuid(
          GOLDEN_GROUP.learningSteps,
          goldenLearningVolumeOrdinal(spec.school, course, 0, s),
        );
        out.learningFacts.push({
          id: goldenUuid(GOLDEN_GROUP.learningFacts, FACT_ORDINAL_BASE + fact++),
          eventId: `golden-4021-${stepId}`,
          personId,
          kind: type === "download" ? "opened" : "position",
          stepId,
          data: type === "download" ? {} : { reportedSec: 60, positionSec: 60 },
          source: "web",
          occurredAt: new Date(finished.getTime() + (s - steps.length) * 60_000),
        });
      });
      const state =
        i < spec.published
          ? "published"
          : i < spec.published + spec.pending
            ? "pending"
            : "rejected";
      const submittedAt = new Date(finished.getTime() + 10 * 60_000);
      const decided = state !== "pending";
      out.learningReviews.push({
        id: goldenUuid(GOLDEN_GROUP.learningReviews, REVIEW_ORDINAL_BASE + ordinal++),
        personId,
        courseId: goldenUuid(
          GOLDEN_GROUP.learningCourses,
          goldenLearningVolumeOrdinal(spec.school, course),
        ),
        stars: state === "rejected" ? 1 : STARS[i % STARS.length]!,
        text:
          state === "rejected"
            ? "Запишитесь ко мне на консультацию, телефон в профиле."
            : TEXTS[i % TEXTS.length]!,
        state,
        submittedAt,
        moderatedBySub: decided ? moderatorSub : null,
        moderatedAt: decided ? new Date(submittedAt.getTime() + 3_600_000) : null,
        // A decision is one write after the send.
        version: decided ? 2 : 1,
      });
    }
  }
  return out;
}

/** The volume school whose reviews section holds `published` reviews. */
export function goldenReviewSchoolSlug(published: number): string {
  const spec = GOLDEN_REVIEW_SCHOOLS.find((s) => s.published === published);
  if (!spec) throw new Error(`no golden school holds ${published} published reviews`);
  return golden.learning.volumeSchools[spec.school]!.slug;
}
