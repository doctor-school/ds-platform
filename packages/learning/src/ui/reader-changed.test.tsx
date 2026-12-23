// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REPORT_RETRY_FIRST_MS } from "./position-reporter";
import { StepScreen } from "./step-screen";
import { FACTS, type BodyOf, cardsBody, caseBody, contentStep, freshId, stepPath, stubFacts } from "./__tests__/content-steps";
import { CONFIG, REFUSALS, bodiesOf, readerChanged, signedOut, videoStep } from "./__tests__/fixtures";

// 024 EARS-10 — another person, or nobody, is signed in since the step was
// read: the server refuses the report, and the screen sends nothing more, reads
// nothing by itself and says once what happened, with the reload as the way on.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const player = vi.hoisted(() => ({
  onClock: undefined as ((sec: number) => void) | undefined,
  pause: vi.fn(),
}));
vi.mock("@ds/event-page/recording-player", () => ({
  RecordingPlayer: ({
    onClock,
    controlRef,
  }: {
    onClock?: (sec: number) => void;
    controlRef?: { current: { pause: () => void } | null };
  }) => {
    player.onClock = onClock;
    if (controlRef) controlRef.current = { pause: player.pause };
    return <div>плеер</div>;
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  player.pause.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Fact = { kind: string; reader?: string };
const RELOAD = { name: "Обновить страницу" };
/** Longer than every pause between two retries. */
const LONG = 10 * 60_000;
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const clock = async (sec: number) => {
  act(() => player.onClock!(sec));
  await pass();
};
/** The one alert of the screen says `text` and holds the one button. */
const says = (text: string) => {
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(within(screen.getByRole("alert")).getAllByRole("button")).toHaveLength(1);
  expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
};

function open(
  s: ReturnType<typeof contentStep>,
  reply: () => unknown = readerChanged,
  down: { now: number | null } = { now: null },
  reads: Record<string, unknown> = {},
) {
  const fetchFn = stubFacts(down, reads, reply);
  const view = render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />,
  );
  const facts = () => bodiesOf(fetchFn, FACTS) as Fact[];
  return Object.assign(facts, { fetchFn, view });
}

const part = () => ({
  partId: freshId(),
  provider: "rutube" as const,
  embedRef: "0123456789abcdef0123456789abcdef",
  durationSec: 120,
  positionSec: 40,
  watchedPercent: 35,
  drmAuthToken: null,
});
const seriesBody = (): BodyOf<"interactive-series"> => ({
  type: "interactive-series",
  intro: part(),
  choice: { heading: "Кто прав?", prompt: "Выберите подход." },
  options: ["Первый", "Второй"].map((approach) => ({
    ...part(),
    approach,
    chosen: false,
    expert: { id: freshId(), name: `${approach} Эксперт`, photo: null },
  })),
  firstChosenPartId: null,
  done: false,
});
const watchedVideo = () => ({ ...(videoStep().body as BodyOf<"video">), watchedPercent: 35 });
const pickFirst = () =>
  fireEvent.click(
    within(screen.getByRole("group", { name: "Кто прав?" })).getByRole("button", { name: /Первый Эксперт/ }),
  );

describe.each(REFUSALS)("the server refuses a report after %s (024 EARS-10)", (_label, refusal, text) => {
  it("024 EARS-10: a video names its reader, then stops reporting, pauses and shows the watched share no more", async () => {
    const facts = open(contentStep(watchedVideo()), refusal);
    expect(screen.getByRole("img", { name: "Просмотрено 35 %" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    await clock(11);
    expect(facts()).toEqual([expect.objectContaining({ kind: "position", reader: "reader-a" })]);
    says(text);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Просмотрено/)).toBeNull();
    expect(screen.queryByRole("img", { name: /Просмотрено/ })).toBeNull();
    await clock(30);
    await clock(120);
    await pass(LONG);
    expect(facts()).toHaveLength(1);
    says(text);
  });

  it("024 EARS-10: a series does so too, for its position and for the choice, and leaves the whole-screen view", async () => {
    const facts = open(contentStep(seriesBody()), refusal);
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    expect(screen.getByRole("img", { name: "Просмотрено 35 %" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "На весь экран" }));
    await clock(11);
    expect(facts()).toEqual([expect.objectContaining({ kind: "position", reader: "reader-a" })]);
    says(text);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("series-immersive")).toBeNull();
    expect(screen.queryByRole("img", { name: /Просмотрено/ })).toBeNull();
    expect(screen.queryByText("Просмотрено")).toBeNull();
    await clock(120);
    expect(screen.queryByRole("group", { name: "Кто прав?" })).toBeNull();
    await pass(LONG);
    expect(facts()).toHaveLength(1);
  });

  it("024 EARS-10: a refused choice of a series is not sent again", async () => {
    let refuse = false;
    const facts = open(contentStep(seriesBody()), () =>
      refuse ? refusal() : { outcome: "recorded", changed: [], progress: null },
    );
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    await clock(120);
    refuse = true;
    pickFirst();
    await pass();
    expect(facts().at(-1)).toMatchObject({ kind: "branch-chosen", reader: "reader-a" });
    const sent = facts().length;
    says(text);
    pickFirst();
    await pass(LONG);
    expect(facts()).toHaveLength(sent);
  });

  it("024 EARS-10: a download is not called opened and reports nothing more", async () => {
    const facts = open(
      contentStep({ type: "download", mediaUrl: "https://media.test/a.pdf", fileName: "a.pdf", fileSizeBytes: 10, opened: false }),
      refusal,
    );
    fireEvent.click(screen.getByRole("link", { name: "Скачать" }));
    await pass();
    expect(facts()).toEqual([expect.objectContaining({ kind: "opened", reader: "reader-a" })]);
    says(text);
    expect(screen.queryByText("Материал открыт")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Скачать" }));
    await pass();
    expect(facts()).toHaveLength(1);
  });

  it("024 EARS-10: cards drop the reports still waiting for a retry, and nothing is read for the next person", async () => {
    const down: { now: number | null } = { now: 503 };
    const facts = open(contentStep(cardsBody(3)), refusal, down);
    await pass();
    expect(screen.getByRole("button", { name: "Отправить ещё раз" })).toBeInTheDocument();
    down.now = null;
    fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
    await pass();
    expect(facts().map((f) => f.reader)).toEqual(["reader-a", "reader-a"]);
    says(text);
    fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
    await pass(LONG);
    expect(facts()).toHaveLength(2);
    expect(facts.fetchFn).toHaveBeenCalledTimes(2);
  });

  it("024 EARS-10: a case answer is not called stored", async () => {
    const facts = open(contentStep(caseBody()), refusal);
    fireEvent.click(screen.getByRole("button", { name: "Первый вариант" }));
    await pass();
    expect(facts()).toEqual([expect.objectContaining({ kind: "case-answered", reader: "reader-a" })]);
    says(text);
    expect(screen.queryByText(/Ответ сохранён/)).toBeNull();
  });
});

describe("a step read for another person (024 EARS-10)", () => {
  const reads = (s: ReturnType<typeof contentStep>) => ({
    [stepPath(s.id)]: { ...s.step, reader: "reader-b" },
    [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson,
  });

  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const watch = (name: string) => async () => {
    if (screen.queryByRole("button", { name })) press(name);
    await clock(11);
  };
  it.each([
    ["video", () => contentStep(watchedVideo()), watch("Смотреть видео"), () => clock(30)],
    ["series", () => contentStep(seriesBody()), watch("Смотреть серию"), () => clock(30)],
    ["cards", () => contentStep(cardsBody(3)), () => pass(), async () => press("Следующая карточка")],
    ["case", () => contentStep(caseBody(0)), async () => press("Первый вариант"), async () => press("Второй вариант")],
  ] as const)("024 EARS-10: the new person who signs in after a 401 gets no report of the old %s", async (_type, step, act1, act2) => {
    let reply: () => unknown = signedOut;
    const facts = open(step(), () => reply());
    await act1();
    await pass();
    expect(facts()).toHaveLength(1);
    reply = readerChanged;
    await act2();
    await pass(LONG);
    expect(facts()).toHaveLength(1);
    says(REFUSALS[1][2]);
  });

  it("024 EARS-10: a status re-read answered for another person is not shown and marks no card for them", async () => {
    const s = contentStep(cardsBody(2));
    const facts = open(
      s,
      () => ({ outcome: "recorded", changed: [{ itemKind: "step", itemId: s.id, status: "done" }], progress: null }),
      { now: null },
      reads(s),
    );
    await pass(LONG);
    says(REFUSALS[0][2]);
    expect(facts().map((f) => f.reader)).toEqual(["reader-a"]);
  });

  it("024 EARS-10: a test whose screen has stopped starts no attempt", async () => {
    const test: BodyOf<"test"> = {
      type: "test",
      testId: freshId(),
      kind: "exit",
      questionCount: 1,
      threshold: 70,
      counts: true,
      attempts: 3,
      pauseMin: 0,
      attemptsLeft: 3,
      lastResult: null,
      everPassed: false,
    };
    const s = contentStep(test);
    const attemptId = freshId();
    const start = `POST /v1/me/learning/tests/${test.testId}/attempts`;
    const question = {
      format: "choice",
      id: freshId(),
      context: null,
      text: "Нормальный интервал PQ?",
      options: [
        { id: freshId(), text: "120–200 мс" },
        { id: freshId(), text: "300 мс" },
      ],
    };
    const facts = open(s, readerChanged, { now: null }, {
      ...reads(s),
      [start]: { attemptId, testId: test.testId, questions: [question] },
      [`POST /v1/me/learning/attempts/${attemptId}/submit`]: {
        questions: [],
        score: 0,
        threshold: 70,
        passed: false,
        attemptsLeft: 2,
        nextAt: null,
        repeatAllowed: true,
        changed: [{ itemKind: "step", itemId: s.id, status: "current" }],
      },
    });
    press("Начать тест");
    await pass();
    fireEvent.click(screen.getByRole("radio", { name: "300 мс" }));
    press("Ответить");
    await pass();
    // The read after the result came back for another person; the result is an alert of its own.
    expect(screen.getByRole("button", RELOAD).closest("[role=alert]")).toHaveTextContent(REFUSALS[0][2]);
    const retry = screen.getByRole("button", { name: "Повторить тест" });
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    await pass(LONG);
    expect(bodiesOf(facts.fetchFn, start)).toHaveLength(1);
  });

  it("024 EARS-10: nor is the re-read after the browser's «Назад»", async () => {
    const s = contentStep(cardsBody(2));
    const first = open(s, () => ({ outcome: "recorded", changed: [], progress: null }));
    await pass();
    first.view.unmount();
    const facts = open(s, () => ({ outcome: "recorded", changed: [], progress: null }), { now: null }, reads(s));
    await pass(LONG);
    says(REFUSALS[0][2]);
    expect(facts().filter((f) => f.reader !== "reader-a")).toEqual([]);
  });
});

it("024 EARS-10: a server failure on a video is not another person: it plays on and the report is sent again", async () => {
  const down: { now: number | null } = { now: 503 };
  const facts = open(
    contentStep(watchedVideo()),
    () => ({ outcome: "recorded", changed: [], progress: { positionSec: 11, watchedPercent: 41 } }),
    down,
  );
  fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
  await clock(11);
  expect(facts()).toHaveLength(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(player.pause).not.toHaveBeenCalled();
  expect(screen.getByText("Просмотрено 35 %")).toBeInTheDocument();
  down.now = null;
  await pass(REPORT_RETRY_FIRST_MS);
  expect(facts().map((f) => f.reader)).toEqual(["reader-a", "reader-a"]);
  expect(screen.getByText("Просмотрено 41 %")).toBeInTheDocument();
  // The browser asks nobody who is watching: the reports are all it sends.
  expect(facts.fetchFn).toHaveBeenCalledTimes(2);
});
