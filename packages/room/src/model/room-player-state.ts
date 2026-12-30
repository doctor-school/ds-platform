import { STREAM_PROVIDER_HAS_PARENT_API, type StreamProvider } from "@ds/schemas";

/**
 * 006 EARS-18 — the in-room player-failure state machine (watchdog + provider-event
 * layering + bounded in-room retry). Distinct from the config-absent EARS-2
 * "stream unavailable" state ({@link resolveEmbed}): this governs a stream that is
 * *configured and mounted* but never starts playing (the 2026-07-22 Rutube CDN-edge
 * timeout — an endless spinner in an opaque cross-origin iframe). `iframe.onload`
 * fires even on a provider error page, so it is NEVER a success signal; the only
 * universal detector is a wall-clock watchdog, with provider postMessage events
 * layered on top where a provider exposes a parent-observable API (design §3.1).
 *
 * **Two failure GRADES** keep the state truthful (design §3.1):
 * - **CONFIRMED** — an observed provider error event (youtube `onError`, rutube
 *   `player:error`), OR a watchdog stall AFTER a handshake was established (a real
 *   signal loss). The room covers the embed with a specific truthful status,
 *   auto-retries a bounded number of times, then offers the manual restart.
 * - **SUSPECTED** — a watchdog stall with NO positive signal ever observed on a
 *   provider that COULD have spoken (youtube/rutube/vk when no handshake ever
 *   arrived). The room can NOT prove the stream failed — a healthy video may simply be
 *   unobservable — so it renders a NON-COVERING advisory banner beside the
 *   still-visible, still-interactive embed and does NOT auto-retry (an auto re-create
 *   would interrupt a possibly-healthy stream). Restart is manual only.
 *
 * A STRUCTURALLY SILENT provider (cdnvideo) is graded by neither: it exposes no
 * parent API at all, so a watchdog stall on it is evidence of nothing and an advisory
 * would be a guess shown over a stream that is most likely playing fine. It mounts
 * straight into `unverified` ({@link initialPlayerState}) — nothing covers or
 * annotates the embed, the watchdog never runs, and the room offers no remedy of
 * its own: the provider's in-iframe controls are the only affordance (EARS-18.3).
 */

/**
 * Watchdog threshold (EARS-18.1) — the wall-clock budget from an embed mount to the
 * first observed playing signal. Elapsing with no signal raises a truthful status:
 * SUSPECTED grade when no handshake was ever seen, CONFIRMED grade when it was.
 * Named design constant (design §3.1, default ~20 s); the detection floor that works
 * even for providers that expose nothing to the parent.
 */
export const PLAYER_WATCHDOG_MS = 20_000;

/**
 * Bounded auto-retry budget (EARS-18.3) — a CONFIRMED failure re-creates the embed up
 * to this many times before surfacing the manual «Перезапустить плеер» affordance. A
 * SUSPECTED failure never auto-retries (manual only).
 */
export const PLAYER_MAX_AUTO_RETRIES = 2;

/** Delay between bounded auto-retry attempts (EARS-18.3). */
export const PLAYER_RETRY_DELAY_MS = 4_000;

/**
 * 006 EARS-7 (#1974) — the longest the room holds a player-failure overlay while it
 * re-probes its status (one heartbeat round trip). A closed event stops the stream,
 * so a failure may be the close itself: the end card, never the failure overlay, is
 * what a closed room shows. The hold is bounded at HALF the auto-retry delay: a
 * `retrying` step lasts `PLAYER_RETRY_DELAY_MS` before the embed is re-created, so a
 * slow or hung probe still leaves the truthful «Переподключаемся…» status (EARS-18)
 * visible for the second half of that step — a hold equal to the delay would let
 * the retry swallow the overlay entirely.
 */
export const ROOM_STATUS_PROBE_WAIT_MS = PLAYER_RETRY_DELAY_MS / 2;

/**
 * 006 EARS-7 (#1974) — what an out-of-cadence status probe learned:
 * - `closed` — the answer PROVED the event left `live` (already reported through
 *   `onRoomClosed`);
 * - `not-closed` — a beat was sent and its outcome proves nothing about a close
 *   (accepted, refused otherwise, network/transport failure);
 * - `unknown` — nothing was sent: the tab is hidden (EARS-4 sends no beat while
 *   backgrounded), so the room's status is simply not known yet. The visible
 *   resume beat is the next probe.
 */
export type RoomStatusProbeAnswer = "closed" | "not-closed" | "unknown";

/**
 * The runtime player state (design §3.1 state machine). `loading` covers the mount
 * window before the first playing signal (the provider renders its own spinner);
 * `retrying`/`failed` carry a {@link PlayerGrade} that decides covering-overlay
 * (confirmed) vs non-covering-banner (suspected); `unverified` is the state of a
 * structurally silent provider — nothing is known, nothing is claimed and nothing
 * is rendered over the embed; `playing` clears everything.
 */
export type PlayerStatus =
  | "loading"
  | "playing"
  | "failed"
  | "retrying"
  | "unverified";

/**
 * The failure grade (design §3.1). `confirmed` = an observed provider error or a
 * post-handshake stall (the room may cover the embed + auto-retry); `suspected` = a
 * watchdog stall with no positive signal ever seen (advisory banner, manual only —
 * the room never covers an embed it cannot prove has failed).
 */
export type PlayerGrade = "confirmed" | "suspected";

/**
 * The failure classification that drives the CONFIRMED overlay copy (EARS-18.2).
 * `generic` covers a post-handshake watchdog stall and any provider error without a
 * distinguishing code (rutube `player:error` carries a message only; YouTube 153
 * referer). YouTube alone distinguishes:
 * - `embedding-disabled` — codes 101 / 150 (broadcaster disabled embedding).
 * - `unavailable` — code 100 (video unavailable).
 */
export type PlayerFailureKind = "embedding-disabled" | "unavailable" | "generic";

/**
 * Which providers expose a parent-observable API for the LIVE embed (design §3.1
 * table). `youtube` (IFrame Player API) and `rutube` (postMessage JSON API) do.
 * `vk` does TOO — conditionally: a VK live embed emits parent `postMessage` traffic
 * only when its src carries `js_api=1`, which {@link resolveEmbed} now always builds
 * (#1314; a live probe 2026-08-20 recorded `inited` ~t+4.5 s, `started` on play and a
 * recurring `timeupdate`). `cdnvideo` does NOT and never will: its served bundles emit
 * NO parent-directed message of any kind and render errors inside the iframe only — a
 * structural capability constraint verified by probe. This flag therefore also decides
 * the MOUNT state ({@link initialPlayerState}): an observable provider starts in
 * `loading` under the watchdog, the silent one starts in `unverified` and is never
 * graded at all. The values live beside the provider enum in `@ds/schemas`
 * (`STREAM_PROVIDER_HAS_PARENT_API`) so the compiled api reads the same fact.
 */
export const PROVIDER_HAS_PARENT_API: Record<StreamProvider, boolean> =
  STREAM_PROVIDER_HAS_PARENT_API;

/** The origin each provider's embed posts messages from (postMessage source guard). */
const PROVIDER_ORIGIN: Partial<Record<StreamProvider, string>> = {
  youtube: "https://www.youtube.com",
  rutube: "https://rutube.ru",
  vk: "https://vk.com",
};

/**
 * EARS-18.2 — map a YouTube IFrame Player API `onError` code to the failure copy
 * class: 101/150 → embedding disabled by the broadcaster; 100 → video unavailable;
 * anything else (e.g. 153 referer / 2 invalid param) → generic "not loading".
 */
export function mapYouTubeErrorCode(code: number): PlayerFailureKind {
  if (code === 101 || code === 150) return "embedding-disabled";
  if (code === 100) return "unavailable";
  return "generic";
}

/**
 * A normalized parent-observable provider signal (EARS-18.2). `ready`/`buffering`
 * establish the handshake (a real API is talking) without yet meaning "playing";
 * `playing` clears the watchdog and presents the stream; `error` is a CONFIRMED
 * failure.
 */
export type PlayerSignal =
  | { readonly kind: "playing" }
  | { readonly kind: "ready" }
  | { readonly kind: "buffering" }
  | { readonly kind: "error"; readonly failure: PlayerFailureKind };

/** Coerce a postMessage payload (object, or a JSON string) to an object, or null. */
function asRecord(data: unknown): Record<string, unknown> | null {
  if (typeof data === "string") {
    try {
      const parsed: unknown = JSON.parse(data);
      return typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof data === "object" && data !== null
    ? (data as Record<string, unknown>)
    : null;
}

/**
 * EARS-18.2 — parse a provider postMessage into a normalized {@link PlayerSignal},
 * or `null` when the message is unrelated/untrusted. The message is trusted ONLY
 * when it originates from the provider's own origin (a cross-origin embed's frame),
 * so a page-injected or foreign-origin message can never spoof a playing signal.
 *
 * - **youtube** — the IFrame Player API `onReady` (ready), `infoDelivery`/
 *   `onStateChange` (playerState 1 = playing, 3 = buffering), `onError`
 *   (code → {@link mapYouTubeErrorCode}).
 * - **rutube** — the postMessage JSON API: `player:ready` (ready),
 *   `player:changeState` `state: "playing"`, and `player:error` (generic).
 * - **vk** — the VK Video player JS API (only with `js_api=1` in the src, #1314):
 *   `inited` (ready — the handshake), `started` (playing), and the recurring
 *   `timeupdate` whose top-level `state` is `"playing"` (playing) or `"unstarted"`
 *   (handshake only, not playing). VK exposes NO error event — a stall shows as an
 *   absent/non-advancing `timeupdate` and is graded by the watchdog — so this branch
 *   never synthesizes one.
 * - **cdnvideo** — no parent-observable API → always `null`. It runs no watchdog
 *   either: it mounts in `unverified` and is never graded (design §3.1).
 */
export function parseProviderSignal(
  provider: StreamProvider,
  event: { origin: string; data: unknown },
): PlayerSignal | null {
  if (!PROVIDER_HAS_PARENT_API[provider]) return null;
  const expectedOrigin = PROVIDER_ORIGIN[provider];
  if (expectedOrigin && event.origin !== expectedOrigin) return null;

  const msg = asRecord(event.data);
  if (!msg) return null;

  if (provider === "youtube") {
    const kind = typeof msg.event === "string" ? msg.event : undefined;
    if (kind === "onError") {
      const code = typeof msg.info === "number" ? msg.info : Number(msg.info);
      return { kind: "error", failure: mapYouTubeErrorCode(code) };
    }
    if (kind === "onReady") return { kind: "ready" };
    // playerState arrives either as `info` (onStateChange) or `info.playerState`
    // (infoDelivery); 1 = playing, 3 = buffering.
    const info = msg.info;
    const state =
      typeof info === "number"
        ? info
        : typeof info === "object" && info !== null
          ? (info as Record<string, unknown>).playerState
          : undefined;
    if (state === 1) return { kind: "playing" };
    if (state === 3) return { kind: "buffering" };
    return null;
  }

  if (provider === "rutube") {
    const type = typeof msg.type === "string" ? msg.type : undefined;
    if (type === "player:error") return { kind: "error", failure: "generic" };
    if (type === "player:ready") return { kind: "ready" };
    if (type === "player:changeState") {
      const data = asRecord(msg.data);
      const state = data && typeof data.state === "string" ? data.state : undefined;
      if (state === "playing") return { kind: "playing" };
      if (state === "buffering" || state === "loading") return { kind: "buffering" };
    }
    return null;
  }

  if (provider === "vk") {
    // The event name key: VK's own docs (dev.vk.com «VK Video player JS API») were
    // unreachable from the build environment, and the 2026-08-20 probe recorded the
    // event NAMES (`inited` / `started` / `timeupdate`) without pinning the key, so
    // both documented spellings are accepted. This widens nothing dangerous — the
    // strict https://vk.com origin guard above is what makes a signal trustworthy,
    // and an unknown name still falls through to `null`.
    const name =
      typeof msg.event === "string"
        ? msg.event
        : typeof msg.type === "string"
          ? msg.type
          : undefined;
    if (name === "inited") return { kind: "ready" };
    if (name === "started") return { kind: "playing" };
    if (name === "timeupdate") {
      const state = typeof msg.state === "string" ? msg.state : undefined;
      if (state === "playing") return { kind: "playing" };
      // `unstarted` proves only that the API is talking — the handshake, not play.
      if (state === "unstarted") return { kind: "buffering" };
    }
    // No VK error event exists: never synthesize a CONFIRMED failure for vk.
    return null;
  }

  return null;
}

/**
 * 024 EARS-10 (#4011) — which providers report a playback clock to the parent.
 * The same three that speak at all ({@link PROVIDER_HAS_PARENT_API}); cdnvideo is
 * structurally silent, so a step video played through it has no position source.
 */
export const PROVIDER_HAS_CLOCK: Record<StreamProvider, boolean> = {
  ...PROVIDER_HAS_PARENT_API,
};

/** A finite, non-negative number of seconds, or null. */
function seconds(value: unknown): number | null {
  const n = typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * 024 EARS-10 (#4011) — the provider's own playback position in seconds from a
 * postMessage, or `null` when the message carries none or is untrusted (the same
 * origin guard as {@link parseProviderSignal}).
 *
 * - **youtube** — IFrame Player API `infoDelivery` `info.currentTime` (sent only
 *   after the parent's {@link providerClockHandshake} and with `enablejsapi=1`).
 * - **rutube** — `player:currentTime` `data.time`.
 * - **vk** — the JS API `timeupdate` `time` (only with `js_api=1`, always set).
 * - **cdnvideo** — none.
 */
export function parseProviderClock(
  provider: StreamProvider,
  event: { origin: string; data: unknown },
): number | null {
  if (!PROVIDER_HAS_CLOCK[provider]) return null;
  if (event.origin !== PROVIDER_ORIGIN[provider]) return null;
  const msg = asRecord(event.data);
  if (!msg) return null;
  if (provider === "youtube") {
    if (msg.event !== "infoDelivery") return null;
    const info = asRecord(msg.info);
    return info ? seconds(info.currentTime) : null;
  }
  if (provider === "rutube") {
    if (msg.type !== "player:currentTime") return null;
    const data = asRecord(msg.data);
    return data ? seconds(data.time) : null;
  }
  if (provider === "vk") {
    const name = typeof msg.event === "string" ? msg.event : msg.type;
    return name === "timeupdate" ? seconds(msg.time) : null;
  }
  return null;
}

/**
 * 024 EARS-10 (#4060) — what the provider's own player says about the media:
 * its real length and whether playback has reached the end. Either may be
 * absent from one message; a message that carries neither is `null`.
 */
export interface ProviderMedia {
  /** The media length the player reports, in seconds, or null when this message has none. */
  readonly durationSec: number | null;
  /** The player reached the end of the media. */
  readonly ended: boolean;
}

/** A finite, positive number of seconds, or null (a zero length is not yet known). */
function length(value: unknown): number | null {
  const n = seconds(value);
  return n !== null && n > 0 ? n : null;
}

function media(durationSec: number | null, ended: boolean): ProviderMedia | null {
  return durationSec === null && !ended ? null : { durationSec, ended };
}

/**
 * 024 EARS-10 (#4060) — the media length and «ended» from a provider
 * postMessage, or `null` when the message carries neither or is untrusted (the
 * same origin guard as {@link parseProviderClock}).
 *
 * - **youtube** — IFrame Player API `infoDelivery` `info.duration`, and
 *   `playerState` 0 (ended) in `infoDelivery` `info.playerState` or
 *   `onStateChange` `info`.
 * - **rutube** — `player:durationChange` `data.duration`; `player:playComplete`
 *   (the video and its ads finished). `player:changeState` `stopped` is the
 *   documented end of the video itself, but it is deliberately not read: the
 *   end counts once playback, ads included, is complete (`playComplete`).
 * - **vk** — every JS API event carries the player state, `duration` included;
 *   the `ended` event is the end of playback (only with `js_api=1`, always set).
 * - **cdnvideo** — none.
 */
export function parseProviderMedia(
  provider: StreamProvider,
  event: { origin: string; data: unknown },
): ProviderMedia | null {
  if (!PROVIDER_HAS_CLOCK[provider]) return null;
  if (event.origin !== PROVIDER_ORIGIN[provider]) return null;
  const msg = asRecord(event.data);
  if (!msg) return null;
  if (provider === "youtube") {
    if (msg.event === "onStateChange") return media(null, msg.info === 0);
    if (msg.event !== "infoDelivery") return null;
    const info = asRecord(msg.info);
    return info ? media(length(info.duration), info.playerState === 0) : null;
  }
  if (provider === "rutube") {
    if (msg.type === "player:playComplete") return media(null, true);
    if (msg.type !== "player:durationChange") return null;
    const data = asRecord(msg.data);
    return data ? media(length(data.duration), false) : null;
  }
  if (provider === "vk") {
    const name = typeof msg.event === "string" ? msg.event : msg.type;
    if (typeof name !== "string") return null;
    return media(length(msg.duration), name === "ended");
  }
  return null;
}

/**
 * The message the parent posts into a provider frame so it starts reporting its
 * clock, or `null` when the provider reports unasked (rutube, vk) or never
 * (cdnvideo). YouTube's IFrame API stays silent until it hears `listening`.
 */
export function providerClockHandshake(provider: StreamProvider): string | null {
  return provider === "youtube"
    ? JSON.stringify({ event: "listening", id: 1, channel: "widget" })
    : null;
}

/**
 * 024 EARS-10 (#4013) — the message that pauses a provider's frame and the one
 * origin it may be posted to, or `null` where the provider documents none.
 * Rutube documents `player:pause` (github.com/rutube/RutubePlayerJSAPI).
 * YouTube documents a pause only through its own script, not as a message; VK's
 * command is not confirmed against its documentation; cdnvideo has no API.
 * Kinescope is paused through its IFrame API object, not here.
 */
export function providerPauseCommand(
  provider: StreamProvider,
): { readonly message: string; readonly origin: string } | null {
  const origin = PROVIDER_ORIGIN[provider];
  return provider === "rutube" && origin
    ? { message: JSON.stringify({ type: "player:pause", data: {} }), origin }
    : null;
}

/** The reducer state for the player-failure machine. */
export interface PlayerState {
  readonly status: PlayerStatus;
  readonly grade: PlayerGrade | null;
  readonly failure: PlayerFailureKind | null;
  /** Auto-retry attempts already spent (0…{@link PLAYER_MAX_AUTO_RETRIES}). */
  readonly attempt: number;
  /** Bumped to force a fresh iframe mount (re-create the embed) on each (re)load. */
  readonly embedKey: number;
  /**
   * Whether a positive provider signal (playing / ready / buffering) has EVER been
   * observed for this stream. Monotonic (a real stream never becomes unobservable);
   * decides the grade of a watchdog stall — CONFIRMED if a handshake was seen,
   * SUSPECTED if never (a failed youtube/rutube/vk handshake). Only a
   * parent-observable provider ever reaches a grade at all.
   */
  readonly everReady: boolean;
  /**
   * Whether the mounted provider exposes a parent-observable API at all
   * ({@link PROVIDER_HAS_PARENT_API}). Constant for the life of the embed. `false`
   * (cdnvideo) means the room has NO evidence channel: the watchdog is meaningless
   * there, so it never grades, and every (re)mount rests in `unverified`.
   */
  readonly observable: boolean;
}

/** The mount state of an OBSERVABLE provider — `loading`, under the watchdog. */
export const INITIAL_PLAYER_STATE: PlayerState = {
  status: "loading",
  grade: null,
  failure: null,
  attempt: 0,
  embedKey: 0,
  everReady: false,
  observable: true,
};

/**
 * EARS-18.3 — the mount state for `provider`. An observable provider mounts in
 * `loading` and is graded by the watchdog ({@link INITIAL_PLAYER_STATE}). The
 * structurally silent cdnvideo mounts in `unverified`: the room cannot observe it, so
 * it states nothing about the stream and renders nothing of its own — no banner, no
 * overlay, no watchdog, no room-owned control. An advisory that would appear on
 * EVERY cdnvideo эфир regardless of the stream's health is a guess, not a status,
 * and a permanently visible restart button is the same intrusion in another shape
 * (owner decision 2026-09-06).
 */
export function initialPlayerState(provider: StreamProvider): PlayerState {
  const observable = PROVIDER_HAS_PARENT_API[provider];
  return observable
    ? INITIAL_PLAYER_STATE
    : { ...INITIAL_PLAYER_STATE, status: "unverified", observable: false };
}

/**
 * The player-failure state-machine actions:
 * - `playing` — a provider playing signal (EARS-18.4 recovery / first play).
 * - `handshake` — a provider ready/buffering signal: the API is talking (EARS-18.2).
 * - `watchdog` — the watchdog elapsed with no playing signal (EARS-18.1).
 * - `error` — an observed provider error → always CONFIRMED (EARS-18.2).
 * - `retry` — the bounded auto-retry timer fired (EARS-18.3): re-create the embed.
 * - `restart` — the manual «Перезапустить плеер» affordance of a GRADED failure
 *   state (EARS-18.3); an unverified cdnvideo has no such control, so nothing
 *   dispatches it there.
 */
export type PlayerAction =
  | { type: "playing" }
  | { type: "handshake" }
  | { type: "watchdog" }
  | { type: "error"; failure: PlayerFailureKind }
  | { type: "retry" }
  | { type: "restart" };

/** Enter a CONFIRMED failure: auto-retry while the bounded budget remains, else the
 *  terminal `failed` (manual restart offered). */
function enterConfirmedFailure(
  state: PlayerState,
  failure: PlayerFailureKind,
): PlayerState {
  if (state.attempt < PLAYER_MAX_AUTO_RETRIES) {
    return {
      ...state,
      status: "retrying",
      grade: "confirmed",
      failure,
      attempt: state.attempt + 1,
    };
  }
  return { ...state, status: "failed", grade: "confirmed", failure };
}

/**
 * EARS-18 state machine. A `watchdog` stall grades by `everReady`: SUSPECTED (no
 * handshake ever — advisory banner, no auto-retry) or CONFIRMED (post-handshake
 * stall — covering overlay + bounded auto-retry). An `error` is always CONFIRMED. A
 * duplicate `watchdog`/`error` while already `failed`/`retrying` is ignored so a
 * burst cannot exhaust the budget in one tick. `retry` re-creates the embed (bumps
 * `embedKey`); `restart` resets the budget + re-creates the embed (keeping the
 * monotonic `everReady`); `playing` clears everything (EARS-18.4). A NON-observable
 * state (cdnvideo) is never graded: the watchdog is ignored there and neither
 * `retry` nor `restart` is reachable, because the room renders no control of its
 * own over a stream it cannot see; `playing`/`error` are never dispatched for it
 * either, since the hook subscribes to no provider channel. It therefore stays
 * `unverified` for want of any reachable transition, not by a guard on every
 * action.
 */
export function playerReducer(state: PlayerState, action: PlayerAction): PlayerState {
  switch (action.type) {
    case "playing":
      return { ...state, status: "playing", grade: null, failure: null, everReady: true };
    case "handshake":
      return state.everReady ? state : { ...state, everReady: true };
    case "watchdog": {
      // A structurally silent provider is never graded: a stall it cannot report is
      // evidence of nothing, and an advisory over it would be a guess (EARS-18.3).
      if (!state.observable) return state;
      if (state.status !== "loading") return state;
      if (!state.everReady) {
        // SUSPECTED — unprovable failure: advisory only, never cover the embed,
        // never auto-retry (a re-create would interrupt a possibly-healthy stream).
        return { ...state, status: "failed", grade: "suspected", failure: "generic" };
      }
      return enterConfirmedFailure(state, "generic");
    }
    case "error":
      if (state.status === "failed" || state.status === "retrying") return state;
      return enterConfirmedFailure(state, action.failure);
    case "retry":
      if (state.status !== "retrying") return state;
      return { ...state, status: "loading", embedKey: state.embedKey + 1 };
    case "restart":
      // Reachable only from a graded (observable) failure state — the `unverified`
      // resting state of a silent provider offers no room-owned restart at all.
      if (!state.observable) return state;
      return {
        status: "loading",
        grade: null,
        failure: null,
        attempt: 0,
        embedKey: state.embedKey + 1,
        everReady: state.everReady,
        observable: state.observable,
      };
    default:
      return state;
  }
}
