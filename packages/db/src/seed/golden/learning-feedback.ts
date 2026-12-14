// 024 EARS-23, EARS-28 (#4013) — the lesson ratings and the feedback on a
// partner's material at volume.
//
// Four lessons of the long paths hold a partner's download, and the staff's
// feedback list on each lesson's composition screen holds one of the canvas
// volumes: 3, 22, 62 and 200. A feedback comes only from a doctor whose seeded
// results opened that very download, after the fact that opened it, as the
// endpoint would have stored it; where a list is longer than the doctors who
// reached the lesson, some of them wrote twice (each send is a new row).
//
// The ratings cover the first lessons of the 30-module path: one per learner
// and lesson they passed, about two in three of them. The login doctors (the
// worker pool) hold no rating, so a drive starts from an unrated lesson.

import type {
  learningFacts,
  learningFeedback,
  learningLessonRatings,
  learningSteps,
} from "../../schema/learning.js";
import { golden, goldenUuid, GOLDEN_GROUP } from "./ids.js";
import { goldenPartnerId } from "./volume.js";

type StepRow = typeof learningSteps.$inferInsert;
type FactRow = typeof learningFacts.$inferInsert;

export interface GoldenLearningFeedback {
  learningFeedback: (typeof learningFeedback.$inferInsert)[];
  learningLessonRatings: (typeof learningLessonRatings.$inferInsert)[];
}

/** A partner's download: the long path (index into `courses`), its place among the course's downloads, its feedback count. */
export const GOLDEN_PARTNER_STEPS = Object.freeze([
  Object.freeze({ course: 0, download: 0, partner: 0, feedback: 3 }),
  Object.freeze({ course: 1, download: 2, partner: 1, feedback: 22 }),
  Object.freeze({ course: 1, download: 1, partner: 2, feedback: 62 }),
  Object.freeze({ course: 1, download: 0, partner: 3, feedback: 200 }),
]);

const FEEDBACK_ORDINAL_BASE = 4_013_000;

const TEXTS = [
  "Памятка полезная, распечатал для ординаторской.",
  "Удобно, что всё на одной странице. Хотелось бы версию для пациента.",
  "Не нашёл дозировок при сниженной функции почек. Добавьте, пожалуйста.",
  "Спасибо, коротко и по делу.",
  "Схема на второй странице плохо читается с телефона: мелкий шрифт.",
  "Хороший материал, но хотелось бы ссылок на клинические рекомендации, на которые он опирается.",
  "Использую на приёме при первичном осмотре.",
  "Файл открылся не сразу, со второй попытки.",
  "Для поликлиники многое неприменимо: часть обследований у нас недоступна. Было бы полезно указать, чем их заменить и когда пациента пора направлять в стационар.",
  "Есть повторы с видеолекцией этого же урока.",
  "Понравилась таблица с критериями направления к кардиологу.",
  "Материал полезный. Работаю участковым терапевтом, пациентов с такой картиной вижу почти каждый день, и времени на приёме мало, поэтому важнее всего порядок действий.\n\nЧто помогло: перечень тревожных признаков и сроки контроля.\n\nЧего не хватило: примеров для пациентов старше 75 лет с несколькими хроническими заболеваниями, где приходится учитывать взаимодействие препаратов, и короткого текста, который можно отдать пациенту на руки.",
  "Нет.",
] as const;

/** Most doctors give four or five stars; each value occurs. */
const STARS = [5, 5, 4, 5, 3, 5, 4, 2, 5, 4, 1] as const;

/** Every how many learners leaves a passed lesson unrated. */
const UNRATED_EVERY = 3;

/**
 * Marks the partner downloads among `steps` (in place, before the plan reads
 * them) and returns the ratings and feedback of the doctors who reached them.
 */
export function buildGoldenLearningFeedback(input: {
  /** The steps of each long path, in path order. */
  courses: readonly (readonly StepRow[])[];
  facts: readonly FactRow[];
}): GoldenLearningFeedback {
  const out: GoldenLearningFeedback = {
    learningFeedback: [],
    learningLessonRatings: [],
  };
  const factsOf = new Map<string, FactRow[]>();
  for (const fact of input.facts) {
    if (!fact.stepId) continue;
    const rows = factsOf.get(fact.stepId);
    if (rows) rows.push(fact);
    else factsOf.set(fact.stepId, [fact]);
  }
  const after = (fact: FactRow, minutes: number) =>
    new Date((fact.occurredAt as Date).getTime() + minutes * 60_000);

  GOLDEN_PARTNER_STEPS.forEach((spec, p) => {
    const step = input.courses[spec.course]!.filter(
      (s) => s.type === "download",
    )[spec.download]!;
    step.partnerOrganisationId = goldenPartnerId(spec.partner);
    const openers = factsOf.get(step.id!) ?? [];
    if (openers.length === 0)
      throw new Error(`no seeded doctor opened the partner step ${step.id}`);
    for (let i = 0; i < spec.feedback; i++) {
      const opened = openers[i % openers.length]!;
      const round = Math.floor(i / openers.length);
      out.learningFeedback.push({
        id: goldenUuid(
          GOLDEN_GROUP.learningFeedback,
          FEEDBACK_ORDINAL_BASE + p * 1_000 + i,
        ),
        personId: opened.personId,
        stepId: step.id!,
        text: TEXTS[(i + p) % TEXTS.length]!,
        at: after(opened, 3 + round * 20),
      });
    }
  });

  const pool = new Set<string>(
    golden.workerPool.verifiedCardiologist.map((d) => d.id),
  );
  // A lesson's last step is its exit test: whoever submitted it passed the lesson.
  const exitTests = input.courses[1]!.filter((s) => s.type === "test");
  exitTests.forEach((test, l) => {
    (factsOf.get(test.id!) ?? [])
      .filter((fact) => !pool.has(fact.personId))
      .forEach((fact, i) => {
        if ((i + l) % UNRATED_EVERY === 0) return;
        out.learningLessonRatings.push({
          personId: fact.personId,
          lessonId: test.lessonId,
          stars: STARS[(i + l * 2) % STARS.length]!,
          at: after(fact, 1),
        });
      });
  });
  return out;
}
