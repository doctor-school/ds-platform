// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LearningLessonRead, LearningStepRead } from "@ds/schemas";

import { StepScreen } from "./step-screen";
import { CONFIG, ID, bodiesOf, lessonRead, stubFetch } from "./__tests__/fixtures";

// 024 EARS-39…41 (#4517) — the `interactive-series` step on the doctor step
// screen per `design-source/doctor-series.dc.html`: the intro, the choice over
// the paused frame, a branch, the closing screen and its resume form, replay of
// a done series, and the `immersive` presentation that keeps the player.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-router-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));

const FACTS = "POST /v1/me/learning/facts";
const STEP_GET = `GET /v1/me/learning/steps/${ID.s2}`;
const LESSON_GET = `GET /v1/learning/lessons/${ID.l2}`;

const PART = {
  intro: "00000000-0000-4000-a000-000000000001",
  a: "00000000-0000-4000-a000-000000000002",
  b: "00000000-0000-4000-a000-000000000003",
  c: "00000000-0000-4000-a000-000000000004",
};
const EXPERT = {
  a: "00000000-0000-4000-b000-000000000002",
  b: "00000000-0000-4000-b000-000000000003",
  c: "00000000-0000-4000-b000-000000000004",
};
const REF = "0123456789abcdef0123456789abcdef";

type SeriesBody = Extract<LearningStepRead["body"], { type: "interactive-series" }>;
type Option = SeriesBody["options"][number];

const option = (key: "a" | "b" | "c", over: Partial<Option> = {}): Option => ({
  partId: PART[key],
  provider: "rutube",
  embedRef: REF,
  durationSec: 360,
  positionSec: 0,
  watchedPercent: 0,
  drmAuthToken: null,
  approach: { a: "Стандартный подход", b: "Регенеративный подход", c: "Выжидательная тактика" }[key],
  chosen: false,
  expert: {
    id: EXPERT[key],
    name: { a: "Кривов Михаил Маркович", b: "Гаев Тимур Георгиевич", c: "Орлова Анна Сергеевна" }[key],
    photo: key === "a" ? { url: "https://media.example/a.jpg", alt: "Кривов Михаил Маркович" } : null,
  },
  ...over,
});

const seriesBody = (over: Partial<SeriesBody> = {}): SeriesBody => ({
  type: "interactive-series",
  intro: { partId: PART.intro, provider: "rutube", embedRef: REF, durationSec: 130, positionSec: 0, watchedPercent: 0, drmAuthToken: null },
  choice: { heading: "Кто прав?", prompt: "Два врача — две тактики. Выберите подход." },
  options: [option("a"), option("b")],
  firstChosenPartId: null,
  done: false,
  ...over,
});

const seriesStep = (body: SeriesBody = seriesBody()): LearningStepRead => ({
  courseSlug: "kardio",
  lessonId: ID.l2,
  reader: "reader-a",
  step: {
    id: ID.s2,
    type: "interactive-series",
    title: "Частичный разрыв ПКС: две тактики",
    durationMin: 14,
    test: null,
    file: null,
    repeatAllowed: true, state: { status: body.done ? "done" : "current" },
    completionSentence: "Шаг засчитывается, когда одно из мнений досмотрено до конца",
  },
  lessonCompletionSentence: "Урок пройден, когда пройдены все шаги.",
  body,
  partner: null,
  lessonRating: null,
  nextStepId: ID.s3,
});

const seriesLesson = (): LearningLessonRead => {
  const base = lessonRead();
  return lessonRead({
    steps: [
      { ...base.steps[0]!, id: ID.s2, type: "interactive-series", title: "Частичный разрыв ПКС: две тактики", completionSentence: "Шаг засчитывается, когда одно из мнений досмотрено до конца" },
      base.steps[1]!,
    ],
  });
};

function renderSeries(step: LearningStepRead) {
  return render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={seriesLesson()} stepId={ID.s2} step={step} />,
  );
}

const player = () => screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;

/** The Rutube player's own clock, posted from the mounted frame. */
const tick = (time: number) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://rutube.ru",
        data: JSON.stringify({ type: "player:currentTime", data: { time } }),
        source: player().contentWindow,
      }),
    );
  });

/**
 * Pick a branch. The server's answer lands inside `act`, so the branch's player
 * already listens when the test ticks its clock. Waiting for the branch's label
 * alone let the tick through before the listener (#4779).
 */
const pickBranch = (button: HTMLElement) =>
  act(async () => {
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

type Fact = { kind: string; stepId: string; data: { partId?: string; positionSec?: number } };

describe("024 EARS-39…41 — the interactive series on the step screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("024 EARS-39: the series renders inside the lesson step — the intro labelled «Вступление», «Части серии» with each part's state, no «Пропустить»", () => {
    stubFetch({});
    renderSeries(seriesStep());
    expect(screen.getByText(/^Шаг 1 из 2 · Серия/)).toBeTruthy();
    const region = screen.getByRole("region", { name: "Видео серии" });
    expect(within(region).getByText("Вступление")).toBeTruthy();
    // canvas parity: the part label is overlaid on the 9:16 frame and never takes
    // the provider's clicks
    const overlay = within(region).getByText("Вступление").closest("[data-part-label]");
    expect(overlay?.className).toContain("pointer-events-none");
    expect(overlay?.parentElement?.querySelector(".aspect-9\\/16")).toBeTruthy();
    const parts = screen.getByRole("list", { name: "Части серии" });
    const rows = within(parts).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[1]!.textContent).toContain("Кривов Михаил Маркович — стандартный подход");
    expect(rows[1]!.textContent).toContain("Не просмотрено");
    expect(screen.queryByText(/Пропустить/)).toBeNull();
    expect(screen.queryByText(/Исследователь|без достижений/)).toBeNull();
  });

  it("024 EARS-39: the intro plays first and reports its own part; at its end the choice opens over the paused frame, a pick records `branch-chosen` and plays that branch", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: null }),
    });
    renderSeries(seriesStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    expect(player().src).not.toMatch(/[?&]t=/);
    tick(12);
    tick(130);
    const choice = await screen.findByRole("group", { name: "Кто прав?" });
    expect(within(choice).getByText("Два врача — две тактики. Выберите подход.")).toBeTruthy();
    // The paused frame stays under the choice.
    expect(screen.getByTestId("recording-player-rutube")).toBeTruthy();
    expect(within(choice).getByRole("img", { name: "Кривов Михаил Маркович" })).toBeTruthy();
    expect(within(choice).getByText("ГТ")).toBeTruthy();
    // a long registry name wraps inside the option card instead of running past it
    expect(within(choice).getByText("Гаев Тимур Георгиевич").className).toContain("break-words");
    expect(within(choice).getByRole("button", { name: "Выбрать мнение: Кривов Михаил Маркович, стандартный подход" }))
      .toHaveTextContent("Кривов Михаил Маркович Стандартный подход");
    const pick = within(choice).getByRole("button", { name: "Выбрать мнение: ГТ Гаев Тимур Георгиевич, регенеративный подход" });
    expect(pick).toHaveTextContent("ГТ Гаев Тимур Георгиевич Регенеративный подход");
    await pickBranch(pick);
    expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Мнение 2 из 2")).toBeTruthy();
    await waitFor(() => expect(bodiesOf(fetch, FACTS).length).toBeGreaterThanOrEqual(3));
    tick(15);
    await waitFor(() => expect(bodiesOf(fetch, FACTS)).toHaveLength(4));
    const facts = bodiesOf(fetch, FACTS) as Fact[];
    expect(facts.map((f) => [f.kind, f.data.partId, f.data.positionSec])).toEqual([
      ["position", PART.intro, 12],
      ["position", PART.intro, 130],
      ["branch-chosen", PART.b, undefined],
      ["position", PART.b, 15],
    ]);
  });

  it("024 EARS-37: a pick the server cannot record keeps the choice open with an error, plays nothing and sends no branch position; picked again it goes out under the same event id and the branch plays", async () => {
    let failing = false;
    const fetch = stubFetch({
      [FACTS]: () => {
        if (failing) throw new TypeError("network down");
        return { outcome: "recorded", changed: [], progress: null };
      },
    });
    renderSeries(seriesStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    tick(130);
    const choice = await screen.findByRole("group", { name: "Кто прав?" });
    failing = true;
    const pickB = () =>
      fireEvent.click(
        within(screen.getByRole("group", { name: "Кто прав?" })).getByRole("button", {
          name: "Выбрать мнение: ГТ Гаев Тимур Георгиевич, регенеративный подход",
        }),
      );
    pickB();
    expect(await within(choice).findByText("Не получилось. Попробуйте ещё раз.")).toBeTruthy();
    // the branch never starts on an unrecorded pick
    expect(screen.queryByText("Мнение 2 из 2")).toBeNull();
    expect(screen.getByRole("group", { name: "Кто прав?" })).toBeTruthy();
    failing = false;
    pickB();
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Мнение 2 из 2")).toBeTruthy(),
    );
    expect(screen.queryByText("Не получилось. Попробуйте ещё раз.")).toBeNull();
    const picks = (bodiesOf(fetch, FACTS) as (Fact & { eventId: string })[]).filter((f) => f.kind === "branch-chosen");
    expect(picks).toHaveLength(2);
    expect(picks[1]!.eventId).toBe(picks[0]!.eventId);
  });

  it("024 EARS-37: a pick refused by a transient failure is retried on its own after the backoff, under the same event id, and the branch then plays", async () => {
    let failing = true;
    const fetch = stubFetch({
      [FACTS]: () => {
        if (failing) throw new TypeError("network down");
        return { outcome: "duplicate", changed: [], progress: null };
      },
    });
    renderSeries(
      seriesStep(seriesBody({ options: [option("a", { chosen: true, watchedPercent: 100, positionSec: 360 }), option("b")], firstChosenPartId: PART.a })),
    );
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Посмотреть другое мнение" }));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText("Не получилось. Попробуйте ещё раз.")).toBeTruthy();
      expect(screen.queryByText("Мнение 2 из 2")).toBeNull();
      failing = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Мнение 2 из 2")).toBeTruthy();
      const picks = (bodiesOf(fetch, FACTS) as (Fact & { eventId: string })[]).filter((f) => f.kind === "branch-chosen");
      expect(picks).toHaveLength(2);
      expect(picks[1]!.eventId).toBe(picks[0]!.eventId);
      expect(picks[0]!.data.partId).toBe(PART.b);
    } finally {
      vi.useRealTimers();
    }
  });

  it("024 EARS-39: a branch watched to its end shows the closing screen — «Шаг засчитан», the branch «Просмотрено» and «Посмотреть другое мнение», which plays the other", async () => {
    const done = seriesStep(
      seriesBody({
        done: true,
        firstChosenPartId: PART.b,
        options: [option("a"), option("b", { chosen: true, positionSec: 360, watchedPercent: 100 })],
      }),
    );
    stubFetch({
      [FACTS]: () => ({
        outcome: "recorded",
        changed: [{ itemKind: "step", itemId: ID.s2, status: "done" }],
        progress: { partId: PART.b, positionSec: 360, watchedPercent: 100 },
      }),
      [STEP_GET]: done,
      [LESSON_GET]: seriesLesson(),
    });
    renderSeries(seriesStep(seriesBody({ firstChosenPartId: PART.b, options: [option("a"), option("b", { chosen: true, positionSec: 300, watchedPercent: 83 })] })));
    // Resume form (a chosen branch not watched to the end): continue it.
    fireEvent.click(screen.getByRole("button", { name: "Продолжить с 05:00" }));
    tick(360);
    expect(await screen.findByText("Шаг засчитан")).toBeTruthy();
    const heard = screen.getByRole("list", { name: "Мнения врачей" });
    const rows = within(heard).getAllByRole("listitem");
    expect(rows[1]!.textContent).toContain("Просмотрено");
    expect(rows[0]!.textContent).toContain("Не просмотрено");
    expect(screen.queryByRole("button", { name: "Выбрать другое мнение" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Посмотреть другое мнение" }));
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Мнение 1 из 2")).toBeTruthy(),
    );
  });

  it("024 EARS-21/39: with repeat off the other opinion of a done series, part-watched before, resumes nothing and loses nothing — «not-recorded» keeps its stored progress, the rest is recorded, and the closing screen counts both", async () => {
    const heard = { chosen: true, positionSec: 360, watchedPercent: 100 };
    const step = seriesStep(
      seriesBody({ done: true, firstChosenPartId: PART.b, options: [option("a", { chosen: true, positionSec: 120, watchedPercent: 33 }), option("b", heard)] }),
    );
    let max = 120;
    // The intake of a step that may not be redone (EARS-21): only a position past the stored one is new.
    let posted: Fact | null = null;
    const answers: string[] = [];
    const fetch = stubFetch({
      [FACTS]: () => {
        posted = (bodiesOf(fetch, FACTS) as Fact[]).at(-1)!;
        const { partId, positionSec } = posted.data;
        const known = posted.kind === "branch-chosen" || partId !== PART.a || positionSec! <= max;
        answers.push(known ? "not-recorded" : "recorded");
        if (!known) max = positionSec!;
        const progress =
          posted.kind === "branch-chosen"
            ? null
            : partId === PART.a
              ? { partId, positionSec: max, watchedPercent: Math.floor((max / 360) * 100) }
              : { partId, positionSec: 130, watchedPercent: 100 };
        return { outcome: answers.at(-1), changed: [], progress };
      },
    });
    renderSeries({ ...step, step: { ...step.step, repeatAllowed: false } });
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    tick(130);
    const choice = await screen.findByRole("group", { name: "Кто прав?" });
    await pickBranch(within(choice).getByRole("button", { name: /Кривов Михаил Маркович/ }));
    expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Мнение 1 из 2")).toBeTruthy();
    const settled = async (sec: number, n: number) => {
      tick(sec);
      await waitFor(() => expect(answers).toHaveLength(n));
      await act(async () => new Promise((r) => setTimeout(r, 0)));
    };
    await settled(20, 3);
    await settled(200, 4);
    await settled(360, 5);
    expect(answers).toEqual(["not-recorded", "not-recorded", "not-recorded", "recorded", "recorded"]);
    expect(await screen.findByText("Шаг засчитан")).toBeTruthy();
    expect(screen.queryByText("Шаг пока не засчитан")).toBeNull();
    expect(screen.queryByText(/не досмотр/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    const rows = within(screen.getByRole("list", { name: "Мнения врачей" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent?.includes("Просмотрено"))).toEqual([true, true]);
  });

  it("024 EARS-39: with two or more opinions left the closing screen offers «Выбрать другое мнение», which reopens the choice with the watched option marked", async () => {
    stubFetch({ [FACTS]: () => ({ outcome: "recorded", changed: [], progress: null }) });
    renderSeries(
      seriesStep(
        seriesBody({
          done: true,
          firstChosenPartId: PART.a,
          options: [option("a", { chosen: true, positionSec: 360, watchedPercent: 100 }), option("b"), option("c")],
        }),
      ),
    );
    // A done series replays from the intro (EARS-40): watch it to the choice, pick «a» again, end it.
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    tick(130);
    const choice = await screen.findByRole("group", { name: "Кто прав?" });
    expect(within(choice).getAllByText("Просмотрено")).toHaveLength(1);
    const watched = within(choice).getByRole("button", { name: "Выбрать мнение: Кривов Михаил Маркович, стандартный подход. Просмотрено" });
    expect(watched).toHaveTextContent("Кривов Михаил Маркович Стандартный подход Просмотрено");
    await pickBranch(watched);
    expect(screen.getByText("Мнение 1 из 3")).toBeTruthy();
    tick(360);
    expect(await screen.findByText("Шаг засчитан")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Посмотреть другое мнение" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Выбрать другое мнение" }));
    expect(await screen.findByRole("group", { name: "Кто прав?" })).toBeTruthy();
    // The reopened choice stands over a still frame: the intro is not played again under it.
    expect(screen.queryByTestId("recording-player-rutube")).toBeNull();
  });

  it("024 EARS-40: a not-done series with a chosen branch short of its end opens at the closing screen's resume form; «Продолжить с 02:40» plays that branch from its position", () => {
    stubFetch({});
    renderSeries(
      seriesStep(
        seriesBody({
          firstChosenPartId: PART.a,
          options: [option("a", { chosen: true, positionSec: 160, watchedPercent: 44 }), option("b")],
        }),
      ),
    );
    expect(screen.getByText("Шаг пока не засчитан")).toBeTruthy();
    expect(screen.getByText("Шаг засчитается, когда вы досмотрите одно из мнений.")).toBeTruthy();
    expect(screen.getByText(/Вы остановились на 02:40 · Кривов Михаил Маркович, стандартный подход/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Посмотреть другое мнение" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить с 02:40" }));
    expect(player().src).toMatch(/[?&]t=160(&|$)/);
    expect(screen.getByText("Мнение 1 из 2")).toBeTruthy();
  });

  it("024 EARS-39: canvas parity — the series step's eyebrow names its parts, «вступление и два мнения», never the type twice", () => {
    stubFetch({});
    const words = { 2: "два", 3: "три", 4: "четыре" } as const;
    const keys = ["a", "b", "c", "a"] as const;
    for (const n of [2, 3, 4] as const) {
      const options = keys.slice(0, n).map((k, i) => option(k, i === 3 ? { partId: "00000000-0000-4000-a000-000000000005" } : {}));
      const { unmount } = renderSeries(seriesStep(seriesBody({ options })));
      expect(screen.getByText(`Шаг 1 из 2 · Серия · вступление и ${words[n]} мнения`)).toBeTruthy();
      expect(screen.queryByText(/интерактивная серия · интерактивная серия/i)).toBeNull();
      unmount();
    }
  });

  it("024 EARS-39: canvas parity — the closing screen holds one «Дальше»: in its own actions once a branch is heard, in the footer under the resume form", async () => {
    const done = seriesStep(
      seriesBody({
        done: true,
        firstChosenPartId: PART.b,
        options: [option("a"), option("b", { chosen: true, positionSec: 360, watchedPercent: 100 })],
      }),
    );
    stubFetch({
      [FACTS]: () => ({
        outcome: "recorded",
        changed: [{ itemKind: "step", itemId: ID.s2, status: "done" }],
        progress: { partId: PART.b, positionSec: 360, watchedPercent: 100 },
      }),
      [STEP_GET]: done,
      [LESSON_GET]: seriesLesson(),
    });
    renderSeries(seriesStep(seriesBody({ firstChosenPartId: PART.b, options: [option("a"), option("b", { chosen: true, positionSec: 300, watchedPercent: 83 })] })));
    // The resume form: its «Дальше» is the footer's (the canvas `footNext`).
    expect(screen.getAllByRole("link", { name: "Дальше" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Дальше" }).closest("footer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить с 05:00" }));
    tick(360);
    expect(await screen.findByText("Шаг засчитан")).toBeTruthy();
    // The heard closing screen: its «Дальше» stands in its actions, the footer holds none.
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Дальше" })).toHaveLength(1));
    const links = screen.getAllByRole("link", { name: "Дальше" });
    expect(links[0]!.closest("footer")).toBeNull();
  });

  it("024 EARS-40: a not-done series with nothing chosen starts from the intro, its position not resumed", () => {
    stubFetch({});
    renderSeries(
      seriesStep(seriesBody({ intro: { ...seriesBody().intro, positionSec: 84, watchedPercent: 65 } })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    expect(player().src).not.toMatch(/[?&]t=/);
    expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Вступление")).toBeTruthy();
  });

  it("024 EARS-41: «На весь экран» presents the same player full screen and «Свернуть» returns — same frame, same part, no fact", async () => {
    const fetch = stubFetch({ [FACTS]: () => ({ outcome: "recorded", changed: [], progress: null }) });
    renderSeries(seriesStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    const frame = player();
    fireEvent.click(screen.getByRole("button", { name: "На весь экран" }));
    const stage = screen.getByTestId("series-immersive");
    expect(within(stage).getByText("Урок 2 · шаг 1 из 2 · Серия")).toBeTruthy();
    const collapse = within(stage).getByRole("button", { name: "Свернуть — вернуться к шагу урока" });
    expect(document.activeElement).toBe(collapse);
    expect(player()).toBe(frame);
    fireEvent.click(collapse);
    expect(screen.queryByTestId("series-immersive")).toBeNull();
    expect(player()).toBe(frame);
    expect(within(screen.getByRole("region", { name: "Видео серии" })).getByText("Вступление")).toBeTruthy();
    expect(bodiesOf(fetch, FACTS)).toHaveLength(0);
  });
});
