import { describe, expect, it } from "vitest";
import {
  INITIAL_PLAYER_STATE,
  PLAYER_MAX_AUTO_RETRIES,
  PROVIDER_HAS_CLOCK,
  PROVIDER_HAS_PARENT_API,
  initialPlayerState,
  mapYouTubeErrorCode,
  parseProviderClock,
  parseProviderMedia,
  parseProviderSignal,
  playerReducer,
  providerClockHandshake,
  providerPauseCommand,
  type PlayerState,
} from "./room-player-state";

// 006 EARS-18 — the in-room player-failure state machine (watchdog + provider-event
// layering + bounded in-room retry), TWO-GRADE model: CONFIRMED (an observed error,
// or a stall AFTER a handshake — covering overlay + auto-retry) vs SUSPECTED (a
// watchdog stall with NO signal ever — advisory banner, manual only, embed never
// covered/re-created). These lock the PURE logic; the fake-clock timer wiring + the
// visible overlay/banner are covered at the component tier (room-view.test.tsx), and
// the live room is driven by Playwright.
describe("006 EARS-18 player-failure state machine — pure logic", () => {
  // EARS-18.2 — YouTube alone distinguishes embedding-disabled (101/150) from
  // video-unavailable (100); every other code degrades to the generic status.
  it("EARS-18.2: maps YouTube 101/150 to embedding-disabled and 100 to unavailable", () => {
    expect(mapYouTubeErrorCode(101)).toBe("embedding-disabled");
    expect(mapYouTubeErrorCode(150)).toBe("embedding-disabled");
    expect(mapYouTubeErrorCode(100)).toBe("unavailable");
    expect(mapYouTubeErrorCode(153)).toBe("generic");
    expect(mapYouTubeErrorCode(2)).toBe("generic");
  });

  // EARS-18.2 — cdnvideo is the ONLY structurally silent provider (its bundles emit
  // no parent-directed message at all — probe, design §3.1), so no provider signal is
  // ever parsed for it and it is never graded. vk IS parent-observable once the
  // embed src carries `js_api=1` (#1314): its `inited` / `started` / `timeupdate`
  // traffic arrives from https://vk.com.
  it("EARS-18.2: cdnvideo exposes no parent API; vk is parent-observable (js_api=1)", () => {
    expect(PROVIDER_HAS_PARENT_API.youtube).toBe(true);
    expect(PROVIDER_HAS_PARENT_API.rutube).toBe(true);
    expect(PROVIDER_HAS_PARENT_API.vk).toBe(true);
    expect(PROVIDER_HAS_PARENT_API.cdnvideo).toBe(false);
    // No provider-event path is even parsed for the structurally silent provider.
    expect(
      parseProviderSignal("cdnvideo", { origin: "https://playercdn.cdnvideo.ru", data: {} }),
    ).toBeNull();
  });

  // EARS-18.2 — the VK JS API signals (probe 2026-08-20, design §3.1): `inited` is
  // the handshake, `started` and a `timeupdate` with `state: "playing"` are playing
  // signals, a `timeupdate` with `state: "unstarted"` is only the handshake. VK
  // exposes NO error event — a stall shows as an absent/non-advancing timeupdate, so
  // the parser must never synthesize one.
  it("EARS-18.2: parses VK inited, started and timeupdate signals from the VK origin", () => {
    const vk = "https://vk.com";
    expect(parseProviderSignal("vk", { origin: vk, data: { event: "inited" } })).toEqual({
      kind: "ready",
    });
    expect(parseProviderSignal("vk", { origin: vk, data: { type: "inited" } })).toEqual({
      kind: "ready",
    });
    expect(parseProviderSignal("vk", { origin: vk, data: { event: "started" } })).toEqual({
      kind: "playing",
    });
    expect(
      parseProviderSignal("vk", {
        origin: vk,
        data: '{"event":"timeupdate","state":"playing","time":12.5}',
      }),
    ).toEqual({ kind: "playing" });
    expect(
      parseProviderSignal("vk", {
        origin: vk,
        data: { event: "timeupdate", state: "unstarted", time: 0 },
      }),
    ).toEqual({ kind: "buffering" });
    // VK has no error event — nothing is ever mapped to a CONFIRMED error.
    expect(parseProviderSignal("vk", { origin: vk, data: { event: "error" } })).toBeNull();
    // The origin guard stays strict.
    expect(
      parseProviderSignal("vk", {
        origin: "https://evil.example",
        data: { event: "timeupdate", state: "playing" },
      }),
    ).toBeNull();
  });

  // EARS-18.2 — the YouTube IFrame Player API ready / playing / error signals.
  it("EARS-18.2: parses YouTube ready, playing and error signals from the provider origin", () => {
    const yt = "https://www.youtube.com";
    expect(
      parseProviderSignal("youtube", { origin: yt, data: '{"event":"onReady"}' }),
    ).toEqual({ kind: "ready" });
    expect(
      parseProviderSignal("youtube", { origin: yt, data: '{"event":"onStateChange","info":1}' }),
    ).toEqual({ kind: "playing" });
    expect(
      parseProviderSignal("youtube", {
        origin: yt,
        data: '{"event":"infoDelivery","info":{"playerState":1}}',
      }),
    ).toEqual({ kind: "playing" });
    expect(
      parseProviderSignal("youtube", { origin: yt, data: '{"event":"onError","info":101}' }),
    ).toEqual({ kind: "error", failure: "embedding-disabled" });
    expect(
      parseProviderSignal("youtube", { origin: yt, data: '{"event":"onError","info":100}' }),
    ).toEqual({ kind: "error", failure: "unavailable" });
  });

  // EARS-18.2 — the Rutube postMessage JSON API ready / playing / error signals.
  it("EARS-18.2: parses Rutube ready, playing and a generic error from the provider origin", () => {
    const ru = "https://rutube.ru";
    expect(parseProviderSignal("rutube", { origin: ru, data: { type: "player:ready" } })).toEqual({
      kind: "ready",
    });
    expect(
      parseProviderSignal("rutube", {
        origin: ru,
        data: { type: "player:changeState", data: { state: "playing" } },
      }),
    ).toEqual({ kind: "playing" });
    expect(
      parseProviderSignal("rutube", { origin: ru, data: { type: "player:error", data: {} } }),
    ).toEqual({ kind: "error", failure: "generic" });
  });

  // EARS-18.2 — a message from a foreign / spoofed origin is never trusted as a
  // playing signal (the cross-origin embed guard).
  it("EARS-18.2: rejects a provider signal from a foreign origin", () => {
    expect(
      parseProviderSignal("youtube", {
        origin: "https://evil.example",
        data: '{"event":"onStateChange","info":1}',
      }),
    ).toBeNull();
    expect(
      parseProviderSignal("rutube", {
        origin: "https://evil.example",
        data: { type: "player:changeState", data: { state: "playing" } },
      }),
    ).toBeNull();
  });

  // EARS-18.1 — a watchdog stall with NO handshake ever observed is SUSPECTED: the
  // room can't prove failure, so it never auto-retries and never covers the embed.
  it("EARS-18.1: a watchdog stall with no handshake is SUSPECTED (no auto-retry)", () => {
    const next = playerReducer(INITIAL_PLAYER_STATE, { type: "watchdog" });
    expect(next.status).toBe("failed");
    expect(next.grade).toBe("suspected");
    expect(next.attempt).toBe(0); // never auto-retries
    expect(next.embedKey).toBe(0); // embed never re-created
  });

  // EARS-18.2 — a watchdog stall AFTER a handshake was established is CONFIRMED (a
  // real signal loss): it enters the bounded auto-retry.
  it("EARS-18.2: a watchdog stall after a handshake is CONFIRMED (enters auto-retry)", () => {
    const readied = playerReducer(INITIAL_PLAYER_STATE, { type: "handshake" });
    expect(readied.everReady).toBe(true);
    const next = playerReducer(readied, { type: "watchdog" });
    expect(next.status).toBe("retrying");
    expect(next.grade).toBe("confirmed");
    expect(next.attempt).toBe(1);
  });

  // EARS-18.2 — an observed provider ERROR is always CONFIRMED, even with no prior
  // handshake (an explicit error event is authoritative).
  it("EARS-18.2: an observed provider error is CONFIRMED even without a handshake", () => {
    const next = playerReducer(INITIAL_PLAYER_STATE, { type: "error", failure: "unavailable" });
    expect(next.status).toBe("retrying");
    expect(next.grade).toBe("confirmed");
    expect(next.failure).toBe("unavailable");
  });

  // EARS-18.3 — the CONFIRMED retry budget is bounded: after PLAYER_MAX_AUTO_RETRIES
  // the machine surfaces the terminal `failed` state (the manual restart affordance).
  it("EARS-18.3: exhausts the bounded auto-retry budget then surfaces the manual failed state", () => {
    let state: PlayerState = playerReducer(INITIAL_PLAYER_STATE, { type: "handshake" });
    for (let i = 0; i < PLAYER_MAX_AUTO_RETRIES; i += 1) {
      state = playerReducer(state, { type: "watchdog" });
      expect(state.status).toBe("retrying");
      expect(state.grade).toBe("confirmed");
      state = playerReducer(state, { type: "retry" });
      expect(state.status).toBe("loading");
    }
    // Budget spent — the next stall is terminal (manual «Перезапустить плеер»).
    state = playerReducer(state, { type: "watchdog" });
    expect(state.status).toBe("failed");
    expect(state.grade).toBe("confirmed");
    expect(state.attempt).toBe(PLAYER_MAX_AUTO_RETRIES);
  });

  // EARS-18.3 — each retry / restart re-creates the embed (a fresh iframe mount),
  // never a page reload; the embedKey monotonically bumps; restart keeps everReady.
  it("EARS-18.3: retry and restart re-create the embed by bumping the mount key", () => {
    const failed = {
      status: "failed",
      grade: "confirmed",
      failure: "generic",
      attempt: 2,
      embedKey: 5,
      everReady: true,
      observable: true,
    } as PlayerState;
    const restarted = playerReducer(failed, { type: "restart" });
    expect(restarted.status).toBe("loading");
    expect(restarted.attempt).toBe(0);
    expect(restarted.grade).toBeNull();
    expect(restarted.failure).toBeNull();
    expect(restarted.embedKey).toBe(6);
    expect(restarted.everReady).toBe(true); // monotonic — the stream is known real
  });

  // EARS-18.3 — a burst of errors while already failing cannot exhaust the budget in
  // one tick (idempotent fail while failed/retrying).
  it("EARS-18.3: ignores a duplicate failure while already retrying", () => {
    const readied = playerReducer(INITIAL_PLAYER_STATE, { type: "handshake" });
    const retrying = playerReducer(readied, { type: "watchdog" });
    const again = playerReducer(retrying, { type: "error", failure: "unavailable" });
    expect(again).toBe(retrying);
  });

  // EARS-18.4 — a playing signal observed after a failure (suspected OR confirmed)
  // clears the overlay/banner and presents the stream (recovery / provider self-heal).
  it("EARS-18.4: a playing signal after a failure clears the failure and presents the stream", () => {
    const suspected = playerReducer(INITIAL_PLAYER_STATE, { type: "watchdog" });
    expect(suspected.grade).toBe("suspected");
    const recovered = playerReducer(suspected, { type: "playing" });
    expect(recovered.status).toBe("playing");
    expect(recovered.grade).toBeNull();
    expect(recovered.failure).toBeNull();
    expect(recovered.everReady).toBe(true);
  });

  // EARS-18.3 — a provider the room can NEVER observe (cdnvideo) mounts straight
  // into `unverified`: there is no evidence to grade, so the room states nothing
  // about the stream and renders nothing of its own over the embed. No failure
  // grade, nothing observed, the embed untouched.
  it("EARS-18.3: cdnvideo mounts in unverified with no grade and no failure", () => {
    const mounted = initialPlayerState("cdnvideo");
    expect(mounted.status).toBe("unverified");
    expect(mounted.grade).toBeNull();
    expect(mounted.failure).toBeNull();
    expect(mounted.attempt).toBe(0);
    expect(mounted.embedKey).toBe(0);
    expect(mounted.everReady).toBe(false);
  });

  // EARS-18.1 — a parent-observable provider is unaffected: it still mounts in
  // `loading` and is still graded by the watchdog.
  it("EARS-18.1: an observable provider still mounts in loading", () => {
    for (const provider of ["youtube", "rutube", "vk"] as const) {
      expect(initialPlayerState(provider)).toEqual(INITIAL_PLAYER_STATE);
    }
  });

  // EARS-18.1 — the watchdog never grades a structurally silent provider: with no
  // observability there is no stall to detect, so it can never raise an advisory
  // ("Похоже, трансляция не загружается" over a probably-healthy stream).
  it("EARS-18.1: the watchdog is a no-op for a structurally silent provider", () => {
    const mounted = initialPlayerState("cdnvideo");
    expect(playerReducer(mounted, { type: "watchdog" })).toBe(mounted);
    expect(playerReducer(mounted, { type: "watchdog" }).status).toBe("unverified");
  });

  // EARS-18.3 — the room renders no control of its own over a silent provider, so
  // nothing dispatches `restart` there; the reducer holds that invariant too — a
  // cdnvideo state can never be pulled out of `unverified` into a watched `loading`
  // (which would arm the watchdog and raise the advisory the owner rejected).
  it("EARS-18.3: a restart cannot pull cdnvideo out of unverified", () => {
    const mounted = initialPlayerState("cdnvideo");
    const restarted = playerReducer(mounted, { type: "restart" });
    expect(restarted).toBe(mounted);
    expect(restarted.status).toBe("unverified");
    expect(restarted.embedKey).toBe(mounted.embedKey);
  });

  // EARS-18.3 — an observable provider's restart still returns to `loading` with a
  // fresh watchdog and a reset auto-retry budget.
  it("EARS-18.3: the restart returns an observable provider to loading", () => {
    const suspected = playerReducer(INITIAL_PLAYER_STATE, { type: "watchdog" });
    expect(suspected.grade).toBe("suspected");
    const restarted = playerReducer(suspected, { type: "restart" });
    expect(restarted.status).toBe("loading");
    expect(restarted.grade).toBeNull();
    expect(restarted.embedKey).toBe(suspected.embedKey + 1);
  });
});

// 024 EARS-10 / EARS-16 (#4011) — the playback clock a step video reports as its
// position: only from the provider's own origin, only for a provider whose embed
// speaks to the parent; a structurally silent provider (cdnvideo) has no clock.
describe("024 EARS-10 provider playback clock", () => {
  it("EARS-10: reads the YouTube infoDelivery currentTime from the YouTube origin only", () => {
    const data = JSON.stringify({ event: "infoDelivery", info: { currentTime: 42.7 } });
    expect(parseProviderClock("youtube", { origin: "https://www.youtube.com", data })).toBe(42.7);
    expect(parseProviderClock("youtube", { origin: "https://evil.example", data })).toBeNull();
    expect(
      parseProviderClock("youtube", {
        origin: "https://www.youtube.com",
        data: JSON.stringify({ event: "infoDelivery", info: { playerState: 1 } }),
      }),
    ).toBeNull();
  });

  it("EARS-10: reads the Rutube player:currentTime time", () => {
    expect(
      parseProviderClock("rutube", {
        origin: "https://rutube.ru",
        data: JSON.stringify({ type: "player:currentTime", data: { time: 12 } }),
      }),
    ).toBe(12);
    expect(
      parseProviderClock("rutube", {
        origin: "https://rutube.ru",
        data: { type: "player:changeState", data: { state: "playing" } },
      }),
    ).toBeNull();
  });

  it("EARS-10: reads the VK timeupdate time", () => {
    expect(
      parseProviderClock("vk", { origin: "https://vk.com", data: { event: "timeupdate", state: "playing", time: 30.5 } }),
    ).toBe(30.5);
    expect(parseProviderClock("vk", { origin: "https://vk.com", data: { event: "started" } })).toBeNull();
  });

  it("EARS-10: a negative or non-finite time is no clock", () => {
    expect(
      parseProviderClock("rutube", {
        origin: "https://rutube.ru",
        data: { type: "player:currentTime", data: { time: -1 } },
      }),
    ).toBeNull();
    expect(
      parseProviderClock("rutube", {
        origin: "https://rutube.ru",
        data: { type: "player:currentTime", data: { time: "NaN" } },
      }),
    ).toBeNull();
  });

  it("EARS-10: cdnvideo has no clock and no handshake", () => {
    expect(PROVIDER_HAS_CLOCK.cdnvideo).toBe(false);
    expect(parseProviderClock("cdnvideo", { origin: "https://cdnvideo.ru", data: { time: 5 } })).toBeNull();
    expect(providerClockHandshake("cdnvideo")).toBeNull();
  });

  it("EARS-10: YouTube needs the listening handshake to start reporting; the others report unasked", () => {
    expect(JSON.parse(providerClockHandshake("youtube")!)).toMatchObject({ event: "listening" });
    expect(providerClockHandshake("rutube")).toBeNull();
    expect(providerClockHandshake("vk")).toBeNull();
  });

  it("024 EARS-10: only Rutube documents a pause message; it goes to Rutube's origin alone", () => {
    const command = providerPauseCommand("rutube")!;
    expect(JSON.parse(command.message)).toEqual({ type: "player:pause", data: {} });
    expect(command.origin).toBe("https://rutube.ru");
    for (const provider of ["youtube", "vk", "cdnvideo", "kinescope"] as const)
      expect(providerPauseCommand(provider), provider).toBeNull();
  });
});

// 024 EARS-10 (#4060) — the media length and the «ended» state the provider's own
// player reports: completion is reached at the media's real end, not at a
// staff-typed length. Same origin guard as the clock; cdnvideo reports nothing.
describe("024 EARS-10 provider media length and ended", () => {
  it("EARS-10: reads the YouTube infoDelivery duration and playerState 0 (ended), from the YouTube origin only", () => {
    const yt = (data: unknown, origin = "https://www.youtube.com") =>
      parseProviderMedia("youtube", { origin, data });
    expect(yt(JSON.stringify({ event: "infoDelivery", info: { duration: 212.4, currentTime: 3 } }))).toEqual({
      durationSec: 212.4,
      ended: false,
    });
    expect(yt(JSON.stringify({ event: "infoDelivery", info: { playerState: 0 } }))).toEqual({
      durationSec: null,
      ended: true,
    });
    expect(yt(JSON.stringify({ event: "onStateChange", info: 0 }))).toEqual({ durationSec: null, ended: true });
    expect(yt(JSON.stringify({ event: "infoDelivery", info: { playerState: 1 } }))).toBeNull();
    expect(yt(JSON.stringify({ event: "infoDelivery", info: { duration: 0 } }))).toBeNull();
    expect(
      yt(JSON.stringify({ event: "infoDelivery", info: { duration: 212, playerState: 0 } }), "https://evil.example"),
    ).toBeNull();
  });

  it("EARS-10: reads the Rutube player:durationChange duration and player:playComplete (ended)", () => {
    const rt = (data: unknown, origin = "https://rutube.ru") => parseProviderMedia("rutube", { origin, data });
    expect(rt(JSON.stringify({ type: "player:durationChange", data: { duration: 95 } }))).toEqual({
      durationSec: 95,
      ended: false,
    });
    expect(rt({ type: "player:playComplete", data: {} })).toEqual({ durationSec: null, ended: true });
    expect(rt({ type: "player:changeState", data: { state: "paused" } })).toBeNull();
    expect(rt({ type: "player:currentTime", data: { time: 12 } })).toBeNull();
    expect(rt({ type: "player:playComplete" }, "https://evil.example")).toBeNull();
  });

  it("EARS-10: reads the VK event state duration and the ended event", () => {
    const vk = (data: unknown, origin = "https://vk.com") => parseProviderMedia("vk", { origin, data });
    expect(vk({ event: "timeupdate", state: "playing", time: 30.5, duration: 120 })).toEqual({
      durationSec: 120,
      ended: false,
    });
    expect(vk({ event: "ended", time: 120, duration: 120 })).toEqual({ durationSec: 120, ended: true });
    expect(vk({ type: "ended" })).toEqual({ durationSec: null, ended: true });
    expect(vk({ event: "timeupdate", state: "playing", time: 30.5 })).toBeNull();
    expect(vk({ event: "ended", duration: 120 }, "https://evil.example")).toBeNull();
  });

  it("EARS-10: a negative or non-finite duration is no media length", () => {
    expect(parseProviderMedia("rutube", { origin: "https://rutube.ru", data: { type: "player:durationChange", data: { duration: -5 } } })).toBeNull();
    expect(parseProviderMedia("vk", { origin: "https://vk.com", data: { event: "timeupdate", duration: "NaN" } })).toBeNull();
  });

  it("EARS-10: cdnvideo reports no media length and no ended", () => {
    expect(parseProviderMedia("cdnvideo", { origin: "https://cdnvideo.ru", data: { event: "ended", duration: 10 } })).toBeNull();
  });
});
