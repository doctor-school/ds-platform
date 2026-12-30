import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KinescopePlayer } from "../client/kinescope-iframe-api";
import { KinescopeFrame, type KinescopeFrameProps } from "./kinescope-frame";

type Handler = (event: { type: string; data?: unknown }) => void;

function installKinescope() {
  const handlers = new Map<string, Handler>();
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
    on: (type: string, handler: Handler) => void handlers.set(type, handler),
    seekTo: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
  };
  const create = vi.fn(async () => player);
  (window as unknown as { Kinescope: unknown }).Kinescope = {
    IframePlayer: { create },
  };
  return {
    player,
    emit: (type: string, data?: unknown) =>
      act(() => handlers.get(type)?.({ type, data })),
  };
}

async function mount(over: Partial<KinescopeFrameProps> = {}) {
  const onAnswered = vi.fn();
  const playerRef =
    createRef<KinescopePlayer | null>() as KinescopeFrameProps["playerRef"];
  const view = render(
    <KinescopeFrame
      testId="owner-player"
      attempt={0}
      videoId="5f3b8c2e-9a41-4d7e-8b20-6c1d2e3f4a5b"
      title="Эфир"
      drmAuthToken="t"
      autoplay
      startSec={0}
      onAnswered={onAnswered}
      onFailed={vi.fn()}
      clockRef={{ current: vi.fn() }}
      mediaRef={{ current: undefined }}
      playerRef={playerRef}
      {...over}
    />,
  );
  await vi.waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
  return { ...view, playerRef };
}

describe("006 EARS-20 — the Kinescope player both owners mount", () => {
  afterEach(() => {
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
  });

  it("006 EARS-20: Ready, Loaded, Playing and Pause reach the owner, with the liveState of the first two", async () => {
    const { emit } = installKinescope();
    const heard: unknown[] = [];
    await mount({
      onReady: (live) => heard.push(["ready", live]),
      onLoaded: (live) => heard.push(["loaded", live]),
      onPlaying: () => heard.push(["playing"]),
      onPause: () => heard.push(["pause"]),
    });
    emit("ready", { liveState: { live: true } });
    emit("loaded", { liveState: { live: true } });
    emit("playing");
    emit("pause", { ended: false });
    expect(heard).toEqual([
      ["ready", { live: true }],
      ["loaded", { live: true }],
      ["playing"],
      ["pause"],
    ]);
  });

  it("006 EARS-20: an owner that asks for none of them (a lesson) still resumes at its second on Loaded", async () => {
    const { player, emit } = installKinescope();
    await mount({ startSec: 160.7 });
    expect(player.seekTo).not.toHaveBeenCalled();
    emit("ready");
    emit("playing");
    emit("pause");
    expect(player.seekTo).not.toHaveBeenCalled();
    emit("loaded", { currentTime: 0, duration: 300 });
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(160);
  });

  it("006 EARS-20: the frame carries the owner's test id, holds the player while mounted and destroys it on unmount", async () => {
    const { player } = installKinescope();
    const { playerRef, unmount } = await mount();
    expect(screen.getByTestId("owner-player")).toHaveAttribute(
      "aria-label",
      "Эфир",
    );
    expect(playerRef.current).toBe(player);
    unmount();
    expect(player.destroy).toHaveBeenCalledTimes(1);
    expect(playerRef.current).toBeNull();
  });

  it("006 EARS-23: a player already taken off the screen says nothing more to its owner", async () => {
    const { emit } = installKinescope();
    const heard = vi.fn();
    const { unmount } = await mount({
      onReady: heard,
      onLoaded: heard,
      onPlaying: heard,
      onPause: heard,
      onFailed: heard,
      clockRef: { current: heard },
      mediaRef: { current: heard },
    });
    unmount();
    emit("ready", { liveState: { live: false } });
    emit("loaded", { liveState: { live: true } });
    emit("playing");
    emit("pause");
    emit("timeupdate", { currentTime: 3 });
    emit("ended");
    emit("error", { error: "ERR-DRM-LICENSE" });
    expect(heard).not.toHaveBeenCalled();
  });
});
