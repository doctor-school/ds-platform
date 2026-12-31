// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LearningAttempt,
  LearningAttemptResult,
  LearningStepRead,
} from "@ds/schemas";

import { StepScreen } from "./step-screen";
import { stepHref } from "./host-config";
import { CONFIG, ID, bodiesOf, lessonRead, stubFetch, videoStep } from "./__tests__/fixtures";

// 024 EARS-34, EARS-19 — the test body of `design-source/doctor-lesson.dc.html`
// in the six question formats (the owner's Stage-A pick, #4272 c.7279880625):
// the context line, each format's answer control, the per-format answer shape
// of EARS-33, and the per-question result «Ответы по вопросам».

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-router-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));

const START = `POST /v1/me/learning/tests/${ID.test}/attempts`;
const SUBMIT = `POST /v1/me/learning/attempts/${ID.attempt}/submit`;

const u = (n: number) => `00000000-0000-4000-8000-${String(900000000000 + n)}`;
const Q = { choice: u(1), multi: u(2), statement: u(3), order: u(4), match: u(5), image: u(6) };
const O = {
  c1: u(11), c2: u(12),
  m1: u(21), m2: u(22), m3: u(23),
  i1: u(31), i2: u(32), i3: u(33),
  l1: u(41), l2: u(42), l3: u(43),
  r1: u(51), r2: u(52), r3: u(53),
  g1: u(61), g2: u(62),
};

const ATTEMPT: LearningAttempt = {
  attemptId: ID.attempt,
  testId: ID.test,
  questions: [
    { format: "choice", id: Q.choice, context: "Пациент 34 лет, травма колена", text: "Какой тест чувствительнее?", options: [{ id: O.c1, text: "Лахмана" }, { id: O.c2, text: "Апли" }] },
    { format: "multi", id: Q.multi, context: null, text: "Что снижает эффект PRP?", options: [{ id: O.m1, text: "НПВС" }, { id: O.m2, text: "Витамин D" }, { id: O.m3, text: "Гепарин" }] },
    { format: "statement", id: Q.statement, context: null, text: "ПКС срастается сама." },
    { format: "order", id: Q.order, context: null, text: "Расставьте этапы реабилитации", items: [{ id: O.i2, text: "Объём движений" }, { id: O.i3, text: "Бег" }, { id: O.i1, text: "Отёк" }] },
    { format: "match", id: Q.match, context: null, text: "Сопоставьте тест и структуру", lefts: [{ id: O.l1, text: "Лахман" }, { id: O.l2, text: "Мак-Мюррей" }, { id: O.l3, text: "Вальгус" }], rights: [{ id: O.r2, text: "Мениск" }, { id: O.r3, text: "МКС" }, { id: O.r1, text: "ПКС" }] },
    { format: "image-choice", id: Q.image, context: null, text: "Что на снимке?", image: { url: "https://media.example/knee.png", alt: "МРТ коленного сустава" }, options: [{ id: O.g1, text: "Мениск" }, { id: O.g2, text: "Норма" }] },
  ],
};

const testStep = (): LearningStepRead =>
  videoStep({
    step: {
      id: ID.s4, type: "test", title: "Итоговый тест", durationMin: 10,
      test: { kind: "exit", questionCount: 6, threshold: 80, counts: true }, file: null,
      repeatAllowed: true, state: { status: "open" }, completionSentence: "Сдайте тест на 80 % и выше.",
    },
    body: { type: "test", testId: ID.test, kind: "exit", questionCount: 6, threshold: 80, counts: true, attempts: 3, pauseMin: 0, attemptsLeft: 2, lastResult: null, everPassed: false },
    nextStepId: null,
  });

const lesson = () =>
  lessonRead({
    steps: [
      { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, repeatAllowed: true, state: { status: "done" }, completionSentence: "" },
      { id: ID.s4, type: "test", title: "Итоговый тест", durationMin: 10, test: { kind: "exit", questionCount: 6, threshold: 80, counts: true }, file: null, repeatAllowed: true, state: { status: "open" }, completionSentence: "" },
    ],
  });

const RESULT: LearningAttemptResult = {
  blind: false,
  questions: [
    { questionId: Q.choice, format: "choice", right: true, answer: { optionId: O.c1 }, correctAnswer: { optionId: O.c1 }, explanation: "Лахман чувствительнее при остром разрыве.", correctiveStepId: null, image: null },
    { questionId: Q.multi, format: "multi", right: false, answer: { optionIds: [O.m1] }, correctAnswer: { optionIds: [O.m1, O.m3] }, explanation: null, correctiveStepId: ID.s2, image: null },
    { questionId: Q.statement, format: "statement", right: false, answer: { value: true }, correctAnswer: { value: false }, explanation: "Культя ПКС не срастается.", correctiveStepId: null, image: null },
    { questionId: Q.order, format: "order", right: false, answer: { itemIds: [O.i2, O.i3, O.i1] }, correctAnswer: { itemIds: [O.i1, O.i2, O.i3] }, explanation: null, correctiveStepId: null, image: null },
    { questionId: Q.match, format: "match", right: false, answer: { pairs: { [O.l1]: O.r2, [O.l2]: O.r1, [O.l3]: O.r3 } }, correctAnswer: { pairs: { [O.l1]: O.r1, [O.l2]: O.r2, [O.l3]: O.r3 } }, explanation: null, correctiveStepId: null, image: null },
    { questionId: Q.image, format: "image-choice", right: false, answer: null, correctAnswer: { optionId: O.g1 }, explanation: null, correctiveStepId: null, image: { url: "https://media.example/knee-result.png", alt: "МРТ коленного сустава" } },
  ],
  score: 17,
  threshold: 80,
  passed: false,
  attemptsLeft: 1,
  nextAt: null,
  repeatAllowed: true,
  changed: [],
};

function renderTest() {
  return render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={lesson()} stepId={ID.s4} step={testStep()} />,
  );
}

const answer = () => screen.getByRole("button", { name: "Ответить" });

async function startAt(index: number) {
  fireEvent.click(screen.getByRole("button", { name: "Начать тест" }));
  await screen.findByText("Вопрос 1 из 6");
  for (let i = 0; i < index; i++) answerCurrent(i);
}

/** Answers the question at `i` of ATTEMPT the way the doctor does, then «Ответить». */
function answerCurrent(i: number) {
  switch (i) {
    case 0:
      fireEvent.click(screen.getByRole("radio", { name: "Лахмана" }));
      break;
    case 1:
      fireEvent.click(screen.getByRole("checkbox", { name: "НПВС" }));
      break;
    case 2:
      fireEvent.click(screen.getByRole("radio", { name: "Верно" }));
      break;
    case 3:
      break; // the served order is an answer
    case 4:
      for (const [l, r] of [["Лахман", "Мениск"], ["Мак-Мюррей", "ПКС"], ["Вальгус", "МКС"]] as const) {
        fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${l} — `) }));
        fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${r} — `) }));
      }
      break;
  }
  fireEvent.click(answer());
}

describe("024 EARS-34 — a test question renders by its format (doctor-lesson.dc.html «Тест»)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("EARS-34: the context line stands above the question text; `choice` is a single choice", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(0);
    const context = screen.getByText("Пациент 34 лет, травма колена");
    const text = screen.getByText("Какой тест чувствительнее?");
    expect(context.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(answer()).toBeDisabled();
    expect(screen.getByText("Выберите ответ")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Апли" }));
    expect(answer()).toBeEnabled();
  });

  it("EARS-34: `multi` is a multiple choice — «Ответить» waits for one checked option, a second one adds to the set", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(1);
    expect(screen.getByText("Отметьте все верные варианты")).toBeInTheDocument();
    expect(screen.getByText("Отметьте хотя бы один вариант")).toBeInTheDocument();
    expect(answer()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "НПВС" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Гепарин" }));
    expect(screen.getByRole("checkbox", { name: "НПВС" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Гепарин" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Гепарин" }));
    expect(screen.getByRole("checkbox", { name: "Гепарин" })).not.toBeChecked();
    expect(answer()).toBeEnabled();
  });

  it("EARS-34: `statement` is «Верно» / «Неверно»", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(2);
    expect(screen.getByText("ПКС срастается сама.")).toBeInTheDocument();
    expect(screen.getByText("Выберите «Верно» или «Неверно»")).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual(["Верно", "Неверно"]);
    fireEvent.click(screen.getByRole("radio", { name: "Неверно" }));
    expect(answer()).toBeEnabled();
  });

  it("EARS-34: `order` moves an item up and down with «выше» / «ниже» buttons — no move past either end, the focus follows the moved item", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(3);
    const list = screen.getByRole("list", { name: "Порядок действий" });
    const texts = () => within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(texts()).toEqual(["1Объём движений", "2Бег", "3Отёк"]);
    // Each control names its item, so a screen reader moving by button hears what moves.
    expect(screen.getByRole("button", { name: "Поднять выше: Объём движений" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Опустить ниже: Отёк" })).toBeDisabled();
    // The served order is an answer: «Ответить» is live from the start.
    expect(answer()).toBeEnabled();
    const up = screen.getByRole("button", { name: "Поднять выше: Отёк" });
    up.focus();
    fireEvent.click(up);
    expect(texts()).toEqual(["1Объём движений", "2Отёк", "3Бег"]);
    // Keyboard: the moved item («Отёк», now 2nd) keeps the focus on its «выше».
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Поднять выше: Отёк" }));
    fireEvent.click(document.activeElement!);
    expect(texts()).toEqual(["1Отёк", "2Объём движений", "3Бег"]);
    // At the top its «выше» is off: the focus moves to its «ниже», never lost.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Опустить ниже: Отёк" }));
  });

  it("024 EARS-34: the `order` hint names the arrows the buttons show", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(3);
    // «и вниз» keeps its line: a no-break space after the short word.
    expect(screen.getByText("Переставьте пункты стрелками вверх и вниз.").textContent).toBe("Переставьте пункты стрелками вверх и\u00a0вниз.");
    expect(screen.queryByText(/«выше»/)).toBeNull();
  });

  it("EARS-34: `match` pairs a tapped left with a tapped right, numbers the pair on both sides and unpairs on a second tap", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(4);
    expect(screen.getByText("Осталось сопоставить: 3")).toBeInTheDocument();
    const left = (t: string) => screen.getByRole("button", { name: new RegExp(`^${t} — `) });
    fireEvent.click(left("Лахман"));
    expect(left("Лахман")).toHaveAttribute("aria-pressed", "true");
    expect(left("Лахман")).toHaveAccessibleName("Лахман — выбран, нажмите пару справа.");
    expect(left("ПКС")).toHaveAccessibleName("ПКС — соединить с выбранным пунктом слева.");
    fireEvent.click(left("ПКС"));
    expect(left("Лахман")).toHaveAccessibleName("Лахман — в паре 1. Нажмите, чтобы разорвать пару.");
    expect(left("ПКС")).toHaveAccessibleName("ПКС — в паре 1. Нажмите, чтобы разорвать пару.");
    expect(left("Лахман")).toHaveTextContent("1Лахман");
    expect(left("ПКС")).toHaveTextContent("1ПКС");
    expect(screen.getByText("Осталось сопоставить: 2")).toBeInTheDocument();
    // A right with no left selected waits for one.
    expect(left("Мениск")).toHaveAccessibleName("Мениск — сначала выберите пункт слева.");
    // A second tap on a paired right unpairs it.
    fireEvent.click(left("ПКС"));
    expect(left("Лахман")).toHaveAccessibleName("Лахман — выбрать.");
    expect(screen.getByText("Осталось сопоставить: 3")).toBeInTheDocument();
    // Re-pairing a right moves it to the new left.
    fireEvent.click(left("Лахман"));
    fireEvent.click(left("ПКС"));
    fireEvent.click(left("Вальгус"));
    fireEvent.click(left("ПКС"));
    expect(left("Лахман")).toHaveAccessibleName("Лахман — выбрать.");
    expect(left("ПКС")).toHaveAccessibleName("ПКС — в паре 3. Нажмите, чтобы разорвать пару.");
    // A tap on a paired left unpairs it and selects it.
    fireEvent.click(left("Вальгус"));
    expect(left("Вальгус")).toHaveAttribute("aria-pressed", "true");
    expect(left("ПКС")).toHaveAccessibleName("ПКС — соединить с выбранным пунктом слева.");
    expect(answer()).toBeDisabled();
  });

  it("EARS-34: `image-choice` shows its image with the alt text above the question, then a single choice", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderTest();
    await startAt(5);
    const img = screen.getByRole("img", { name: "МРТ коленного сустава" });
    expect(img).toHaveAttribute("src", "https://media.example/knee.png");
    expect(img.compareDocumentPosition(screen.getByText("Что на снимке?")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Мениск" }));
    expect(answer()).toBeEnabled();
  });

  it("EARS-34/33: the submit carries each answer in its format's shape, in served ids", async () => {
    const fetch = stubFetch({ [START]: ATTEMPT, [SUBMIT]: RESULT });
    renderTest();
    await startAt(5);
    fireEvent.click(screen.getByRole("radio", { name: "Мениск" }));
    fireEvent.click(answer());
    await screen.findByText("Ответы по вопросам");
    expect(bodiesOf(fetch, SUBMIT)).toEqual([
      {
        answers: [
          { questionId: Q.choice, optionId: O.c1 },
          { questionId: Q.multi, optionIds: [O.m1] },
          { questionId: Q.statement, value: true },
          { questionId: Q.order, itemIds: [O.i2, O.i3, O.i1] },
          { questionId: Q.match, pairs: { [O.l1]: O.r2, [O.l2]: O.r1, [O.l3]: O.r3 } },
          { questionId: Q.image, optionId: O.g1 },
        ],
      },
    ]);
  });
});

describe("024 EARS-19 — the result shows every question, right or wrong, in its format's own form", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function failed(result: LearningAttemptResult = RESULT) {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result });
    renderTest();
    await startAt(5);
    fireEvent.click(screen.getByRole("radio", { name: "Мениск" }));
    fireEvent.click(answer());
    const section = await screen.findByRole("region", { name: "Ответы по вопросам" });
    return within(section).getAllByRole("listitem").filter((li) => li.parentElement?.tagName === "OL");
  }
  const field = (row: HTMLElement, term: string) => {
    const dt = within(row).queryByText(term, { selector: "dt" });
    return dt ? dt.nextElementSibling!.textContent : null;
  };

  it("EARS-19: each row names the question, «Верно» / «Неверно», the doctor's answer, the correct answer of a wrong one and the explanation where set", async () => {
    const rows = await failed();
    expect(rows).toHaveLength(6);
    expect(within(rows[0]!).getByText("Вопрос 1")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Какой тест чувствительнее?")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Верно")).toBeInTheDocument();
    expect(field(rows[0]!, "Ваш ответ")).toBe("Лахмана");
    // A right answer has no separate correct answer.
    expect(field(rows[0]!, "Правильный ответ")).toBeNull();
    expect(field(rows[0]!, "Пояснение")).toBe("Лахман чувствительнее при остром разрыве.");
    expect(within(rows[1]!).getByText("Неверно")).toBeInTheDocument();
    expect(field(rows[1]!, "Пояснение")).toBeNull();
  });

  it("EARS-19/34: answers read per format — a set as lines, «Верно» / «Неверно», a numbered order, «left — right» pairs, «Ответа нет» for none", async () => {
    const rows = await failed();
    expect(field(rows[1]!, "Ваш ответ")).toBe("НПВС");
    expect(field(rows[1]!, "Правильный ответ")).toBe("НПВС\nГепарин");
    expect(field(rows[2]!, "Ваш ответ")).toBe("Утверждение верно");
    expect(field(rows[2]!, "Правильный ответ")).toBe("Утверждение неверно");
    expect(field(rows[3]!, "Ваш ответ")).toBe("1. Объём движений\n2. Бег\n3. Отёк");
    expect(field(rows[3]!, "Правильный ответ")).toBe("1. Отёк\n2. Объём движений\n3. Бег");
    expect(field(rows[4]!, "Ваш ответ")).toBe("Лахман — Мениск\nМак-Мюррей — ПКС\nВальгус — МКС");
    expect(field(rows[4]!, "Правильный ответ")).toBe("Лахман — ПКС\nМак-Мюррей — Мениск\nВальгус — МКС");
    expect(field(rows[5]!, "Ваш ответ")).toBe("Ответа нет");
    expect(field(rows[5]!, "Правильный ответ")).toBe("Мениск");
  });

  it("024 EARS-34: the image-choice row shows the question's image from the result, above its answers", async () => {
    const rows = await failed();
    const img = within(rows[5]!).getByRole("img", { name: "МРТ коленного сустава" });
    expect(img).toHaveAttribute("src", "https://media.example/knee-result.png");
    expect(img.compareDocumentPosition(within(rows[5]!).getByText("Ваш ответ")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const r of rows.slice(0, 5)) expect(within(r).queryByRole("img")).toBeNull();
  });

  it("024 EARS-34: a statement answer reads as a sentence, never the bare verdict word beside the «Неверно» badge", async () => {
    const rows = await failed();
    for (const term of ["Ваш ответ", "Правильный ответ"])
      expect(field(rows[2]!, term)).not.toMatch(/^(Верно|Неверно)$/);
  });

  it("EARS-19: a wrong answer's corrective step is offered under its question as «Разбор по этой ошибке» with «Посмотреть разбор»", async () => {
    const rows = await failed();
    const fix = within(rows[1]!);
    expect(fix.getByText("Разбор по этой ошибке")).toBeInTheDocument();
    expect(fix.getByText("Чтение ЭКГ")).toBeInTheDocument();
    expect(fix.getByText("видео · 15 минут")).toBeInTheDocument();
    expect(fix.getByRole("link", { name: "Посмотреть разбор" })).toHaveAttribute(
      "href",
      stepHref(CONFIG, "kardio", ID.s2),
    );
    // Only where one is set.
    expect(within(rows[2]!).queryByText("Разбор по этой ошибке")).toBeNull();
  });

  it("EARS-19: a passed attempt shows the per-question result under «Урок пройден» too", async () => {
    const rows = await failed({
      ...RESULT,
      passed: true,
      score: 100,
      questions: RESULT.questions.map((q) => ({ ...q, right: true, answer: q.correctAnswer, correctiveStepId: null })),
      changed: [{ itemKind: "lesson", itemId: ID.l2, status: "done" }],
    });
    expect(screen.getByText("Урок пройден")).toBeInTheDocument();
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => within(r).queryByText("Верно") !== null)).toBe(true);
  });
});
