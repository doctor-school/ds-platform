// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningCompanionRead, LearningStepRead } from "@ds/schemas";

import { LessonPodcastProvider } from "./lesson-podcast";
import { StepScreen } from "./step-screen";
import { FACTS, type BodyOf, cardsBody, contentStep, freshId, stepPath, stubFacts } from "./__tests__/content-steps";
import { CONFIG, REFUSALS, bodiesOf, readerChanged, videoStep } from "./__tests__/fixtures";

// 024 EARS-16 — the podcast step and the companion bar of
// `design-source/doctor-lesson.dc.html`: one playback above the lesson's steps.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// The provider player is an iframe; its clock is driven by hand here.
const player = vi.hoisted(() => ({
  onClock: undefined as ((sec: number) => void) | undefined,
  pause: vi.fn(() => false),
}));
vi.mock("@ds/event-page/recording-player", () => ({
  PAUSE_SETTLE_MS: 1_000,
  RecordingPlayer: ({
    onClock,
    controlRef,
  }: {
    onClock?: (sec: number) => void;
    controlRef?: { current: { pause: () => boolean } | null };
  }) => {
    player.onClock = onClock;
    if (controlRef) controlRef.current = { pause: player.pause };
    return <div>плеер</div>;
  },
}));

// jsdom implements no media playback.
const times = new WeakMap<HTMLMediaElement, number>();
beforeEach(() => {
  const proto = HTMLMediaElement.prototype;
  vi.spyOn(proto, "play").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(proto, "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(proto, "load").mockImplementation(function (this: HTMLMediaElement) {
    times.set(this, 0);
  });
  vi.spyOn(proto, "currentTime", "get").mockImplementation(function (this: HTMLMediaElement) {
    return times.get(this) ?? 0;
  });
  vi.spyOn(proto, "currentTime", "set").mockImplementation(function (this: HTMLMediaElement, v: number) {
    times.set(this, v);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Fact = { kind: string; eventId: string; stepId: string; reader?: string; data: { positionSec: number } };
const PLAY = { name: "Слушать подкаст" };
const PAUSE = { name: "Поставить подкаст на паузу" };

const podcastBody = (over: Partial<BodyOf<"podcast">> = {}): BodyOf<"podcast"> => ({
  type: "podcast",
  mediaUrl: "https://media.test/pod.mp3?sig=1",
  durationSec: 720,
  positionSec: 0,
  listenedPercent: 0,
  ...over,
});
const companionOf = (stepId: string, over: Partial<LearningCompanionRead> = {}): LearningCompanionRead => ({
  stepId,
  title: "Что осталось за кадром",
  mediaUrl: "https://media.test/pod.mp3?sig=1",
  durationSec: 720,
  positionSec: 0,
  listenedPercent: 0,
  ...over,
});

/** The host's tree: the provider of the route layout over one step page at a time. */
const tree = (s: ReturnType<typeof contentStep>) => (
  <LessonPodcastProvider>
    <StepScreen
      key={s.id}
      courseSlug="kardio"
      config={CONFIG}
      lesson={s.lesson}
      stepId={s.id}
      step={s.step}
    />
  </LessonPodcastProvider>
);
const audio = () => document.querySelector("audio")!;
const ready = () => fireEvent(audio(), new Event("loadedmetadata"));
const tick = (sec: number) => {
  times.set(audio(), sec);
  fireEvent(audio(), new Event("timeupdate"));
};
const progress = (percent: number) => (f: { data: Record<string, unknown> }) => ({
  outcome: "recorded",
  changed: [],
  progress: { positionSec: f.data["positionSec"], watchedPercent: percent },
});

describe("podcast step (024 EARS-16)", () => {
  it("024 EARS-16: plays from the accepted position and reports as a video does; a pause keeps both", async () => {
    const fetchFn = stubFacts({ now: null }, {}, progress(37));
    const s = contentStep(podcastBody({ positionSec: 252, listenedPercent: 35 }));
    render(tree(s));
    expect(screen.getByText("Прослушано 35 %")).toBeInTheDocument();
    expect(screen.getByText("04:12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    expect(audio().currentTime).toBe(252);
    tick(255);
    expect(bodiesOf(fetchFn, FACTS)).toHaveLength(0);
    tick(263);
    await screen.findByText("Прослушано 37 %");
    expect((bodiesOf(fetchFn, FACTS) as Fact[])[0]).toMatchObject({ stepId: s.id, kind: "position", data: { positionSec: 263 } });

    fireEvent.click(screen.getByRole("button", PAUSE));
    expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
    expect(screen.getByText("Прослушано 37 %")).toBeInTheDocument();
    expect(screen.getByText("04:23")).toBeInTheDocument();
    expect(audio().currentTime).toBe(263);
  });

  it("024 EARS-16: a pause made by the browser itself shows as one, keeps the place, and the podcast plays on from it", () => {
    stubFacts({ now: null }, {}, progress(1));
    render(tree(contentStep(podcastBody())));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(40);
    const { play, pause } = HTMLMediaElement.prototype;
    vi.mocked(play).mockClear();
    vi.mocked(pause).mockClear();
    // The audio device went away or another app took the sound: no press, no call.
    fireEvent(audio(), new Event("pause"));
    expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
    expect(screen.getByText("00:40")).toBeInTheDocument();
    expect(pause).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", PLAY));
    expect(play).toHaveBeenCalledTimes(1);
    expect(audio().currentTime).toBe(40);
    expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
    tick(41);
    expect(screen.getByText("00:41")).toBeInTheDocument();
  });

  it("024 EARS-16: the doctor moves to a place of the podcast", () => {
    stubFacts({ now: null }, {}, progress(1));
    render(tree(contentStep(podcastBody())));
    const seek = screen.getByRole("slider", { name: "Место в подкасте" });
    expect(seek).toHaveAttribute("aria-valuetext", "00:00 из 12:00");
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    fireEvent.pointerDown(seek);
    fireEvent.change(seek, { target: { value: "300" } });
    expect(audio().currentTime).toBe(0);
    fireEvent.pointerUp(seek);
    expect(audio().currentTime).toBe(300);
    expect(seek).toHaveAttribute("aria-valuetext", "05:00 из 12:00");

    fireEvent.keyDown(seek, { key: "ArrowRight" });
    fireEvent.change(seek, { target: { value: "301" } });
    expect(audio().currentTime).toBe(300);
    fireEvent.keyUp(seek, { key: "ArrowRight" });
    expect(audio().currentTime).toBe(301);
  });

  it("024 EARS-16: a place set with no pointer or key, as a screen reader does, moves the sound at once", () => {
    stubFacts({ now: null }, {}, progress(1));
    render(tree(contentStep(podcastBody())));
    const seek = screen.getByRole("slider", { name: "Место в подкасте" });
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    fireEvent.change(seek, { target: { value: "120" } });
    expect(audio().currentTime).toBe(120);
    tick(121);
    expect(seek).toHaveAttribute("aria-valuetext", "02:01 из 12:00");
  });

  describe("one person's progress never reaches another (EARS-10)", () => {
    const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));
    const RELOAD = { name: "Обновить страницу" };

    /** Person A listened to 04:23 of a step whose page was read at 00:10. */
    async function listened(refusal: () => unknown = readerChanged) {
      const s = contentStep(podcastBody({ positionSec: 10, listenedPercent: 1 }));
      const server = { gone: false };
      const reads: Record<string, unknown> = {
        // What the server answers the next person.
        [stepPath(s.id)]: { ...s.step, reader: "reader-b", body: podcastBody({ positionSec: 60, listenedPercent: 8 }) },
        [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson,
      };
      const fetchFn = stubFacts({ now: null }, reads, (f) => (server.gone ? refusal() : progress(37)(f)));
      const view = render(tree(s));
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      tick(263);
      await screen.findByText("Прослушано 37 %");
      return { s, server, reads, fetchFn, view, facts: () => bodiesOf(fetchFn, FACTS) as Fact[] };
    }

    it("024 EARS-16: the same person coming back by «Назад» finds the accepted progress at once, and the browser asks nobody who listens", async () => {
      const { s, view, fetchFn, facts } = await listened();
      view.unmount();
      render(tree(s));
      expect(screen.getByText("Прослушано 37 %")).toBeInTheDocument();
      expect(screen.getByText("04:23")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      expect(audio().currentTime).toBe(263);
      tick(280);
      await settled();
      expect(facts().map((f) => f.reader)).toEqual(["reader-a", "reader-a"]);
      expect(fetchFn.mock.calls.filter(([url]) => String(url).includes("/v1/auth/session"))).toHaveLength(0);
    });

    it("024 EARS-16: a step read for another person shows and starts from that read alone", async () => {
      const { s, view } = await listened();
      const theirs = { ...s, step: { ...s.step, reader: "reader-b", body: podcastBody({ positionSec: 60, listenedPercent: 8 }) } };
      view.unmount();
      render(tree(theirs));
      expect(screen.getByText("Прослушано 8 %")).toBeInTheDocument();
      expect(screen.getByText("01:00")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      expect(audio().currentTime).toBe(60);
    });

    it.each(REFUSALS)("024 EARS-16: a report refused after %s stops the sound and says so; nothing more goes out, is read or is kept", async (_label, refusal, text) => {
      const { s, server, view, fetchFn, facts } = await listened(refusal);
      server.gone = true;
      const calls = fetchFn.mock.calls.length;
      tick(280);
      expect(await screen.findByRole("button", RELOAD)).toBeInTheDocument();
      await settled();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("alert")).toHaveTextContent(text);
      expect(document.querySelector("audio")).toBeNull();
      expect(screen.getByText("Прослушано 0 %")).toBeInTheDocument();
      expect(screen.getByRole("button", PLAY)).toBeDisabled();
      expect(screen.getByRole("slider", { name: "Место в подкасте" })).toBeDisabled();
      // The refused report is the last call: the step is not read for the new person.
      expect(fetchFn.mock.calls).toHaveLength(calls + 1);
      view.unmount();
      render(tree(s));
      expect(screen.getByText("Прослушано 1 %")).toBeInTheDocument();
      expect(facts()).toHaveLength(2);
    });

    it("024 EARS-16: a refused companion stops the step's own reports too", async () => {
      let refuse = false;
      const fetchFn = stubFacts({ now: null }, {}, (f) => (refuse ? readerChanged() : progress(9)(f)));
      render(tree(contentStep(cardsBody(3), { companion: companionOf(freshId()) })));
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      await settled();
      refuse = true;
      tick(15);
      await screen.findByRole("button", RELOAD);
      fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
      await settled();
      expect((bodiesOf(fetchFn, FACTS) as Fact[]).map((f) => f.kind)).toEqual(["card-viewed", "position"]);
    });

    it("024 EARS-16: a refused companion stops a test of the lesson: no attempt starts", async () => {
      stubFacts({ now: null }, {}, readerChanged);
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
      render(tree(contentStep(test, { companion: companionOf(freshId()) })));
      expect(screen.getByRole("button", { name: "Начать тест" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      tick(15);
      await screen.findByRole("button", RELOAD);
      expect(screen.getByRole("button", { name: "Начать тест" })).toBeDisabled();
    });

    it("024 EARS-16: with the companion and the step both refused, one alert with one button shows", async () => {
      let refuse = false;
      const fetchFn = stubFacts({ now: null }, {}, (f) => (refuse ? readerChanged() : progress(9)(f)));
      const podId = freshId();
      render(tree(contentStep(cardsBody(3), { companion: companionOf(podId, { positionSec: 60, listenedPercent: 8 }) })));
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      await settled();
      refuse = true;
      tick(75);
      fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
      await screen.findByRole("button", RELOAD);
      await settled();
      expect((bodiesOf(fetchFn, FACTS) as Fact[]).map((f) => f.kind)).toEqual(["card-viewed", "position", "card-viewed"]);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("region", { name: "Подкаст к уроку" })).toHaveTextContent("00:00 / 12:00");
      expect(document.querySelector("audio")).toBeNull();
      expect(screen.getByRole("img", { name: "Прослушано 0\u00a0%" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", RELOAD)).toHaveLength(1);
    });

    it("024 EARS-16: an address renewed for another person does not play on", async () => {
      const { facts } = await listened();
      const element = audio();
      vi.mocked(HTMLMediaElement.prototype.play).mockClear();
      fireEvent(element, new Event("error"));
      expect(await screen.findByRole("alert")).toHaveTextContent(REFUSALS[0][2]);
      expect(screen.getByText("Прослушано 0 %")).toBeInTheDocument();
      expect(element.isConnected).toBe(false);
      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
      expect(facts()).toHaveLength(1);
    });

    it("024 EARS-16: a server failure is not another person: the sound and the kept progress stay", async () => {
      const { server } = await listened(() => new Response("{}", { status: 503 }));
      const element = audio();
      server.gone = true;
      tick(280);
      expect(await screen.findByRole("button", { name: "Отправить ещё раз" })).toBeInTheDocument();
      expect(audio()).toBe(element);
      expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
      expect(screen.getByText("Прослушано 37 %")).toBeInTheDocument();
      server.gone = false;
      fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(audio()).toBe(element);
    });
  });

  it("024 EARS-16: a podcast listened to its end starts over", () => {
    stubFacts({ now: null });
    render(tree(contentStep(podcastBody({ positionSec: 720, listenedPercent: 100 }))));
    expect(screen.getByText("Прослушано 100 %")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    expect(audio().currentTime).toBe(0);
  });

  it("024 EARS-16: the end of the podcast is reported and the button offers to play again", async () => {
    const fetchFn = stubFacts({ now: null }, {}, progress(100));
    render(tree(contentStep(podcastBody({ durationSec: 60 }))));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(5);
    fireEvent(audio(), new Event("pause"));
    fireEvent(audio(), new Event("ended"));
    expect(await screen.findByText("Прослушано 100 %")).toBeInTheDocument();
    expect((bodiesOf(fetchFn, FACTS) as Fact[]).at(-1)!.kind).toBe("position");
    expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
  });

  it("024 EARS-16: a lost report is visible and resent on demand", async () => {
    const down: { now: number | null } = { now: 0 };
    const fetchFn = stubFacts(down, {}, progress(2));
    render(tree(contentStep(podcastBody())));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(12);
    expect(await screen.findByRole("alert")).toHaveTextContent("Отметка о прослушанном не отправилась");
    down.now = null;
    tick(15);
    fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect((bodiesOf(fetchFn, FACTS) as Fact[]).at(-1)!.data.positionSec).toBe(15);
    expect(screen.getByText("Прослушано 2 %")).toBeInTheDocument();
  });

  it("024 EARS-16: an expired address is read again and the sound goes on from the same place", async () => {
    const s = contentStep(podcastBody());
    const again = { ...s.step, body: podcastBody({ mediaUrl: "https://media.test/pod.mp3?sig=2" }) };
    stubFacts({ now: null }, { [stepPath(s.id)]: again }, progress(5));
    render(tree(s));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(40);
    const before = audio();
    const plays = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length;
    fireEvent(audio(), new Event("error"));
    await waitFor(() => expect(audio()).toHaveAttribute("src", "https://media.test/pod.mp3?sig=2"));
    // Until the new address is ready the old place stays on screen.
    fireEvent(audio(), new Event("timeupdate"));
    expect(screen.getByText("00:40")).toBeInTheDocument();
    ready();
    expect(audio()).toBe(before);
    expect(audio().currentTime).toBe(40);
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length).toBe(plays + 1);
    expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("024 EARS-16: the failure shows only when the second read fails too, with a way to try again", async () => {
    const s = contentStep(podcastBody());
    const reads: Record<string, unknown> = {};
    stubFacts({ now: null }, reads, progress(5));
    render(tree(s));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(40);
    fireEvent(audio(), new Event("error"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Подкаст не загрузился");
    expect(screen.getByRole("button", PLAY)).toBeInTheDocument();

    reads[stepPath(s.id)] = { ...s.step, body: podcastBody({ mediaUrl: "https://media.test/pod.mp3?sig=3" }) };
    fireEvent.click(screen.getByRole("button", { name: "Попробовать ещё раз" }));
    await waitFor(() => expect(audio()).toHaveAttribute("src", "https://media.test/pod.mp3?sig=3"));
    ready();
    expect(audio().currentTime).toBe(40);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("companion podcast (024 EARS-16)", () => {
  const withCompanion = (podId: string, over: Partial<LearningCompanionRead> = {}): Partial<LearningStepRead> => ({
    companion: companionOf(podId, over),
  });

  it("024 EARS-16: plays on through a step change, and the podcast's own step takes the same playback over", () => {
    stubFacts({ now: null }, {}, progress(3));
    const podId = freshId();
    const { rerender } = render(tree(contentStep(cardsBody(2), withCompanion(podId))));
    expect(screen.getByRole("region", { name: "Подкаст к уроку" })).toHaveTextContent("Что осталось за кадром");
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    tick(5);
    const element = audio();
    vi.mocked(HTMLMediaElement.prototype.pause).mockClear();

    rerender(tree(contentStep(cardsBody(3), withCompanion(podId, { mediaUrl: "https://media.test/pod.mp3?sig=9" }))));
    expect(audio()).toBe(element);
    expect(audio()).toHaveAttribute("src", "https://media.test/pod.mp3?sig=1");
    expect(screen.getByRole("region", { name: "Подкаст к уроку" })).toHaveTextContent("00:05 / 12:00");

    rerender(tree(contentStep(podcastBody(), {}, podId)));
    expect(screen.queryByRole("region", { name: "Подкаст к уроку" })).toBeNull();
    expect(document.querySelectorAll("audio")).toHaveLength(1);
    expect(audio()).toBe(element);
    expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
    expect(screen.getByText("00:05")).toBeInTheDocument();
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  });

  it("024 EARS-16: a pause keeps the share and the place", async () => {
    stubFacts({ now: null }, {}, progress(4));
    render(tree(contentStep(cardsBody(1), withCompanion(freshId(), { positionSec: 20, listenedPercent: 3 }))));
    fireEvent.click(screen.getByRole("button", PLAY));
    ready();
    expect(audio().currentTime).toBe(20);
    tick(31);
    await screen.findByRole("img", { name: "Прослушано 4\u00a0%" });
    fireEvent.click(screen.getByRole("button", PAUSE));
    expect(screen.getByRole("img", { name: "Прослушано 4\u00a0%" })).toBeInTheDocument();
    expect(screen.getByText("00:31 / 12:00")).toBeInTheDocument();
  });

  it("024 EARS-16: a step without the companion and leaving the lesson stop the sound", () => {
    stubFacts({ now: null });
    const { rerender } = render(tree(contentStep(cardsBody(1), withCompanion(freshId()))));
    fireEvent.click(screen.getByRole("button", PLAY));
    vi.mocked(HTMLMediaElement.prototype.pause).mockClear();
    rerender(tree(contentStep(cardsBody(1))));
    expect(document.querySelector("audio")).toBeNull();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("024 EARS-16: a podcast started over another one pauses it", () => {
    stubFacts({ now: null });
    render(tree(contentStep(podcastBody(), withCompanion(freshId()))));
    const [first, second] = screen.getAllByRole("button", PLAY);
    fireEvent.click(first!);
    fireEvent.click(second!);
    expect(screen.getAllByRole("button", PAUSE)).toHaveLength(1);
    expect(second).toHaveAccessibleName(PAUSE.name);
  });

  it("024 EARS-16: a podcast started over a playing video pauses the video; the video started again takes the sound back", () => {
    stubFacts({ now: null });
    vi.useFakeTimers();
    player.pause.mockReturnValue(true);
    try {
      const v = videoStep();
      const s = contentStep(v.body, withCompanion(freshId()));
      render(tree(s));
      fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
      act(() => player.onClock!(1));
      expect(player.pause).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", PLAY));
      expect(player.pause).toHaveBeenCalledTimes(1);
      // The provider's last tick after the command is not a new start.
      act(() => player.onClock!(1.4));
      expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
      vi.advanceTimersByTime(1_500);
      act(() => player.onClock!(1.9));
      expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
    } finally {
      player.pause.mockReset().mockReturnValue(false);
      vi.useRealTimers();
    }
  });

  it("024 EARS-16: a starting video pauses the companion, and so does one that goes on after its own pause", () => {
    stubFacts({ now: null });
    vi.useFakeTimers();
    try {
      const v = videoStep();
      const s = contentStep(v.body, withCompanion(freshId()));
      render(tree(s));
      fireEvent.click(screen.getByRole("button", PLAY));
      fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
      expect(screen.getByRole("button", PLAY)).toBeInTheDocument();

      act(() => player.onClock!(1));
      vi.advanceTimersByTime(60_000);
      fireEvent.click(screen.getByRole("button", PLAY));
      act(() => player.onClock!(1));
      expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
      act(() => player.onClock!(2));
      expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
