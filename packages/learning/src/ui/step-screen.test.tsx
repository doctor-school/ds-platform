// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LearningStepRead } from "@ds/schemas";

import { REPORT_RETRY_FIRST_MS, REPORT_RETRY_MAX_MS, StepScreen } from "./step-screen";
import {
  CONFIG,
  ID,
  bodiesOf,
  lessonRead,
  stubFetch,
  videoStep,
} from "./__tests__/fixtures";
import { expectStageCard } from "./__tests__/stage-look";

// 024 EARS-15…18, EARS-10 — the step screen of `design-source/doctor-lesson.dc.html`
// v18: the locked reason, the guest gate, the video clock as position facts, the
// download fact, the exit test pass and fail, the sentences from the read.

// `next/link` wants the App-Router context this tier does not mount; the marker
// shows which links go through the host's router (a client-side move, EARS-15).
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-router-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));

const FACTS = "POST /v1/me/learning/facts";
const START = `POST /v1/me/learning/tests/${ID.test}/attempts`;
const SUBMIT = `POST /v1/me/learning/attempts/${ID.attempt}/submit`;

const testStep = (attemptsLeft: number | null = 2): LearningStepRead =>
  videoStep({
    step: {
      id: ID.s4,
      type: "test",
      title: "Итоговый тест",
      durationMin: 10, test: { kind: "exit", questionCount: 1, threshold: 70, counts: true }, file: null,
      repeatAllowed: true, state: { status: "open" },
      completionSentence: "Сдайте тест на 70 % и выше.",
    },
    body: {
      type: "test",
      testId: ID.test,
      kind: "exit",
      questionCount: 1,
      threshold: 70,
      counts: true,
      attempts: attemptsLeft,
      pauseMin: 0,
      attemptsLeft,
      lastResult: null,
      everPassed: false,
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
const result = (passed: boolean, attemptsLeft: number | null) => ({
  questions: [],
  score: passed ? 100 : 0,
  threshold: 70,
  passed,
  attemptsLeft,
  nextAt: null,
  repeatAllowed: true,
  changed: [],
});

const testLesson = () =>
  lessonRead({
    steps: [
      {
        id: ID.s4,
        type: "test",
        title: "Итоговый тест",
        durationMin: 10, test: { kind: "exit", questionCount: 10, threshold: 80, counts: true }, file: null,
        repeatAllowed: true, state: { status: "open" },
        completionSentence: "Сдайте тест на 70 % и выше.",
      },
    ],
  });

function renderStep(
  step: LearningStepRead | null,
  stepId = step?.step.id ?? ID.s2,
  lesson = lessonRead(),
) {
  return render(
    <StepScreen
      courseSlug="kardio"
      config={CONFIG}
      lesson={lesson}
      stepId={stepId}
      step={step}
    />,
  );
}

async function answerAndSubmit() {
  fireEvent.click(screen.getByRole("button", { name: "Начать тест" }));
  fireEvent.click(await screen.findByRole("radio", { name: "120–200 мс" }));
  fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
}

describe("024 EARS-15…18 — the step screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("EARS-15: a locked step shows only its reason in words, no body", () => {
    const lesson = lessonRead({
      steps: [
        ...lessonRead().steps.slice(0, 1),
        {
          id: ID.s3,
          type: "download",
          title: "Памятка по ЭКГ",
          durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 },
          repeatAllowed: true, state: {
            status: "locked",
            reason: { kind: "date", at: "2026-12-01T09:00:00.000Z" },
          },
          completionSentence: "Откройте материал.",
        },
      ],
    });
    renderStep(null, ID.s3, lesson);
    expect(screen.getByText("Шаг откроется 1 декабря.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Скачать" })).toBeNull();
  });

  it("EARS-15: the step's card and the lesson title look as on the canvas", () => {
    renderStep(videoStep());
    expectStageCard(screen.getByRole("article"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("tracking-display");
  });

  it("EARS-15: the step kicker reads as the canvas — «Шаг N из M · type · meta»", () => {
    const view = renderStep(videoStep());
    expect(screen.getByText("Шаг 1 из 2 · Микролекция · видео · 15 минут")).toBeInTheDocument();
    view.unmount();
    const lesson = lessonRead({ steps: [...lessonRead().steps, { ...testStep().step }] });
    renderStep(testStep(), ID.s4, lesson);
    expect(screen.getByText("Шаг 3 из 3 · Тест · 1 вопрос · порог 70 %")).toBeInTheDocument();
  });

  it("EARS-15: a guest meets the registration gate that returns them to this step", () => {
    renderStep(null, ID.s2, lessonRead({ signedIn: false }));
    expect(
      screen.getByRole("link", { name: "Зарегистрироваться" }),
    ).toHaveAttribute(
      "href",
      `/register?returnTo=${encodeURIComponent(`/courses/kardio/steps/${ID.s2}`)}`,
    );
  });

  it("EARS-17: the step's and the lesson's completion sentences come from the read, «Дальше» leads to the next step", () => {
    stubFetch({});
    renderStep(videoStep());
    expect(screen.getByText("Досмотрите видео до конца.")).toBeInTheDocument();
    expect(
      screen.getByText("Урок пройден, когда пройдены все шаги."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Дальше" })).toHaveAttribute(
      "href",
      `/courses/kardio/steps/${ID.s3}`,
    );
  });

  it("EARS-15: «Дальше» and «К пути» move through the host's router, not a full page load", () => {
    stubFetch({});
    renderStep(videoStep());
    expect(screen.getByRole("link", { name: "Дальше" })).toHaveAttribute("data-router-link");
    renderStep(videoStep({ nextStepId: null }));
    expect(screen.getByRole("link", { name: "К пути курса" })).toHaveAttribute("data-router-link");
  });

  it("EARS-16/10: the video reports the provider player's own clock as position facts, every 10 s and at the end", async () => {
    const answers = [
      { positionSec: 12, watchedPercent: 10 },
      { positionSec: 120, watchedPercent: 100 },
    ];
    const fetch = stubFetch({
      [FACTS]: () => ({
        outcome: "recorded",
        changed: [],
        progress: answers.shift(),
      }),
    });
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId(
      "recording-player-rutube",
    ) as HTMLIFrameElement;
    const tick = (time: number) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "https://rutube.ru",
            data: JSON.stringify({
              type: "player:currentTime",
              data: { time },
            }),
            source: iframe.contentWindow,
          }),
        );
      });
    tick(4);
    expect(bodiesOf(fetch, FACTS)).toHaveLength(0);
    tick(12.6);
    await waitFor(() =>
      expect(screen.getAllByText("Просмотрено 10 %").length).toBeGreaterThan(0),
    );
    tick(120);
    await waitFor(() =>
      expect(screen.getAllByText("Просмотрено 100 %").length).toBeGreaterThan(
        0,
      ),
    );
    const facts = bodiesOf(fetch, FACTS) as {
      kind: string;
      stepId: string;
      data: { positionSec: number };
    }[];
    expect(facts.map((f) => [f.kind, f.stepId, f.data.positionSec])).toEqual([
      ["position", ID.s2, 12],
      ["position", ID.s2, 120],
    ]);
  });

  it("EARS-10: a media shorter than the typed length is watched to its own end — the provider's length and «ended» go out with the end (#4060)", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: { positionSec: 90, watchedPercent: 100 } }),
    });
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
    const post = (message: unknown) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "https://rutube.ru",
            data: JSON.stringify(message),
            source: iframe.contentWindow,
          }),
        );
      });
    // The typed length is 120 s; the player says the media is 90.4 s.
    post({ type: "player:durationChange", data: { duration: 90.4 } });
    post({ type: "player:currentTime", data: { time: 85 } });
    // The last tick falls short of the end window; the player then ends.
    post({ type: "player:playComplete", data: {} });
    await waitFor(() => expect(bodiesOf(fetch, FACTS)).toHaveLength(2));
    const facts = bodiesOf(fetch, FACTS) as { data: { positionSec: number; mediaDurationSec?: number } }[];
    // The length goes out only with the end: a mid-play report carries none.
    expect(facts.map((f) => f.data)).toEqual([
      { positionSec: 85 },
      { positionSec: 90, mediaDurationSec: 90 },
    ]);
  });

  it("EARS-10: a shorter length reported later (an ad, a partial stream) does not shorten the media — the longest reported length is the end (#4060)", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: { positionSec: 90, watchedPercent: 100 } }),
    });
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
    const post = (message: unknown) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "https://rutube.ru",
            data: JSON.stringify(message),
            source: iframe.contentWindow,
          }),
        );
      });
    post({ type: "player:durationChange", data: { duration: 90.4 } });
    post({ type: "player:durationChange", data: { duration: 15 } });
    post({ type: "player:currentTime", data: { time: 89 } });
    post({ type: "player:playComplete", data: {} });
    await waitFor(() => expect(bodiesOf(fetch, FACTS)).toHaveLength(1));
    const facts = bodiesOf(fetch, FACTS) as { data: { positionSec: number; mediaDurationSec?: number } }[];
    expect(facts.map((f) => f.data)).toEqual([{ positionSec: 90, mediaDurationSec: 90 }]);
  });

  it("EARS-16: one tap on «Смотреть видео» mounts the player already playing — no second tap on the provider's play", () => {
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    expect(screen.getByTestId("recording-player-rutube").getAttribute("src")).toMatch(/[?&]autoplay=true(&|$)/);
  });

  it("EARS-10: the watched bar shows what the server accepted after its clamp, and reporting goes on from there", async () => {
    const answers = [
      { positionSec: 40, watchedPercent: 33 },
      { positionSec: 52, watchedPercent: 43 },
    ];
    const fetch = stubFetch({
      [FACTS]: () => ({
        outcome: "recorded",
        changed: [],
        progress: answers.shift(),
      }),
    });
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId(
      "recording-player-rutube",
    ) as HTMLIFrameElement;
    const tick = (time: number) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "https://rutube.ru",
            data: JSON.stringify({
              type: "player:currentTime",
              data: { time },
            }),
            source: iframe.contentWindow,
          }),
        );
      });
    tick(120);
    await waitFor(() =>
      expect(screen.getAllByText("Просмотрено 33 %").length).toBeGreaterThan(0),
    );
    expect(screen.queryByText("Просмотрено 100 %")).toBeNull();
    tick(52);
    await waitFor(() =>
      expect(screen.getAllByText("Просмотрено 43 %").length).toBeGreaterThan(0),
    );
    const facts = bodiesOf(fetch, FACTS) as { data: { positionSec: number } }[];
    expect(facts.map((f) => f.data.positionSec)).toEqual([120, 52]);
  });

  describe("EARS-10: the report cadence follows the player's own clock, not the server's clamped answer", () => {
    // The server holds a forward seek back (`progress.maxPlaybackRate`); its
    // answer stays far below the player's clock until the playback catches up.
    function clampedPlayer(answer: (sent: number) => number) {
      const fetch = stubFetch({
        [FACTS]: () => {
          const sent = (bodiesOf(fetch, FACTS).at(-1) as { data: { positionSec: number } }).data.positionSec;
          const positionSec = answer(sent);
          return {
            outcome: "recorded",
            changed: [],
            progress: { positionSec, watchedPercent: Math.round((positionSec / 120) * 100) },
          };
        },
      });
      renderStep(videoStep());
      fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
      const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
      // One provider tick, then every pending report settles before the next.
      const tick = async (time: number) => {
        await act(async () => {
          window.dispatchEvent(
            new MessageEvent("message", {
              origin: "https://rutube.ru",
              data: JSON.stringify({ type: "player:currentTime", data: { time } }),
              source: iframe.contentWindow,
            }),
          );
          await new Promise((r) => setTimeout(r, 0));
        });
      };
      const sent = () =>
        (bodiesOf(fetch, FACTS) as { data: { positionSec: number } }[]).map((f) => f.data.positionSec);
      return { tick, sent };
    }

    it("EARS-10: after a forward seek the server clamps, and the player's ticks send only one report per 10 s of its clock", async () => {
      const { tick, sent } = clampedPlayer((s) => Math.min(s, 20));
      await tick(12.4);
      await tick(80);
      for (let t = 80.3; t < 90; t += 0.3) await tick(t);
      expect(sent()).toEqual([12, 80]);
      await tick(90.2);
      expect(sent()).toEqual([12, 80, 90]);
    });

    it("EARS-10: the end of the media is still reported once, and a lagging server allowance is not polled for", async () => {
      const { tick, sent } = clampedPlayer((s) => Math.min(s, 20));
      await tick(12.4);
      await tick(118.3);
      for (let t = 118.6; t <= 120; t += 0.3) await tick(t);
      await tick(120);
      expect(sent()).toEqual([12, 120]);
    });

    it("EARS-10: a replay after the end reports again, so a completion the server allows only later is reachable", async () => {
      const { tick, sent } = clampedPlayer((s) => Math.min(s, 20));
      await tick(118.3);
      await tick(0.5);
      await tick(118.4);
      expect(sent()).toEqual([120, 0, 120]);
    });
  });

  describe("EARS-10: a refused report is retried on the cadence or a bounded backoff, never on every tick", () => {
    afterEach(() => vi.useRealTimers());

    // Every POST answers 503 while `down`; the backoff timer is fake, the
    // network settles on real macrotasks.
    const OK = () =>
      new Response(
        JSON.stringify({ outcome: "recorded", changed: [], progress: { positionSec: 120, watchedPercent: 100 } }),
        { status: 200 },
      );

    function outagePlayer(refuse: () => Promise<Response> = async () => new Response("{}", { status: 503 })) {
      const state = { down: true, held: null as null | Promise<Response> };
      const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        void init;
        if (state.held) return state.held;
        return state.down
          ? refuse()
          : new Response(
              JSON.stringify({ outcome: "recorded", changed: [], progress: { positionSec: 120, watchedPercent: 100 } }),
              { status: 200 },
            );
      });
      vi.stubGlobal("fetch", fetch);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const view = renderStep(videoStep());
      fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
      const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
      const settle = () => new Promise((r) => setImmediate(r));
      const flush = async () => {
        for (let i = 0; i < 5; i++) await settle();
      };
      const tick = async (time: number) => {
        await act(async () => {
          window.dispatchEvent(
            new MessageEvent("message", {
              origin: "https://rutube.ru",
              data: JSON.stringify({ type: "player:currentTime", data: { time } }),
              source: iframe.contentWindow,
            }),
          );
          await flush();
        });
      };
      const wait = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
          await flush();
        });
      };
      const sent = () =>
        (bodiesOf(fetch as never, FACTS) as { data: { positionSec: number } }[]).map((f) => f.data.positionSec);
      return { state, tick, wait, sent, view };
    }

    it("EARS-10: while every report fails, the player's ticks attempt one report per 10 s of its clock", async () => {
      const { tick, sent } = outagePlayer();
      for (let t = 10.2; t < 45; t += 0.3) await tick(t);
      expect(sent()).toEqual([10, 20, 30, 40]);
    });

    it("EARS-10: a refused end report is retried on a doubling backoff with the player stopped, and sent once after recovery", async () => {
      const { state, tick, wait, sent } = outagePlayer();
      await tick(118.3);
      expect(sent()).toEqual([120]);
      await wait(REPORT_RETRY_FIRST_MS - 1);
      expect(sent()).toEqual([120]);
      await wait(1);
      expect(sent()).toEqual([120, 120]);
      await wait(REPORT_RETRY_FIRST_MS * 2 - 1);
      expect(sent()).toHaveLength(2);
      state.down = false;
      await wait(1);
      expect(sent()).toEqual([120, 120, 120]);
      expect(screen.getAllByText("Просмотрено 100 %").length).toBeGreaterThan(0);
      await wait(REPORT_RETRY_MAX_MS * 4);
      expect(sent()).toHaveLength(3);
    });

    it("EARS-10: a report in flight when the player reaches the end and stops is followed by the end report once it settles", async () => {
      const { state, tick, wait, sent } = outagePlayer();
      state.down = false;
      let release!: () => void;
      state.held = new Promise<Response>((r) => {
        release = () => r(OK());
      });
      await tick(10.2);
      await tick(118.3);
      await tick(120);
      expect(sent()).toEqual([10]);
      state.held = null;
      await act(async () => {
        release();
        await new Promise((r) => setImmediate(r));
      });
      await wait(0);
      expect(sent()).toEqual([10, 120]);
      await wait(REPORT_RETRY_MAX_MS * 2);
      expect(sent()).toEqual([10, 120]);
    });

    it.each([401, 403, 422])("EARS-10: a %i refusal is not retried for that position", async (status) => {
      const { wait, tick, sent } = outagePlayer(async () => new Response("{}", { status }));
      await tick(118.3);
      await wait(REPORT_RETRY_MAX_MS * 3);
      expect(sent()).toEqual([120]);
    });

    it.each([
      ["a 503", async () => new Response("{}", { status: 503 })],
      ["a 429", async () => new Response("{}", { status: 429 })],
      ["a network error", async (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"))],
    ] as const)("EARS-10: %s is retried on the backoff", async (_label, refuse) => {
      const { wait, tick, sent } = outagePlayer(refuse);
      await tick(118.3);
      await wait(REPORT_RETRY_FIRST_MS);
      expect(sent()).toEqual([120, 120]);
    });

    it("EARS-10: the backoff stops at its cap, and a pending retry is cleared when the screen goes away", async () => {
      const { tick, wait, sent, view } = outagePlayer();
      await tick(118.3);
      await wait(REPORT_RETRY_FIRST_MS); // 2nd
      await wait(REPORT_RETRY_FIRST_MS * 2); // 3rd
      await wait(REPORT_RETRY_FIRST_MS * 4); // 4th
      await wait(REPORT_RETRY_MAX_MS); // 5th, capped
      await wait(REPORT_RETRY_MAX_MS); // 6th
      expect(sent()).toHaveLength(6);
      view.unmount();
      await wait(REPORT_RETRY_MAX_MS * 3);
      expect(sent()).toHaveLength(6);
    });
  });

  it("EARS-16/10: opening the download records the `opened` fact and marks the material opened", async () => {
    const fetch = stubFetch({ [FACTS]: { outcome: "recorded", changed: [] } });
    renderStep(
      videoStep({
        step: {
          id: ID.s3,
          type: "download",
          title: "Памятка по ЭКГ",
          durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 2_621_440 },
          repeatAllowed: true, state: { status: "open" },
          completionSentence: "Откройте материал.",
        },
        body: {
          type: "download",
          mediaUrl: "https://s3.example/signed",
          fileName: "ekg.pdf",
          fileSizeBytes: 2_621_440,
          opened: false,
        },
        nextStepId: null,
      }),
    );
    // The canvas meta (`doctor-lesson.dc.html`): «PDF · 2,5 МБ» under the file name and in the kicker.
    expect(screen.getByText("PDF · 2,5 МБ")).toBeInTheDocument();
    expect(screen.getByText("Шаг 2 из 2 · Материал для скачивания · PDF · 2,5 МБ")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Скачать" });
    expect(link).toHaveAttribute("href", "https://s3.example/signed");
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(await screen.findByText("Материал открыт")).toBeInTheDocument();
    expect(bodiesOf(fetch, FACTS)).toEqual([
      expect.objectContaining({ kind: "opened", stepId: ID.s3 }),
    ]);
    expect(screen.getByRole("link", { name: "К пути курса" })).toHaveAttribute(
      "href",
      "/courses/kardio",
    );
  });

  it("EARS-18: the exit test passed at or above the threshold shows the score against the threshold and the lesson done", async () => {
    const fetch = stubFetch({ [START]: ATTEMPT, [SUBMIT]: { ...result(true, 1), changed: [{ itemKind: "lesson", itemId: ID.l2, status: "done" }] } });
    renderStep(testStep(), ID.s4, testLesson());
    expect(screen.getByText("1 вопрос · порог 70 %")).toBeInTheDocument();
    await answerAndSubmit();
    expect(
      await screen.findByText("Тест сдан: 100 % при пороге 70 %"),
    ).toBeInTheDocument();
    expect(screen.getByText("Урок пройден")).toBeInTheDocument();
    expect(bodiesOf(fetch, SUBMIT)).toEqual([
      { answers: [{ questionId: ID.q1, optionId: ID.o1 }] },
    ]);
  });

  it("EARS-18: a fail below the threshold shows the score, the attempts left and a retry", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 2) });
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    expect(
      await screen.findByText(
        "Тест не сдан: 0 % при пороге 70 %. Пройденные шаги сохранены.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Осталось попыток: 2.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Повторить тест" }),
    ).toBeEnabled();
  });

  it("EARS-18: a fail with no attempts left disables the retry", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 0) });
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    expect(await screen.findByText("Осталось попыток: 0.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Повторить тест" }),
    ).toBeDisabled();
  });

  it.each([
    ["were replaced by staff", 409, "LEARNING_ATTEMPT_UNAVAILABLE"],
    ["were already replaced by a new attempt in another tab", 404, "NOT_FOUND"],
  ])("024 EARS-18: a submit refused because its questions %s drops the attempt and offers a new start", async (_why, status, errorCode) => {
    const routes: Record<string, unknown> = {
      [START]: ATTEMPT,
      [`GET /v1/learning/lessons/${ID.l2}`]: testLesson(),
      [`GET /v1/me/learning/steps/${ID.s4}`]: testStep(),
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      if (key === SUBMIT) return new Response(JSON.stringify({ errorCode, nextAt: null }), { status });
      return new Response(JSON.stringify(routes[key] ?? {}), { status: key in routes ? 200 : 404 });
    }));
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    expect(screen.queryByText("Нормальный интервал PQ?")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Начать тест" }));
    expect(await screen.findByText("Нормальный интервал PQ?")).toBeInTheDocument();
  });

  it("024 EARS-18: a submit refused while the lesson is hidden for an edit keeps the attempt to send again", async () => {
    stubFetch({ [START]: ATTEMPT });
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "120–200 мс" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Ответить" })).toBeEnabled();
  });

  describe("024 EARS-21: a test the doctor may not take again", () => {
    const done = (over: Partial<LearningStepRead["step"]>, body: Partial<Extract<LearningStepRead["body"], { type: "test" }>>) => {
      const base = testStep();
      return {
        ...base,
        step: { ...base.step, state: { status: "done" }, ...over },
        body: { ...base.body, lastResult: { score: 90, passed: true }, everPassed: true, ...body },
      } as LearningStepRead;
    };

    it("024 EARS-21: a done test shows its result and rating with no start; the same test that may be redone keeps the start", () => {
      const view = renderStep(done({ repeatAllowed: false }, {}), ID.s4, testLesson());
      expect(screen.getByText("Тест сдан: 90 % при пороге 70 %")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Начать тест" })).toBeNull();
      view.unmount();
      renderStep(done({ repeatAllowed: true }, {}), ID.s4, testLesson());
      expect(screen.getByRole("button", { name: "Начать тест" })).toBeEnabled();
    });

    it("024 EARS-21: a result after which the test is not taken again offers no retry and names no attempts; its answers stay", async () => {
      stubFetch({ [START]: ATTEMPT, [SUBMIT]: { ...result(false, 2), repeatAllowed: false } });
      renderStep(testStep(), ID.s4, testLesson());
      await answerAndSubmit();
      expect(await screen.findByText("Тест не сдан: 0 % при пороге 70 %. Пройденные шаги сохранены.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Повторить тест" })).toBeNull();
      expect(screen.queryByText(/Осталось попыток/)).toBeNull();
    });

    it("024 EARS-21: a done entry test last failed offers no retake and does not ask for one", () => {
      renderStep(
        done(
          { repeatAllowed: false, test: { kind: "entry", questionCount: 1, threshold: 70, counts: true } },
          { kind: "entry", lastResult: { score: 10, passed: false } },
        ),
        ID.s4,
        testLesson(),
      );
      expect(screen.getByTestId("entry-test-result")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Повторить тест" })).toBeNull();
      expect(screen.queryByText(/пересдайте/)).toBeNull();
      expect(screen.queryByText(/засчитан/)).toBeNull();
      expect(screen.getByText(/^Урок открыт — дальше по шагам/)).toBeInTheDocument();
    });

    it("024 EARS-21: a submit refused because repeat was switched off shows the test as it reads now, with no start and no «Попробуйте ещё раз»", async () => {
      const refused = new Response(JSON.stringify({ errorCode: "LEARNING_ATTEMPT_UNAVAILABLE" }), { status: 409 });
      const routes: Record<string, unknown> = {
        [START]: ATTEMPT,
        [`GET /v1/learning/lessons/${ID.l2}`]: testLesson(),
        [`GET /v1/me/learning/steps/${ID.s4}`]: done({ repeatAllowed: false }, {}),
      };
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        if (key === SUBMIT) return refused;
        return new Response(JSON.stringify(routes[key] ?? {}), { status: key in routes ? 200 : 404 });
      });
      vi.stubGlobal("fetch", fetch);
      renderStep(done({ repeatAllowed: true }, {}), ID.s4, testLesson());
      await answerAndSubmit();
      expect(await screen.findByText("Новая попытка сейчас недоступна.")).toBeInTheDocument();
      expect(screen.getByText("Тест сдан: 90 % при пороге 70 %")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("button", { name: "Начать тест" })).toBeNull());
      expect(screen.queryByText(/Попробуйте ещё раз/)).toBeNull();
    });
  });

  describe("EARS-15: the strip of the lesson's steps (doctor-lesson.dc.html v18)", () => {
    const stripLesson = () =>
      lessonRead({
        steps: [
          ...lessonRead().steps,
          {
            id: ID.s4,
            type: "test",
            title: "Итоговый тест",
            durationMin: 10, test: { kind: "exit", questionCount: 10, threshold: 80, counts: true }, file: null,
            state: { status: "locked", reason: { kind: "previous" } },
            completionSentence: "Сдайте тест.",
          },
        ] as ReturnType<typeof lessonRead>["steps"],
      });
    const connectors = () => {
      const strip = screen.getByRole("list", { name: "Шаги урока" });
      return [...strip.querySelectorAll("li")].map((li) => [
        ...li.querySelectorAll("[data-connector]"),
      ]);
    };

    it("EARS-15: joins the steps with a line — solid up to the reachable steps, dashed to a locked one, none past the ends", () => {
      renderStep(videoStep(), ID.s2, stripLesson());
      const [first, second, third] = connectors();
      expect(first![0]).toHaveAttribute("data-connector", "none");
      expect(first![1]).toHaveAttribute("data-connector", "reached");
      expect(second![0]).toHaveAttribute("data-connector", "reached");
      expect(second![1]).toHaveAttribute("data-connector", "ahead");
      expect(third![0]).toHaveAttribute("data-connector", "ahead");
      expect(third![1]).toHaveAttribute("data-connector", "none");
      for (const line of [first![1]!, second![0]!])
        expect(line).toHaveClass(
          "border-t-4",
          "border-solid",
          "border-primary-action",
        );
      for (const line of [second![1]!, third![0]!])
        expect(line).toHaveClass(
          "border-t-4",
          "border-dashed",
          "border-muted-2",
        );
      for (const end of [first![0]!, third![1]!])
        expect(end).not.toHaveClass("border-t-4");
    });

    it("EARS-15: a step box is 2.75rem on a phone and 3.5rem from md, with the step type under it on desktop", () => {
      renderStep(videoStep(), ID.s2, stripLesson());
      const strip = screen.getByRole("list", { name: "Шаги урока" });
      const boxes = strip.querySelectorAll("[data-step-box]");
      expect(boxes).toHaveLength(3);
      for (const box of boxes) expect(box).toHaveClass("size-11", "md:size-14");
      const captions = [...strip.querySelectorAll("[data-step-caption]")];
      expect(captions.map((c) => c.textContent)).toEqual([
        "Микролекция",
        "Материал для скачивания",
        "Тест",
      ]);
      for (const c of captions) expect(c).toHaveClass("hidden", "md:block");
    });

    it("EARS-15: a long lesson wraps to the next row by CSS alone — equal cells, the line joined through the row ends", () => {
      const types = ["video", "download", "test"] as const;
      const steps = Array.from({ length: 20 }, (_, i) => ({
        ...stripLesson().steps[types.indexOf(types[i % 3]!)]!,
        id: `00000000-0000-4000-8000-0000000005${String(i).padStart(2, "0")}`,
        state: i < 10 ? { status: "done" } : { status: "locked", reason: { kind: "previous" } },
      })) as ReturnType<typeof lessonRead>["steps"];
      renderStep(videoStep(), steps[3]!.id, lessonRead({ steps }));
      const strip = screen.getByRole("list", { name: "Шаги урока" });
      expect(strip).toHaveClass(
        "grid",
        "grid-cols-[repeat(auto-fit,minmax(--spacing(12),1fr))]",
        "gap-y-3",
        "md:grid-cols-[repeat(auto-fit,minmax(--spacing(22),1fr))]",
        "md:gap-y-5",
      );
      expect(strip).not.toHaveAttribute("style");
      const lines = connectors().flat().map((c) => c.getAttribute("data-connector"));
      expect(lines).toHaveLength(40);
      expect(lines).toEqual(["none", ...Array(18).fill("reached"), ...Array(20).fill("ahead"), "none"]);
      // The narrowest cell is 5.5rem, «Микрообучение» is wider: it breaks instead of lying over the next caption.
      for (const c of strip.querySelectorAll("[data-step-caption]")) {
        expect(c).toHaveClass("max-w-full", "wrap-anywhere");
        // Firefox splits a word that fits whole on the next line: «Материал для скачива-/ния».
        expect(c).not.toHaveClass("hyphens-auto");
      }
      // The phone cell is 4px wider than the box: a line with a least width would push the box aside.
      for (const c of connectors().flat()) expect(c).toHaveClass("min-w-0");
    });
  });
});

describe("024 design §8 — the points plate on the step screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the doctor's balances under the step", () => {
    render(<StepScreen courseSlug="kardio" config={CONFIG} lesson={lessonRead()} stepId={ID.s2} step={videoStep()} points={{ pul: 1250, bre: 3, con: 0 }} />);
    expect(screen.getAllByTestId("points-plate-value").map((v) => v.textContent?.replace(/\s/g, " "))).toEqual(["1 250 Pul", "3 Bre", "0 Con"]);
  });
});

describe("024 EARS-15/17 — the step screen follows the evaluated state in place", () => {
  afterEach(() => vi.unstubAllGlobals());

  const LESSON = `GET /v1/learning/lessons/${ID.l2}`;
  const STEP = `GET /v1/me/learning/steps/${ID.s2}`;
  const POINTS = "GET /v1/me/points";
  const before = () =>
    lessonRead({
      steps: [
        { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, repeatAllowed: true, state: { status: "current" }, completionSentence: "Досмотрите видео до конца." },
        { id: ID.s3, type: "download", title: "Памятка по ЭКГ", durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 }, repeatAllowed: true, state: { status: "locked", reason: { kind: "previous" } }, completionSentence: "Откройте материал." },
      ],
    });
  const after = () =>
    lessonRead({
      steps: [
        { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, repeatAllowed: true, state: { status: "done" }, completionSentence: "Досмотрите видео до конца." },
        { id: ID.s3, type: "download", title: "Памятка по ЭКГ", durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 }, repeatAllowed: true, state: { status: "current" }, completionSentence: "Откройте материал." },
      ],
    });
  const account = (pul: number) => ({
    personId: ID.course,
    pul: { unit: "pul", available: pul, reserved: 0 },
    bre: 1,
    con: 0,
    advance: { open: 0, owed: 0 },
  });
  const stripWords = () =>
    screen
      .getByRole("list", { name: "Шаги урока" })
      .querySelectorAll("[aria-label]");
  const hereCount = () =>
    [...stripWords()].filter((n) => n.getAttribute("aria-label")!.endsWith("Вы здесь")).length;

  it("EARS-17: the fact that completes the step re-reads the step, the strip and the plate — «Дальше» appears without a reload", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({
        outcome: "recorded",
        changed: [{ itemKind: "step", itemId: ID.s2, status: "done" }],
        progress: { positionSec: 120, watchedPercent: 100 },
      }),
      [LESSON]: after,
      [STEP]: () => videoStep({ step: { ...videoStep().step, state: { status: "done" } }, nextStepId: ID.s3 }),
      [POINTS]: () => account(1300),
    });
    render(
      <StepScreen
        courseSlug="kardio"
        config={CONFIG}
        lesson={before()}
        stepId={ID.s2}
        step={videoStep({ nextStepId: null })}
        points={{ pul: 1250, bre: 1, con: 0 }}
      />,
    );
    expect(screen.queryByRole("link", { name: "Дальше" })).toBeNull();
    expect(screen.getByRole("img", { name: /Шаг 2\. Памятка по ЭКГ\. Закрыт/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://rutube.ru",
          data: JSON.stringify({ type: "player:currentTime", data: { time: 120 } }),
          source: iframe.contentWindow,
        }),
      );
    });
    expect(await screen.findByRole("link", { name: "Дальше" })).toHaveAttribute(
      "href",
      `/courses/kardio/steps/${ID.s3}`,
    );
    expect(screen.getByRole("link", { name: /Шаг 2\. Памятка по ЭКГ\. Открыт/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByTestId("points-plate-value")[0]!.textContent?.replace(/\s/g, " ")).toBe("1 300 Pul"),
    );
    expect(hereCount()).toBe(1);
    // The player keeps playing: the re-read does not remount the step body.
    expect(screen.getByTestId("recording-player-rutube")).toBe(iframe);
    expect(fetch.mock.calls.map(([u, i]) => `${i?.method ?? "GET"} ${u}`)).toEqual(
      expect.arrayContaining([LESSON, STEP, POINTS]),
    );
  });

  it("EARS-10: a fact that changes no state re-reads nothing", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: { positionSec: 12, watchedPercent: 10 } }),
    });
    renderStep(videoStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const iframe = screen.getByTestId("recording-player-rutube") as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://rutube.ru",
          data: JSON.stringify({ type: "player:currentTime", data: { time: 12 } }),
          source: iframe.contentWindow,
        }),
      );
    });
    await waitFor(() => expect(screen.getAllByText("Просмотрено 10 %").length).toBeGreaterThan(0));
    expect(fetch.mock.calls.map(([u, i]) => `${i?.method ?? "GET"} ${u}`)).toEqual([FACTS]);
  });

  it("EARS-15: exactly one step is «Вы здесь» — the viewed one; the evaluated next step reads «Открыт»", () => {
    stubFetch({});
    renderStep(videoStep({ step: { ...videoStep().step, state: { status: "done" } } }), ID.s2, after());
    expect(hereCount()).toBe(1);
    expect(screen.getByRole("link", { name: /Шаг 1\. Чтение ЭКГ\. Вы здесь/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("link", { name: /Шаг 2\. Памятка по ЭКГ\. Открыт/ })).not.toHaveAttribute("aria-current");
  });

  it("EARS-18: a passed exit test that completes the lesson re-reads the strip", async () => {
    const STEP4 = `GET /v1/me/learning/steps/${ID.s4}`;
    const fetch = stubFetch({
      [START]: ATTEMPT,
      [SUBMIT]: { ...result(true, 1), changed: [{ itemKind: "lesson", itemId: ID.l2, status: "done" }] },
      [LESSON]: () =>
        lessonRead({
          steps: [{ ...testLesson().steps[0]!, state: { status: "done" } }] as ReturnType<typeof lessonRead>["steps"],
        }),
      [STEP4]: () => testStep(0),
    });
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    expect(await screen.findByText("Тест сдан: 100 % при пороге 70 %")).toBeInTheDocument();
    // The viewed step stays «Вы здесь»; the read behind it is done now.
    await waitFor(() =>
      expect(fetch.mock.calls.map(([u, i]) => `${i?.method ?? "GET"} ${u}`)).toEqual(
        expect.arrayContaining([LESSON, STEP4]),
      ),
    );
    expect(screen.getByRole("link", { name: /Шаг 1\. Итоговый тест\. Вы здесь/ })).toBeInTheDocument();
    // The result stays on screen through the re-read.
    expect(screen.getByText("Урок пройден")).toBeInTheDocument();
  });
});

describe("024 EARS-16 — the step's actions are live only once the page is interactive", () => {
  it("the server render ships «Смотреть видео» disabled; the hydrated screen enables it", async () => {
    const { renderToString } = await import("react-dom/server");
    const html = renderToString(
      <StepScreen courseSlug="kardio" config={CONFIG} lesson={lessonRead()} stepId={ID.s2} step={videoStep()} />,
    );
    const doc = new DOMParser().parseFromString(html, "text/html");
    const watch = [...doc.querySelectorAll("button")].find((b) => b.textContent?.includes("Смотреть видео"));
    expect(watch).toBeDefined();
    expect(watch!.disabled).toBe(true);
    stubFetch({});
    renderStep(videoStep());
    expect(screen.getByRole("button", { name: "Смотреть видео" })).toBeEnabled();
    vi.unstubAllGlobals();
  });
});

// 024 EARS-16, EARS-23 (#4013) — the partner's mark in the step header and the
// lesson rating in the passed test's result (`doctor-lesson.dc.html` v18).
const downloadStep = (partner: LearningStepRead["partner"]): LearningStepRead =>
  videoStep({
    step: {
      id: ID.s3,
      type: "download",
      title: "Памятка по ЭКГ",
      durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 },
      repeatAllowed: true, state: { status: "open" },
      completionSentence: "Откройте материал.",
    },
    body: {
      type: "download",
      mediaUrl: "https://media.example/ecg.pdf",
      fileName: "ecg.pdf",
      fileSizeBytes: 1_258_291,
      opened: false,
    },
    partner,
  });

describe("024 EARS-16: the partner's mark on a step", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("024 EARS-16: a partner's download is marked «Партнёрский материал · <partner>» in the step header", () => {
    renderStep(downloadStep({ name: "Ортомед" }));
    const mark = screen.getByText("Партнёрский материал · Ортомед");
    expect(mark.closest("header")).toContainElement(
      screen.getByRole("heading", { level: 2, name: "Памятка по ЭКГ" }),
    );
  });

  it("024 EARS-16: a partner whose name the registry does not show is marked without the name", () => {
    renderStep(downloadStep({ name: null }));
    expect(screen.getByText(/Партнёрский материал/).textContent).toBe("Партнёрский материал");
  });

  it("024 EARS-16: a step without a partner carries no mark", () => {
    renderStep(downloadStep(null));
    expect(screen.getByRole("link", { name: "Скачать" })).toBeInTheDocument();
    expect(screen.queryByText(/Партнёрский материал/)).toBeNull();
  });
});

describe("024 EARS-23: the lesson rating after the passed test", () => {
  afterEach(() => vi.unstubAllGlobals());

  const RATE = `PUT /v1/me/learning/lessons/${ID.l2}/rating`;
  const star = (n: number) => screen.getByRole("button", { name: `Оценка ${n} из 5` });
  const pressed = () => [1, 2, 3, 4, 5].filter((n) => star(n).getAttribute("aria-pressed") === "true");
  const rated = (stars: number) => ({ lessonId: ID.l2, stars, at: "2026-12-01T09:00:00.000Z" });
  const passedStep = (lessonRating: LearningStepRead["lessonRating"]) => {
    const step = testStep();
    return {
      ...step,
      lessonRating,
      body: { ...step.body, lastResult: { score: 100, passed: true }, everPassed: true },
    } as LearningStepRead;
  };
  const ERROR = "Не получилось. Попробуйте ещё раз.";
  const saved = () =>
    waitFor(() => expect(screen.getByRole("group", { name: "Оценка урока" })).toHaveAttribute("aria-busy", "false"));
  /** Answers each send by hand: `sends[i].ok()` / `.lose()`. */
  const heldRating = () => {
    const sends: { stars: number; ok: () => void; lose: () => void }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const { stars } = JSON.parse(String(init.body)) as { stars: number };
        return new Promise<Response>((resolve, reject) =>
          sends.push({
            stars,
            ok: () => resolve(new Response(JSON.stringify(rated(stars)), { status: 200, headers: { "content-type": "application/json" } })),
            lose: () => reject(new TypeError("network")),
          }),
        );
      }),
    );
    return sends;
  };

  it("024 EARS-23: the passed result asks «Как вам урок?»; a star is sent once and stays pressed", async () => {
    const fetch = stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(true, 1), [RATE]: rated(4) });
    renderStep(testStep(), ID.s4, testLesson());
    expect(screen.queryByText("Как вам урок?")).toBeNull();
    await answerAndSubmit();
    expect(await screen.findByRole("group", { name: "Оценка урока" })).toBeInTheDocument();
    expect(screen.getByText("Как вам урок?")).toBeInTheDocument();
    expect(pressed()).toEqual([]);
    fireEvent.click(star(4));
    // The same star again while it is being sent is not sent twice.
    fireEvent.click(star(4));
    await saved();
    expect(pressed()).toEqual([4]);
    expect(bodiesOf(fetch, RATE)).toEqual([{ stars: 4 }]);
  });

  /** A lesson of video → test (`ID.s4`) → video → test, or without the last test. */
  const manyTests = (over: { testsAfter?: boolean; status?: "current" | "done"; stepCount?: number } = {}) => {
    const { testsAfter = true, status = "current" } = over;
    const [video] = lessonRead().steps;
    const [test] = testLesson().steps;
    const steps = [
      video!,
      test!,
      { ...video!, id: "00000000-0000-4000-8000-000000000601" },
      ...(testsAfter ? [{ ...test!, id: "00000000-0000-4000-8000-000000000602" }] : []),
    ];
    const read = lessonRead({ steps });
    return { ...read, lesson: { ...read.lesson, state: { status }, stepCount: over.stepCount ?? steps.length } };
  };

  it("024 EARS-23 (#5276): a test passed before the lesson is done says «Шаг пройден»; with a test after it, it asks for no rating, on a later visit too", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(true, 1) });
    const { unmount } = renderStep(testStep(), ID.s4, manyTests());
    await answerAndSubmit();
    expect(await screen.findByText("Шаг пройден")).toBeInTheDocument();
    expect(screen.queryByText("Урок пройден")).toBeNull();
    expect(screen.queryByText("Как вам урок?")).toBeNull();
    unmount();
    renderStep(passedStep(null), ID.s4, manyTests());
    expect(screen.queryByText("Как вам урок?")).toBeNull();
  });

  it("024 EARS-23 (#5276): the last test of the lesson asks for the rating, and says «Урок пройден» only once the lesson is done", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(true, 1) });
    renderStep(testStep(), ID.s4, manyTests({ testsAfter: false }));
    await answerAndSubmit();
    expect(await screen.findByText("Шаг пройден")).toBeInTheDocument();
    expect(screen.getByText("Как вам урок?")).toBeInTheDocument();
  });

  it("024 EARS-23 (#5276): a test of a done lesson passed again says «Урок пройден» at once", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(true, 1) });
    renderStep(passedStep(null), ID.s4, manyTests({ status: "done" }));
    await answerAndSubmit();
    expect(await screen.findByText("Урок пройден")).toBeInTheDocument();
    expect(screen.queryByText("Шаг пройден")).toBeNull();
  });

  it("024 EARS-13/23 (#5276): WHILE the lesson hides its locked steps, a test that may not be the last asks for no rating before the lesson is done", () => {
    const { unmount } = renderStep(passedStep(null), ID.s4, manyTests({ testsAfter: false, stepCount: 20 }));
    expect(screen.queryByText("Как вам урок?")).toBeNull();
    unmount();
    renderStep(passedStep(null), ID.s4, manyTests({ testsAfter: false, stepCount: 20, status: "done" }));
    expect(screen.getByText("Как вам урок?")).toBeInTheDocument();
  });

  it("024 EARS-23: a failed test offers no rating", async () => {
    stubFetch({ [START]: ATTEMPT, [SUBMIT]: result(false, 2) });
    renderStep(testStep(), ID.s4, testLesson());
    await answerAndSubmit();
    await screen.findByText(/Тест не сдан/);
    expect(screen.queryByText("Как вам урок?")).toBeNull();
  });

  it("024 EARS-23: a returning doctor who passed sees the stored rating, and a later pick replaces it", async () => {
    const fetch = stubFetch({ [RATE]: rated(5) });
    renderStep(passedStep(3), ID.s4, testLesson());
    expect(pressed()).toEqual([3]);
    // The stored star again sends nothing.
    fireEvent.click(star(3));
    fireEvent.click(star(5));
    await saved();
    expect(pressed()).toEqual([5]);
    expect(bodiesOf(fetch, RATE)).toEqual([{ stars: 5 }]);
  });

  it("024 EARS-23: a failed retake keeps the rating of a test passed before on a later visit", () => {
    const step = passedStep(4);
    renderStep(
      { ...step, body: { ...step.body, lastResult: { score: 0, passed: false } } } as LearningStepRead,
      ID.s4,
      testLesson(),
    );
    expect(screen.getByText(/Тест не сдан/)).toBeInTheDocument();
    expect(screen.getByText("Как вам урок?")).toBeInTheDocument();
    expect(pressed()).toEqual([4]);
  });

  it("024 EARS-23: a test failed and never passed offers no rating on a later visit, a step done another way included", () => {
    const step = testStep();
    renderStep(
      {
        ...step,
        step: { ...step.step, state: { status: "done" } },
        body: { ...step.body, lastResult: { score: 0, passed: false } },
      } as LearningStepRead,
      ID.s4,
      testLesson(),
    );
    expect(screen.queryByText("Как вам урок?")).toBeNull();
  });

  it("024 EARS-23: the last pick made while one is being saved is shown at once and sent after it, one send at a time", async () => {
    const sends = heldRating();
    renderStep(passedStep(null), ID.s4, testLesson());
    fireEvent.click(star(1));
    fireEvent.click(star(3));
    fireEvent.click(star(5));
    expect(pressed()).toEqual([5]);
    expect(sends.map((s) => s.stars)).toEqual([1]);
    sends[0]!.ok();
    await waitFor(() => expect(sends.map((s) => s.stars)).toEqual([1, 5]));
    expect(pressed()).toEqual([5]);
    sends[1]!.ok();
    await saved();
    expect(pressed()).toEqual([5]);
    expect(sends).toHaveLength(2);
  });

  it("024 EARS-23: a lost send does not stop the later pick, and its success shows no error", async () => {
    const sends = heldRating();
    renderStep(passedStep(3), ID.s4, testLesson());
    fireEvent.click(star(1));
    fireEvent.click(star(5));
    sends[0]!.lose();
    await waitFor(() => expect(sends.map((s) => s.stars)).toEqual([1, 5]));
    sends[1]!.ok();
    await saved();
    expect(pressed()).toEqual([5]);
    expect(screen.queryByText(ERROR)).toBeNull();
  });

  it("024 EARS-23: when the last send is lost the stored rating is back with the error — the one stored by the send before it", async () => {
    const sends = heldRating();
    renderStep(passedStep(3), ID.s4, testLesson());
    fireEvent.click(star(1));
    fireEvent.click(star(5));
    sends[0]!.ok();
    await waitFor(() => expect(sends).toHaveLength(2));
    sends[1]!.lose();
    expect(await screen.findByText(ERROR)).toBeInTheDocument();
    expect(pressed()).toEqual([1]);
  });

  it("024 EARS-23: a pick back to the stored star after a lost answer is sent: the lost send may have been stored", async () => {
    const sends = heldRating();
    renderStep(passedStep(3), ID.s4, testLesson());
    fireEvent.click(star(1));
    fireEvent.click(star(3));
    sends[0]!.lose();
    await waitFor(() => expect(sends.map((s) => s.stars)).toEqual([1, 3]));
    sends[1]!.ok();
    await saved();
    expect(pressed()).toEqual([3]);
    expect(screen.queryByText(ERROR)).toBeNull();
  });

  it("024 EARS-23: a refused or failed send restores the stored rating with an error; the next pick clears it", async () => {
    // No route: the stub answers 404, as the API does for an unpublished lesson.
    stubFetch({});
    renderStep(passedStep(3), ID.s4, testLesson());
    fireEvent.click(star(1));
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    expect(pressed()).toEqual([3]);
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("network"))));
    fireEvent.click(star(2));
    expect(screen.queryByText("Не получилось. Попробуйте ещё раз.")).toBeNull();
    expect(await screen.findByText("Не получилось. Попробуйте ещё раз.")).toBeInTheDocument();
    expect(pressed()).toEqual([3]);
    stubFetch({ [RATE]: rated(2) });
    fireEvent.click(star(2));
    await saved();
    expect(pressed()).toEqual([2]);
    expect(screen.queryByText("Не получилось. Попробуйте ещё раз.")).toBeNull();
  });
});

// 024 EARS-23 (#4013) — «отзыв о материале партнёра» of `doctor-lesson.dc.html`.
describe("024 EARS-23: the feedback on a partner's material", () => {
  afterEach(() => vi.unstubAllGlobals());

  const SEND = `POST /v1/me/learning/steps/${ID.s3}/feedback`;
  const RECEIPT = { id: ID.q1, stepId: ID.s3, at: "2026-12-15T09:00:00.000Z" };
  const THANKS = "Спасибо, отзыв отправлен. Его прочитают сотрудники Doctor.School.";
  const FAILED = "Отзыв не отправился. Текст сохранён — попробуйте ещё раз.";
  const link = () => screen.queryByRole("button", { name: "Оставить отзыв о материале" });
  const field = () => screen.getByRole("textbox", { name: "Ваш отзыв о материале" });
  const send = () => screen.getByRole("button", { name: "Отправить отзыв" });
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const openForm = (partner: LearningStepRead["partner"] = { name: "Ортомед" }) => {
    renderStep(downloadStep(partner));
    fireEvent.click(link()!);
  };

  it("024 EARS-23: a step without a partner offers no feedback", () => {
    renderStep(downloadStep(null));
    expect(screen.getByRole("link", { name: "Скачать" })).toBeInTheDocument();
    expect(link()).toBeNull();
  });

  it("024 EARS-23: the link opens the form in place with the field focused and says who reads the feedback", () => {
    openForm();
    expect(link()).toBeNull();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription(
      /^Отзыв читают сотрудники Doctor\.School\. Партнёр получает только обезличенную сводку — без вашего имени и текста\.\s*$/,
    );
  });

  it("024 EARS-23: a partner the registry does not name takes feedback too", () => {
    openForm({ name: null });
    expect(field()).toBeInTheDocument();
  });

  it("024 EARS-23: an empty or blank text is not sent", () => {
    const fetch = stubFetch({ [SEND]: RECEIPT });
    openForm();
    expect(send()).toBeDisabled();
    type("  \n ");
    expect(send()).toBeDisabled();
    fireEvent.submit(field().closest("form")!);
    expect(bodiesOf(fetch, SEND)).toEqual([]);
  });

  it("024 EARS-23: «Отмена» closes and clears the form and returns the focus to the link", () => {
    openForm();
    type("Черновик");
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(link()).toHaveFocus();
    fireEvent.click(link()!);
    expect(field()).toHaveValue("");
  });

  it("024 EARS-23: the feedback is sent once, trimmed, and the thanks replaces the form and takes the focus", async () => {
    const fetch = stubFetch({ [SEND]: RECEIPT });
    openForm();
    type("  Схема пригодилась. ");
    fireEvent.click(send());
    // A second send while the first is on its way is not sent.
    fireEvent.submit(field().closest("form")!);
    const thanks = await screen.findByRole("status");
    expect(thanks).toHaveTextContent(THANKS);
    await waitFor(() => expect(thanks).toHaveFocus());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(link()).toBeNull();
    expect(bodiesOf(fetch, SEND)).toEqual([{ text: "Схема пригодилась." }]);
  });

  it("024 EARS-23: a refused or failed send keeps the text and says so; the next send clears the error", async () => {
    // No route: the stub answers 404, as the API does for an unpublished step.
    stubFetch({});
    openForm();
    type("Не хватило критериев.");
    fireEvent.click(send());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(field()).toHaveValue("Не хватило критериев.");
    expect(field()).toHaveFocus();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("network"))));
    fireEvent.click(send());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    const fetch = stubFetch({ [SEND]: RECEIPT });
    fireEvent.click(send());
    expect(await screen.findByRole("status")).toHaveTextContent(THANKS);
    expect(bodiesOf(fetch, SEND)).toEqual([{ text: "Не хватило критериев." }]);
  });

  it("024 EARS-23: a retry of the same text goes under the same Idempotency-Key, another text under its own", async () => {
    const lost = vi.fn((_url: string, _init?: RequestInit) => Promise.reject(new TypeError("network")));
    vi.stubGlobal("fetch", lost);
    const keys = () => lost.mock.calls.map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
    const fail = async (text: string, n: number) => {
      type(text);
      fireEvent.click(send());
      await waitFor(() => expect(lost).toHaveBeenCalledTimes(n));
      expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    };
    openForm();
    await fail("Не хватило критериев.", 1);
    await fail(" Не хватило критериев. ", 2);
    await fail("Не хватило примеров.", 3);
    await fail("Не хватило критериев.", 4);
    const [first, retry, other, back] = keys();
    expect(first).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(retry).toBe(first);
    expect(other).not.toBe(first);
    expect(back).toBe(first);
  });

  it("024 EARS-23: past the daily limit the form says to come back tomorrow and keeps the text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ errorCode: "LEARNING_FEEDBACK_LIMIT_REACHED" }, { status: 429 })),
    );
    openForm();
    type("Ещё один отзыв.");
    fireEvent.click(send());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Вы уже отправили много отзывов об этом материале. Попробуйте завтра.",
    );
    expect(alert).not.toHaveTextContent(FAILED);
    expect(field()).toHaveValue("Ещё один отзыв.");
    expect(field()).toHaveFocus();
  });

  it("024 EARS-23: a text over 2000 characters is kept whole, named as too long and not sent", () => {
    const fetch = stubFetch({ [SEND]: RECEIPT });
    openForm();
    type("я".repeat(2000));
    expect(send()).toBeEnabled();
    expect(screen.queryByText(/Отзыв длиннее/)).toBeNull();
    type("я".repeat(2003));
    expect(screen.getByText("Отзыв длиннее 2000 символов. Сократите его на 3.")).toBeInTheDocument();
    expect(field()).toHaveValue("я".repeat(2003));
    expect(field()).toBeInvalid();
    expect(send()).toBeDisabled();
    fireEvent.submit(field().closest("form")!);
    expect(bodiesOf(fetch, SEND)).toEqual([]);
  });
});
