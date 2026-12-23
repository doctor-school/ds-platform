import type { LearningLessonRead, LearningStepRead } from "@ds/schemas";
import { vi } from "vitest";

import { lessonRead, videoStep } from "./fixtures";

// Fixtures of the card and case steps (024 EARS-16). Every step gets
// an id of its own: the screen remembers which steps took a fact in this page
// session (`step-facts.ts`), so a shared id would leak between tests.

export const FACTS = "POST /v1/me/learning/facts";

let seq = 0;
export const freshId = (): string => `00000000-0000-4000-8000-${(0xa00000 + ++seq).toString(16).padStart(12, "0")}`;

export const stepPath = (stepId: string) => `GET /v1/me/learning/steps/${stepId}`;

type Body = LearningStepRead["body"];
export type BodyOf<T extends Body["type"]> = Extract<Body, { type: T }>;

const META = { durationMin: 8, test: null, file: null, state: { status: "current" }, repeatAllowed: true } as const;

/** A step read of a body, with the lesson read whose first step it is. */
export function contentStep(body: Body, over: Partial<LearningStepRead> = {}, id = freshId()) {
  const step: LearningStepRead = videoStep({
    step: {
      ...META,
      id,
      type: body.type,
      title: "Шаг урока",
      completionSentence: "Пройдите шаг до конца.",
      ...(body.type === "microlearning" ? { cardCount: body.cards.length } : {}),
    },
    body,
    ...over,
  });
  const base = lessonRead();
  const lesson: LearningLessonRead = { ...base, steps: [step.step, base.steps[1]!] };
  return { id, step, lesson };
}

export const cardsBody = (n: number, viewed = 0): BodyOf<"microlearning"> => ({
  type: "microlearning",
  cards: Array.from({ length: n }, (_, i) => ({
    cardId: freshId(),
    title: `Тезис ${i + 1}`,
    text: `Текст карточки ${i + 1}`,
    image: i === 0 ? { url: "https://media.test/card.webp?sig=1", alt: "Схема связок колена" } : null,
    viewed: i < viewed,
  })),
});

/** question · review text · question · closing text. */
export function caseBody(answered = 0, ended = false): BodyOf<"clinical-case"> {
  const question = (prompt: string, stored: boolean) => {
    const options = ["Первый вариант", "Второй вариант"].map((label) => ({ optionId: freshId(), label }));
    return { prompt, options, answerOptionId: stored ? options[1]!.optionId : null };
  };
  return {
    type: "clinical-case",
    stages: [
      { stageId: freshId(), text: "Пациентка 29 лет.", question: question("С чего начнёте осмотр?", answered > 0) },
      { stageId: freshId(), text: "Разбор осмотра.", question: null },
      { stageId: freshId(), text: "Результат МРТ.", question: question("Что назначите?", answered > 1) },
      { stageId: freshId(), text: "Разбор назначения.", question: null },
    ],
    ended,
  };
}

/** A fetch stub whose facts fail with `status` while `down.now` is set (0 = no network). */
export function stubFacts(
  down: { now: number | null },
  reads: Record<string, unknown> = {},
  reply: (fact: { data: Record<string, unknown> }) => unknown = () => ({ outcome: "recorded", changed: [], progress: null }),
) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (key === FACTS) {
      if (down.now === 0) throw new TypeError("Failed to fetch");
      if (down.now !== null) return new Response("{}", { status: down.now });
      const stored = reply(JSON.parse(String(init?.body)));
      return stored instanceof Response ? stored : new Response(JSON.stringify(stored), { status: 200 });
    }
    const read = reads[key];
    if (read === undefined) return new Response("{}", { status: 404 });
    const answer = typeof read === "function" ? await (read as () => unknown)() : read;
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
