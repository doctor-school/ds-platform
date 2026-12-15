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
import { readBrowserSession, type LearningCompanionRead, type LearningStepRead } from "@ds/schemas";
import { Alert, Button, cn, interactiveBase } from "@ds/design-system";
import { PAUSE_SETTLE_MS, type RecordingPlayerControl } from "@ds/event-page/recording-player";

import { VIDEO_END_WINDOW_SEC } from "../catalog/video-end-window";
import { createLearningClient } from "../client/index";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C, clockText } from "./learning-ui-copy";
import { usePositionReporter } from "./position-reporter";
import { FactTrouble, type FactTroubleKind } from "./step-facts";

// 024 EARS-16 — the lesson's podcast. The audio element lives in the provider a
// host mounts in the route layout above `steps/[stepId]`, so it plays on while
// the doctor walks the lesson's steps; the step screen says which podcasts are
// on it (`show`), and the companion bar and the podcast's own step are two
// views of the one playback.

type Track = LearningCompanionRead;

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
  /** The podcasts of the step on screen; one no longer named stops. */
  show: (tracks: readonly Track[], onChanged: (changed: readonly unknown[]) => void) => void;
  /** A step screen with a podcast opened: who listens is read again. `onSwitched` reads the screen for another person. */
  opened: (onSwitched: () => Promise<void>) => void;
  player: (stepId: string) => Player | undefined;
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
 * The last accepted progress per podcast of this page session: the browser's
 * «Назад» restores a cached read older than it. It is `keptFor`'s alone, the
 * person the browser's own session read named last, and is applied only after
 * such a read named them again. Both stay in this module's memory: never in
 * storage, a log, the markup or a request.
 */
const kept = new Map<string, { positionSec: number; percent: number }>();
let keptFor: string | null = null;

/** The person signed in, `guest`, or null when the read gave no answer. */
async function whoListens(): Promise<{ person: string } | "guest" | null> {
  try {
    const { status, claims } = await readBrowserSession((url, init) => fetch(url, init));
    if (status === 401) return "guest";
    return claims?.sub ? { person: claims.sub } : null;
  } catch {
    return null;
  }
}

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

export function LessonPodcastProvider({ children }: { children: ReactNode }) {
  const [tracks, setTracks] = useState<readonly Track[]>([]);
  const [views, setViews] = useState<Readonly<Record<string, View>>>({});
  const players = useRef(new Map<string, Player>());
  const videos = useRef(new Set<() => void>());
  const changedRef = useRef<(changed: readonly unknown[]) => void>(() => undefined);

  // EARS-16 — one person's progress never reaches another. `person` is who the
  // last read named; a podcast is `owned` once a read named its listener.
  const [person, setPerson] = useState<string | null>(null);
  const personRef = useRef<string | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [foreign, setForeign] = useState<Foreign>(null);
  const shown = useRef<readonly Track[]>([]);
  const owned = useRef(new Set<string>());
  // A podcast stayed on the page through a failed read: nobody knows whose it is.
  const doubtful = useRef(false);
  const switchedRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const checkNo = useRef(0);

  const place = useCallback((next: readonly Track[]) => {
    shown.current = next;
    setTracks(next);
    const ids = new Set(next.map((t) => t.stepId));
    owned.current.forEach((id) => {
      if (!ids.has(id)) owned.current.delete(id);
    });
    if (checkingRef.current) return;
    if (personRef.current !== null) owned.current = ids;
    if (next.every((t) => owned.current.has(t.stepId))) doubtful.current = false;
  }, []);

  const check = useCallback(async () => {
    const no = ++checkNo.current;
    checkingRef.current = true;
    setChecking(true);
    const who = await whoListens();
    if (no !== checkNo.current) return;
    const now = who !== null && who !== "guest" ? who.person : null;
    const other = who === "guest" || (now !== null && (doubtful.current || (keptFor !== null && keptFor !== now)));
    if (who === "guest" || (now !== null && keptFor !== now)) kept.clear();
    if (now !== null) keptFor = now;
    personRef.current = now;
    setPerson(now);
    if (other) {
      // The sound of the previous person stops with its element, no report sent.
      setForeign(who === "guest" ? "reload" : "pending");
      place([]);
    }
    checkingRef.current = false;
    setChecking(false);
    if (now === null && shown.current.length > 0) doubtful.current = true;
    place(shown.current);
    if (other && now !== null)
      switchedRef.current().catch(() => {
        if (no === checkNo.current) setForeign("reload");
      });
  }, [place]);

  useEffect(() => {
    // The shell's own re-check of a returned-to tab (003 EARS-73) shares this read.
    const onReturn = () => {
      if (document.visibilityState === "visible" && shown.current.length > 0) void check();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      checkNo.current += 1;
    };
  }, [check]);

  const controls = useMemo<Controls>(
    () => ({
      show: (next, onChanged) => {
        changedRef.current = onChanged;
        setForeign(null);
        // A podcast already on the page keeps its element and its address.
        place(next.map((t) => shown.current.find((c) => c.stepId === t.stepId) ?? t));
      },
      opened: (onSwitched) => {
        switchedRef.current = onSwitched;
        void check();
      },
      player: (stepId) => players.current.get(stepId),
      pauseAll: () => players.current.forEach((p) => p.pause()),
      video: (pause) => {
        videos.current.add(pause);
        return () => void videos.current.delete(pause);
      },
    }),
    [check, place],
  );
  const onChanged =useCallback((changed: readonly unknown[]) => changedRef.current(changed), []);
  const register = useCallback((stepId: string, player: Player | null) => {
    if (player) players.current.set(stepId, player);
    else players.current.delete(stepId);
  }, []);
  const onView = useCallback((stepId: string, view: View | null) => {
    setViews((cur) => {
      const { [stepId]: _gone, ...rest } = cur;
      return view ? { ...rest, [stepId]: view } : rest;
    });
  }, []);
  // EARS-16 — never two sounds.
  const onStart = useCallback((stepId: string) => {
    players.current.forEach((p, id) => {
      if (id !== stepId) p.pause();
    });
    videos.current.forEach((pause) => pause());
  }, []);

  const isChecking = useCallback(() => checkingRef.current, []);
  const shownViews = useMemo(() => ({ views, foreign }), [views, foreign]);
  return (
    <ControlsContext.Provider value={controls}>
      <ViewsContext.Provider value={shownViews}>{children}</ViewsContext.Provider>
      {tracks.map((t) => (
        <PodcastAudio
          key={t.stepId}
          track={t}
          person={checking ? null : person}
          checking={checking}
          isChecking={isChecking}
          register={register}
          onView={onView}
          onStart={onStart}
          onChanged={onChanged}
        />
      ))}
    </ControlsContext.Provider>
  );
}

/** One podcast's audio element with its reporter (EARS-10) and its address renewal. */
function PodcastAudio({
  track,
  person,
  checking,
  isChecking,
  register,
  onView,
  onStart,
  onChanged,
}: {
  track: Track;
  /** Who listens, null until a read names them. */
  person: string | null;
  /** Who listens is being read: no report goes out until it is known. */
  checking: boolean;
  isChecking: () => boolean;
  register: (stepId: string, player: Player | null) => void;
  onView: (stepId: string, view: View | null) => void;
  onStart: (stepId: string) => void;
  onChanged: (changed: readonly unknown[]) => void;
}) {
  const { stepId, mediaUrl, durationSec } = track;
  const el = useRef<HTMLAudioElement | null>(null);
  const [view, setView] = useState(() => startOf(track));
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

  const owner = useRef<string | null>(null);

  const { onClock, onMedia, retryNow, release } = usePositionReporter({
    stepId,
    durationSec,
    startSec: view.positionSec,
    onChanged,
    onProgress: (p) => {
      // An answer may come after another person took the page over.
      if (owner.current !== null && owner.current === keptFor)
        kept.set(stepId, { positionSec: p.positionSec, percent: p.watchedPercent });
      setView((cur) => ({ ...cur, percent: Math.max(cur.percent, p.watchedPercent) }));
    },
    onTrouble: (trouble) => patch({ trouble }),
    isHeld: isChecking,
  });

  const startSec = useRef(view.positionSec);
  useEffect(() => {
    if (person === null || owner.current !== null) return;
    owner.current = person;
    const held = kept.get(stepId);
    if (!held) return;
    setView((cur) => ({ ...cur, percent: Math.max(cur.percent, held.percent) }));
    // A podcast already started or moved keeps its place.
    if (restore.current === null || at.current !== startSec.current) return;
    at.current = restore.current = placeOf(track, held.positionSec);
    patch({ positionSec: at.current });
  }, [person, patch, stepId, track]);
  useEffect(() => {
    if (!checking) release();
  }, [checking, release]);

  const start = useCallback(() => {
    wants.current = true;
    onStart(stepId);
    patch({ playing: true, failed: false });
    // A refusal of the browser to play; a media failure comes as `error`.
    el.current?.play().catch((e: unknown) => {
      if (!(e instanceof DOMException) || e.name !== "NotAllowedError") return;
      wants.current = false;
      patch({ playing: false });
    });
  }, [onStart, patch, stepId]);

  /**
   * EARS-22 — a signed address lives for minutes: a media error reads the
   * podcast's step again and goes on from the same place. Once per address that
   * played nothing: then the failure is shown.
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
      const { body } = await createLearningClient().step(stepId);
      const audio = el.current;
      if (!audio) return;
      if (body.type !== "podcast") return fail();
      audio.src = body.mediaUrl;
      audio.load();
      if (wants.current) start();
    } catch {
      if (el.current) fail();
    } finally {
      renewing.current = false;
    }
  }, [patch, start, stepId]);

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
    register(stepId, {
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
    return () => register(stepId, null);
  }, [register, stepId, start, renew, retryNow, patch, failed]);

  useEffect(() => onView(stepId, view), [onView, stepId, view]);
  useEffect(() => () => onView(stepId, null), [onView, stepId]);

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
          },
        ]
      : [];
  return step.companion ? [...own, step.companion] : own;
};

/** The step screen names its podcasts: the same ones play on, the others stop. */
export function useShownPodcasts(
  step: LearningStepRead | null,
  onChanged: (changed: readonly unknown[]) => void,
  onSwitched: () => Promise<void>,
) {
  const controls = useContext(ControlsContext);
  const any = tracksOf(step).length > 0;
  useEffect(() => controls?.show(tracksOf(step), onChanged), [controls, step, onChanged]);
  useEffect(() => {
    if (any) controls?.opened(onSwitched);
  }, [controls, any, onSwitched]);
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
  const { stepId } = track;
  const playRef = useRef<HTMLButtonElement | null>(null);
  return {
    playRef,
    view:
      views[stepId] ??
      (foreign
        ? { ...startOf(track), positionSec: 0, percent: 0, trouble: foreign === "reload" ? foreign : null }
        : startOf(track)),
    toggle: () => controls.player(stepId)?.toggle(),
    seek: (sec: number) => controls.player(stepId)?.seek(sec),
    // The two ways out of an error go with it: the focus moves to «Слушать».
    retry: () => {
      playRef.current?.focus();
      controls.player(stepId)?.toggle();
    },
    resend: () => {
      playRef.current?.focus();
      controls.player(stepId)?.resend();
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
export function CompanionBar({ companion }: { companion: LearningCompanionRead }) {
  const { playRef, view, toggle, retry, resend } = usePodcast(companion);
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
