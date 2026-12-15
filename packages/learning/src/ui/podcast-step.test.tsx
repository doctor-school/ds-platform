// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningCompanionRead, LearningStepRead } from "@ds/schemas";

import { LessonPodcastProvider } from "./lesson-podcast";
import { StepScreen } from "./step-screen";
import { FACTS, type BodyOf, cardsBody, contentStep, freshId, stepPath, stubFacts } from "./__tests__/content-steps";
import { CONFIG, bodiesOf, videoStep } from "./__tests__/fixtures";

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

type Fact = { kind: string; eventId: string; stepId: string; data: { positionSec: number } };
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

  describe("one person's progress never reaches another", () => {
    const SESSION = "GET /v1/auth/session";
    const signedIn = (sub: string) => ({ sub, roles: ["doctor_guest"], mfa: false });
    const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));
    const returnToTab = async () => {
      fireEvent(document, new Event("visibilitychange"));
      await settled();
    };

    /** Person A listened to 04:23 of a step whose page was read at 00:10. */
    async function listened() {
      const s = contentStep(podcastBody({ positionSec: 10, listenedPercent: 1 }));
      const reads: Record<string, unknown> = {
        [SESSION]: signedIn("person-a"),
        // What the server answers the person of a later read.
        [stepPath(s.id)]: { ...s.step, body: podcastBody({ positionSec: 60, listenedPercent: 8 }) },
        [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson,
      };
      const fetchFn = stubFacts({ now: null }, reads, progress(37));
      const view = render(tree(s));
      await settled();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      tick(263);
      await screen.findByText("Прослушано 37 %");
      return { s, reads, fetchFn, view, facts: () => bodiesOf(fetchFn, FACTS) as Fact[] };
    }

    it("024 EARS-16: the same person coming back by «Назад» finds the accepted progress, once the session read names them", async () => {
      const { s, reads, view, fetchFn } = await listened();
      view.unmount();
      let answer: (claims: unknown) => void = () => undefined;
      reads[SESSION] = () => new Promise((done) => (answer = done));
      render(tree(s));
      await settled();
      expect(screen.getByText("Прослушано 1 %")).toBeInTheDocument();
      expect(screen.getByText("00:10")).toBeInTheDocument();
      answer(signedIn("person-a"));
      await settled();
      expect(screen.getByText("Прослушано 37 %")).toBeInTheDocument();
      expect(screen.getByText("04:23")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      expect(audio().currentTime).toBe(263);

      // The person is in no markup, storage or request.
      expect(document.documentElement.outerHTML).not.toContain("person-a");
      expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain("person-a");
      expect(JSON.stringify(fetchFn.mock.calls)).not.toContain("person-a");
    });

    it("024 EARS-16: a failed session read leaves the place the step's read gave", async () => {
      const { s, reads, view } = await listened();
      view.unmount();
      for (const failed of [new Response("{}", { status: 503 }), () => Promise.reject(new TypeError("Failed to fetch"))]) {
        reads[SESSION] = failed;
        const again = render(tree(s));
        await settled();
        expect(screen.getByText("Прослушано 1 %")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", PLAY));
        ready();
        expect(audio().currentTime).toBe(10);
        again.unmount();
      }
    });

    it("024 EARS-16: another person in the same tab takes nothing over, and the step is read for them", async () => {
      const { s, reads, view } = await listened();
      view.unmount();
      reads[SESSION] = signedIn("person-b");
      const other = render(tree(s));
      await settled();
      expect(await screen.findByText("Прослушано 8 %")).toBeInTheDocument();
      expect(screen.getByText("01:00")).toBeInTheDocument();
      other.unmount();

      // Nothing was kept for the first person either.
      reads[SESSION] = signedIn("person-a");
      render(tree(s));
      await settled();
      expect(screen.queryByText("Прослушано 37 %")).toBeNull();
    });

    it("024 EARS-16: a switch in another tab stops the sound on the return to this one, and no position goes out after it", async () => {
      const { reads, facts } = await listened();
      const element = audio();
      const before = facts().length;
      let answer: (claims: unknown) => void = () => undefined;
      reads[SESSION] = () => new Promise((done) => (answer = done));
      await returnToTab();
      // Due while nobody knows who listens: held back.
      tick(280);
      expect(facts()).toHaveLength(before);
      answer(signedIn("person-b"));
      await settled();
      expect(await screen.findByText("Прослушано 8 %")).toBeInTheDocument();
      expect(element.isConnected).toBe(false);
      expect(audio()).not.toBe(element);
      expect(screen.getByRole("button", PLAY)).toBeInTheDocument();
      expect(facts()).toHaveLength(before);
    });

    it("024 EARS-16: the same person returning to the tab listens on, and a report held meanwhile goes out", async () => {
      const { reads, facts, fetchFn } = await listened();
      const element = audio();
      let answer: (claims: unknown) => void = () => undefined;
      reads[SESSION] = () => new Promise((done) => (answer = done));
      await returnToTab();
      tick(280);
      answer(signedIn("person-a"));
      await settled();
      expect(audio()).toBe(element);
      expect(screen.getByRole("button", PAUSE)).toBeInTheDocument();
      expect(facts().at(-1)!.data.positionSec).toBe(280);
      expect(fetchFn.mock.calls.filter(([url]) => url === "/v1/auth/session")).toHaveLength(2);
    });

    it("024 EARS-16: a sign-out stops the sound, shows no progress and offers a reload", async () => {
      const { reads, facts } = await listened();
      const before = facts().length;
      reads[SESSION] = () => new Response("{}", { status: 401 });
      await returnToTab();
      expect(document.querySelector("audio")).toBeNull();
      expect(screen.getByText("Прослушано 0 %")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Обновить страницу" })).toBeInTheDocument();
      expect(facts()).toHaveLength(before);
    });

    it("024 EARS-16: a podcast played while nobody could be named is read anew once somebody is", async () => {
      const s = contentStep(podcastBody({ positionSec: 10, listenedPercent: 1 }));
      const reads: Record<string, unknown> = {
        [SESSION]: new Response("{}", { status: 503 }),
        [stepPath(s.id)]: { ...s.step, body: podcastBody({ positionSec: 60, listenedPercent: 8 }) },
        [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson,
      };
      stubFacts({ now: null }, reads, progress(37));
      render(tree(s));
      await settled();
      fireEvent.click(screen.getByRole("button", PLAY));
      ready();
      tick(263);
      await screen.findByText("Прослушано 37 %");
      reads[SESSION] = signedIn("person-c");
      await returnToTab();
      expect(await screen.findByText("Прослушано 8 %")).toBeInTheDocument();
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
