"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import type { LearningCompanionRead, LearningStepRead } from "@ds/schemas";
import { Alert, Button, cn, interactiveBase } from "@ds/design-system";
import { PAUSE_SETTLE_MS, type RecordingPlayerControl } from "@ds/event-page/recording-player";

import { VIDEO_END_WINDOW_SEC } from "../catalog/video-end-window";
import { createLearningClient } from "../client/index";
import { onReaderGone, readerGone, type ReaderGone } from "./fact-report";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C, clockText } from "./learning-ui-copy";
import { usePositionReporter } from "./position-reporter";
import { FactTrouble, type FactTroubleKind } from "./step-facts";

// 024 EARS-16 — the lesson's podcast. The audio element lives in the provider a
// host mounts in the route layout above `steps/[stepId]`, so it plays on while
// the doctor walks the lesson's steps; the step screen says which podcasts are
// on it (`show`), and the companion bar and the podcast's own step are two
// views of the one playback.

/** A podcast with the `reader` of the step read that named it (EARS-10). */
type Track = LearningCompanionRead & { reader: string };

/** One person's podcast: its sound, its view and its kept progress are nobody else's. */
const keyOf = (t: Track) => `${t.reader}:${t.stepId}`;

interface View {
  playing: boolean;
  positionSec: number;
  percent: number;
  /** The audio did not load, its address read again included. */
  failed: boolean;
  trouble: FactTroubleKind;
}

interface Player {
  toggle: () => void;
  pause: () => void;
  seek: (sec: number) => void;
  resend: () => void;
}

interface Controls {
  /**
   * The podcasts of the step on screen; one no longer named, or read for
   * another person, stops. `onSwitched` reads the screen for another person.
   */
  show: (
    tracks: readonly Track[],
    onChanged: (changed: readonly unknown[]) => void,
    onSwitched: () => Promise<void>,
  ) => void;
  player: (key: string) => Player | undefined;
  pauseAll: () => void;
  /** A mounted video's pause, called when a podcast starts; returns its removal. */
  video: (pause: () => void) => () => void;
}

const ControlsContext = createContext<Controls | null>(null);

/**
 * The screen's read is not the listener's: `pending` while it is read for
 * another person, `reload` after a sign-out or when that read failed.
 */
type Foreign = "pending" | "reload" | null;

const ViewsContext = createContext<{ views: Readonly<Record<string, View>>; foreign: Foreign }>({
  views: {},
  foreign: null,
});

/**
 * The last accepted progress of this page session by {@link keyOf}: the
 * browser's «Назад» restores a cached read older than it. A step read for
 * another person has another key, so it never finds it.
 */
const kept = new Map<string, { positionSec: number; percent: number }>();

/** A podcast listened to its end starts over. */
const placeOf = (t: Track, at: number) => (at >= t.durationSec - VIDEO_END_WINDOW_SEC ? 0 : at);

/** The read's progress. */
const startOf = (t: Track): View => ({
  playing: false,
  positionSec: placeOf(t, t.positionSec),
  percent: t.listenedPercent,
  failed: false,
  trouble: null,
});

/** The read's progress or the kept one, whichever is further: the server's never goes back. */
const resumeOf = (t: Track): View => {
  const held = kept.get(keyOf(t));
  if (!held) return startOf(t);
  return startOf({
    ...t,
    positionSec: Math.max(t.positionSec, held.positionSec),
    listenedPercent: Math.max(t.listenedPercent, held.percent),
  });
};

export function LessonPodcastProvider({ children }: { children: ReactNode }) {
  const [tracks, setTracks] = useState<readonly Track[]>([]);
  const [views, setViews] = useState<Readonly<Record<string, View>>>({});
  const players = useRef(new Map<string, Player>());
  const videos = useRef(new Set<() => void>());
  const changedRef = useRef<(changed: readonly unknown[]) => void>(() => undefined);

  const [foreign, setForeign] = useState<Foreign>(null);
  const shown = useRef<readonly Track[]>([]);
  const switchedRef = useRef<() => Promise<void>>(() => Promise.resolve());
  // A screen shown since makes the outcome of an earlier re-read nobody's.
  const showNo = useRef(0);

  const place = useCallback((next: readonly Track[]) => {
    shown.current = next;
    setTracks(next);
  }, []);

  // EARS-16 — the server refused the person these podcasts were read for: the
  // sound stops with its element, and what was kept or waited for a resend
  // goes with it. A refused podcast reads the screen for the new person; a
  // refused card, answer or video leaves that to its own reload.
  const onGone = useCallback(
    (why: ReaderGone, reader: string | undefined, stepId: string) => {
      kept.clear();
      const theirs = shown.current.filter((t) => t.reader === reader);
      if (theirs.length === 0) return;
      place([]);
      if (why === "signed-out" || !theirs.some((t) => t.stepId === stepId)) {
        setForeign("reload");
        return;
      }
      setForeign("pending");
      const no = showNo.current;
      switchedRef.current().catch(() => {
        if (no === showNo.current) setForeign("reload");
      });
    },
    [place],
  );
  useEffect(() => onReaderGone(onGone), [onGone]);

  const controls = useMemo<Controls>(
    () => ({
      show: (next, onChanged, onSwitched) => {
        showNo.current += 1;
        changedRef.current = onChanged;
        switchedRef.current = onSwitched;
        setForeign(null);
        // The same person's podcast already on the page keeps its element and its address.
        place(next.map((t) => shown.current.find((c) => keyOf(c) === keyOf(t)) ?? t));
      },
      player: (key) => players.current.get(key),
      pauseAll: () => players.current.forEach((p) => p.pause()),
      video: (pause) => {
        videos.current.add(pause);
        return () => void videos.current.delete(pause);
      },
    }),
    [place],
  );
  const onChanged = useCallback((changed: readonly unknown[]) => changedRef.current(changed), []);
  const register = useCallback((key: string, player: Player | null) => {
    if (player) players.current.set(key, player);
    else players.current.delete(key);
  }, []);
  const onView = useCallback((key: string, view: View | null) => {
    setViews((cur) => {
      const { [key]: _gone, ...rest } = cur;
      return view ? { ...rest, [key]: view } : rest;
    });
  }, []);
  // EARS-16 — never two sounds.
  const onStart = useCallback((key: string) => {
    players.current.forEach((p, other) => {
      if (other !== key) p.pause();
    });
    videos.current.forEach((pause) => pause());
  }, []);

  const shownViews = useMemo(() => ({ views, foreign }), [views, foreign]);
  return (
    <ControlsContext.Provider value={controls}>
      <ViewsContext.Provider value={shownViews}>{children}</ViewsContext.Provider>
      {tracks.map((t) => (
        <PodcastAudio
          key={keyOf(t)}
          track={t}
          register={register}
          onView={onView}
          onStart={onStart}
          onChanged={onChanged}
          onGone={onGone}
        />
      ))}
    </ControlsContext.Provider>
  );
}

/** One podcast's audio element with its reporter (EARS-10) and its address renewal. */
function PodcastAudio({
  track,
  register,
  onView,
  onStart,
  onChanged,
  onGone,
}: {
  track: Track;
  register: (key: string, player: Player | null) => void;
  onView: (key: string, view: View | null) => void;
  onStart: (key: string) => void;
  onChanged: (changed: readonly unknown[]) => void;
  onGone: (why: ReaderGone, reader: string, stepId: string) => void;
}) {
  const { stepId, reader, mediaUrl, durationSec } = track;
  const key = keyOf(track);
  const el = useRef<HTMLAudioElement | null>(null);
  const [view, setView] = useState(() => resumeOf(track));
  // The clock ticks several times a second; the screen changes once.
  const patch = useCallback(
    (p: Partial<View>) =>
      setView((cur) =>
        (Object.keys(p) as (keyof View)[]).every((k) => cur[k] === p[k]) ? cur : { ...cur, ...p },
      ),
    [],
  );
  // What the doctor asked for, across the reloads of the element.
  const wants = useRef(false);
  const at = useRef(view.positionSec);
  // The place to restore once the (new) media is ready; its clock reads 0 until then.
  const restore = useRef<number | null>(view.positionSec);
  // The address was read again and nothing has played since.
  const renewed = useRef(false);
  const renewing = useRef(false);

  const { onClock, onMedia, retryNow } = usePositionReporter({
    stepId,
    reader,
    durationSec,
    startSec: view.positionSec,
    onChanged,
    onProgress: (p) => {
      kept.set(key, { positionSec: p.positionSec, percent: p.watchedPercent });
      setView((cur) => ({ ...cur, percent: Math.max(cur.percent, p.watchedPercent) }));
    },
    onTrouble: (trouble) => patch({ trouble }),
  });

  const start = useCallback(() => {
    wants.current = true;
    onStart(key);
    patch({ playing: true, failed: false });
    // A refusal of the browser to play; a media failure comes as `error`.
    el.current?.play().catch((e: unknown) => {
      if (!(e instanceof DOMException) || e.name !== "NotAllowedError") return;
      wants.current = false;
      patch({ playing: false });
    });
  }, [onStart, patch, key]);

  /**
   * EARS-22 — a signed address lives for minutes: a media error reads the
   * podcast's step again and goes on from the same place. Once per address that
   * played nothing: then the failure is shown. An address read for another
   * person, or refused after a sign-out, is never played.
   */
  const renew = useCallback(async () => {
    if (renewing.current) return;
    renewing.current = true;
    restore.current = at.current;
    const fail = () => {
      wants.current = false;
      renewed.current = false;
      patch({ playing: false, failed: true });
    };
    if (renewed.current) {
      renewing.current = false;
      fail();
      return;
    }
    renewed.current = true;
    try {
      const read = await createLearningClient().step(stepId);
      const audio = el.current;
      if (!audio) return;
      if (read.reader !== reader) return onGone("changed", reader, stepId);
      const { body } = read;
      if (body.type !== "podcast") return fail();
      audio.src = body.mediaUrl;
      audio.load();
      if (wants.current) start();
    } catch (e) {
      if (!el.current) return;
      const why = readerGone(e);
      if (why) onGone(why, reader, stepId);
      else fail();
    } finally {
      renewing.current = false;
    }
  }, [patch, start, stepId, reader, onGone]);

  useEffect(() => {
    const audio = el.current;
    if (!audio) return;
    audio.src = mediaUrl;
    return () => {
      // An element taken off the page would play on.
      audio.pause();
      audio.removeAttribute("src");
    };
  }, [mediaUrl]);

  const failed = view.failed;
  useEffect(() => {
    const pause = () => {
      if (!wants.current) return;
      wants.current = false;
      el.current?.pause();
      patch({ playing: false });
    };
    register(key, {
      toggle: () => {
        if (wants.current) return pause();
        if (!failed) return start();
        wants.current = true;
        patch({ playing: true, failed: false });
        void renew();
      },
      pause,
      seek: (sec) => {
        at.current = sec;
        patch({ positionSec: sec });
        if (restore.current !== null) restore.current = sec;
        else if (el.current) el.current.currentTime = sec;
      },
      resend: retryNow,
    });
    return () => register(key, null);
  }, [register, key, start, renew, retryNow, patch, failed]);

  useEffect(() => onView(key, view), [onView, key, view]);
  useEffect(() => () => onView(key, null), [onView, key]);

  return (
    // No controls of its own and no captions track: the two views hold the
    // controls, and the read carries no transcript.
    <audio
      ref={el}
      preload="none"
      onLoadedMetadata={(e) => {
        if (restore.current === null) return;
        e.currentTarget.currentTime = restore.current;
        restore.current = null;
      }}
      onTimeUpdate={(e) => {
        if (restore.current !== null) return;
        const sec = e.currentTarget.currentTime;
        if (sec > at.current) renewed.current = false;
        at.current = sec;
        patch({ positionSec: Math.min(Math.floor(sec), durationSec) });
        onClock(sec);
      }}
      // The headset, the system's player or another app may start and stop it too.
      onPlay={() => {
        if (!wants.current) start();
      }}
      onPause={() => {
        if (renewing.current || !wants.current) return;
        wants.current = false;
        patch({ playing: false });
      }}
      onEnded={(e) => {
        const length = e.currentTarget.duration;
        onMedia({ durationSec: Number.isFinite(length) ? length : null, ended: true });
        wants.current = false;
        patch({ playing: false });
      }}
      onError={() => void renew()}
    />
  );
}

const tracksOf = (step: LearningStepRead | null): Track[] => {
  if (!step) return [];
  const own: Track[] =
    step.body.type === "podcast"
      ? [
          {
            stepId: step.step.id,
            title: step.step.title,
            mediaUrl: step.body.mediaUrl,
            durationSec: step.body.durationSec,
            positionSec: step.body.positionSec,
            listenedPercent: step.body.listenedPercent,
            reader: step.reader,
          },
        ]
      : [];
  return step.companion ? [...own, { ...step.companion, reader: step.reader }] : own;
};

/** The step screen names its podcasts: the same ones play on, the others stop. */
export function useShownPodcasts(
  step: LearningStepRead | null,
  onChanged: (changed: readonly unknown[]) => void,
  onSwitched: () => Promise<void>,
) {
  const controls = useContext(ControlsContext);
  useEffect(
    () => controls?.show(tracksOf(step), onChanged, onSwitched),
    [controls, step, onChanged, onSwitched],
  );
}

/** How long a video's clock stands still before its next move is a new start. */
const VIDEO_STILL_MS = 3_000;

/**
 * EARS-16 — a starting video takes the sound: `claim` at the tap that mounts
 * it, `onClock` when the provider's own button sets it going again. A starting
 * podcast takes it back through `controlRef`, the player's own pause; a
 * provider with no pause command plays on.
 */
export function useVideoSound(): {
  claim: () => void;
  onClock: (sec: number) => void;
  controlRef: RefObject<RecordingPlayerControl | null>;
} {
  const controls = useContext(ControlsContext);
  const last = useRef<{ sec: number; at: number } | null>(null);
  const controlRef = useRef<RecordingPlayerControl | null>(null);
  const pausedAt = useRef<number | null>(null);
  useEffect(
    () =>
      controls?.video(() => {
        if (controlRef.current?.pause()) pausedAt.current = Date.now();
      }),
    [controls],
  );
  return useMemo(
    () => ({
      claim: () => controls?.pauseAll(),
      onClock: (sec) => {
        const was = last.current;
        if (was?.sec === sec) return;
        const now = Date.now();
        const paused = pausedAt.current;
        // A paused video that moves on was started again.
        if (paused === null ? !was || now - was.at > VIDEO_STILL_MS : now - paused > PAUSE_SETTLE_MS) {
          pausedAt.current = null;
          controls?.pauseAll();
        }
        last.current = { sec, at: now };
      },
      controlRef,
    }),
    [controls],
  );
}

function usePodcast(track: Track) {
  const controls = useContext(ControlsContext);
  const { views, foreign } = useContext(ViewsContext);
  if (!controls) throw new Error("a podcast needs the host's LessonPodcastProvider above its step pages (024 EARS-16)");
  const key = keyOf(track);
  const playRef = useRef<HTMLButtonElement | null>(null);
  return {
    playRef,
    view:
      views[key] ??
      (foreign
        ? { ...startOf(track), positionSec: 0, percent: 0, trouble: foreign === "reload" ? foreign : null }
        : startOf(track)),
    toggle: () => controls.player(key)?.toggle(),
    seek: (sec: number) => controls.player(key)?.seek(sec),
    // The two ways out of an error go with it: the focus moves to «Слушать».
    retry: () => {
      playRef.current?.focus();
      controls.player(key)?.toggle();
    },
    resend: () => {
      playRef.current?.focus();
      controls.player(key)?.resend();
    },
  };
}

function PlayButton({
  playing,
  onClick,
  large = false,
  ref,
}: {
  playing: boolean;
  onClick: () => void;
  large?: boolean;
  ref: Ref<HTMLButtonElement>;
}) {
  const hydrated = useHydrated();
  return (
    <Button
      ref={ref}
      type="button"
      size={large ? "icon-lg" : "icon"}
      aria-label={playing ? C.podcastPause : C.podcastPlay}
      disabled={!hydrated}
      onClick={onClick}
      className="flex-none"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={playing ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M8 5l12 7-12 7z"} />
      </svg>
    </Button>
  );
}

function PodcastTrouble({ view, retry, resend }: { view: View; retry: () => void; resend: () => void }) {
  return (
    <>
      {view.failed ? (
        <Alert variant="danger">
          <div className="flex flex-col items-start gap-3">
            <span>{C.podcastFailed}</span>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {C.podcastRetry}
            </Button>
          </div>
        </Alert>
      ) : null}
      <FactTrouble kind={view.trouble} text={C.podcastLost} onRetry={resend} />
    </>
  );
}

/** The bar over the lesson's other steps (`doctor-lesson.dc.html` «подкаст-спутник»). */
export function CompanionBar({ companion, reader }: { companion: LearningCompanionRead; reader: string }) {
  const { playRef, view, toggle, retry, resend } = usePodcast({ ...companion, reader });
  return (
    <div className="mb-6 flex flex-col gap-3">
      <section
        aria-label={C.podcastLesson}
        className="flex items-center gap-4 border-2 border-border bg-section px-4 py-3"
      >
        <PlayButton ref={playRef} playing={view.playing} onClick={toggle} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-muted-foreground">
              {C.podcastLesson}
            </span>
            <span className="min-w-0 text-sm font-extrabold leading-snug wrap-anywhere">{companion.title}</span>
          </div>
          <div className="flex items-center gap-3">
            <span role="img" aria-label={C.listened(view.percent)} className="h-2 flex-1 border border-border bg-muted">
              <span className="block h-full bg-primary-action" style={{ width: `${view.percent}%` }} />
            </span>
            <span className="flex-none whitespace-nowrap text-xs font-bold tabular-nums text-muted-foreground">
              {`${clockText(view.positionSec)} / ${clockText(companion.durationSec)}`}
            </span>
          </div>
        </div>
      </section>
      <PodcastTrouble view={view} retry={retry} resend={resend} />
    </div>
  );
}

/**
 * The seek control: the canvas bar as a native range, so the arrow keys, the
 * touch drag and the slider role are the browser's. The DS has no slider.
 */
const seekBar = cn(interactiveBase, "m-0 h-6 w-full cursor-pointer accent-primary-action");

/** The podcast's own step (`doctor-lesson.dc.html` «шаг · подкаст»). */
export function PodcastBody({ step }: { step: LearningStepRead }) {
  const track = tracksOf(step)[0]!;
  const { playRef, view, toggle, seek, retry, resend } = usePodcast(track);
  const hydrated = useHydrated();
  const shareId = useId();
  // The place under the finger: the sound moves once it is let go.
  const [drag, setDrag] = useState<number | null>(null);
  const at = drag ?? view.positionSec;
  // A screen reader sets the place with no pointer or key to wait for.
  const held = useRef(false);
  const hold = () => {
    held.current = true;
  };
  const commit = () => {
    held.current = false;
    if (drag === null) return;
    seek(drag);
    setDrag(null);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 border-2 border-border bg-section p-4 md:p-6">
        <PlayButton ref={playRef} large playing={view.playing} onClick={toggle} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <input
            type="range"
            min={0}
            max={track.durationSec}
            step={1}
            value={at}
            disabled={!hydrated}
            aria-label={C.podcastSeek}
            aria-valuetext={C.podcastSeekValue(clockText(at), clockText(track.durationSec))}
            aria-describedby={shareId}
            onChange={(e) => {
              const sec = Number(e.target.value);
              if (held.current) setDrag(sec);
              else seek(sec);
            }}
            onPointerDown={hold}
            onKeyDown={hold}
            onPointerUp={commit}
            onPointerCancel={commit}
            onKeyUp={commit}
            onBlur={commit}
            className={seekBar}
          />
          <div className="flex flex-wrap justify-between gap-x-3 text-xs font-bold tabular-nums text-muted-foreground">
            <span>{clockText(at)}</span>
            {/* The phone has no room for three: the two times keep the bar's ends. */}
            <span id={shareId} className="order-last w-full md:order-none md:w-auto">
              {C.listened(view.percent)}
            </span>
            <span>{clockText(track.durationSec)}</span>
          </div>
        </div>
      </div>
      <PodcastTrouble view={view} retry={retry} resend={resend} />
    </div>
  );
}
