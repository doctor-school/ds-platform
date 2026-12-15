"use client";

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import type { StreamProvider } from "@ds/schemas";
import { Button } from "@ds/design-system/button";
import { resolveEmbed } from "@ds/room/embed";
import {
  parseProviderClock,
  parseProviderMedia,
  parseProviderSignal,
  type ProviderMedia,
  providerClockHandshake,
  providerPauseCommand,
} from "@ds/room/player-signals";
import {
  kinescopeVideoUrl,
  listenToKinescope,
  loadKinescopeFactory,
  type KinescopePlayer,
} from "./kinescope-iframe-api";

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
 * Kinescope, built through its IFrame API (024 EARS-52), proves the same thing
 * by the API's handshake: `create` resolves once the player inside the frame has
 * connected to the page — the frame answered. Its `Loaded` is NOT the proof:
 * under strict DRM it comes only after the manifests, EME and the licence round
 * trip, seconds later than the frame answering. Every player event follows the
 * handshake (the events are bound on the player `create` resolves to), so none
 * is earlier; the frame's own `load` is not bound — the API swaps the frame
 * through `about:blank` on its own reload, so a `load` there proves nothing. The
 * arm's failure inputs are a player `Error` and a rejected `create` (the API's
 * own handshake timeout or a script that cannot load), and its watchdog runs on
 * {@link KINESCOPE_PLAYER_LOAD_TIMEOUT_MS}.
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

/**
 * The Kinescope arm's watchdog: how long a mounted Kinescope player may go
 * without its IFrame API handshake before the boundary calls it failed. Its own
 * budget, not {@link RECORDING_PLAYER_LOAD_TIMEOUT_MS}, because the handshake
 * waits for the provider's player page to boot inside the frame — its page
 * chunks, then the player core — and that alone was measured past 12 s on the
 * stage main slot (#4631: the page chunks of a published video still arriving
 * at 10.4–11.0 s after `create`, the player core taking another 1.7–1.9 s on the
 * healthy runs, the API script 1.5 s before `create`). It is also the whole
 * budget `create` is given (its `timeout`), so the API never outlives the
 * boundary: the first load runs up to {@link KINESCOPE_ATTEMPT_TIMEOUT_MS}, the
 * rest is left for the API's one frame reload.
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
  /**
   * 024 EARS-50 / EARS-52 — the viewer token of a `kinescope` source from the
   * step read, handed to the Kinescope player for its DRM licence requests
   * (`drm.auth.token`). Other providers ignore it.
   */
  drmAuthToken?: string | null;
  /** 024 EARS-16 (#4013) — the host's hold on the mounted player: `pause` it. */
  controlRef?: Ref<RecordingPlayerControl>;
}

export interface RecordingPlayerControl {
  /**
   * Pauses the video through the provider's documented command; false when the
   * provider has none, and then nothing was sent. A player that is still
   * starting is paused at its first second.
   */
  pause: () => boolean;
}

/** How long a provider may still report its clock after a pause was sent to it. */
export const PAUSE_SETTLE_MS = 1_000;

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
  drmAuthToken = null,
  controlRef,
}: RecordingPlayerProps) {
  // `attempt` doubles as the iframe `key`: bumping it unmounts the failed frame
  // and mounts a genuinely fresh one, so a retry re-requests the embed instead of
  // re-showing the same dead document.
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  // Cleared by the provider's own ready / buffering / playing signal from this
  // frame (origin- and window-checked), by `load` for a provider that posts
  // nothing, or by the Kinescope IFrame API handshake — either way the frame
  // answered, so the "nothing ever arrived" watchdog has nothing left to watch.
  const [watching, setWatching] = useState(true);
  const budget =
    provider === "kinescope"
      ? KINESCOPE_PLAYER_LOAD_TIMEOUT_MS
      : RECORDING_PLAYER_LOAD_TIMEOUT_MS;

  useEffect(() => {
    if (!watching || failed) return;
    const timer = setTimeout(() => setFailed(true), budget);
    // Cleared on every state change AND on unmount — no timer outlives the frame
    // it was armed for (the orphan-timer rule).
    return () => clearTimeout(timer);
  }, [watching, failed, attempt, budget]);

  const kinescope = useRef<KinescopePlayer | null>(null);
  // Whether this frame has played, and a pause asked of it before it did: a
  // command sent to a player that is still loading is lost.
  const heard = useRef(false);
  const hold = useRef<"first-second" | number | null>(null);

  const retry = useCallback(() => {
    heard.current = false;
    hold.current = null;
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

  const sendPause = useCallback(() => {
    if (provider === "kinescope") {
      void kinescope.current?.pause().catch(() => undefined);
      return true;
    }
    const command = provider ? providerPauseCommand(provider) : null;
    if (!command) return false;
    frameRef.current?.contentWindow?.postMessage(command.message, command.origin);
    return true;
  }, [provider]);
  useImperativeHandle(
    controlRef,
    () => ({
      pause: () => {
        const sent = sendPause();
        if (sent && !heard.current) hold.current = "first-second";
        return sent;
      },
    }),
    [sendPause],
  );
  const hear = useCallback(
    (sec: number) => {
      if (hold.current === "first-second") {
        if (sec <= (startSec ?? 0)) return;
        sendPause();
        hold.current = Date.now() + PAUSE_SETTLE_MS;
        return;
      }
      if (hold.current !== null) {
        if (Date.now() < hold.current) return;
        hold.current = null;
      }
      heard.current = true;
      clockRef.current?.(sec);
    },
    [sendPause, startSec],
  );
  const hearRef = useRef(hear);
  hearRef.current = hear;

  useEffect(() => {
    if (!provider) return;
    const onMessage = (event: MessageEvent) => {
      const own = frameRef.current?.contentWindow;
      if (!own || event.source !== own) return;
      const signal = parseProviderSignal(provider, event);
      if (signal && signal.kind !== "error") setWatching(false);
      if (!listening) return;
      const sec = parseProviderClock(provider, event);
      if (sec !== null) hearRef.current(sec);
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

  const markAnswered = useCallback(() => setWatching(false), []);
  const markFailed = useCallback(() => setFailed(true), []);
  const shape = `relative -mx-4 ${aspect === "portrait" ? "aspect-9/16" : "aspect-video"} bg-header layout:mx-0 layout:border-2 layout:border-border layout:shadow-lg`;

  // 024 EARS-52 — Kinescope is built through its IFrame API, never from a
  // composed src: the API handshake (`create` resolving) clears the watchdog,
  // `Error` or a rejected `create` (a script that never loads included) is the
  // same failed state, and a retry re-creates the player (the `attempt` key
  // unmounts — and so destroys — the failed one).
  if (provider === "kinescope" && embedRef && !failed) {
    return (
      <div data-testid="recording-player" className={shape}>
        <KinescopeFrame
          key={attempt}
          attempt={attempt}
          videoId={embedRef}
          title={`${title} — ${kindLabel}`}
          drmAuthToken={drmAuthToken}
          autoplay={autoplay}
          startSec={startSec ?? 0}
          onAnswered={markAnswered}
          onFailed={markFailed}
          clockRef={hearRef}
          mediaRef={mediaRef}
          playerRef={kinescope}
        />
      </div>
    );
  }

  // No source at all (the authenticated read answered without one) is decided
  // before `resolveEmbed` is asked anything — the resolver maps a provider to a
  // src and has no opinion about an absent provider.
  const embed =
    provider && embedRef && provider !== "kinescope"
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
    <div data-testid="recording-player" className={shape}>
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

/**
 * One Kinescope player for one attempt: created on mount through the IFrame API
 * factory into a host element of its own (the factory replaces that element
 * with its `<iframe>`, so it is created here, outside React's tree), and
 * destroyed on unmount — a retry or leaving the step. A player the factory
 * resolves after its frame is already gone is destroyed at once. `create`
 * resolving is the handshake that tells the boundary the frame answered. The inputs
 * are read once, at creation: a later re-read (a fresh token) does not restart
 * a playing video.
 */
function KinescopeFrame(props: {
  /** Part of the host id, so a re-created player never meets its predecessor's id. */
  attempt: number;
  videoId: string;
  title: string;
  drmAuthToken: string | null;
  autoplay: boolean;
  startSec: number;
  /** The IFrame API handshake — the player in the frame connected (`create` resolved). */
  onAnswered: () => void;
  onFailed: () => void;
  clockRef: { readonly current: (positionSec: number) => void };
  mediaRef: { readonly current: ((media: ProviderMedia) => void) | undefined };
  /** Holds the connected player while it is mounted, for the host's pause. */
  playerRef: RefObject<KinescopePlayer | null>;
}) {
  const elementId = `kinescope-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-${props.attempt}`;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inputs = useRef(props);
  useEffect(() => {
    const wrapper = hostRef.current;
    if (!wrapper) return;
    const { videoId, title, drmAuthToken, autoplay, startSec, onAnswered, onFailed, clockRef, mediaRef, playerRef } =
      inputs.current;
    const target = document.createElement("div");
    target.id = elementId;
    target.className = "size-full";
    wrapper.appendChild(target);
    let gone = false;
    let player: KinescopePlayer | null = null;
    loadKinescopeFactory()
      .then((factory) =>
        factory.create(elementId, {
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
        }),
      )
      .then((created) => {
        if (gone) {
          void created.destroy();
          return;
        }
        player = created;
        playerRef.current = created;
        onAnswered();
        listenToKinescope(created, {
          onLoaded: () => {
            // EARS-40 — a series branch resumes at its saved second.
            if (startSec > 0) void created.seekTo(Math.floor(startSec));
          },
          onClock: (sec) => clockRef.current(sec),
          onMedia: (media) => mediaRef.current?.(media),
          onError: onFailed,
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
      data-testid="recording-player-kinescope"
      aria-label={props.title}
      className="absolute inset-0 size-full"
    />
  );
}
