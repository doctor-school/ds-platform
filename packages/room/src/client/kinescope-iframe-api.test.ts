import { describe, expect, it, vi } from "vitest";

import {
  type KinescopePlayer,
  listenToKinescope,
} from "./kinescope-iframe-api";

type Handler = (event: { type: string; data?: unknown }) => void;

/** A player that remembers what was bound, by the event's wire name. */
function fakePlayer() {
  const bound = new Map<string, Handler>();
  const player = {
    Events: {
      Ready: "ready",
      Loaded: "loaded",
      Playing: "playing",
      Pause: "pause",
      TimeUpdate: "timeupdate",
      DurationChange: "durationchange",
      Ended: "ended",
      Error: "error",
    },
    on: (type: string, handler: Handler) => void bound.set(type, handler),
    seekTo: async () => undefined,
    pause: async () => undefined,
    destroy: async () => undefined,
  } satisfies KinescopePlayer;
  return {
    player,
    bound,
    emit: (type: string, data?: unknown) => bound.get(type)?.({ type, data }),
  };
}

const required = () => ({
  onLoaded: vi.fn(),
  onClock: vi.fn(),
  onMedia: vi.fn(),
  onError: vi.fn(),
});

describe("006 EARS-20 — the events of the shared Kinescope player", () => {
  it("006 EARS-20: Ready, Playing and Pause each reach their own listener", () => {
    const { player, emit } = fakePlayer();
    const listeners = {
      ...required(),
      onReady: vi.fn(),
      onPlaying: vi.fn(),
      onPause: vi.fn(),
    };
    listenToKinescope(player, listeners);

    emit("ready");
    expect(
      [listeners.onReady, listeners.onPlaying, listeners.onPause].map(
        (l) => l.mock.calls.length,
      ),
    ).toEqual([1, 0, 0]);
    emit("playing");
    expect(
      [listeners.onReady, listeners.onPlaying, listeners.onPause].map(
        (l) => l.mock.calls.length,
      ),
    ).toEqual([1, 1, 0]);
    emit("pause", { ended: false, suspended: false });
    expect(
      [listeners.onReady, listeners.onPlaying, listeners.onPause].map(
        (l) => l.mock.calls.length,
      ),
    ).toEqual([1, 1, 1]);
    expect(listeners.onLoaded).not.toHaveBeenCalled();
    expect(listeners.onError).not.toHaveBeenCalled();
  });

  it.each([
    ["a broadcast", { liveState: { live: true, latency: 4 } }, { live: true }],
    ["a recording", { liveState: { live: false } }, { live: false }],
    ["an event with no liveState", { currentTime: 0, duration: 120 }, null],
    [
      "a liveState with no boolean `live`",
      { liveState: { live: "true" } },
      null,
    ],
    ["an event with no data", undefined, null],
  ])(
    "006 EARS-20: Ready and Loaded hand over the liveState of %s",
    (_name, data, expected) => {
      const { player, emit } = fakePlayer();
      const listeners = { ...required(), onReady: vi.fn() };
      listenToKinescope(player, listeners);
      emit("ready", data);
      emit("loaded", data);
      expect(listeners.onReady.mock.calls).toEqual([[expected, null]]);
      expect(listeners.onLoaded.mock.calls).toEqual([[expected, null]]);
    },
  );

  it("006 EARS-24: Ready and Loaded hand over the HLS address of the media, and nothing that is not one", () => {
    const { player, emit } = fakePlayer();
    const listeners = { ...required(), onReady: vi.fn() };
    listenToKinescope(player, listeners);
    const masterSource = "https://cdn.example/master.m3u8";
    emit("ready", { masterSource });
    emit("loaded", { masterSource: { hls: masterSource } });
    expect(listeners.onReady).toHaveBeenCalledWith(null, masterSource);
    expect(listeners.onLoaded).toHaveBeenCalledWith(null, null);
  });

  it("006 EARS-20: an owner that does not ask for Ready, Playing and Pause (a lesson) has nothing bound to them", () => {
    const { player, bound } = fakePlayer();
    listenToKinescope(player, required());
    expect([...bound.keys()].sort()).toEqual([
      "durationchange",
      "ended",
      "error",
      "loaded",
      "timeupdate",
    ]);
  });
});
