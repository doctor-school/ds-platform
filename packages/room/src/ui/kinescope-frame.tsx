"use client";

import { useEffect, useId, useRef, type RefObject } from "react";

import {
  kinescopeVideoUrl,
  type KinescopeLiveState,
  type KinescopePlayer,
  listenToKinescope,
  loadKinescopeFactory,
} from "../client/kinescope-iframe-api";
import type { ProviderMedia } from "../model/room-player-state";

export type { KinescopeLiveState, KinescopePlayer };

/**
 * 006 EARS-20 — the one Kinescope player of the platform (`@ds/room/kinescope-player`):
 * the recording player of lessons (`@ds/event-page/recording-player`) mounts it,
 * and the live room is its second owner (#5233). It creates the player and reports what
 * the player says; the states on the screen, and what a failure means, stay with
 * the owner.
 */

/**
 * How long a mounted Kinescope player may go without its IFrame API handshake
 * before its owner calls it failed. Its own budget, not the owner's watchdog for
 * the other providers (12 s for a recording), because the handshake
 * waits for the provider's player page to boot inside the frame — its page
 * chunks, then the player core — and that alone was measured past 12 s on the
 * stage main slot (#4631: the page chunks of a published video still arriving
 * at 10.4–11.0 s after `create`, the player core taking another 1.7–1.9 s on the
 * healthy runs, the API script 1.5 s before `create`). It is also the whole
 * budget `create` is given (its `timeout`), so the API never outlives the
 * owner's own wait: the first load runs up to {@link KINESCOPE_ATTEMPT_TIMEOUT_MS},
 * the rest is left for the API's one frame reload.
 */
export const KINESCOPE_PLAYER_LOAD_TIMEOUT_MS = 45_000;

/**
 * How long one load of the Kinescope frame may take before the IFrame API
 * reloads it (`attemptTimeout`). The reload starts the player page over, so it
 * helps only a hung connection; the API's default of 15 s also cut off pages
 * that were still arriving (#4658: handshakes took 1.6–13.8 s on the stage runs
 * that passed, and a page whose files were in at 12.4 s was reloaded at 15 s,
 * needed 12.7 s again and lost its last seconds to the 30 s default `timeout`).
 */
const KINESCOPE_ATTEMPT_TIMEOUT_MS = 30_000;

export interface KinescopeFrameProps {
  /** The owner's own test id of the frame. */
  testId: string;
  /** Part of the host id, so a re-created player never meets its predecessor's id. */
  attempt: number;
  videoId: string;
  title: string;
  drmAuthToken: string | null;
  autoplay: boolean;
  startSec: number;
  /** The IFrame API handshake — the player in the frame connected (`create` resolved). */
  onAnswered: () => void;
  /**
   * Before `onAnswered`: `create` failed (a script that never loads included).
   * After it: `Error` of a player that was up. What each means is the owner's.
   */
  onFailed: () => void;
  /** `Ready` with its `liveState` and the HLS address of the media. */
  onReady?: (
    live: KinescopeLiveState | null,
    masterSource: string | null,
  ) => void;
  /** `Loaded`, with the same. */
  onLoaded?: (
    live: KinescopeLiveState | null,
    masterSource: string | null,
  ) => void;
  /** `Playing`. */
  onPlaying?: () => void;
  /** `Pause`. */
  onPause?: () => void;
  clockRef: { readonly current: (positionSec: number) => void };
  mediaRef: { readonly current: ((media: ProviderMedia) => void) | undefined };
  /** Holds the connected player while it is mounted, for the host's pause. */
  playerRef: RefObject<KinescopePlayer | null>;
}

/**
 * One Kinescope player for one attempt: created on mount through the IFrame API
 * factory into a host element of its own (the factory replaces that element
 * with its `<iframe>`, so it is created here, outside React's tree), and
 * destroyed on unmount — a retry or leaving the step. A player the factory
 * resolves after its frame is already gone is destroyed at once. `create`
 * resolving is the handshake that tells the owner the frame answered. The inputs,
 * callbacks included, are read once, at creation: a later re-read (a fresh token)
 * does not restart a playing video.
 */
export function KinescopeFrame(props: KinescopeFrameProps) {
  const elementId = `kinescope-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-${props.attempt}`;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inputs = useRef(props);
  useEffect(() => {
    const wrapper = hostRef.current;
    if (!wrapper) return;
    const {
      videoId,
      title,
      drmAuthToken,
      autoplay,
      startSec,
      onAnswered,
      onFailed,
      onReady,
      onLoaded,
      onPlaying,
      onPause,
      clockRef,
      mediaRef,
      playerRef,
    } = inputs.current;
    const target = document.createElement("div");
    target.id = elementId;
    target.className = "size-full";
    wrapper.appendChild(target);
    let gone = false;
    let player: KinescopePlayer | null = null;
    loadKinescopeFactory()
      .then((factory) => {
        // Gone while the script was loading: there is nothing to create.
        if (gone) return null;
        return factory.create(elementId, {
          url: kinescopeVideoUrl(videoId),
          timeout: KINESCOPE_PLAYER_LOAD_TIMEOUT_MS,
          attemptTimeout: KINESCOPE_ATTEMPT_TIMEOUT_MS,
          size: { width: "100%", height: "100%" },
          behavior: { autoPlay: autoplay, playsInline: true },
          ui: { language: "ru" },
          playlist: [
            drmAuthToken
              ? { title, drm: { auth: { token: drmAuthToken } } }
              : { title },
          ],
        });
      })
      .then((created) => {
        if (!created) return;
        if (gone) {
          void created.destroy();
          return;
        }
        player = created;
        playerRef.current = created;
        onAnswered();
        // A destroyed player may still have events on their way, and the owner
        // would take them for its successor's.
        const heard =
          <A extends unknown[]>(listener: (...args: A) => void) =>
          (...args: A) => {
            if (!gone) listener(...args);
          };
        listenToKinescope(created, {
          onReady: onReady && heard(onReady),
          onLoaded: heard((live, masterSource) => {
            // 024 EARS-40 — a series branch resumes at its saved second.
            if (startSec > 0) void created.seekTo(Math.floor(startSec));
            onLoaded?.(live, masterSource);
          }),
          onPlaying: onPlaying && heard(onPlaying),
          onPause: onPause && heard(onPause),
          onClock: heard((sec) => clockRef.current(sec)),
          onMedia: heard((media) => mediaRef.current?.(media)),
          onError: heard(onFailed),
        });
      })
      .catch(() => {
        if (!gone) onFailed();
      });
    return () => {
      gone = true;
      if (playerRef.current === player) playerRef.current = null;
      void player?.destroy();
      wrapper.replaceChildren();
    };
  }, [elementId]);
  return (
    <div
      ref={hostRef}
      data-testid={props.testId}
      aria-label={props.title}
      className="absolute inset-0 size-full"
    />
  );
}
