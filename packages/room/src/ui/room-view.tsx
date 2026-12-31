"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Badge } from "@ds/design-system/badge";
import { Link as DsLink } from "@ds/design-system/link";
import { WebinarRoomLayout } from "@ds/design-system/webinar-room";
import type { RoomConfig, RoomStream } from "@ds/schemas";
import { resolveEmbed } from "../model/room-player";
import { useKinescopePlayer } from "../client/use-kinescope-player";
import { usePlayerFailureState } from "../client/use-player-failure-state";
import { useRoomStatusHold } from "../client/use-room-status-hold";
import type {
  RoomStreamState,
  StreamForNewPlayer,
} from "../client/use-room-stream";
import type { RoomStatusProbeAnswer } from "../model/room-player-state";
import { roomPollSlot, type RoomPollTexts } from "../model/room-poll";
import type { BrowserRoomApi } from "../client/room-api";
import type { RoomCopy, RoomCopyStrings } from "../copy/room-copy";
import type { RoomContext, RoomLinkComponent } from "../types";
import {
  KINESCOPE_PLAYER_LOAD_TIMEOUT_MS,
  KinescopeFrame,
  type KinescopePlayer,
} from "./kinescope-frame";
import { RoomChat, type RoomChatCopy } from "./room-chat";
import { PlainAnchor } from "./room-header-bar";
import { RoomPoll, RoomPollLateLine } from "./room-poll";
import { useRoomPoll } from "./room-poll-provider";
import { usePresenceCount } from "./room-presence";

/**
 * 006 EARS-2 / EARS-3 / EARS-9 / EARS-11 — the room composition for a gated
 * caller, reworked to the Twitch-model canvases (#1123). The server component
 * ({@link RoomPage}) has already consumed the EARS-1 grant; this client view
 * renders the viewport-bounded shell via {@link WebinarRoomLayout}: a maximized
 * player region (the embed iframe pinned `inset-0`, EARS-2 / EARS-9 — no custom
 * player chrome), a one-line context strip, and the collapsible chat column —
 * {@link RoomChat} reads + posts over Centrifugo (EARS-3) when the grant carried a
 * chat credential, else a truthful "chat unavailable" state.
 *
 * The desktop chat column collapses to a rail; collapse state + the unread counter
 * (messages missed while folded) live HERE (the composition parent) so the DS
 * layout stays a pure presentation shell and {@link RoomChat} — which owns the live
 * connection — is never unmounted by the fold. The live presence count feeds the
 * chat-column header from {@link usePresenceCount} (the same aggregate the room
 * header reads) via a plain prop — the DS package imports no portal context.
 *
 * All copy is INJECTED by the host (EARS-10) — no hardcoded user-facing string and
 * no catalogue read.
 *
 * D19 — the view's copy slice is PACKAGE-INTERNAL ({@link RoomViewCopy}); the ONE
 * exported contract a host implements is `RoomCopy` in `../copy/room-copy`, and the
 * view simply consumes the subset it paints (the `chatUnread` tally among them, an
 * ICU callback because its argument is live client state).
 */
export type RoomViewCopy = Pick<
  RoomCopyStrings,
  | "liveBadge"
  | "onAir"
  | "notStarted"
  | "chatTab"
  | "infoTab"
  | "chatCollapse"
  | "chatExpand"
  | "chatUnavailable"
  | "unavailableTitle"
  | "unavailableBody"
  | "playerTitle"
  | "playerRefresh"
  // 006 EARS-18 — the in-room player-FAILURE overlay copy (a mounted embed that
  // never starts playing), distinct from the config-absent `unavailable*` state.
  | "playerFailedTitle"
  | "playerFailedBody"
  | "playerEmbeddingDisabled"
  | "playerUnavailable"
  | "playerRetrying"
  // 006 EARS-18 — the SUSPECTED-grade non-covering advisory copy (watchdog stall
  // with no observable signal — a possibly-healthy but unobservable stream).
  | "playerSuspectedBody"
  | "playerRestart"
  | "programNow"
  // 006 EARS-23 — the room waits for the studio's signal.
  | "waitingBeforeTitle"
  | "waitingSignalTitle"
  | "waitingSignalBody"
  // 006 EARS-7 — the ENDED phase: the end card that REPLACES the player region and
  // the eyebrow/pill wording that replaces «Идёт эфир».
  | "endedTitle"
  | "endedBody"
  | "endedBodyLink"
  | "endedBadge"
> &
  Pick<RoomCopy, "programBefore" | "waitingBeforeBody"> &
  RoomPollTexts &
  RoomChatCopy & {
    /** «N новых сообщений» — the collapsed-chat unread tally (EARS-3). */
    chatUnread: (count: number) => string;
  };

/** The player region's own copy slice — the failure/unavailable overlays. */
type PlayerCopy = Pick<
  RoomViewCopy,
  | "liveBadge"
  | "unavailableTitle"
  | "unavailableBody"
  | "playerTitle"
  | "playerRefresh"
  | "playerFailedTitle"
  | "playerFailedBody"
  | "playerEmbeddingDisabled"
  | "playerUnavailable"
  | "playerRetrying"
  | "playerSuspectedBody"
  | "playerRestart"
  | "waitingBeforeTitle"
  | "waitingBeforeBody"
  | "waitingSignalTitle"
  | "waitingSignalBody"
  | "endedTitle"
  | "endedBody"
  | "endedBodyLink"
>;

/** The fixed-white outline restart control — the same «Перезапустить плеер» affordance
 *  in both the CONFIRMED overlay and the SUSPECTED banner (EARS-18.3). primitives-first-ok:
 *  every themed DS Button variant flips with the theme and renders wrong on the
 *  PERMANENTLY-dark player region (matches the EARS-2 refresh button). */
function RestartButton({
  label,
  onRestart,
  className = "",
}: {
  label: string;
  onRestart: () => void;
  className?: string;
}) {
  return (
    // primitives-first-ok: fixed-white outline control on the PERMANENTLY-dark player
    // letterbox — every themed DS Button variant flips with the theme and renders wrong
    // on the always-dark region (matches the EARS-2 refresh button).
    <button
      type="button"
      data-testid="room-player-restart"
      onClick={onRestart}
      className={`border-2 border-white/50 font-extrabold text-white cursor-pointer hover:border-white focus-visible:outline-none focus-visible:shadow-focus ${className}`}
    >
      {label}
    </button>
  );
}

/**
 * 006 EARS-18 CONFIRMED grade — the truthful, COVERING in-frame failure overlay for a
 * proven failure (an observed provider error, or a watchdog stall AFTER the provider
 * handshake was established — real signal loss). It covers the embed with specific
 * truthful copy; a bounded auto-retry runs, then the manual «Перезапустить плеер»
 * re-creates the embed. NEVER a silent black frame, a full page reload, or an
 * off-platform link. Rides over the still-live iframe so a provider self-heal's
 * playing event still clears it (EARS-18.4).
 */
function PlayerFailureOverlay({
  status,
  failure,
  copy,
  onRestart,
}: {
  status: "failed" | "retrying";
  failure: "embedding-disabled" | "unavailable" | "generic" | null;
  copy: PlayerCopy;
  onRestart: () => void;
}) {
  const title =
    failure === "embedding-disabled"
      ? copy.playerEmbeddingDisabled
      : failure === "unavailable"
        ? copy.playerUnavailable
        : copy.playerFailedTitle;
  return (
    <div
      data-testid="room-player-failure"
      className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-black/80 px-6 text-center"
    >
      <p className="text-lg font-extrabold text-white">{title}</p>
      <p className="max-w-sm text-sm leading-relaxed text-white/60">
        {status === "retrying" ? copy.playerRetrying : copy.playerFailedBody}
      </p>
      {status === "failed" && (
        <RestartButton label={copy.playerRestart} onRestart={onRestart} className="mt-2.5 px-5 py-3 text-sm" />
      )}
    </div>
  );
}

/**
 * 006 EARS-18 SUSPECTED grade — the NON-COVERING advisory banner for an UNPROVABLE
 * failure: the watchdog elapsed with no positive signal ever observed — a
 * youtube/rutube/vk embed whose handshake never arrived. (A structurally silent
 * provider never reaches this component: it rests in `unverified`.) The room can NOT
 * prove the stream failed — a healthy video may simply be unobservable — so the embed
 * stays FULLY VISIBLE and interactive (the banner container is `pointer-events-none`;
 * only the restart button captures clicks) and there is NO auto-retry (an auto
 * re-create would interrupt a possibly-healthy stream). Soft truthful copy + the same
 * manual «Перезапустить плеер». A later playing signal clears it (EARS-18.4).
 */
function PlayerSuspectedBanner({ copy, onRestart }: { copy: PlayerCopy; onRestart: () => void }) {
  return (
    <div
      data-testid="room-player-suspected"
      className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 bg-black/70 px-5 py-3 text-center"
    >
      <p className="text-sm leading-snug text-white/80">{copy.playerSuspectedBody}</p>
      <RestartButton
        label={copy.playerRestart}
        onRestart={onRestart}
        className="pointer-events-auto px-4 py-2 text-2xs uppercase tracking-micro"
      />
    </div>
  );
}

/** Post the YouTube IFrame Player API `listening` handshake so the embed streams
 *  its state/error events to the parent (EARS-18.2). Best-effort — a script-less,
 *  RU-safe path; failure degrades to the watchdog floor, never breaks the room. */
function postYouTubeListening(iframe: HTMLIFrameElement) {
  iframe.contentWindow?.postMessage(
    JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
    "https://www.youtube.com",
  );
}

/**
 * 006 EARS-7 (#3468) — the end card's body sentence with its «Мои события» words
 * as a link to the host's «Мои события» page. The sentence is rendered WHOLE (no
 * new text): `linkWords` is one occurrence inside `body` (pinned by the RU copy
 * suite) and only that span becomes the link. The DS `Link` owns the hover +
 * focus states via `asChild` over the host's link component; the inline variant
 * keeps a resting underline, and `tone="on-primary"` — the DS invariant light-ink
 * tone (white at rest, the AA-safe light press step, identical in every theme) —
 * keeps it legible on the permanently-dark player plate in every state, where
 * the default tone's dark-blue press tint would vanish.
 */
function EndedBody({
  body,
  linkWords,
  href,
  linkComponent,
}: {
  body: string;
  linkWords: string;
  href: string;
  linkComponent?: RoomLinkComponent | undefined;
}) {
  const LinkImpl = linkComponent ?? PlainAnchor;
  const at = body.indexOf(linkWords);
  const link = (
    <DsLink asChild variant="inline" tone="on-primary">
      <LinkImpl href={href}>{linkWords}</LinkImpl>
    </DsLink>
  );
  // Unreachable while the copy suite holds; the sentence stays truthful whole.
  if (at < 0) return <>{body}</>;
  return (
    <>
      {body.slice(0, at)}
      {link}
      {body.slice(at + linkWords.length)}
    </>
  );
}

function LiveBadge({ label }: { label: string }) {
  return (
    <Badge variant="live" className="absolute left-4 top-4 z-10">
      {label}
    </Badge>
  );
}

/**
 * 006 EARS-23 — the waiting state: the room has no picture and will show it by
 * itself, so the plate has no control. It is a live region that stays in the
 * document, or a change of its text would not be announced.
 */
function WaitingPlate({
  shown,
  copy,
  pendingStart,
  brandMark,
}: {
  shown: boolean;
  copy: PlayerCopy;
  pendingStart: string | undefined;
  brandMark: ReactNode;
}) {
  return (
    <div role="status">
      {shown ? (
        <div
          data-testid="room-player-waiting"
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 p-4 text-center layout:gap-2.5 layout:p-6"
        >
          {brandMark ? (
            <div
              aria-hidden="true"
              className="mb-1.5 hidden size-16 opacity-14 layout:block"
            >
              {brandMark}
            </div>
          ) : null}
          <p className="text-sm font-extrabold text-white layout:text-lead layout:tracking-title">
            {pendingStart === undefined
              ? copy.waitingSignalTitle
              : copy.waitingBeforeTitle}
          </p>
          <p className="max-w-70 text-xs leading-normal text-balance text-white/60 layout:max-w-85 layout:text-caption layout:leading-prose">
            {pendingStart === undefined
              ? copy.waitingSignalBody
              : copy.waitingBeforeBody(pendingStart)}
          </p>
        </div>
      ) : null}
    </div>
  );
}

const NO_CLOCK = { current: () => {} };

/** 006 EARS-20, EARS-22…EARS-24 — the shared Kinescope player in the room, and its states. */
function KinescopeRoomPlayer({
  stream,
  streamForNewPlayer,
  copy,
  brandMark,
  pendingStart,
  probeRoomClosed,
}: {
  stream: RoomStream;
  streamForNewPlayer?:
    | ((fresh?: boolean) => Promise<StreamForNewPlayer>)
    | undefined;
  copy: PlayerCopy;
  brandMark: ReactNode;
  pendingStart: string | undefined;
  probeRoomClosed?: (() => Promise<RoomStatusProbeAnswer>) | undefined;
}) {
  const granted = useCallback(() => Promise.resolve(stream), [stream]);
  const { state, source, heardSource, dispatch, restart } = useKinescopePlayer({
    streamForNewPlayer: streamForNewPlayer ?? granted,
    createBudgetMs: KINESCOPE_PLAYER_LOAD_TIMEOUT_MS,
  });
  const { status, player, lostPicture } = state;
  const waiting = status === "waiting";
  const failure = status === "retrying" || status === "failed" ? status : null;
  const held = useRoomStatusHold({
    episode: failure ? "failure" : waiting && lostPicture ? "waiting" : null,
    status,
    ended: false,
    probeRoomClosed,
  });
  const plate = waiting && !held;
  const playerRef = useRef<KinescopePlayer | null>(null);
  const mediaRef = useMemo(
    () => ({
      current: ({ ended }: { ended: boolean }) => {
        if (ended) dispatch({ type: "ended", player });
      },
    }),
    [dispatch, player],
  );
  return (
    <>
      {pendingStart === undefined && !waiting ? (
        <LiveBadge label={copy.liveBadge} />
      ) : null}
      {/* Transparent, not `visibility: hidden`: a browser may refuse to start a
          player it counts as not visible. */}
      <div
        inert={plate}
        className={`absolute inset-0 ${plate ? "opacity-0" : ""}`}
      >
        {source ? (
          <KinescopeFrame
            key={player}
            testId="room-player-kinescope"
            attempt={player}
            videoId={source.embedRef}
            title={copy.playerTitle}
            drmAuthToken={source.viewerToken?.value ?? null}
            autoplay
            startSec={0}
            onAnswered={() => dispatch({ type: "answered", player })}
            onFailed={() => dispatch({ type: "failed", player })}
            onReady={(live, masterSource) => {
              heardSource(player, masterSource);
              dispatch({ type: "ready", player, live: live?.live ?? null });
            }}
            onLoaded={(live, masterSource) => {
              heardSource(player, masterSource);
              dispatch({ type: "loaded", player, live: live?.live ?? null });
            }}
            onPlaying={() => dispatch({ type: "playing", player })}
            onPause={() => dispatch({ type: "pause", player })}
            clockRef={NO_CLOCK}
            mediaRef={mediaRef}
            playerRef={playerRef}
          />
        ) : null}
      </div>
      <WaitingPlate
        shown={plate}
        copy={copy}
        pendingStart={pendingStart}
        brandMark={brandMark}
      />
      {failure && !held ? (
        <PlayerFailureOverlay
          status={failure}
          failure="generic"
          copy={copy}
          onRestart={restart}
        />
      ) : null}
    </>
  );
}

export function PlayerFrame({
  config,
  copy,
  accountEventsHref,
  linkComponent,
  brandMark,
  pendingStart,
  ended = false,
  probeRoomClosed,
  autoplay = false,
  streamForNewPlayer,
}: {
  config: RoomConfig;
  copy: PlayerCopy;
  /** 006 EARS-7 (#3468) — the host's «Мои события» page (`RoomRoutes.accountEvents`), the end card's link. */
  accountEventsHref: string;
  /** D7 — the host's link component; defaults to a plain anchor. */
  linkComponent?: RoomLinkComponent | undefined;
  /** The host's logo mark on the waiting plate. */
  brandMark?: ReactNode;
  /** 006 EARS-10 — the formatted start while it is ahead; until then the frame claims nothing. */
  pendingStart?: string | undefined;
  /** 006 EARS-7 — the broadcast is over (server-proven); render the end card. */
  ended?: boolean;
  /**
   * 006 EARS-7 (#1974) — the room's status probe ({@link useRoomStatusHold}).
   * Absent, the failure UI renders at once (no room to ask).
   */
  probeRoomClosed?: (() => Promise<RoomStatusProbeAnswer>) | undefined;
  /**
   * 006 EARS-25 — this player replaces another one during the broadcast, so its
   * provider is asked to start at once. The player of the entry is not.
   */
  autoplay?: boolean;
  /**
   * 006 EARS-22 — the stream each new Kinescope player is created with
   * ({@link RoomStreamState}). Absent, the one of `config`.
   */
  streamForNewPlayer?:
    | ((fresh?: boolean) => Promise<StreamForNewPlayer>)
    | undefined;
}) {
  // EARS-18.2 — for YouTube, `playerApi` requests the IFrame Player API events
  // (`enablejsapi=1`, with the `origin` below); the watchdog is the universal floor
  // for every provider regardless.
  const embed = resolveEmbed(config.stream, { playerApi: true, autoplay });
  // 006 EARS-18 — the runtime player-failure state machine. Hooks run unconditionally
  // (a config-absent `unavailable` embed still calls it with a harmless provider);
  // it only drives the iframe branch below. The `unavailable` branch RETURNS before
  // any player-failure UI is reachable, so no state the machine holds can surface a
  // banner or a restart control there — an invariant locked by a test in
  // room-view.test.tsx ("the EARS-2 unavailable branch never shows a player-failure
  // state").
  // A Kinescope player has a machine of its own (EARS-24), so this one rests too.
  const provider =
    embed.kind === "unavailable" || embed.kind === "kinescope"
      ? "cdnvideo"
      : embed.kind;
  const { status, grade, failure, embedKey, restart } = usePlayerFailureState(provider);
  const failureHeld = useRoomStatusHold({
    episode: status === "failed" || status === "retrying" ? "failure" : null,
    status,
    ended,
    probeRoomClosed,
  });
  // The `origin` param YouTube's IFrame API wants is resolved AFTER mount so the
  // first client render matches SSR (both `?enablejsapi=1`), avoiding a hydration
  // mismatch; the extra param arrives on the post-mount re-render.
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  if (ended) {
    // 006 EARS-7 — the end card. It REPLACES the player region rather than
    // covering it: the iframe is unmounted, so the provider's stream and audio
    // physically stop and the room can no longer present itself as live (design
    // §8.3). No live badge, and deliberately NO control — the recording is not
    // ready at close, so a «Смотреть запись» button here would be a promise the
    // room cannot keep (the recording pointer is the next increment, #1188).
    // Same dark-letterbox plate as the EARS-2 unavailable state, per the owner's
    // «у нас же даже есть плашка поверх плеера — можно её переиспользовать».
    return (
      <div
        data-testid="room-player-ended"
        className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center"
      >
        <p className="text-lg font-extrabold text-white">{copy.endedTitle}</p>
        <p
          data-testid="room-player-ended-body"
          className="max-w-sm text-sm leading-relaxed text-white/60"
        >
          <EndedBody
            body={copy.endedBody}
            linkWords={copy.endedBodyLink}
            href={accountEventsHref}
            linkComponent={linkComponent}
          />
        </p>
      </div>
    );
  }

  if (embed.kind === "unavailable") {
    // EARS-2 — truthful "stream unavailable" state, canvas-styled (dark region,
    // «Обновить страницу» outline button): no guessed embed. The gate still
    // admitted the caller; there is simply no player to instantiate.
    return (
      <div
        data-testid="room-player-unavailable"
        className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center"
      >
        <p className="text-lg font-extrabold text-white">
          {copy.unavailableTitle}
        </p>
        <p className="max-w-sm text-sm leading-relaxed text-white/60">
          {copy.unavailableBody}
        </p>
        {/* primitives-first-ok: fixed-white outline control on the PERMANENTLY-dark
            player letterbox — every themed DS Button variant flips with the theme
            and renders wrong on the always-dark region (unit-room-frame.dc.html). */}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-2.5 border-2 border-white/50 px-5 py-3 text-sm font-extrabold text-white cursor-pointer hover:border-white focus-visible:outline-none focus-visible:shadow-focus"
        >
          {copy.playerRefresh}
        </button>
      </div>
    );
  }
  if (embed.kind === "kinescope" && config.stream) {
    return (
      <KinescopeRoomPlayer
        stream={config.stream}
        streamForNewPlayer={streamForNewPlayer}
        copy={copy}
        brandMark={brandMark}
        pendingStart={pendingStart}
        probeRoomClosed={probeRoomClosed}
      />
    );
  }
  // EARS-9 — an embed FRAME only: a plain provider iframe filling the region, no
  // transcode / re-host / proxy / DRM / record and no custom player chrome (the
  // provider owns its own controls inside the iframe). `src` is built by switching
  // on the provider ENUM, never by sniffing the URL. The live overlay badge rides
  // on top. There is deliberately NO off-platform/direct link in the room — the
  // platform must not invite viewers off-platform (presence control is the sponsor
  // value; owner decision 2026-07-24).
  const src =
    embed.kind === "youtube" && origin
      ? `${embed.src}&origin=${encodeURIComponent(origin)}`
      : embed.src;
  return (
    <>
      {pendingStart === undefined ? <LiveBadge label={copy.liveBadge} /> : null}
      <iframe
        // EARS-18.3 — the mount key: each auto-retry / «Перезапустить плеер» bumps it,
        // re-creating the embed in place (never a full page reload).
        key={embedKey}
        data-testid={`room-player-${embed.kind}`}
        src={src}
        title={copy.playerTitle}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
        onLoad={
          embed.kind === "youtube"
            ? (e) => postYouTubeListening(e.currentTarget)
            : undefined
        }
        className="absolute inset-0 h-full w-full"
      />
      {/* CONFIRMED grade — covering overlay + (auto-retry) manual restart. */}
      {!failureHeld &&
        (status === "retrying" || (status === "failed" && grade === "confirmed")) && (
        <PlayerFailureOverlay
          status={status}
          failure={failure}
          copy={copy}
          onRestart={restart}
        />
      )}
      {/* SUSPECTED grade — non-covering advisory banner, embed stays visible. */}
      {!failureHeld && status === "failed" && grade === "suspected" && (
        <PlayerSuspectedBanner copy={copy} onRestart={restart} />
      )}
      {/* UNVERIFIED (cdnvideo, from mount) renders NOTHING of its own: the room has
          no evidence channel for a structurally silent provider, so it neither
          claims anything about the stream nor hangs a permanent control over the
          embed — the provider's own in-iframe controls are the only affordance
          (owner decision 2026-09-06). */}
    </>
  );
}

/** Desktop: the one-line context strip under the player (eyebrow · title · speakers). */
function ContextStrip({ context }: { context: RoomContext }) {
  return (
    <div
      data-testid="room-context-strip"
      className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1"
    >
      <span className="text-2xs font-extrabold uppercase tracking-micro text-primary-action whitespace-nowrap">
        {context.school}
      </span>
      <span className="text-sm font-extrabold tracking-tight text-foreground">
        {context.title}
      </span>
      <span className="text-caption text-muted-foreground">
        {context.speakers}
      </span>
    </div>
  );
}

/** Mobile О эфире tab: the full event-context block (title, speakers, the broadcast's phase). */
function EventContext({
  context,
  phaseText,
}: {
  context: RoomContext;
  phaseText: string;
}) {
  return (
    <div data-testid="room-context">
      <p className="text-caption font-extrabold uppercase tracking-micro text-primary-action">
        {context.school}
      </p>
      <h1 className="mt-2.5 text-2xl font-extrabold tracking-tight text-foreground">
        {context.title}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {context.speakers}
      </p>
      <div className="mt-7 flex items-center gap-5 border-2 border-hairline px-6 py-4">
        <span className="text-sm leading-snug text-muted-foreground">
          {phaseText}
        </span>
      </div>
    </div>
  );
}

/**
 * The truthful "chat unavailable" state — shown ONLY when the grant carried no
 * chat credential (`config.chat` is null, i.e. Centrifugo is not configured on
 * this runtime). It is a truthful state, NOT a disabled composer placeholder.
 */
function ChatUnavailable({ copy }: { copy: Pick<RoomViewCopy, "chatUnavailable"> }) {
  return (
    <div data-testid="room-chat" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 items-center justify-center px-4 py-8 text-center text-sm text-muted-foreground">
        {copy.chatUnavailable}
      </div>
    </div>
  );
}

export function RoomView({
  api,
  config,
  context,
  copy,
  accountEventsHref,
  linkComponent,
  brandMark,
  pendingStart,
  ended = false,
  probeRoomClosed,
  roomStream,
}: {
  /** The room's ONE browser transport — `createBrowserRoomApi({ slug })`. */
  api: BrowserRoomApi;
  config: RoomConfig;
  context: RoomContext;
  copy: RoomViewCopy;
  /** 006 EARS-7 (#3468) — the host's «Мои события» page, handed to the end card. */
  accountEventsHref: string;
  /** D7 — the host's link component; defaults to a plain anchor. */
  linkComponent?: RoomLinkComponent | undefined;
  /** The host's logo mark, handed to {@link PlayerFrame}. */
  brandMark?: ReactNode;
  /**
   * 006 EARS-10 — the formatted start («19:00 МСК») while it is still ahead, absent
   * once it has passed. The shell's clock decides; the view runs no timer.
   */
  pendingStart?: string | undefined;
  /**
   * 006 EARS-7 — the server-proven ended phase, lifted by {@link RoomShell}. The
   * view does not derive it; it only projects it onto the player region, the
   * mobile eyebrow and the chat composer.
   */
  ended?: boolean;
  /** 006 EARS-7 (#1974) — handed to {@link PlayerFrame}; the shell's room-status probe. */
  probeRoomClosed?: (() => Promise<RoomStatusProbeAnswer>) | undefined;
  /** The stream the room plays, held by {@link RoomShell} (006 EARS-22, EARS-25). */
  roomStream: RoomStreamState;
}) {
  const { stream, replaced, streamForNewPlayer, askRoomStatus, versionHeard } =
    roomStream;
  const presenceCount = usePresenceCount();
  const { poll, lateVote, serverOffsetMs, select, submit } = useRoomPoll();
  // The phase in the view's own words, ended first: the eyebrow and the «О эфире»
  // text state the phase the room is in (EARS-7 / EARS-10).
  const phase = ended
    ? { eyebrow: copy.endedBadge, text: copy.endedTitle }
    : pendingStart !== undefined
      ? { eyebrow: copy.notStarted, text: copy.programBefore(pendingStart) }
      : { eyebrow: copy.onAir, text: copy.programNow };
  // Desktop chat collapse + the unread counter (messages missed while folded).
  // Owned here so the DS shell stays presentation-only and RoomChat — which holds
  // the live Centrifugo connection — is never unmounted by the fold.
  const [collapsed, setCollapsed] = useState(false);
  const [unread, setUnread] = useState(0);
  const onIncomingWhileCollapsed = useCallback(
    (delta: number) => setUnread((n) => n + delta),
    [],
  );

  return (
    <WebinarRoomLayout
      chatTabLabel={copy.chatTab}
      infoTabLabel={copy.infoTab}
      chatHeading={copy.chatHeading}
      // 006 EARS-19 — a withheld count (null) renders no « · N» at all.
      {...(presenceCount === null ? {} : { chatCount: presenceCount })}
      chatUnread={unread}
      chatUnreadLabel={copy.chatUnread(unread)}
      collapseLabel={copy.chatCollapse}
      expandLabel={copy.chatExpand}
      onChatCollapsedChange={(next) => {
        setCollapsed(next);
        setUnread(0);
      }}
      player={
        <PlayerFrame
          // Another stream is another player with states of its own.
          key={stream ? `${stream.provider}:${stream.embedRef}` : "none"}
          config={{ ...config, stream }}
          copy={copy}
          accountEventsHref={accountEventsHref}
          linkComponent={linkComponent}
          brandMark={brandMark}
          pendingStart={pendingStart}
          ended={ended}
          probeRoomClosed={
            stream?.provider === "kinescope" ? askRoomStatus : probeRoomClosed
          }
          autoplay={replaced}
          streamForNewPlayer={streamForNewPlayer}
        />
      }
      contextStrip={<ContextStrip context={context} />}
      context={<EventContext context={context} phaseText={phase.text} />}
      chat={
        config.chat ? (
          <RoomChat
            api={api}
            chat={config.chat}
            copy={copy}
            collapsed={collapsed}
            onIncomingWhileCollapsed={onIncomingWhileCollapsed}
            onStreamVersion={versionHeard}
            ended={ended}
          />
        ) : (
          <ChatUnavailable copy={copy} />
        )
      }
      playerNotice={
        lateVote ? (
          <RoomPollLateLine vote={lateVote} copy={copy} onSubmit={submit} />
        ) : undefined
      }
      poll={
        poll
          ? {
              ...roomPollSlot(poll.state, copy),
              content: (
                <RoomPoll
                  poll={poll}
                  copy={copy}
                  serverOffsetMs={serverOffsetMs}
                  onSelect={select}
                  onSubmit={submit}
                />
              ),
            }
          : undefined
      }
      slimBar={
        <div className="flex items-center gap-2.5 border-b-2 border-border bg-card px-4 py-2.5">
          <span
            className={`text-2xs font-extrabold uppercase tracking-micro whitespace-nowrap ${
              pendingStart !== undefined && !ended
                ? "text-muted-foreground"
                : "text-primary-action"
            }`}
          >
            {phase.eyebrow}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">
            {context.title}
          </span>
        </div>
      }
    />
  );
}
