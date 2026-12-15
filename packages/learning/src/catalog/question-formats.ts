import {
  LearningChoiceQuestionInputSchema,
  LearningImageChoiceQuestionInputSchema,
  LearningMatchQuestionInputSchema,
  LearningMultiQuestionInputSchema,
  LearningOrderQuestionInputSchema,
  LearningStatementQuestionInputSchema,
  type LearningAnswerValue,
  type LearningAttemptQuestion,
  type LearningQuestionFormat,
} from "@ds/schemas";
import type { z } from "zod";
import type { LearningMediaDef } from "./element-types.js";

// 024 EARS-32, EARS-33 — the question-format catalog: per format its write
// schema, the attempt shape it serves, its answer shape and its grader. Adding a
// format is a code change here (and its contract in `@ds/schemas`).

/** A question as stored: the rows of every format (unused ones empty / null). */
export interface StoredQuestion {
  id: string;
  /** null = stored before the formats; reads as `choice`. */
  format: LearningQuestionFormat | null;
  context: string | null;
  text: string;
  statementTrue: boolean | null;
  mediaRef: string | null;
  mediaAlt: string | null;
  correctiveText: string | null;
  correctiveStepId: string | null;
  /** In the author's order. */
  options: { id: string; text: string; correct: boolean }[];
  /** In the correct order. */
  items: { id: string; text: string }[];
  /** In the author's order. */
  pairs: { id: string; leftText: string; rightText: string }[];
}

/** One served id and the row it stands for — kept server-side only. */
export interface LearningServedEntry {
  id: string;
  row: string;
}

/**
 * A question's served record in `learning_attempts.presented`: every served id
 * with its row, in the order it was served (EARS-33).
 */
export interface LearningPresentedQuestion {
  questionId: string;
  format: LearningQuestionFormat;
  options?: LearningServedEntry[];
  items?: LearningServedEntry[];
  /** A match left / right stands for its pair row. */
  lefts?: LearningServedEntry[];
  rights?: LearningServedEntry[];
}

/** The randomness an attempt start draws on; the server injects a crypto source. */
export interface LearningRandom {
  /** A fresh opaque id (a UUID), independent of every other. */
  id(): string;
  /** A uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
}

type AnswerKey = keyof LearningAnswerValue;

export interface LearningQuestionFormatDef {
  format: LearningQuestionFormat;
  /** The admin write schema (EARS-32). */
  writeSchema: z.ZodType;
  /** The one answer key of this format (EARS-33). */
  answerKey: AnswerKey;
  /** The question image's 012 media slot, required at publish (EARS-4); null = none. */
  image: LearningMediaDef | null;
}

/** A question's or a card's image: the raster types a browser renders, at most 5 MB. */
export const QUESTION_IMAGE: LearningMediaDef = {
  contentTypes: ["image/png", "image/jpeg", "image/webp"],
  maxBytes: 5 * 1024 * 1024,
};

export const LEARNING_QUESTION_FORMAT_CATALOG: Record<
  LearningQuestionFormat,
  LearningQuestionFormatDef
> = {
  choice: {
    format: "choice",
    writeSchema: LearningChoiceQuestionInputSchema,
    answerKey: "optionId",
    image: null,
  },
  multi: {
    format: "multi",
    writeSchema: LearningMultiQuestionInputSchema,
    answerKey: "optionIds",
    image: null,
  },
  statement: {
    format: "statement",
    writeSchema: LearningStatementQuestionInputSchema,
    answerKey: "value",
    image: null,
  },
  order: {
    format: "order",
    writeSchema: LearningOrderQuestionInputSchema,
    answerKey: "itemIds",
    image: null,
  },
  match: {
    format: "match",
    writeSchema: LearningMatchQuestionInputSchema,
    answerKey: "pairs",
    image: null,
  },
  "image-choice": {
    format: "image-choice",
    writeSchema: LearningImageChoiceQuestionInputSchema,
    answerKey: "optionId",
    image: QUESTION_IMAGE,
  },
};

/** EARS-32 — a question stored without a format reads as `choice`. */
export const formatOf = (q: {
  format: LearningQuestionFormat | null;
}): LearningQuestionFormat => q.format ?? "choice";

export const questionFormat = (
  format: LearningQuestionFormat | null,
): LearningQuestionFormatDef =>
  LEARNING_QUESTION_FORMAT_CATALOG[format ?? "choice"];

/**
 * A uniform draw among every order but the given one (≥ 2 items): one rank in
 * [1, n!) decoded as a permutation (rank 0 is the given order), so no other
 * order is likelier than the rest — a predictable order would leak the answer.
 */
function shuffledAway<T>(items: readonly T[], rng: LearningRandom): T[] {
  const n = items.length;
  if (n < 2) return [...items];
  let total = 1;
  for (let k = 2; k <= n; k++) total *= k;
  let rank = 1 + rng.int(total - 1);
  const pool = [...items];
  const out: T[] = [];
  for (let k = n; k >= 1; k--) {
    total /= k;
    const at = Math.floor(rank / total);
    rank %= total;
    out.push(pool.splice(at, 1)[0]!);
  }
  return out;
}

const serve = (rows: readonly { id: string }[], rng: LearningRandom) =>
  rows.map((r) => ({ id: rng.id(), row: r.id }));

/**
 * EARS-33 — the served record of one drawn question: fresh opaque ids for every
 * option, item, left and right; options and lefts in the author's order; items
 * and rights each drawn uniformly among every order but the correct one.
 */
export function presentQuestion(
  q: StoredQuestion,
  rng: LearningRandom,
): LearningPresentedQuestion {
  const format = formatOf(q);
  const base = { questionId: q.id, format };
  switch (format) {
    case "choice":
    case "multi":
    case "image-choice":
      return { ...base, options: serve(q.options, rng) };
    case "statement":
      return base;
    case "order":
      return { ...base, items: serve(shuffledAway(q.items, rng), rng) };
    case "match":
      return {
        ...base,
        lefts: serve(q.pairs, rng),
        rights: serve(shuffledAway(q.pairs, rng), rng),
      };
  }
}

/**
 * EARS-33 — the served record of a question drawn by an attempt started before
 * the formats (`presented` NULL): every such question is a `choice` and its
 * answers name the stored option row ids, so each option stands for itself.
 */
export function legacyPresented(q: StoredQuestion): LearningPresentedQuestion {
  return {
    questionId: q.id,
    format: "choice",
    options: q.options.map((o) => ({ id: o.id, row: o.id })),
  };
}

const textOf = (
  served: LearningServedEntry[] | undefined,
  rows: Map<string, string>,
) => (served ?? []).map((s) => ({ id: s.id, text: rows.get(s.row) ?? "" }));

/** EARS-33 — the question as the doctor receives it: what answering needs, nothing more. */
export function serveQuestion(
  q: StoredQuestion,
  p: LearningPresentedQuestion,
  imageUrl: string | null,
): LearningAttemptQuestion {
  const base = { id: q.id, context: q.context, text: q.text };
  const optionText = new Map(q.options.map((o) => [o.id, o.text]));
  switch (p.format) {
    case "choice":
    case "multi":
      return {
        format: p.format,
        ...base,
        options: textOf(p.options, optionText),
      };
    case "image-choice":
      return {
        format: "image-choice",
        ...base,
        image: { url: imageUrl ?? "", alt: q.mediaAlt ?? "" },
        options: textOf(p.options, optionText),
      };
    case "statement":
      return { format: "statement", ...base };
    case "order":
      return {
        format: "order",
        ...base,
        items: textOf(p.items, new Map(q.items.map((i) => [i.id, i.text]))),
      };
    case "match":
      return {
        format: "match",
        ...base,
        lefts: textOf(
          p.lefts,
          new Map(q.pairs.map((x) => [x.id, x.leftText])),
        ),
        rights: textOf(
          p.rights,
          new Map(q.pairs.map((x) => [x.id, x.rightText])),
        ),
      };
  }
}

const ANSWER_KEYS: readonly AnswerKey[] = [
  "optionId",
  "optionIds",
  "value",
  "itemIds",
  "pairs",
];

const hasRepeat = (ids: readonly string[]) => new Set(ids).size !== ids.length;

/**
 * EARS-33 — whether an answer fits its question: the one key of its format,
 * every id served for this question, no id repeated. Returns the offending key
 * (the field error), or null when the answer is well-formed.
 */
export function checkAnswer(
  p: LearningPresentedQuestion,
  answer: LearningAnswerValue,
): AnswerKey | null {
  const key = LEARNING_QUESTION_FORMAT_CATALOG[p.format].answerKey;
  const extra = ANSWER_KEYS.find((k) => k !== key && answer[k] !== undefined);
  if (extra) return extra;
  const ids = (list: LearningServedEntry[] | undefined) =>
    new Set((list ?? []).map((s) => s.id));
  switch (key) {
    case "optionId":
      return answer.optionId !== undefined &&
        ids(p.options).has(answer.optionId)
        ? null
        : key;
    case "optionIds": {
      const set = answer.optionIds;
      const served = ids(p.options);
      return set && !hasRepeat(set) && set.every((id) => served.has(id))
        ? null
        : key;
    }
    case "value":
      return typeof answer.value === "boolean" ? null : key;
    case "itemIds": {
      const seq = answer.itemIds;
      const served = ids(p.items);
      return seq &&
        seq.length === served.size &&
        !hasRepeat(seq) &&
        seq.every((id) => served.has(id))
        ? null
        : key;
    }
    case "pairs": {
      const pairs = answer.pairs;
      if (!pairs) return key;
      const lefts = ids(p.lefts);
      const rights = ids(p.rights);
      const chosen = Object.values(pairs);
      return Object.keys(pairs).every((l) => lefts.has(l)) &&
        chosen.every((r) => rights.has(r)) &&
        !hasRepeat(chosen)
        ? null
        : key;
    }
  }
}

const rowOf = (list: LearningServedEntry[] | undefined, id: string) =>
  list?.find((s) => s.id === id)?.row;

/**
 * EARS-33 — right only as a whole, no partial credit; `answer` null (or an
 * empty `multi` set) is unanswered and wrong. The answer is assumed checked.
 */
export function gradeQuestion(
  q: StoredQuestion,
  p: LearningPresentedQuestion,
  answer: LearningAnswerValue | null,
): boolean {
  if (!answer) return false;
  switch (p.format) {
    case "choice":
    case "image-choice": {
      const row = answer.optionId && rowOf(p.options, answer.optionId);
      return q.options.some((o) => o.correct && o.id === row);
    }
    case "multi": {
      const chosen = new Set(
        (answer.optionIds ?? []).map((id) => rowOf(p.options, id)),
      );
      const correct = q.options.filter((o) => o.correct).map((o) => o.id);
      return (
        chosen.size > 0 &&
        chosen.size === correct.length &&
        correct.every((id) => chosen.has(id))
      );
    }
    case "statement":
      return q.statementTrue !== null && answer.value === q.statementTrue;
    case "order": {
      const seq = (answer.itemIds ?? []).map((id) => rowOf(p.items, id));
      return (
        seq.length === q.items.length &&
        q.items.every((item, i) => seq[i] === item.id)
      );
    }
    case "match": {
      const pairs = answer.pairs ?? {};
      return (
        q.pairs.length > 0 &&
        (p.lefts ?? []).length === q.pairs.length &&
        (p.lefts ?? []).every((l) => {
          const right = pairs[l.id];
          return right !== undefined && rowOf(p.rights, right) === l.row;
        })
      );
    }
  }
}

const servedIdOf = (list: LearningServedEntry[] | undefined, row: string) =>
  list?.find((s) => s.row === row)?.id ?? "";

/** EARS-19 — the correct answer in served ids, shown after the submission. */
export function correctAnswer(
  q: StoredQuestion,
  p: LearningPresentedQuestion,
): LearningAnswerValue {
  switch (p.format) {
    case "choice":
    case "image-choice":
      return {
        optionId: servedIdOf(p.options, q.options.find((o) => o.correct)?.id ?? ""),
      };
    case "multi":
      return {
        optionIds: q.options
          .filter((o) => o.correct)
          .map((o) => servedIdOf(p.options, o.id)),
      };
    case "statement":
      return { value: q.statementTrue ?? false };
    case "order":
      return { itemIds: q.items.map((i) => servedIdOf(p.items, i.id)) };
    case "match":
      return {
        pairs: Object.fromEntries(
          (p.lefts ?? []).map((l) => [l.id, servedIdOf(p.rights, l.row)]),
        ),
      };
  }
}
