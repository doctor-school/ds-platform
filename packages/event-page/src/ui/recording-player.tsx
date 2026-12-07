"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { StreamProvider } from "@ds/schemas";
import { Button } from "@ds/design-system/button";
import { resolveEmbed } from "@ds/room/embed";
import {
  parseProviderClock,
  parseProviderMedia,
  parseProviderSignal,
  type ProviderMedia,
  providerClockHandshake,
} from "@ds/room/player-signals";

/**
 * 014 EARS-7 — the recording player's FAILURE BOUNDARY: the arm of the player
 * card that guarantees a doctor never sits in front of a dead or forever-spinning
 * frame. Per 014-design §5 the player boundary is a CLIENT branch — the api ships
 * no "the embed is broken" status and none may be invented here — so this
 * component watches the mounted embed from the browser and, the moment the embed
 * is not delivering, replaces it with an explicit RU message plus a retry that
 * actually re-creates the frame.
 *
 * Design §8.1 — the player card holds EXACTLY ONE of: the player, the guest gate,
 * the plaque, or the unavailability message. This component owns the first and
 * the last of that set and swaps between them; it never stacks the message over a
 * still-running frame.
 *
 * Two independent failure inputs, because one alone leaves a real hole:
 *   • the frame's own `error` event — the loud failure (a refused/aborted embed);
 *   • a {@link RECORDING_PLAYER_LOAD_TIMEOUT_MS} watchdog — the QUIET one. A
 *     cross-origin iframe that never resolves fires no event at all, and that is
 *     precisely the endless-spinner state EARS-7 exists to forbid.
 * Two delivery proofs clear the watchdog, whichever comes first, because «nothing
 * ever came back» is then no longer the failure being watched for:
 *   • the provider's own `ready` / `buffering` / `playing` signal posted by THIS
 *     frame from the provider origin (the canonical `parseProviderSignal`) — the
 *     player script is up and talking. It is the one that matters for a provider
 *     that speaks: the frame's `load` waits for every subresource of the provider
 *     document, its ad / analytics scripts included, and one hung third-party
 *     request holds `load` past the watchdog while the player is already
 *     streaming (#4180: RuTube `player:ready` at ~4 s, `load` at 12.5 s);
 *   • the frame's `load` — the only proof a silent provider (cdnvideo, a YouTube
 *     src without its player API) can give.
 * A provider `error` signal is deliberately NOT a failure input here: the
 * provider renders its own message inside the frame, and the boundary's inputs
 * stay the two it was specified with.
 *
 * Reuse (ADR-0013 A1): the embed URL is built by the SAME `@ds/room/embed`
 * resolver the 006 room uses — one canonical provider→src mapping for the
 * platform, keyed on the explicit provider enum, never sniffed from `embedRef`.
 * The 006 `usePlayerFailureState` machine is deliberately NOT reused: it grades a
 * LIVE broadcast (provider postMessage handshakes, a bounded AUTO-retry budget,
 * suspected-vs-confirmed stalls) because a live stream self-heals. A published
 * recording does not self-heal on its own schedule — a viewer who wants it again
 * asks for it — so this boundary is a single honest failed state with a manual
 * retry, not a second copy of the live machine.
 *
 * NOT MOUNTED in this slice, by design and not by omission: mounting a player
 * needs the authenticated source read and the guest login gate, which are #1343
 * (EARS-5). Shipping a mount here would either leak a source to a guest or render
 * a frame with nothing behind it — both banned. #1343 mounts this component.
 */

/**
 * How long a mounted embed may deliver nothing before the boundary calls it
 * failed. Deliberately shorter than the 006 room's 20s live watchdog: a room
 * viewer is waiting for a broadcast that may genuinely still be warming up, while
 * a recording is a file that already exists — 12s of blank frame is already an
 * unexplained failure to the doctor.
 */
export const RECORDING_PLAYER_LOAD_TIMEOUT_MS = 12_000;

export interface RecordingPlayerProps {
  /**
   * The explicit provider enum from the authenticated source read (#1343), or
   * `null` when that read carried no playable source. `null` is not an error
   * state to be handled by the caller: it resolves to the SAME unavailability
   * message the boundary shows for a dead frame, so a signed-in doctor never
   * meets a blank card and the page never has to duplicate this copy.
   */
  provider: StreamProvider | null;
  /** The provider-scoped stream reference — an opaque id, never sniffed. */
  embedRef: string | null;
  /** The event title, for the frame's accessible name. */
  title: string;
  /** «Монтаж» / «Оригинал» — the cut being played, part of the frame's name. */
  kindLabel: string;
  /** «Запись временно недоступна» (`EVENT_PAGE_COPY.playerUnavailable.title`, `../copy/event-page-copy.ts`). */
  unavailableTitle: string;
  /** The unavailability explanation (`EVENT_PAGE_COPY.playerUnavailable.body`). */
  unavailableBody: string;
  /** «Попробовать ещё раз» (`EVENT_PAGE_COPY.playerUnavailable.retry`, `../copy/event-page-copy.ts`). */
  retryLabel: string;
  /**
   * 024 EARS-10 (#4011) — the provider's own playback position, in seconds,
   * each time the mounted frame reports it. Set, the frame is asked for its
   * player API (YouTube `enablejsapi=1` + the `listening` handshake); a
   * provider with no clock (cdnvideo) never calls it.
   */
  onClock?: (positionSec: number) => void;
  /**
   * 024 EARS-10 (#4060) — the media length and «ended» the provider's own
   * player reports, each time a message carries either. Only read alongside
   * `onClock` (the same player API); cdnvideo never calls it.
   */
  onMedia?: (media: ProviderMedia) => void;
  /**
   * 024 EARS-16 (#4011) — the frame is mounted by the viewer's explicit tap
   * (the step's «Смотреть видео»), so the provider starts playing at once
   * (`resolveEmbed` `autoplay`). Opt-in: 014's event page mounts its player
   * without a tap and keeps the provider's own start.
   */
  autoplay?: boolean;
  /**
   * 024 EARS-40 (#4517) — the second the provider starts at (`resolveEmbed`
   * `startSec`): a series branch resumes from its saved position.
   */
  startSec?: number;
  /**
   * 024 EARS-39 (#4517) — the frame shape: `video` (16:9, the default) or
   * `portrait` (9:16, an interactive series part).
   */
  aspect?: "video" | "portrait";
}

export type { ProviderMedia };

export function RecordingPlayer({
  provider,
  embedRef,
  title,
  kindLabel,
  unavailableTitle,
  unavailableBody,
  retryLabel,
  onClock,
  onMedia,
  autoplay = false,
  startSec,
  aspect = "video",
}: RecordingPlayerProps) {
  // `attempt` doubles as the iframe `key`: bumping it unmounts the failed frame
  // and mounts a genuinely fresh one, so a retry re-requests the embed instead of
  // re-showing the same dead document.
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  // Cleared by the provider's own ready / buffering / playing signal from this
  // frame (origin- and window-checked), or by `load` for a provider that posts
  // nothing — either way the frame answered, so the "nothing ever arrived"
  // watchdog has nothing left to watch.
  const [watching, setWatching] = useState(true);

  useEffect(() => {
    if (!watching || failed) return;
    const timer = setTimeout(
      () => setFailed(true),
      RECORDING_PLAYER_LOAD_TIMEOUT_MS,
    );
    // Cleared on every state change AND on unmount — no timer outlives the frame
    // it was armed for (the orphan-timer rule).
    return () => clearTimeout(timer);
  }, [watching, failed, attempt]);

  const retry = useCallback(() => {
    setFailed(false);
    setWatching(true);
    setAttempt((n) => n + 1);
  }, []);

  /**
   * The frame's `load` / `error` are bound as NATIVE listeners through a callback
   * ref rather than as React's `onLoad` / `onError` props. React's synthetic
   * `error` is not delivered for an `<iframe>` (verified in this app's jsdom
   * tier: a dispatched `error` reaches an `onLoad` sibling but never the
   * `onError` prop), and a failure input that silently never fires is the exact
   * hole this boundary exists to close. The listeners are torn down with the
   * element on unmount and on every retry remount, so none outlives its frame.
   */
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const clockRef = useRef(onClock);
  clockRef.current = onClock;
  const mediaRef = useRef(onMedia);
  mediaRef.current = onMedia;
  const listening = onClock !== undefined;

  useEffect(() => {
    if (!provider) return;
    const onMessage = (event: MessageEvent) => {
      const own = frameRef.current?.contentWindow;
      if (!own || event.source !== own) return;
      const signal = parseProviderSignal(provider, event);
      if (signal && signal.kind !== "error") setWatching(false);
      if (!listening) return;
      const sec = parseProviderClock(provider, event);
      if (sec !== null) clockRef.current?.(sec);
      const media = parseProviderMedia(provider, event);
      if (media) mediaRef.current?.(media);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [listening, provider]);

  const bindFrame = useCallback((node: HTMLIFrameElement | null) => {
    frameRef.current = node;
    if (!node) return;
    const onLoad = () => {
      setWatching(false);
      const hello =
        listening && provider ? providerClockHandshake(provider) : null;
      if (hello && node.src) {
        node.contentWindow?.postMessage(hello, new URL(node.src).origin);
      }
    };
    const onError = () => setFailed(true);
    node.addEventListener("load", onLoad);
    node.addEventListener("error", onError);
    return () => {
      node.removeEventListener("load", onLoad);
      node.removeEventListener("error", onError);
    };
  }, [listening, provider]);

  // No source at all (the authenticated read answered without one) is decided
  // before `resolveEmbed` is asked anything — the resolver maps a provider to a
  // src and has no opinion about an absent provider.
  const embed =
    provider && embedRef
      ? resolveEmbed({ provider, embedRef }, { playerApi: listening, autoplay, startSec: startSec ?? 0 })
      : null;

  // A provider whose src cannot be composed is the SAME honest failure, reached
  // before a frame is ever mounted — never a blank card.
  if (failed || !embed || embed.kind === "unavailable" || !embed.src) {
    return (
      <div
        data-testid="recording-player-unavailable"
        className="bg-card text-card-foreground -mx-4 p-5 layout:mx-0 layout:border-2 layout:border-border layout:p-8 layout:shadow-lg"
      >
        <p
          role="status"
          className="text-lg font-bold tracking-tight text-card-foreground layout:text-title-lg"
        >
          {unavailableTitle}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {unavailableBody}
        </p>
        <Button
          type="button"
          size="lg"
          className="mt-5"
          data-testid="recording-player-retry"
          onClick={retry}
        >
          {retryLabel}
        </Button>
      </div>
    );
  }

  return (
    <div
      data-testid="recording-player"
      className={`relative -mx-4 ${aspect === "portrait" ? "aspect-9/16" : "aspect-video"} bg-header layout:mx-0 layout:border-2 layout:border-border layout:shadow-lg`}
    >
      <iframe
        key={attempt}
        data-testid={`recording-player-${embed.kind}`}
        src={embed.src}
        title={`${title} — ${kindLabel}`}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
        className="absolute inset-0 size-full border-0"
        ref={bindFrame}
      />
    </div>
  );
}
