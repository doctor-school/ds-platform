"use client";

import type { ProviderMedia } from "../model/room-player-state";

/**
 * 006 EARS-20, 024 EARS-52 (006 §3, ADR-0017 §6) — the Kinescope IFrame API as
 * the one player of lessons and the live room uses it. Kinescope is not embedded from a composed URL: its script
 * (`iframe.player.js`) puts a player factory on `window.Kinescope.IframePlayer`,
 * whose `create(elementId, options)` replaces the element with the player's
 * `<iframe>` and resolves to a control object with typed events
 * (docs.kinescope.com «Create a player», «Controlling the player»).
 *
 * Only what the player abstraction reads is typed here: `create` resolving is
 * the handshake (the player inside the frame connected to the page), then
 * `Ready` and `Loaded` (the media is up — the moment a saved position can be
 * sought), both with `liveState { live, … }`, `Playing`, `Pause`,
 * `TimeUpdate { currentTime, percent }` (the clock),
 * `DurationChange { duration }` (the media length), `Ended`, `Error { error }`.
 * There is no reload method, so a retry destroys the player and creates a new one.
 */

export const KINESCOPE_IFRAME_API_SRC =
  "https://player.kinescope.io/latest/iframe.player.js";

/** The video page a player is created for — the id is the opaque Kinescope video id. */
export const kinescopeVideoUrl = (videoId: string) =>
  `https://kinescope.io/${encodeURIComponent(videoId)}`;

type KinescopeEventName =
  | "Ready"
  | "Loaded"
  | "Playing"
  | "Pause"
  | "TimeUpdate"
  | "DurationChange"
  | "Ended"
  | "Error";

interface KinescopeEvent {
  readonly type: string;
  readonly data?: unknown;
}

export interface KinescopePlayer {
  readonly Events: Record<KinescopeEventName, string>;
  on(type: string, handler: (event: KinescopeEvent) => void): unknown;
  seekTo(time: number): Promise<void>;
  pause(): Promise<void>;
  destroy(): Promise<void>;
}

export interface KinescopeCreateOptions {
  url: string;
  /** The whole `create` budget, ms: past it `create` rejects (the API's default is 30 000). */
  timeout: number;
  /** One load of the frame, ms: past it the API reloads the frame, once (the API's default is 15 000). */
  attemptTimeout: number;
  size: { width: string; height: string };
  behavior: { autoPlay: boolean; playsInline: boolean };
  ui: { language: "ru" };
  playlist: { title: string; drm?: { auth: { token: string } } }[];
}

export interface KinescopePlayerFactory {
  create(
    elementId: string,
    options: KinescopeCreateOptions,
  ): Promise<KinescopePlayer>;
}

type KinescopeWindow = Window & {
  Kinescope?: { IframePlayer?: KinescopePlayerFactory };
  onKinescopeIframeAPIReady?: (factory: KinescopePlayerFactory) => void;
};

let loading: Promise<KinescopePlayerFactory> | null = null;

/**
 * The factory, loading the script once per page. A failed load is forgotten so
 * a retry asks again.
 */
export function loadKinescopeFactory(): Promise<KinescopePlayerFactory> {
  const win = window as KinescopeWindow;
  const ready = win.Kinescope?.IframePlayer;
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;
  loading = new Promise<KinescopePlayerFactory>((resolve, reject) => {
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error("The Kinescope IFrame API did not load"));
    };
    // The script calls `onKinescopeIframeAPIReady` once the factory is up; a
    // handler a page set earlier keeps being called.
    const previous = win.onKinescopeIframeAPIReady;
    win.onKinescopeIframeAPIReady = (factory) => {
      previous?.(factory);
      resolve(factory);
    };
    const script = document.createElement("script");
    script.src = KINESCOPE_IFRAME_API_SRC;
    script.async = true;
    script.addEventListener("load", () => {
      const factory = win.Kinescope?.IframePlayer;
      if (factory) resolve(factory);
    });
    script.addEventListener("error", fail);
    document.head.appendChild(script);
  });
  return loading;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function seconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/** What `Ready` and `Loaded` say about a broadcast: `live` is false for a recording. */
export interface KinescopeLiveState {
  readonly live: boolean;
}

/** The `liveState` of an event, or null when there is none to read. */
function liveState(
  event: KinescopeEvent | undefined,
): KinescopeLiveState | null {
  const live = record(record(event?.data)?.liveState)?.live;
  return typeof live === "boolean" ? { live } : null;
}

/**
 * `masterSource` of `Ready` and `Loaded`: the HLS address of the media. The
 * published types of the API do not name it; seen on a live broadcast (#4987).
 */
function masterSource(event: KinescopeEvent | undefined): string | null {
  const source = record(event?.data)?.masterSource;
  return typeof source === "string" ? source : null;
}

type OnMediaUp = (
  live: KinescopeLiveState | null,
  masterSource: string | null,
) => void;

export interface KinescopeListeners {
  /** `Ready`. Bound only for an owner that asks for it, as `Playing` and `Pause` are. */
  onReady?: OnMediaUp | undefined;
  /** `Loaded` — the media is up (under DRM, after the licence round trip). */
  onLoaded: OnMediaUp;
  /** `Playing`. */
  onPlaying?: (() => void) | undefined;
  /** `Pause`. */
  onPause?: (() => void) | undefined;
  /** `TimeUpdate.currentTime`, in seconds. */
  onClock: (positionSec: number) => void;
  /** `DurationChange.duration` (a positive length) and `Ended`. */
  onMedia: (media: ProviderMedia) => void;
  /** `Error` — a critical player error. */
  onError: () => void;
}

/** Binds the player's events the abstraction reads to its listeners. */
export function listenToKinescope(
  player: KinescopePlayer,
  listeners: KinescopeListeners,
) {
  const E = player.Events;
  const { onReady, onPlaying, onPause } = listeners;
  if (onReady)
    player.on(E.Ready, (event) =>
      onReady(liveState(event), masterSource(event)),
    );
  if (onPlaying) player.on(E.Playing, () => onPlaying());
  if (onPause) player.on(E.Pause, () => onPause());
  player.on(E.Loaded, (event) =>
    listeners.onLoaded(liveState(event), masterSource(event)),
  );
  player.on(E.TimeUpdate, (event) => {
    const sec = seconds(record(event.data)?.currentTime);
    if (sec !== null) listeners.onClock(sec);
  });
  player.on(E.DurationChange, (event) => {
    const sec = seconds(record(event.data)?.duration);
    if (sec !== null && sec > 0)
      listeners.onMedia({ durationSec: sec, ended: false });
  });
  player.on(E.Ended, () =>
    listeners.onMedia({ durationSec: null, ended: true }),
  );
  player.on(E.Error, () => listeners.onError());
}
