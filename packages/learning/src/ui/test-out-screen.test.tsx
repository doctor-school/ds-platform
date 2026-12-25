// @vitest-environment jsdom
import { Component, StrictMode, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningTestOutRead } from "@ds/schemas";

import { createLearningClient } from "../client/index";
import { TestOutScreen } from "./test-out-screen";
import { readTestOut } from "./test-out-view";
import { CONFIG, ID, coursePath, lessonRead } from "./__tests__/fixtures";
import { expectStageCard } from "./__tests__/stage-look";
import { ATTEMPT, CURRENT, FAILED, inMinutes, testOutPath, testOutRead, testOutResult } from "./__tests__/test-out";

// 024 EARS-20 — the test-out screen, per `design-source/doctor-lesson.dc.html`
// («Досрочная сдача · шапка», `toAsk`, `toPass`, `toFail`): every state of it.

const notFound = vi.hoisted(() => vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const PATH = "GET /v1/learning/courses/kardio/path";
const READ = `GET /v1/me/learning/test-outs/${ID.l3}`;
const START = `POST /v1/me/learning/test-outs/${ID.l3}/attempts`;
const SUBMIT = `POST /v1/me/learning/test-outs/${ID.l3}/attempts/${ID.attempt}/submit`;
const refusal = (status: number, errorCode: string) => new Response(JSON.stringify({ errorCode }), { status });

/** Answers by `METHOD path`; a `Response` in a route goes out as it is. */
function serve(routes: Record<string, unknown>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const v = routes[`${init?.method ?? "GET"} ${url}`];
    if (v instanceof Response) return v.clone();
    return v === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(v), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Stands for the site's 404 page, which the framework shows on `notFound()`. */
class NotFoundPage extends Component<{ children: ReactNode }, { shown: boolean }> {
  state = { shown: false };
  static getDerivedStateFromError() {
    return { shown: true };
  }
  render() {
    return this.state.shown ? "404" : this.props.children;
  }
}

async function open(read: LearningTestOutRead | null, routes: Record<string, unknown> = {}, path = testOutPath()) {
  serve({ [PATH]: path, ...(read ? { [READ]: read } : {}), [START]: ATTEMPT, ...routes });
  const view = await readTestOut(createLearningClient(), "kardio", ID.l3);
  if (view === "not-found") throw new Error("the lesson is on the path");
  return render(<TestOutScreen courseSlug="kardio" config={CONFIG} lessonId={ID.l3} initial={view} />, {
    wrapper: NotFoundPage,
  });
}

/** The starts sent so far. */
const starts = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/attempts")).length;

function pathWithoutLesson() {
  const path = testOutPath();
  return { ...path, modules: path.modules.map((m) => ({ ...m, lessons: m.lessons.filter((l) => l.id !== ID.l3) })) };
}

async function answer() {
  fireEvent.click(await screen.findByRole("radio", { name: "Депрессия ST" }));
  fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
}

describe("024 EARS-20 — the test-out screen", () => {
  beforeEach(() => void notFound.mockClear());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("024 EARS-20: opens on the first question and names the lesson, what a pass credits and the kept place", async () => {
    await open(testOutRead());
    expect(screen.getByRole("heading", { level: 1, name: "Итог модуля" })).toBeInTheDocument();
    expect(screen.getByText("Досрочная сдача · урок 3")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Сдайте тест по уроку 3 — и урок засчитается без прохождения шагов, вместе с пропущенными шагами урока 2. Ваше место на пути сохранено: урок 2, шаг 1.",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Досрочная сдача · 1 вопрос · порог 80 %")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Тест по уроку 3" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Сдадите не ниже 80 % — засчитаются урок 3 и пропущенные шаги урока 2. Не сдадите — на пути ничего не изменится.",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Какой признак указывает на ишемию?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
  });

  it("024 EARS-20: the card and the title look as on the step screen's canvas", async () => {
    await open(testOutRead());
    expectStageCard(await screen.findByTestId("test-out"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("tracking-display");
  });

  it("024 EARS-20: a double effect starts one attempt, and a reload goes on with the open one", async () => {
    serve({ [PATH]: testOutPath(), [READ]: testOutRead(), [START]: ATTEMPT });
    const view = await readTestOut(createLearningClient(), "kardio", ID.l3);
    if (view === "not-found") throw new Error("the lesson is on the path");
    const ui = (
      <StrictMode>
        <TestOutScreen courseSlug="kardio" config={CONFIG} lessonId={ID.l3} initial={view} />
      </StrictMode>
    );
    const first = render(ui);
    fireEvent.click(await screen.findByRole("radio", { name: "Депрессия ST" }));
    expect(starts()).toBe(1);
    first.unmount();
    render(ui);
    expect(await screen.findByText("Вопрос 1 из 1")).toBeInTheDocument();
    expect(starts()).toBe(2);
  });

  it("024 EARS-20: a pass says what is credited, where the path goes on and shows every answer", async () => {
    await open(testOutRead(), {
      [SUBMIT]: testOutResult({ current: { lesson: { id: ID.l1, number: 4, title: "Далее" }, step: CURRENT.step } }),
    });
    await answer();
    expect(await screen.findByText("Урок 3 засчитан")).toBeInTheDocument();
    expect(screen.getByText("Досрочная сдача: 90 % при пороге 80 %.")).toBeInTheDocument();
    expect(
      screen.getByText("Вместе с уроком 3 засчитаны пропущенные шаги урока 2. Дальше по пути — урок 4."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "К пути курса — урок 4" })).toHaveAttribute("href", `/courses/kardio?testOut=${ID.l3}`);
    expect(screen.getByRole("heading", { name: "Ответы по вопросам" })).toBeInTheDocument();
    // The kept place is the question view's line only.
    expect(screen.queryByText(/Ваше место на пути сохранено/)).toBeNull();
  });

  it("024 EARS-20: a pass that credits no earlier lesson and leaves no open step says neither", async () => {
    await open(testOutRead(), { [SUBMIT]: testOutResult({ creditedLessons: [], current: null }) });
    await answer();
    expect(await screen.findByText("Урок 3 засчитан")).toBeInTheDocument();
    expect(screen.queryByText(/Вместе с/)).toBeNull();
    expect(screen.queryByText(/Дальше по пути/)).toBeNull();
    expect(screen.getByRole("link", { name: "К пути курса" })).toBeInTheDocument();
  });

  it("024 EARS-20: a fail changes nothing, names the pause and leads back; the start returns when the pause ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open(testOutRead(), {
      [SUBMIT]: testOutResult({ ...FAILED, creditedLessons: [], current: CURRENT, nextAt: inMinutes(60) }),
    });
    fireEvent.click(await screen.findByRole("radio", { name: "Зубец U" }));
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Досрочная сдача: 60 % при пороге 80 %.");
    expect(alert).toHaveTextContent("Досрочная сдача не засчитана — на пути ничего не изменилось.");
    expect(screen.getByText("Следующая попытка досрочной сдачи — через 60 минут.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Продолжить с урока 2, шаг 1" })).toHaveAttribute("href", `/courses/kardio/steps/${ID.s2}`);
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(61 * 60_000)));
    expect(screen.queryByText(/Следующая попытка/)).toBeNull();
    expect(screen.getByRole("button", { name: "Начать досрочную сдачу" })).toBeEnabled();
  });

  it("024 EARS-20: a fail without a pause has no pause line and the test starts again", async () => {
    await open(testOutRead({ pauseMin: 0 }), {
      [SUBMIT]: testOutResult({ ...FAILED, creditedLessons: [], current: CURRENT, nextAt: null }),
    });
    await answer();
    await screen.findByText("Досрочная сдача: 60 % при пороге 80 %.");
    expect(screen.queryByText(/Следующая попытка/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Начать досрочную сдачу" }));
    expect(await screen.findByText("Вопрос 1 из 1")).toBeInTheDocument();
  });

  it("024 EARS-20: opened during the pause it shows the last result and no start", async () => {
    await open(testOutRead({ nextAt: inMinutes(30), lastResult: FAILED }));
    expect(screen.getByRole("alert")).toHaveTextContent("Досрочная сдача: 60 % при пороге 80 %.");
    expect(screen.getByText("Следующая попытка досрочной сдачи — через 30 минут.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
    expect(starts()).toBe(0);
  });

  it("024 EARS-20: a pause that ends on the open screen offers the start and does not start by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open(testOutRead({ nextAt: inMinutes(30), lastResult: FAILED }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(31 * 60_000)));
    expect(starts()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Начать досрочную сдачу" }));
    expect(await screen.findByText("Вопрос 1 из 1")).toBeInTheDocument();
  });

  it("024 EARS-20: opened after a pass it shows the pass", async () => {
    await open(
      testOutRead({
        lesson: { id: ID.l3, number: 3, title: "Итог модуля", state: { status: "done" } },
        lastResult: { score: 90, threshold: 80, passed: true },
        current: null,
      }),
      {},
      testOutPath({ state: { status: "done" }, testedOut: { score: 90, threshold: 80, creditedLessons: [CURRENT.lesson] } }),
    );
    expect(screen.getByText("Урок 3 засчитан")).toBeInTheDocument();
    expect(screen.getByText("Вместе с уроком 3 засчитаны пропущенные шаги урока 2.")).toBeInTheDocument();
  });

  it.each([
    ["locked", { status: "locked", reason: { kind: "previous" } }, "Досрочная сдача урока 3 сейчас недоступна."],
    ["open", { status: "open" }, "Урок 3 уже открыт — проходите его по шагам."],
    ["done", { status: "done" }, "Урок 3 уже пройден."],
  ] as const)("024 EARS-20: a %s lesson shows the way back to the path and no content", async (_, state, text) => {
    await open(testOutRead({ lesson: { id: ID.l3, number: 3, title: "Итог модуля", state } }), {}, testOutPath({ state }));
    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.getByRole("link", { name: "К пути курса" })).toHaveAttribute("href", "/courses/kardio");
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
    expect(screen.queryByText(/вопрос/)).toBeNull();
    expect(starts()).toBe(0);
  });

  it("024 EARS-20: a guest gets the registration gate that returns to this address, and no test read", async () => {
    const guest = coursePath({ signedIn: false });
    await open(null, { [`GET /v1/learning/lessons/${ID.l3}`]: lessonRead({ signedIn: false }) }, guest);
    expect(screen.getByText("Чтобы пройти урок, нужна регистрация. Вернём вас сюда.")).toBeInTheDocument();
    const href = screen.getByRole("link", { name: "Зарегистрироваться" }).getAttribute("href")!;
    expect(decodeURIComponent(href)).toContain(`/courses/kardio/test-outs/${ID.l3}`);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/v1/me/"))).toBe(false);
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
  });

  it("024 EARS-20: a failed read offers «Повторить», which loads the test", async () => {
    serve({ [PATH]: testOutPath(), [READ]: testOutRead(), [START]: ATTEMPT });
    render(<TestOutScreen courseSlug="kardio" config={CONFIG} lessonId={ID.l3} initial={null} />);
    expect(screen.getByText("Не удалось загрузить тест.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(screen.getByLabelText("Тест загружается")).toHaveAttribute("aria-busy", "true");
    expect(await screen.findByText("Вопрос 1 из 1")).toBeInTheDocument();
  });

  it("024 EARS-20: a sign-out before the submit stops the screen with the way to sign in", async () => {
    await open(testOutRead(), { [SUBMIT]: refusal(401, "UNAUTHENTICATED") });
    await answer();
    expect(await screen.findByText("Сеанс завершён. Обновите страницу, чтобы войти и продолжить.")).toBeInTheDocument();
    expect(screen.queryByText("Какой признак указывает на ишемию?")).toBeNull();
  });

  it("024 EARS-20: a submit refused because another tab has finished the test shows what the test reads now", async () => {
    const routes: Record<string, unknown> = { [SUBMIT]: refusal(409, "LEARNING_ATTEMPT_UNAVAILABLE") };
    await open(testOutRead(), routes);
    await screen.findByRole("radio", { name: "Депрессия ST" });
    serve({ ...routes, [PATH]: testOutPath(), [READ]: testOutRead({ nextAt: inMinutes(60), lastResult: FAILED }) });
    fireEvent.click(screen.getByRole("radio", { name: "Депрессия ST" }));
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(await screen.findByText("Досрочная сдача: 60 % при пороге 80 %.")).toBeInTheDocument();
    expect(screen.queryByText("Какой признак указывает на ишемию?")).toBeNull();
  });

  it("024 EARS-20: a start that fails on the way shows the read error, and «Повторить» starts the test", async () => {
    await open(testOutRead(), { [START]: refusal(503, "UNAVAILABLE") });
    expect(await screen.findByText("Не удалось загрузить тест.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Начать досрочную сдачу" })).toBeNull();
    serve({ [PATH]: testOutPath(), [READ]: testOutRead(), [START]: ATTEMPT });
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Вопрос 1 из 1")).toBeInTheDocument();
  });

  it("024 EARS-20: a sign-out before the start shows the way to sign in", async () => {
    await open(testOutRead(), { [START]: refusal(401, "UNAUTHENTICATED") });
    expect(await screen.findByText("Сеанс завершён. Обновите страницу, чтобы войти и продолжить.")).toBeInTheDocument();
  });

  it.each([
    [409, "LEARNING_ATTEMPT_UNAVAILABLE"],
    [404, "NOT_FOUND"],
  ])("024 EARS-20: a submit refused %i by a changed test says so and offers the start", async (status, errorCode) => {
    await open(testOutRead(), { [SUBMIT]: refusal(status, errorCode) });
    await answer();
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Начать досрочную сдачу" })).toBeEnabled());
    expect(starts()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Начать досрочную сдачу" }));
    expect(await screen.findByRole("radio", { name: "Депрессия ST" })).toBeInTheDocument();
  });

  it.each([
    ["changed", "the start of a new attempt", refusal(409, "LEARNING_ATTEMPT_UNAVAILABLE")],
    ["unchanged", "its result", testOutResult()],
  ])("024 EARS-20: a submit refused while the lesson is hidden for an edit keeps the attempt to send again; sent once it is back, the %s test gives %s", async (test, _, second) => {
    await open(testOutRead());
    fireEvent.click(await screen.findByRole("radio", { name: "Депрессия ST" }));
    serve({ [PATH]: pathWithoutLesson(), [SUBMIT]: refusal(404, "NOT_FOUND") });
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    expect(notFound).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "Депрессия ST" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Ответить" })).toBeEnabled();

    serve({ [PATH]: testOutPath(), [READ]: testOutRead(), [SUBMIT]: second });
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    if (test === "changed") {
      expect(await screen.findByRole("button", { name: "Начать досрочную сдачу" })).toBeEnabled();
    } else {
      expect(await screen.findByText("Урок 3 засчитан")).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Ответить" })).toBeNull();
  });

  it.each([
    [403, "LEARNING_STEP_LOCKED"],
    [409, "LEARNING_ATTEMPT_UNAVAILABLE"],
  ])("024 EARS-20: a submit refused %i on a lesson that left the path is not found", async (status, errorCode) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await open(testOutRead());
    await screen.findByRole("radio", { name: "Депрессия ST" });
    serve({ [PATH]: pathWithoutLesson(), [SUBMIT]: refusal(status, errorCode) });
    await answer();
    expect(await screen.findByText("404")).toBeInTheDocument();
    expect(notFound).toHaveBeenCalled();
  });

  it("024 EARS-20: a lesson that is not on the course's path is not found", async () => {
    serve({ [PATH]: testOutPath() });
    await expect(readTestOut(createLearningClient(), "kardio", ID.course)).resolves.toBe("not-found");
    await expect(readTestOut(createLearningClient(), "drugoi", ID.l3)).resolves.toBe("not-found");
  });
});
