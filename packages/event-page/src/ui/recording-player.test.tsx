import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  KINESCOPE_PLAYER_LOAD_TIMEOUT_MS,
  PAUSE_SETTLE_MS,
  RecordingPlayer,
  type RecordingPlayerControl,
  RECORDING_PLAYER_LOAD_TIMEOUT_MS,
  type RecordingPlayerProps,
} from "./recording-player";

/**
 * 014 EARS-7 — the player failure boundary. Every assertion here is one form of
 * the same promise: a doctor is never left in front of a frame that silently
 * gives them nothing. jsdom fires no real provider events, which is exactly the
 * point — the events are driven explicitly, and the QUIET failure (no event at
 * all) is driven by the clock.
 */
const COPY = {
  unavailableTitle: "Запись временно недоступна",
  unavailableBody:
    "Плеер не загрузился. Проверьте соединение и попробуйте ещё раз.",
  retryLabel: "Попробовать ещё раз",
};

function renderPlayer(over: Partial<RecordingPlayerProps> = {}) {
  return render(
    <RecordingPlayer
      provider="rutube"
      embedRef="0123456789abcdef0123456789abcdef"
      title="Пластика ахиллова сухожилия"
      kindLabel="Монтаж"
      {...COPY}
      {...over}
    />,
  );
}

const frame = () => screen.queryByTestId("recording-player-rutube");
const message = () => screen.queryByTestId("recording-player-unavailable");

describe("014 EARS-7 — the recording player failure boundary", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("014 EARS-7.8: a healthy embed renders the provider frame and no failure message — the boundary is invisible while the player works", () => {
    renderPlayer();
    const iframe = frame();
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute(
      "src",
      "https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef",
    );
    // The accessible name names the recording, not «iframe».
    expect(iframe).toHaveAttribute(
      "title",
      "Пластика ахиллова сухожилия — Монтаж",
    );
    expect(message()).toBeNull();
  });

  it("014 EARS-7.9: the frame's own error event replaces the player with the explicit RU message — never a dead frame left on screen", () => {
    renderPlayer();
    fireEvent.error(frame()!);

    expect(frame()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
    expect(screen.getByText(COPY.unavailableBody)).toBeVisible();
  });

  it("014 EARS-7.10: an embed that delivers NOTHING fails on the watchdog — the endless spinner is the failure mode with no event of its own", () => {
    renderPlayer();
    expect(message()).toBeNull();

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS));

    expect(frame()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });

  it("014 EARS-7.11: a frame that loads cancels the watchdog — a working player is never torn down by a timer that outlived its reason", () => {
    renderPlayer();
    fireEvent.load(frame()!);

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS * 3));

    expect(frame()).not.toBeNull();
    expect(message()).toBeNull();
  });

  // #4180 — a provider frame's `load` waits for EVERY subresource of the
  // provider document, its ad / analytics scripts included. A RuTube player was
  // seen announcing `player:ready` at ~4 s and streaming segments while one such
  // third-party request hung, holding `load` past the watchdog — the boundary
  // then tore down a player that was playing. The provider's own ready signal
  // from the mounted frame is the delivery proof that does not depend on them.
  const announce = (iframe: HTMLElement, origin: string, source: Window | null) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          data: JSON.stringify({ type: "player:ready", data: {} }),
          source,
        }),
      );
    });

  it("014 EARS-7.15: the provider's own ready signal from the mounted frame cancels the watchdog — a player whose document is still loading third-party scripts is never torn down", () => {
    renderPlayer();
    const iframe = frame() as HTMLIFrameElement;
    announce(iframe, "https://rutube.ru", iframe.contentWindow);

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS * 3));

    expect(frame()).not.toBeNull();
    expect(message()).toBeNull();
  });

  it("014 EARS-7.16: a ready signal from a foreign origin or another window proves nothing — the watchdog still fails the silent frame", () => {
    renderPlayer();
    const iframe = frame() as HTMLIFrameElement;
    announce(iframe, "https://evil.example", iframe.contentWindow);
    announce(iframe, "https://rutube.ru", window);

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS));

    expect(frame()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });

  it("014 EARS-7.12: retry re-creates the frame — a genuinely fresh mount, not the same dead document shown again", () => {
    renderPlayer();
    const firstKey = frame();
    fireEvent.error(firstKey!);

    fireEvent.click(screen.getByTestId("recording-player-retry"));

    const retried = frame();
    expect(retried).not.toBeNull();
    // A new element instance — the embed was re-requested, not un-hidden.
    expect(retried).not.toBe(firstKey);
    expect(message()).toBeNull();
  });

  it("014 EARS-7.13: retry re-arms the watchdog — a second silent failure is caught exactly like the first, so retrying can never lead into a permanent spinner", () => {
    renderPlayer();
    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS));
    fireEvent.click(screen.getByTestId("recording-player-retry"));
    expect(frame()).not.toBeNull();

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS));

    expect(frame()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });

  it("014 EARS-7.14: a source that cannot be composed is the SAME honest failure, reached before any frame is mounted — never a blank card", () => {
    // A malformed vk ref: the resolver composes no src rather than guessing one.
    renderPlayer({ provider: "vk", embedRef: "not-a-vk-triple" });

    expect(screen.queryByTestId("recording-player-vk")).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
    expect(screen.getByTestId("recording-player-retry")).toBeVisible();
  });
});

describe("014 EARS-5 — an authenticated read that carried no source", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("014 EARS-5.6: a signed-in doctor whose source read came back empty gets the same honest unavailability message, never a frame with nothing behind it", () => {
    renderPlayer({ provider: null, embedRef: null });
    expect(frame()).toBeNull();
    expect(message()).not.toBeNull();
    expect(screen.getByTestId("recording-player-retry")).not.toBeNull();
  });
});

// 024 EARS-10 / EARS-16 (#4011) — a step video reports the provider's own clock:
// `onClock` hears only the mounted frame's messages, from the provider's origin.
describe("024 EARS-10 — the recording player reports the provider clock", () => {
  const post = (iframe: HTMLIFrameElement, origin: string, data: unknown) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { origin, data, source: iframe.contentWindow }),
      );
    });

  it("EARS-10: forwards the Rutube player clock of its own frame to onClock", () => {
    const onClock = vi.fn();
    renderPlayer({ onClock });
    const iframe = frame() as HTMLIFrameElement;
    post(iframe, "https://rutube.ru", JSON.stringify({ type: "player:currentTime", data: { time: 17 } }));
    expect(onClock).toHaveBeenCalledWith(17);
  });

  it("EARS-10: ignores a clock from a foreign origin or from another window", () => {
    const onClock = vi.fn();
    renderPlayer({ onClock });
    const iframe = frame() as HTMLIFrameElement;
    post(iframe, "https://evil.example", { type: "player:currentTime", data: { time: 17 } });
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://rutube.ru",
          data: { type: "player:currentTime", data: { time: 18 } },
          source: window,
        }),
      );
    });
    expect(onClock).not.toHaveBeenCalled();
  });

  it("EARS-10: asks YouTube for its player API and sends the listening handshake on load", () => {
    const onClock = vi.fn();
    renderPlayer({ provider: "youtube", embedRef: "dQw4w9WgXcQ", onClock });
    const iframe = screen.getByTestId("recording-player-youtube") as HTMLIFrameElement;
    expect(iframe).toHaveAttribute("src", "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1");
    const postMessage = vi.spyOn(iframe.contentWindow!, "postMessage");
    fireEvent.load(iframe);
    expect(postMessage).toHaveBeenCalledWith(
      expect.stringContaining('"listening"'),
      "https://www.youtube.com",
    );
    post(iframe, "https://www.youtube.com", JSON.stringify({ event: "infoDelivery", info: { currentTime: 9.5 } }));
    expect(onClock).toHaveBeenCalledWith(9.5);
  });

  it("024 EARS-16: a player mounted by the doctor's explicit tap (`autoplay`) asks the provider to start playing", () => {
    renderPlayer({ provider: "youtube", embedRef: "dQw4w9WgXcQ", onClock: vi.fn(), autoplay: true });
    expect(screen.getByTestId("recording-player-youtube")).toHaveAttribute(
      "src",
      "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&autoplay=1",
    );
  });

  it("024 EARS-40/39: a series part starts at its saved position and plays in the 9:16 frame", () => {
    renderPlayer({ provider: "youtube", embedRef: "dQw4w9WgXcQ", onClock: vi.fn(), autoplay: true, startSec: 160, aspect: "portrait" });
    expect(screen.getByTestId("recording-player-youtube")).toHaveAttribute(
      "src",
      "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&autoplay=1&start=160",
    );
    expect(screen.getByTestId("recording-player").className).toContain("aspect-9/16");
    expect(screen.getByTestId("recording-player").className).not.toContain("aspect-video");
  });

  it("EARS-10: without onClock the YouTube src stays as the 014 recording plays it", () => {
    renderPlayer({ provider: "youtube", embedRef: "dQw4w9WgXcQ" });
    expect(screen.getByTestId("recording-player-youtube")).toHaveAttribute(
      "src",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
  });
});

// #4631 — the Kinescope arm of the failure boundary. Under strict DRM `Loaded`
// arrives only after the page chunks, the player core, the manifests, EME and the
// licence round trip (a healthy start measured 11.5 s), so the boundary watches
// for the frame ANSWERING — the IFrame API handshake, `create` resolving — and a
// slow first handshake (the player page's own chunks still loading at 11 s) gets
// the arm's own measured budget.
describe("014 EARS-7 / 024 EARS-52 — the Kinescope arm of the failure boundary", () => {
  type Deferred = { resolve: (player: unknown) => void; reject: (error: Error) => void };
  let pending: Deferred[] = [];
  let emitters: Map<string, () => void>[] = [];

  function installKinescope() {
    pending = [];
    emitters = [];
    const create = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );
    (window as unknown as { Kinescope: unknown }).Kinescope = { IframePlayer: { create } };
    return create;
  }

  function answer(index = 0) {
    const handlers = new Map<string, () => void>();
    emitters[index] = handlers;
    return act(async () => {
      pending[index]!.resolve({
        Events: { Loaded: "loaded", TimeUpdate: "t", DurationChange: "d", Ended: "e", Error: "x" },
        on: (type: string, handler: () => void) => void handlers.set(type, handler),
        seekTo: vi.fn(async () => undefined),
        destroy: vi.fn(async () => undefined),
      });
    });
  }

  const renderKinescope = () =>
    renderPlayer({ provider: "kinescope", embedRef: "5f3b8c2e-9a41-4d7e-8b20-6c1d2e3f4a5b", drmAuthToken: "t" });
  const kinescope = () => screen.queryByTestId("recording-player-kinescope");

  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
  });

  it("014 EARS-7.17: a Kinescope frame that answered (`create` resolved) is never torn down while its DRM start is still on the way to `Loaded`", async () => {
    const create = installKinescope();
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    await answer();

    act(() => void vi.advanceTimersByTime(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS * 2));

    expect(kinescope()).not.toBeNull();
    expect(message()).toBeNull();
    // `Loaded` long after every budget still finds the player in place.
    act(() => emitters[0]!.get("loaded")!());
    expect(message()).toBeNull();
  });

  it("014 EARS-7.18: a slow first handshake past the shared 12 s budget is not called failed — the Kinescope arm waits its own measured budget", async () => {
    const create = installKinescope();
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    act(() => void vi.advanceTimersByTime(RECORDING_PLAYER_LOAD_TIMEOUT_MS + 2_000));
    expect(kinescope()).not.toBeNull();
    expect(message()).toBeNull();

    await answer();
    act(() => void vi.advanceTimersByTime(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS));
    expect(kinescope()).not.toBeNull();
    expect(message()).toBeNull();
  });

  it("014 EARS-7.19: a Kinescope frame that never answers still fails on the watchdog — at the arm's own budget", async () => {
    const create = installKinescope();
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    act(() => void vi.advanceTimersByTime(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS));

    expect(kinescope()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });

  it("014 EARS-7.20: a Kinescope `Error` after the handshake and a rejected `create` stay failure inputs", async () => {
    const create = installKinescope();
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    await answer();
    act(() => emitters[0]!.get("x")!());
    expect(kinescope()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();

    fireEvent.click(screen.getByTestId("recording-player-retry"));
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    await act(async () => pending[1]!.reject(new Error("Player create timeout")));
    expect(kinescope()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });

  // #4658 — `create` as the IFrame API runs it: an attempt ends after
  // `attemptTimeout` (15 s by default), the frame is then reloaded ONCE and
  // starts over, and `create` rejects when `timeout` (30 s by default) is spent.
  function installSlowKinescope(loadMs: number) {
    const create = vi.fn(
      (_id: string, { attemptTimeout = 15_000, timeout = 30_000 }: { attemptTimeout?: number; timeout?: number }) =>
        new Promise((resolve, reject) => {
          const player = {
            Events: { Loaded: "loaded", TimeUpdate: "t", DurationChange: "d", Ended: "e", Error: "x" },
            on: vi.fn(),
            seekTo: vi.fn(async () => undefined),
            destroy: vi.fn(async () => undefined),
          };
          const attempt = (startedAt: number, left: number) => {
            const limit = Math.min(attemptTimeout, timeout - startedAt);
            if (left === 0 || limit <= 0) return reject(new Error("Embed HTTP status 200."));
            if (loadMs <= limit) setTimeout(() => resolve(player), loadMs);
            else setTimeout(() => attempt(startedAt + limit, left - 1), limit);
          };
          attempt(0, 2);
        }),
    );
    (window as unknown as { Kinescope: unknown }).Kinescope = { IframePlayer: { create } };
    return create;
  }

  it("014 EARS-7.21: a Kinescope player page that needs 20 s to load gets the video — its load is not restarted halfway", async () => {
    const create = installSlowKinescope(20_000);
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    await act(() => vi.advanceTimersByTimeAsync(21_000));
    // Answered: no budget is left running.
    await act(() => vi.advanceTimersByTimeAsync(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS * 2));

    expect(kinescope()).not.toBeNull();
    expect(message()).toBeNull();
  });

  it("014 EARS-7.22: a Kinescope player page that never loads ends in the message within the arm's budget, after one frame reload", async () => {
    const create = installSlowKinescope(Number.POSITIVE_INFINITY);
    renderKinescope();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const { attemptTimeout, timeout } = create.mock.calls[0]![1];
    expect(attemptTimeout!).toBeLessThan(timeout!);
    expect(timeout!).toBe(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS);

    await act(() => vi.advanceTimersByTimeAsync(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS));

    expect(kinescope()).toBeNull();
    expect(screen.getByText(COPY.unavailableTitle)).toBeVisible();
  });
});

describe("024 EARS-16 (#4013) — the host pauses the mounted player", () => {
  const mountRutube = (onClock = vi.fn()) => {
    const controlRef = createRef<RecordingPlayerControl>();
    renderPlayer({ onClock, controlRef });
    const own = (frame() as HTMLIFrameElement).contentWindow!;
    const sent = vi.spyOn(own, "postMessage").mockImplementation(() => undefined);
    const clock = (time: number) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "https://rutube.ru",
            data: JSON.stringify({ type: "player:currentTime", data: { time } }),
            source: own,
          }),
        );
      });
    return { controlRef, sent, clock, onClock };
  };
  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
  });

  it("024 EARS-16: a playing Rutube video gets its documented pause, posted to Rutube's origin only", () => {
    const { controlRef, sent, clock } = mountRutube();
    clock(3);
    expect(controlRef.current!.pause()).toBe(true);
    expect(sent.mock.calls).toEqual([
      [JSON.stringify({ type: "player:pause", data: {} }), "https://rutube.ru"],
    ]);
  });

  it("024 EARS-16: a video still loading is paused at its first second, and its own start later is heard", () => {
    vi.useFakeTimers();
    const { controlRef, sent, clock, onClock } = mountRutube();
    controlRef.current!.pause();
    sent.mockClear();
    clock(0);
    expect(sent).not.toHaveBeenCalled();
    clock(0.3);
    expect(sent).toHaveBeenCalledTimes(1);
    clock(0.5);
    expect(onClock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PAUSE_SETTLE_MS);
    clock(0.8);
    expect(onClock).toHaveBeenCalledWith(0.8);
  });

  it("024 EARS-16: a Kinescope video is paused through its IFrame API", async () => {
    const pause = vi.fn(async () => undefined);
    const on = vi.fn();
    (window as unknown as { Kinescope: unknown }).Kinescope = {
      IframePlayer: {
        create: async () => ({
          Events: { Loaded: "loaded", TimeUpdate: "t", DurationChange: "d", Ended: "e", Error: "x" },
          on,
          pause,
          destroy: async () => undefined,
        }),
      },
    };
    const controlRef = createRef<RecordingPlayerControl>();
    renderPlayer({ provider: "kinescope", embedRef: "5f3b8c2e-9a41-4d7e-8b20-6c1d2e3f4a5b", onClock: vi.fn(), controlRef });
    await vi.waitFor(() => expect(on).toHaveBeenCalled());
    expect(controlRef.current!.pause()).toBe(true);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("024 EARS-16: a provider with no documented pause message is sent nothing and says so", () => {
    const controlRef = createRef<RecordingPlayerControl>();
    renderPlayer({ provider: "youtube", embedRef: "dQw4w9WgXcQ", onClock: vi.fn(), controlRef });
    const own = (screen.getByTestId("recording-player-youtube") as HTMLIFrameElement).contentWindow!;
    const sent = vi.spyOn(own, "postMessage");
    expect(controlRef.current!.pause()).toBe(false);
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("024 EARS-52 — the Kinescope branch resumes where a series branch stopped", () => {
  afterEach(() => {
    delete (window as unknown as { Kinescope?: unknown }).Kinescope;
  });

  it("EARS-52: a `startSec` is sought once the player says Loaded (EARS-40), never before", async () => {
    let loaded: (() => void) | undefined;
    const seekTo = vi.fn(async () => undefined);
    const create = vi.fn(async () => ({
      Events: { Loaded: "loaded", TimeUpdate: "t", DurationChange: "d", Ended: "e", Error: "x" },
      on: (type: string, handler: () => void) => {
        if (type === "loaded") loaded = handler;
      },
      seekTo,
      destroy: vi.fn(async () => undefined),
    }));
    (window as unknown as { Kinescope: unknown }).Kinescope = { IframePlayer: { create } };
    renderPlayer({ provider: "kinescope", embedRef: "5f3b8c2e-9a41-4d7e-8b20-6c1d2e3f4a5b", startSec: 160.7, onClock: () => {} });
    await vi.waitFor(() => expect(loaded).toBeDefined());
    expect(seekTo).not.toHaveBeenCalled();
    act(() => loaded!());
    expect(seekTo).toHaveBeenCalledWith(160);
  });
});
