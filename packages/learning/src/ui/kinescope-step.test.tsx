// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningStepRead } from "@ds/schemas";
import { KINESCOPE_PLAYER_LOAD_TIMEOUT_MS } from "@ds/event-page/recording-player";

import { StepScreen } from "./step-screen";
import { CONFIG, ID, bodiesOf, lessonRead, stubFetch, videoStep } from "./__tests__/fixtures";

// 024 V-26 (EARS-52) — the Kinescope branch of the 006 player abstraction, over
// a fake of the Kinescope IFrame API factory (`window.Kinescope.IframePlayer`,
// docs.kinescope.com «Create a player» / «Controlling the player»): `create`
// resolving is the handshake, `TimeUpdate.currentTime` the clock of the EARS-10 position
// facts, `DurationChange` the media length, `Ended` the media end, `Error` the
// failure state, and a retry re-creates the player.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const FACTS = "POST /v1/me/learning/facts";
const VIDEO_ID = "5f3b8c2e-9a41-4d7e-8b20-6c1d2e3f4a5b";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJ2aWQiOiJ4In0.sig";

const EVENTS = {
  Loaded: "loaded",
  TimeUpdate: "timeupdate",
  DurationChange: "durationchange",
  Ended: "ended",
  Error: "error",
  Playing: "playing",
} as const;

type Handler = (event: { type: string; data?: unknown }) => void;

interface FakePlayer {
  elementId: string;
  options: Record<string, unknown>;
  emit: (name: keyof typeof EVENTS, data?: unknown) => void;
  destroy: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
}

let players: FakePlayer[] = [];

function installFakeKinescope() {
  players = [];
  const create = vi.fn(async (elementId: string, options: Record<string, unknown>) => {
    const handlers = new Map<string, Handler[]>();
    const player = {
      Events: EVENTS,
      on: (type: string, handler: Handler) => {
        handlers.set(type, [...(handlers.get(type) ?? []), handler]);
      },
      off: vi.fn(),
      once: vi.fn(),
      seekTo: vi.fn(async () => undefined),
      destroy: vi.fn(async () => undefined),
    };
    players.push({
      elementId,
      options,
      destroy: player.destroy,
      seekTo: player.seekTo,
      emit: (name, data) =>
        act(() => {
          for (const h of handlers.get(EVENTS[name]) ?? []) h({ type: EVENTS[name], data });
        }),
    });
    return player;
  });
  (window as unknown as { Kinescope: unknown }).Kinescope = { IframePlayer: { create } };
  return create;
}

const kinescopeStep = (over: Partial<Extract<LearningStepRead["body"], { type: "video" }>> = {}) =>
  videoStep({
    body: {
      type: "video",
      provider: "kinescope",
      embedRef: VIDEO_ID,
      durationSec: 120,
      watchedPercent: 0,
      positionSec: 0,
      drmAuthToken: TOKEN,
      ...over,
    },
  });

function renderStep(step: LearningStepRead) {
  return render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={lessonRead()} stepId={step.step.id} step={step} />,
  );
}

async function watch() {
  fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
  await waitFor(() => expect(players).toHaveLength(1));
  return players[0]!;
}

describe("024 V-26 — the Kinescope player of a video step (EARS-52)", () => {
  beforeEach(() => {
    installFakeKinescope();
  });
  afterEach(() => {
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("EARS-52: the player is created through the IFrame API with the step read's drmAuthToken — no hand-built embed, no link to Kinescope", async () => {
    stubFetch({});
    renderStep(kinescopeStep());
    const player = await watch();
    expect(player.options).toMatchObject({
      url: `https://kinescope.io/${VIDEO_ID}`,
      behavior: { autoPlay: true },
      playlist: [{ drm: { auth: { token: TOKEN } } }],
    });
    const host = screen.getByTestId("recording-player-kinescope");
    expect(host.querySelector(`[id="${player.elementId}"]`)).toBeTruthy();
    expect(document.querySelector("a[href*='kinescope']")).toBeNull();
  });

  it("EARS-52: a source with no viewer token is created with no DRM option", async () => {
    stubFetch({});
    renderStep(kinescopeStep({ drmAuthToken: null }));
    const player = await watch();
    expect(player.options).not.toHaveProperty("playlist.0.drm");
  });

  it("EARS-52: TimeUpdate.currentTime is the clock of the EARS-10 position facts, on the same cadence as every provider", async () => {
    const answers = [
      { positionSec: 12, watchedPercent: 10 },
      { positionSec: 120, watchedPercent: 100 },
    ];
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: answers.shift() }),
    });
    renderStep(kinescopeStep());
    const player = await watch();
    player.emit("Loaded", { currentTime: 0, duration: 120 });
    player.emit("TimeUpdate", { currentTime: 4, percent: 3 });
    expect(bodiesOf(fetch, FACTS)).toHaveLength(0);
    player.emit("TimeUpdate", { currentTime: 12.6, percent: 10 });
    await waitFor(() => expect(screen.getAllByText("Просмотрено 10 %").length).toBeGreaterThan(0));
    player.emit("TimeUpdate", { currentTime: 120, percent: 100 });
    await waitFor(() => expect(screen.getAllByText("Просмотрено 100 %").length).toBeGreaterThan(0));
    const facts = bodiesOf(fetch, FACTS) as { kind: string; stepId: string; data: { positionSec: number } }[];
    expect(facts.map((f) => [f.kind, f.stepId, f.data.positionSec])).toEqual([
      ["position", ID.s2, 12],
      ["position", ID.s2, 120],
    ]);
  });

  it("EARS-52: DurationChange is the media length and Ended the media end", async () => {
    const fetch = stubFetch({
      [FACTS]: () => ({ outcome: "recorded", changed: [], progress: { positionSec: 90, watchedPercent: 100 } }),
    });
    renderStep(kinescopeStep());
    const player = await watch();
    player.emit("Loaded", { currentTime: 0, duration: 90.4 });
    player.emit("DurationChange", { duration: 90.4 });
    player.emit("TimeUpdate", { currentTime: 85, percent: 94 });
    player.emit("Ended");
    await waitFor(() => expect(bodiesOf(fetch, FACTS)).toHaveLength(2));
    const facts = bodiesOf(fetch, FACTS) as { data: { positionSec: number; mediaDurationSec?: number } }[];
    expect(facts.map((f) => f.data)).toEqual([{ positionSec: 85 }, { positionSec: 90, mediaDurationSec: 90 }]);
  });

  it("EARS-52: the IFrame API handshake (`create` resolved) is the delivery proof — a player still on its way to Loaded is not called failed by the watchdog", async () => {
    stubFetch({});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderStep(kinescopeStep());
    await watch();
    act(() => vi.advanceTimersByTime(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS + 1_000));
    expect(screen.queryByTestId("recording-player-unavailable")).toBeNull();
    expect(screen.getByTestId("recording-player-kinescope")).toBeTruthy();
  });

  it("EARS-52: a player whose frame never answers is the stall — the 006 failure state", async () => {
    stubFetch({});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const create = vi.fn(() => new Promise<never>(() => undefined));
    (window as unknown as { Kinescope: unknown }).Kinescope = { IframePlayer: { create } };
    renderStep(kinescopeStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    act(() => vi.advanceTimersByTime(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS + 1));
    expect(screen.getByTestId("recording-player-unavailable")).toBeTruthy();
  });

  it("EARS-52: Error shows the failure state and the retry destroys the player and creates a fresh one", async () => {
    stubFetch({});
    renderStep(kinescopeStep());
    const first = await watch();
    first.emit("Loaded", { currentTime: 0, duration: 120 });
    first.emit("Error", { error: new Error("media") });
    expect(screen.getByTestId("recording-player-unavailable")).toBeTruthy();
    await waitFor(() => expect(first.destroy).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("recording-player-retry"));
    await waitFor(() => expect(players).toHaveLength(2));
    const second = players[1]!;
    expect(
      screen.getByTestId("recording-player-kinescope").querySelector(`[id="${second.elementId}"]`),
    ).toBeTruthy();
    second.emit("Loaded", { currentTime: 0, duration: 120 });
    expect(screen.queryByTestId("recording-player-unavailable")).toBeNull();
  });

  it("EARS-52: the IFrame API that cannot be loaded is the same failure state", async () => {
    stubFetch({});
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
    renderStep(kinescopeStep());
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const script = document.querySelector<HTMLScriptElement>(
      "script[src='https://player.kinescope.io/latest/iframe.player.js']",
    );
    expect(script).toBeTruthy();
    act(() => {
      script!.dispatchEvent(new Event("error"));
    });
    await waitFor(() => expect(screen.getByTestId("recording-player-unavailable")).toBeTruthy());
    script!.remove();
  });
});
