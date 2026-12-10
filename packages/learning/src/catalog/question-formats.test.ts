import { LEARNING_QUESTION_FORMATS, LearningTestQuestionInputSchema } from "@ds/schemas";
import { describe, expect, it } from "vitest";
import {
  LEARNING_QUESTION_FORMAT_CATALOG,
  checkAnswer,
  correctAnswer,
  formatOf,
  gradeQuestion,
  legacyPresented,
  presentQuestion,
  serveQuestion,
  type LearningRandom,
  type StoredQuestion,
} from "./question-formats.js";

/** A deterministic RNG: ids count up, picks follow the given sequence. */
function rng(picks: number[] = []): LearningRandom {
  let n = 0;
  let p = 0;
  return {
    id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    int: (max) => (picks.length ? picks[p++ % picks.length]! % max : 0),
  };
}

const base = {
  context: null,
  statementTrue: null,
  mediaRef: null,
  mediaAlt: null,
  correctiveText: null,
  correctiveStepId: null,
  options: [],
  items: [],
  pairs: [],
} satisfies Partial<StoredQuestion>;

const opts = (correct: number[], n = 4) =>
  Array.from({ length: n }, (_, i) => ({
    id: `opt-${i}`,
    text: `Вариант ${i + 1}`,
    correct: correct.includes(i),
  }));

const choice: StoredQuestion = {
  ...base,
  id: "q-choice",
  format: null,
  text: "Какой тест?",
  options: opts([1]),
};
const multi: StoredQuestion = {
  ...base,
  id: "q-multi",
  format: "multi",
  text: "Какие признаки?",
  options: opts([0, 2]),
};
const statement: StoredQuestion = {
  ...base,
  id: "q-statement",
  format: "statement",
  text: "Тест Лахмана выполняется при сгибании 20–30°.",
  statementTrue: true,
};
const order: StoredQuestion = {
  ...base,
  id: "q-order",
  format: "order",
  text: "Порядок реабилитации",
  items: ["Покой", "Нагрузка", "Спорт", "Контроль"].map((text, i) => ({
    id: `item-${i}`,
    text,
  })),
};
const match: StoredQuestion = {
  ...base,
  id: "q-match",
  format: "match",
  text: "Сопоставьте",
  pairs: ["А", "Б", "В"].map((l, i) => ({
    id: `pair-${i}`,
    leftText: l,
    rightText: `${l}-ответ`,
  })),
};
const image: StoredQuestion = {
  ...base,
  id: "q-image",
  format: "image-choice",
  text: "Что на снимке?",
  mediaRef: "learning/questions/x.png",
  mediaAlt: "МРТ колена",
  options: opts([0], 3),
};

const issuesOf = (input: unknown) => {
  const r = LearningTestQuestionInputSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
};
const items = (n: number) => Array.from({ length: n }, (_, i) => `Пункт ${i}`);
const options = (correct: number[], n: number) =>
  Array.from({ length: n }, (_, i) => ({
    text: `В${i}`,
    correct: correct.includes(i),
  }));

describe("024 EARS-32: the question-format catalog", () => {
  it("024 EARS-32: holds the six formats as code", () => {
    expect(Object.keys(LEARNING_QUESTION_FORMAT_CATALOG).sort()).toEqual(
      ["choice", "image-choice", "match", "multi", "order", "statement"],
    );
  });

  it("024 EARS-32: a question stored without a format reads as choice", () => {
    expect(formatOf(choice)).toBe("choice");
    expect(issuesOf({ text: "Вопрос", options: options([0], 2) })).toEqual([]);
  });

  it("024 EARS-32: choice and image-choice take 2…10 options with exactly one correct", () => {
    for (const format of ["choice", "image-choice"]) {
      expect(issuesOf({ format, text: "В", options: options([0], 2) })).toEqual([]);
      expect(issuesOf({ format, text: "В", options: options([0], 1) })).toContain("options");
      expect(issuesOf({ format, text: "В", options: options([0], 11) })).toContain("options");
      expect(issuesOf({ format, text: "В", options: options([0, 1], 3) })).toContain("options");
      expect(issuesOf({ format, text: "В", options: options([], 3) })).toContain("options");
    }
  });

  it("024 EARS-32: an image-choice question is saved without its image", () => {
    expect(
      issuesOf({ format: "image-choice", text: "Снимок", options: options([1], 3) }),
    ).toEqual([]);
  });

  it("024 EARS-32: multi takes 2…10 options with at least one correct", () => {
    expect(issuesOf({ format: "multi", text: "В", options: options([0, 1], 3) })).toEqual([]);
    expect(issuesOf({ format: "multi", text: "В", options: options([], 3) })).toContain("options");
    expect(issuesOf({ format: "multi", text: "В", options: options([0], 11) })).toContain("options");
  });

  it("024 EARS-32: statement requires its truth value", () => {
    expect(issuesOf({ format: "statement", text: "У", statementTrue: false })).toEqual([]);
    expect(issuesOf({ format: "statement", text: "У" })).toContain("statementTrue");
  });

  it("024 EARS-32: order takes 3…10 distinct items", () => {
    expect(issuesOf({ format: "order", text: "П", items: items(3) })).toEqual([]);
    expect(issuesOf({ format: "order", text: "П", items: items(2) })).toContain("items");
    expect(issuesOf({ format: "order", text: "П", items: items(11) })).toContain("items");
    expect(
      issuesOf({ format: "order", text: "П", items: ["А", "Б", "А"] }),
    ).toContain("items");
  });

  it("024 EARS-32: match takes 3…10 pairs with distinct lefts and distinct rights", () => {
    const pair = (left: string, right: string) => ({ left, right });
    const pairs = (n: number) => Array.from({ length: n }, (_, i) => pair(`Л${i}`, `П${i}`));
    expect(issuesOf({ format: "match", text: "С", pairs: pairs(3) })).toEqual([]);
    expect(issuesOf({ format: "match", text: "С", pairs: pairs(10) })).toEqual([]);
    expect(issuesOf({ format: "match", text: "С", pairs: pairs(11) })).toContain("pairs");
    expect(issuesOf({ format: "match", text: "С", pairs: [pair("А", "1")] })).toContain("pairs");
    expect(
      issuesOf({
        format: "match",
        text: "С",
        pairs: [pair("А", "1"), pair("Б", "1"), pair("В", "3")],
      }),
    ).toContain("pairs");
    expect(
      issuesOf({
        format: "match",
        text: "С",
        pairs: [pair("А", "1"), pair("А", "2"), pair("В", "3")],
      }),
    ).toContain("pairs");
  });

  it("024 EARS-32: a 2-pair match is refused with a field error on pairs — its served swap would give the answer away", () => {
    const pair = (left: string, right: string) => ({ left, right });
    expect(
      issuesOf({ format: "match", text: "С", pairs: [pair("А", "1"), pair("Б", "2")] }),
    ).toContain("pairs");
  });

  it("024 EARS-32: an unknown format is refused on the format field", () => {
    expect(issuesOf({ format: "essay", text: "Э" })).toContain("format");
  });

  it("024 EARS-28: every format takes an optional corrective step id or null; a non-uuid is refused on its field", () => {
    const step = "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
    const questions = [
      { text: "В", options: [{ text: "А", correct: true }, { text: "Б", correct: false }] },
      { format: "multi", text: "В", options: [{ text: "А", correct: true }, { text: "Б", correct: true }, { text: "Г", correct: false }] },
      { format: "statement", text: "В", statementTrue: true },
      { format: "order", text: "В", items: ["1", "2", "3"] },
      {
        format: "match",
        text: "В",
        pairs: [{ left: "А", right: "1" }, { left: "Б", right: "2" }, { left: "Г", right: "3" }],
      },
      { format: "image-choice", text: "В", options: [{ text: "А", correct: true }, { text: "Б", correct: false }] },
    ];
    expect(questions.map((q) => q.format ?? "choice").sort()).toEqual(
      [...LEARNING_QUESTION_FORMATS].sort(),
    );
    for (const q of questions) {
      for (const correctiveStepId of [step, null]) {
        const parsed = LearningTestQuestionInputSchema.safeParse({ ...q, correctiveStepId });
        expect(parsed.success).toBe(true);
        expect((parsed.data as { correctiveStepId?: unknown }).correctiveStepId).toBe(correctiveStepId);
      }
      expect(issuesOf({ ...q, correctiveStepId: "урок-3" })).toContain("correctiveStepId");
    }
  });
});

describe("024 EARS-33: serving and grading per format", () => {
  const presentAll = (r = rng([1, 2, 0, 1])) =>
    [choice, multi, statement, order, match, image].map((q) => ({
      q,
      p: presentQuestion(q, r),
    }));

  it("024 EARS-33: the payload carries no correct answer and no explanation", () => {
    for (const { q, p } of presentAll()) {
      const served = serveQuestion(
        { ...q, correctiveText: "Пояснение" },
        p,
        "https://signed/x",
      );
      const json = JSON.stringify(served);
      expect(json).not.toContain("correct");
      expect(json).not.toContain("statementTrue");
      expect(json).not.toContain("Пояснение");
      expect(served.format).toBe(formatOf(q));
    }
  });

  it("024 EARS-33: every served id is new and independent of the row ids", () => {
    const all = presentAll();
    const served = all.flatMap(({ p }) => [
      ...(p.options ?? []),
      ...(p.items ?? []),
      ...(p.lefts ?? []),
      ...(p.rights ?? []),
    ]);
    const ids = served.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of served) expect(s.id).not.toBe(s.row);
    const m = all.find(({ q }) => q.format === "match")!.p;
    for (const l of m.lefts!)
      for (const r of m.rights!) expect(r.id).not.toBe(l.id);
  });

  it("024 EARS-33: options keep the author's order; image-choice serves its image with alt text", () => {
    const p = presentQuestion(image, rng());
    expect(p.options!.map((o) => o.row)).toEqual(["opt-0", "opt-1", "opt-2"]);
    const served = serveQuestion(image, p, "https://signed/img");
    expect(served).toMatchObject({
      format: "image-choice",
      image: { url: "https://signed/img", alt: "МРТ колена" },
    });
  });

  it("024 EARS-33: the order shuffle is never the correct order", () => {
    // Every pick 0 — and an RNG that would keep the identity — still moves an item.
    for (const picks of [[0], [1], [2], [3], [5, 0, 1], [9, 9, 9]]) {
      for (const r of [rng(picks), { id: rng().id, int: (max: number) => max - 1 }]) {
        const p = presentQuestion(order, r);
        expect(p.items!.map((i) => i.row)).not.toEqual(order.items.map((i) => i.id));
        expect(new Set(p.items!.map((i) => i.row)).size).toBe(order.items.length);
      }
    }
  });

  /** A source that walks every value in turn: draw k gets value k mod max. */
  const walking = (): LearningRandom => {
    let k = 0;
    return { id: rng().id, int: (max) => k++ % max };
  };

  it("024 EARS-33: the order draw serves every non-correct order equally often, never the correct one", () => {
    const correct = order.items.map((i) => i.id).join();
    const r = walking();
    const seen = new Map<string, number>();
    for (let n = 0; n < 23 * 4; n++) {
      const key = presentQuestion(order, r).items!.map((i) => i.row).join();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    expect(seen.has(correct)).toBe(false);
    expect(seen.size).toBe(23);
    expect(new Set(seen.values())).toEqual(new Set([4]));
  });

  it("024 EARS-33: the match rights are never served in the correct pairing", () => {
    const correct = match.pairs.map((x) => x.id).join();
    for (const r of [rng(), rng([2, 1]), rng([1, 0]), { id: rng().id, int: (max: number) => max - 1 }]) {
      const p = presentQuestion(match, r);
      expect(p.rights!.map((x) => x.row).join()).not.toBe(correct);
      expect(new Set(p.rights!.map((x) => x.row)).size).toBe(match.pairs.length);
    }
    const r = walking();
    const seen = new Set<string>();
    for (let n = 0; n < 50; n++) seen.add(presentQuestion(match, r).rights!.map((x) => x.row).join());
    expect(seen.has(correct)).toBe(false);
    expect(seen.size).toBe(5);
  });

  it("024 EARS-33: match lefts keep the author's order", () => {
    const p = presentQuestion(match, rng([2, 1]));
    expect(p.lefts!.map((l) => l.row)).toEqual(["pair-0", "pair-1", "pair-2"]);
  });

  const sid = (list: { id: string; row: string }[] | undefined, row: string) =>
    list!.find((s) => s.row === row)!.id;

  it("024 EARS-33: choice and image-choice are right only on the correct option", () => {
    for (const q of [choice, image]) {
      const p = presentQuestion(q, rng());
      const right = q.options.find((o) => o.correct)!.id;
      const wrong = q.options.find((o) => !o.correct)!.id;
      expect(gradeQuestion(q, p, { optionId: sid(p.options, right) })).toBe(true);
      expect(gradeQuestion(q, p, { optionId: sid(p.options, wrong) })).toBe(false);
      expect(gradeQuestion(q, p, null)).toBe(false);
    }
  });

  it("024 EARS-33: multi is right only on exactly the correct set", () => {
    const p = presentQuestion(multi, rng());
    const s = (rows: string[]) => ({ optionIds: rows.map((r) => sid(p.options, r)) });
    expect(gradeQuestion(multi, p, s(["opt-0", "opt-2"]))).toBe(true);
    expect(gradeQuestion(multi, p, s(["opt-2", "opt-0"]))).toBe(true);
    expect(gradeQuestion(multi, p, s(["opt-0"]))).toBe(false);
    expect(gradeQuestion(multi, p, s(["opt-0", "opt-2", "opt-3"]))).toBe(false);
    expect(gradeQuestion(multi, p, { optionIds: [] })).toBe(false);
  });

  it("024 EARS-33: statement is right only on its truth value", () => {
    const p = presentQuestion(statement, rng());
    expect(gradeQuestion(statement, p, { value: true })).toBe(true);
    expect(gradeQuestion(statement, p, { value: false })).toBe(false);
  });

  it("024 EARS-33: order is right only with every item in its position", () => {
    const p = presentQuestion(order, rng());
    const seq = (rows: string[]) => ({ itemIds: rows.map((r) => sid(p.items, r)) });
    expect(gradeQuestion(order, p, seq(["item-0", "item-1", "item-2", "item-3"]))).toBe(true);
    expect(gradeQuestion(order, p, seq(["item-1", "item-0", "item-2", "item-3"]))).toBe(false);
  });

  it("024 EARS-33: match is right only with every left on its own right", () => {
    const p = presentQuestion(match, rng([1, 0]));
    const pairs = (map: [string, string][]) => ({
      pairs: Object.fromEntries(map.map(([l, r]) => [sid(p.lefts, l), sid(p.rights, r)])),
    });
    expect(
      gradeQuestion(match, p, pairs([["pair-0", "pair-0"], ["pair-1", "pair-1"], ["pair-2", "pair-2"]])),
    ).toBe(true);
    expect(
      gradeQuestion(match, p, pairs([["pair-0", "pair-1"], ["pair-1", "pair-0"], ["pair-2", "pair-2"]])),
    ).toBe(false);
    expect(gradeQuestion(match, p, pairs([["pair-0", "pair-0"], ["pair-1", "pair-1"]]))).toBe(false);
  });

  it("024 EARS-33: an answer of another shape, a foreign id or a repeated id is invalid", () => {
    const [c, m, , o, mt] = presentAll().map(({ p }) => p);
    expect(checkAnswer(c!, { value: true })).toBe("value");
    expect(checkAnswer(c!, {})).toBe("optionId");
    expect(checkAnswer(c!, { optionId: "00000000-0000-4000-8000-999999999999" })).toBe("optionId");
    expect(checkAnswer(c!, { optionId: c!.options![0]!.id, value: true })).toBe("value");
    expect(checkAnswer(m!, { optionIds: [c!.options![0]!.id] })).toBe("optionIds");
    expect(checkAnswer(m!, { optionIds: [m!.options![0]!.id, m!.options![0]!.id] })).toBe("optionIds");
    expect(checkAnswer(o!, { itemIds: o!.items!.slice(1).map((i) => i.id) })).toBe("itemIds");
    expect(
      checkAnswer(o!, { itemIds: [o!.items![0]!.id, ...o!.items!.slice(0, -1).map((i) => i.id)] }),
    ).toBe("itemIds");
    const right0 = mt!.rights![0]!.id;
    expect(
      checkAnswer(mt!, { pairs: { [mt!.lefts![0]!.id]: right0, [mt!.lefts![1]!.id]: right0 } }),
    ).toBe("pairs");
    expect(checkAnswer(mt!, { pairs: { [right0]: right0 } })).toBe("pairs");
    expect(checkAnswer(c!, { optionId: c!.options![1]!.id })).toBeNull();
    expect(checkAnswer(m!, { optionIds: [] })).toBeNull();
  });

  it("024 EARS-33: the correct answer is told in served ids", () => {
    const p = presentQuestion(multi, rng());
    expect(correctAnswer(multi, p)).toEqual({
      optionIds: [sid(p.options, "opt-0"), sid(p.options, "opt-2")],
    });
    const po = presentQuestion(order, rng());
    expect(correctAnswer(order, po)).toEqual({
      itemIds: order.items.map((i) => sid(po.items, i.id)),
    });
    expect(correctAnswer(statement, presentQuestion(statement, rng()))).toEqual({ value: true });
  });

  it("024 EARS-33: an attempt started before the formats resolves stored option ids directly", () => {
    const p = legacyPresented(choice);
    expect(gradeQuestion(choice, p, { optionId: "opt-1" })).toBe(true);
    expect(gradeQuestion(choice, p, { optionId: "opt-0" })).toBe(false);
  });
});
