// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LearningLessonRead, LearningStepRead } from "@ds/schemas";

import { StepScreen } from "./step-screen";
import { CONFIG, ID, lessonRead, stubFetch, videoStep } from "./__tests__/fixtures";

// 024 EARS-8, EARS-15, EARS-18 — the lesson's entry test on the step screen,
// per `design-source/doctor-lesson.dc.html`: the note under the strip, a held
// step opened directly, the entry test's intro (counts / does not count) and
// its submitted result, passed and failed; EARS-19 — the result of one that
// does not count is blind: the score only, no answers.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-router-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));

const START = `POST /v1/me/learning/tests/${ID.test}/attempts`;
const SUBMIT = `POST /v1/me/learning/attempts/${ID.attempt}/submit`;
const ENTRY_TEST = { kind: "entry", questionCount: 1, threshold: 70, counts: false } as const;
const HELD = { status: "locked", reason: { kind: "entry-test", stepId: ID.s1 } } as const;

/** Entry test (step 1) → video (step 2) → download (step 3); held until submitted unless `open`. */
function entryLesson(open = false, counts = false): LearningLessonRead {
  const base = lessonRead();
  return lessonRead({
    lesson: { ...base.lesson, stepCount: 3, firstStepId: ID.s1 },
    steps: [
      {
        id: ID.s1,
        type: "test",
        title: "Входной тест урока 2",
        durationMin: 10,
        test: { ...ENTRY_TEST, counts },
        file: null,
        state: open ? { status: "done" } : { status: "current" },
        completionSentence: "Шаг засчитывается, когда входной тест отправлен.",
      },
      {
        id: ID.s2,
        type: "video",
        title: "Разбор ЭКГ",
        durationMin: 12,
        test: null,
        file: null,
        state: open ? { status: "current" } : HELD,
        completionSentence: "",
      },
      {
        id: ID.s3,
        type: "download",
        title: "Памятка по ЭКГ",
        durationMin: 5,
        test: null,
        file: { format: "PDF", sizeBytes: 1_258_291 },
        state: open ? { status: "open" } : HELD,
        completionSentence: "",
      },
    ],
  });
}

const entryStep = (
  over: Partial<Extract<LearningStepRead["body"], { type: "test" }>> = {},
): LearningStepRead =>
  videoStep({
    step: entryLesson().steps[0]!,
    body: {
      type: "test",
      testId: ID.test,
      kind: "entry",
      questionCount: 1,
      threshold: 70,
      counts: false,
      attempts: 3,
      pauseMin: 30,
      attemptsLeft: 3,
      lastResult: null,
      everPassed: false,
      ...over,
    },
    nextStepId: null,
  });

const ATTEMPT = {
  attemptId: ID.attempt,
  testId: ID.test,
  questions: [
    {
      format: "choice",
      id: ID.q1,
      context: null,
      text: "Нормальный интервал PQ?",
      options: [
        { id: ID.o1, text: "120–200 мс" },
        { id: ID.o2, text: "300 мс" },
      ],
    },
  ],
};
const result = (
  passed: boolean,
  attemptsLeft: number | null,
  nextAt: string | null = null,
  blind = false,
) => ({
  blind,
  questions: [],
  score: passed ? 100 : 40,
  threshold: 70,
  passed,
  attemptsLeft,
  nextAt,
  changed: [],
});

function renderScreen(step: LearningStepRead | null, stepId: string, lesson = entryLesson()) {
  return render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={lesson} stepId={stepId} step={step} />,
  );
}

async function takeEntryTest() {
  fireEvent.click(screen.getByRole("button", { name: "Начать входной тест" }));
  fireEvent.click(await screen.findByRole("radio", { name: "120–200 мс" }));
  fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
}

describe("024 EARS-18 — the lesson's entry test", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("EARS-18: until the entry test is submitted, the note under the strip names the held steps and the strip names the entry test", () => {
    renderScreen(entryStep(), ID.s1);
    expect(screen.getByTestId("entry-lock-note")).toHaveTextContent(
      "Шаги 2–3 откроются после входного теста — при любом результате.",
    );
    expect(screen.getByText(/Урок 2 · 3 шага с входным тестом ·/)).toBeInTheDocument();
    // EARS-19 — an entry test that does not count names no pass mark.
    expect(screen.getByText("Шаг 1 из 3 · Входной тест · 1 вопрос")).toBeInTheDocument();
  });

  it("EARS-18: the kicker of an entry test that counts names its pass mark", () => {
    const counting = entryLesson(false, true);
    renderScreen({ ...entryStep({ counts: true }), step: counting.steps[0]! }, ID.s1, counting);
    expect(screen.getByText(/^Шаг 1 из 3 · Входной тест · 1 вопрос · порог 70\s%$/)).toBeInTheDocument();
  });

  it("EARS-18: once the entry test is submitted no step is held — no note", () => {
    renderScreen(entryStep({ lastResult: { score: 40, passed: false } }), ID.s1, entryLesson(true));
    expect(screen.queryByTestId("entry-lock-note")).toBeNull();
  });

  it("EARS-15/18: a held step opened directly shows the reason, the entry test's facts and the way to it — no content", () => {
    renderScreen(null, ID.s2);
    const view = screen.getByTestId("entry-locked-step");
    expect(within(view).getByText("Шаг 2 из 3 · Серия · видео · 12 минут")).toBeInTheDocument();
    expect(within(view).getByRole("heading", { name: "Разбор ЭКГ" })).toBeInTheDocument();
    expect(within(view).getByText("Шаг откроется после входного теста")).toBeInTheDocument();
    expect(
      within(view).getByText(
        "Входной тест — первый шаг урока: 1 вопрос, около 10 минут. Когда вы отправите ответы, откроются остальные шаги урока — при любом результате.",
      ),
    ).toBeInTheDocument();
    expect(within(view).getByText("Откроется после входного теста")).toBeInTheDocument();
    const to = within(view).getByRole("link", { name: "К входному тесту" });
    expect(to).toHaveAttribute("href", `/courses/kardio/steps/${ID.s1}`);
    expect(to).toHaveAttribute("data-router-link");
    expect(screen.queryByRole("button", { name: "Смотреть видео" })).toBeNull();
  });

  it("EARS-8/18: the intro of an entry test that does not count — its facts and the not-counts line, no counts alert", () => {
    renderScreen(entryStep(), ID.s1);
    const intro = screen.getByTestId("entry-test-intro");
    expect(intro).toHaveTextContent(
      "Тест покажет, что вы уже знаете по теме урока, до его начала. Когда вы отправите ответы, откроются остальные шаги урока — при любом результате.",
    );
    expect(within(intro).getByText("Вопросов").nextSibling).toHaveTextContent("1");
    expect(within(intro).getByText("Порог").nextSibling).toHaveTextContent("70 %");
    expect(within(intro).getByText("Время").nextSibling).toHaveTextContent("~10 мин");
    expect(
      within(intro).getByText(
        "Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.",
      ),
    ).toBeInTheDocument();
    expect(within(intro).queryByText("Входной тест входит в зачёт урока")).toBeNull();
    expect(within(intro).getByRole("button", { name: "Начать входной тест" })).toBeInTheDocument();
  });

  it("EARS-8/18: the intro of an entry test that counts shows the counts alert with the pass mark, attempts and pause", () => {
    renderScreen(entryStep({ counts: true }), ID.s1);
    const alert = within(screen.getByTestId("entry-test-intro")).getByRole("status");
    expect(alert).toHaveTextContent("Входной тест входит в зачёт урока");
    expect(alert).toHaveTextContent(
      "Чтобы урок засчитался, сдайте его не ниже 70 %. Попыток — 3, между попытками — 30 минут.",
    );
    expect(screen.queryByText(/Результат входного теста не влияет на зачёт урока/)).toBeNull();
  });

  it("EARS-19: a submitted entry test that does not count is blind — «Ответы приняты» and the score only, no verdict, no answers, then the way to step 2", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 2, null, true) });
    renderScreen(entryStep(), ID.s1);
    await takeEntryTest();
    const done = await screen.findByTestId("entry-test-result");
    expect(within(done).getByRole("status")).toHaveTextContent("Ответы приняты" + "Входной тест: 40 %.");
    expect(within(done).getByText("Ответы приняты").tagName).toBe("B");
    expect(done).not.toHaveTextContent("при пороге");
    expect(done).not.toHaveTextContent(/Тест (не )?сдан|Входной тест сдан/);
    expect(done).not.toHaveTextContent("Урок открыт — его шаги разбирают темы, где были ошибки.");
    expect(within(done).queryByText("Ответы по вопросам")).toBeNull();
    expect(within(done).queryByText("Разбор по этой ошибке")).toBeNull();
    expect(
      within(done).getByText(
        "Урок открыт — дальше по шагам, начиная с видео. Результат входного теста не влияет на зачёт урока.",
      ),
    ).toBeInTheDocument();
    expect(within(done).getByRole("link", { name: "Перейти к шагу 2 — видео" })).toHaveAttribute(
      "href",
      `/courses/kardio/steps/${ID.s2}`,
    );
    expect(within(done).queryByRole("button", { name: "Повторить тест" })).toBeNull();
  });

  it("024 EARS-16/18: the entry test's result passes over the companion podcast, alone with the test included", () => {
    const base = entryLesson(true);
    const [entry, video] = base.steps;
    const podcast = { ...video!, type: "podcast", title: "Подкаст", companion: true } as const;
    const submitted = entryStep({ lastResult: { score: 40, passed: false } });
    const { unmount } = renderScreen(submitted, ID.s1, {
      ...base,
      steps: [entry!, podcast, { ...video!, id: ID.s3 }],
    });
    const done = screen.getByTestId("entry-test-result");
    expect(done).toHaveTextContent("начиная с видео");
    expect(within(done).getByRole("link", { name: "Перейти к шагу 3 — видео" })).toHaveAttribute(
      "href",
      `/courses/kardio/steps/${ID.s3}`,
    );
    unmount();

    renderScreen(submitted, ID.s1, { ...base, steps: [entry!, podcast] });
    expect(within(screen.getByTestId("entry-test-result")).queryByRole("link")).toBeNull();
  });

  it("EARS-19: a blind entry test reopened later shows the same blind result from its last score", () => {
    renderScreen(entryStep({ lastResult: { score: 40, passed: false } }), ID.s1, entryLesson(true));
    const done = screen.getByTestId("entry-test-result");
    expect(within(done).getByRole("status")).toHaveTextContent("Ответы приняты" + "Входной тест: 40 %.");
    expect(done).not.toHaveTextContent("при пороге");
    expect(
      within(done).getByText(
        "Урок открыт — дальше по шагам, начиная с видео. Результат входного теста не влияет на зачёт урока.",
      ),
    ).toBeInTheDocument();
  });

  it("EARS-18: a failed entry test that counts keeps its score against the pass mark and the info alert", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 2) });
    renderScreen(entryStep({ counts: true }), ID.s1);
    await takeEntryTest();
    const done = await screen.findByTestId("entry-test-result");
    expect(within(done).getByRole("status")).toHaveTextContent(
      "Входной тест: 40 % при пороге 70 %.Урок открыт — его шаги разбирают темы, где были ошибки.",
    );
    expect(within(done).queryByText("Ответы приняты")).toBeNull();
  });

  it("EARS-8/18: a failed entry test that counts asks for a retake after the steps — attempts left and the pause", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 2, "2026-12-02T12:30:00.000Z") });
    renderScreen(entryStep({ counts: true }), ID.s1);
    await takeEntryTest();
    const done = await screen.findByTestId("entry-test-result");
    expect(
      within(done).getByText(
        "Входной тест входит в зачёт урока: пересдайте его после шагов. Осталось попыток: 2. Следующая попытка — через 30 минут.",
      ),
    ).toBeInTheDocument();
    expect(within(done).getByRole("button", { name: "Повторить тест" })).toBeEnabled();
  });

  it("EARS-18: a passed entry test shows the passed badge and the score line", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(true, 2) });
    renderScreen(entryStep({ counts: true }), ID.s1);
    await takeEntryTest();
    const done = await screen.findByTestId("entry-test-result");
    expect(within(done).getByText("Входной тест сдан")).toBeInTheDocument();
    expect(within(done).getByText("Входной тест: 100 % при пороге 70 %.")).toBeInTheDocument();
    expect(
      within(done).getByText("Урок открыт, входной тест засчитан в урок. Дальше по шагам — начиная с видео."),
    ).toBeInTheDocument();
  });

  it("EARS-18: a submitted entry test reopened later shows its last result, not the intro", () => {
    renderScreen(entryStep({ lastResult: { score: 100, passed: true }, everPassed: true }), ID.s1, entryLesson(true));
    expect(screen.getByTestId("entry-test-result")).toHaveTextContent("Ответы приняты");
    expect(screen.queryByTestId("entry-test-intro")).toBeNull();
    expect(
      screen.getByText(
        "Урок открыт — дальше по шагам, начиная с видео. Результат входного теста не влияет на зачёт урока.",
      ),
    ).toBeInTheDocument();
  });
});
