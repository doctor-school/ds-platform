"use client";

import NextLink from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { LearningStepRead } from "@ds/schemas";
import { expertInitials } from "@ds/schemas";
import { Alert, Avatar, Badge, Button, cn, interactiveBase } from "@ds/design-system";
import { RecordingPlayer, type RecordingPlayerControl } from "@ds/event-page/recording-player";

import { LearningClientError, newLearningEventId } from "../client/index";
import { reportFact, useReaderGone } from "./fact-report";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C, SERIES_COPY as S, clockText } from "./learning-ui-copy";
import {
  REPORT_RETRY_FIRST_MS,
  REPORT_RETRY_MAX_MS,
  usePositionReporter,
  type PositionProgress,
} from "./position-reporter";

// 024 EARS-39…41 (#4517) — the `interactive-series` step per
// `design-source/doctor-series.dc.html`: the intro (9:16, seekable, no
// weight), the choice over its paused frame, the chosen branch, the closing
// screen and its resume form, and the `immersive` presentation of the same
// step. Positions go out through the one reporter of the `video` step
// (`usePositionReporter`, EARS-10) with the part's id (EARS-37). No
// «Пропустить», no game layer: the website's series skips nothing.

/**
 * The canvas option control (`optStyle`): a card row with the expert's photo,
 * name and approach and an arrow, over the dark choice scrim. The DS `Button`
 * is not used: its variants centre one line of label and pin svgs to 16 px
 * (the same reason as `test-question.tsx` `orderButton`).
 */
const optionButton = cn(
  interactiveBase,
  "flex min-h-11 w-full items-center gap-3 border-2 border-border bg-card p-3 text-left text-foreground shadow-btn hover:border-primary",
);

/** The canvas «Свернуть» on the dark stage (`immersive`): no DS variant sits on `neutral-950`. */
const collapseButton = cn(
  interactiveBase,
  "inline-flex min-h-11 flex-none items-center gap-2 border-2 border-neutral-alpha-50 bg-transparent px-3 py-2 text-sm font-extrabold text-white hover:border-white",
);

type SeriesBodyRead = Extract<LearningStepRead["body"], { type: "interactive-series" }>;
type SeriesPart = SeriesBodyRead["intro"];
type SeriesOption = SeriesBodyRead["options"][number];

type Phase =
  | { kind: "intro"; started: boolean }
  // `fromIntro`: the intro just ended under it (its frame stays, paused); reopened
  // from the closing screen the choice stands over a still frame — no replay.
  | { kind: "choice"; fromIntro: boolean }
  | { kind: "branch"; partId: string; startSec: number }
  | { kind: "closing"; lastPartId: string };

type Progress = Record<string, { positionSec: number; watchedPercent: number }>;

const progressOf = (body: SeriesBodyRead): Progress =>
  Object.fromEntries(
    [body.intro, ...body.options].map((p) => [p.partId, { positionSec: p.positionSec, watchedPercent: p.watchedPercent }]),
  );

/** A part watched to its end (the branch counts the step, EARS-38). */
const watchedEnd = (p: Progress, partId: string) => (p[partId]?.watchedPercent ?? 0) >= 100;

/**
 * EARS-40 — where the step opens: a done series replays from the intro; a
 * not-done one holding a chosen branch short of its end opens at the closing
 * screen's resume form; one with nothing chosen starts the intro over.
 */
function initialPhase(body: SeriesBodyRead): Phase {
  if (body.done) return { kind: "intro", started: false };
  const p = progressOf(body);
  const chosen = body.options.filter((o) => o.chosen);
  if (chosen.length === 0) return { kind: "intro", started: false };
  const open = chosen.filter((o) => !watchedEnd(p, o.partId));
  const last =
    open.find((o) => o.partId === body.firstChosenPartId) ?? open[0] ?? chosen.find((o) => o.partId === body.firstChosenPartId) ?? chosen[0]!;
  return { kind: "closing", lastPartId: last.partId };
}

export function SeriesBody({
  step,
  reader,
  body,
  onChanged,
  lessonNo,
  stepNo,
  stepCount,
  nextHref,
  pathHref,
  preview = false,
  onHoldsNext,
}: {
  /** The step's id, title and completion sentence (the admin preview builds them from the draft). */
  step: { step: Pick<LearningStepRead["step"], "id" | "title" | "completionSentence"> };
  /** EARS-10 — the step read's; undefined only in the preview. */
  reader: string | undefined;
  body: SeriesBodyRead;
  onChanged: (changed: readonly unknown[]) => void;
  lessonNo: number;
  stepNo: number;
  stepCount: number;
  nextHref: string | null;
  pathHref: string;
  /** EARS-42 — the admin preview: the same presentation, recording no fact and leaving no way out. */
  preview?: boolean;
  /** Whether the series' closing screen holds the step's «Дальше» (the host footer then shows none). */
  onHoldsNext?: (holds: boolean) => void;
}) {
  const hydrated = useHydrated();
  const stepId = step.step.id;
  const [phase, setPhase] = useState<Phase>(() => initialPhase(body));
  const [progress, setProgress] = useState<Progress>(() => progressOf(body));
  const [clock, setClock] = useState(0);
  const [immersive, setImmersive] = useState(false);
  const [busy, setBusy] = useState(false);
  const partsHeading = useId();
  const choiceHeading = useId();
  const collapseRef = useRef<HTMLButtonElement | null>(null);
  const expandRef = useRef<HTMLButtonElement | null>(null);
  const wasImmersive = useRef(false);

  // A re-read (a fact that changed a status) carries the server's progress:
  // the furthest of it and what this screen already showed stays.
  useEffect(() => {
    setProgress((cur) => {
      const next = { ...cur };
      for (const [id, v] of Object.entries(progressOf(body)))
        if (!next[id] || v.watchedPercent >= next[id]!.watchedPercent) next[id] = v;
      return next;
    });
  }, [body]);

  // EARS-41 — focus follows the switch: «Свернуть» on the stage, «На весь
  // экран» back on the step; the page under the stage does not scroll.
  useEffect(() => {
    if (immersive) {
      collapseRef.current?.focus();
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setImmersive(false);
      };
      window.addEventListener("keydown", onKey);
      wasImmersive.current = true;
      return () => {
        document.body.style.overflow = prev;
        window.removeEventListener("keydown", onKey);
      };
    }
    if (wasImmersive.current) expandRef.current?.focus();
    wasImmersive.current = false;
    return undefined;
  }, [immersive]);

  const onProgress = useCallback((p: PositionProgress) => {
    if (!p.partId) return;
    const id = p.partId;
    setProgress((cur) => ({ ...cur, [id]: { positionSec: p.positionSec, watchedPercent: p.watchedPercent } }));
  }, []);

  // EARS-37 — the pick in flight or waiting for its retry. A retried pick keeps
  // its event id (the server answers it `duplicate`); a different pick starts anew.
  const pick = useRef<{ partId: string; eventId: string } | null>(null);
  const pickRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pickBackoff = useRef(REPORT_RETRY_FIRST_MS);
  const [pickFailed, setPickFailed] = useState(false);
  const alive = useRef(true);
  const cancelPick = useCallback(() => {
    if (pickRetry.current) clearTimeout(pickRetry.current);
    pickRetry.current = null;
    pick.current = null;
    pickBackoff.current = REPORT_RETRY_FIRST_MS;
    setPickFailed(false);
  }, []);
  // EARS-10 — another person, or nobody, is signed in: nothing more is sent or
  // shown as watched. The step screen says so, and the stage would cover it.
  const gone =
    useReaderGone(reader, () => {
      cancelPick();
      setImmersive(false);
    }) !== null;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (pickRetry.current) clearTimeout(pickRetry.current);
      pickRetry.current = null;
    };
  }, []);

  /**
   * EARS-37 — a pick records `branch-chosen` and the branch plays from its
   * start only once the server accepted it — `recorded`, `duplicate`, or
   * `not-recorded` for a branch already chosen (EARS-21): no branch position
   * can go out ahead of its pick. Until then the choice stays open
   * with the error; a network error, a 5xx or a 429 is retried on its own after
   * the reporter's backoff, and a pick made again goes out at once.
   */
  const choose = useCallback(
    (partId: string) => {
      if (preview) {
        setClock(0);
        setPhase({ kind: "branch", partId, startSec: 0 });
        return;
      }
      if (gone) return;
      if (pickRetry.current) clearTimeout(pickRetry.current);
      pickRetry.current = null;
      if (pick.current?.partId !== partId) {
        pick.current = { partId, eventId: newLearningEventId(stepId) };
        pickBackoff.current = REPORT_RETRY_FIRST_MS;
      }
      const current = pick.current;
      setBusy(true);
      void reportFact(reader, {
        eventId: current.eventId,
        stepId,
        source: "web",
        kind: "branch-chosen",
        clientOccurredAt: new Date().toISOString(),
        data: { partId },
      })
        .then((res) => {
          if (!alive.current || pick.current !== current) return;
          pick.current = null;
          pickBackoff.current = REPORT_RETRY_FIRST_MS;
          setPickFailed(false);
          onChanged(res.changed);
          setClock(0);
          setPhase({ kind: "branch", partId, startSec: 0 });
        })
        .catch((e: unknown) => {
          if (!alive.current || pick.current !== current) return;
          setPickFailed(true);
          const transient = !(e instanceof LearningClientError) || e.status >= 500 || e.status === 429;
          if (!transient) return;
          const wait = pickBackoff.current;
          pickBackoff.current = Math.min(wait * 2, REPORT_RETRY_MAX_MS);
          pickRetry.current = setTimeout(() => {
            pickRetry.current = null;
            if (alive.current && pick.current === current) chooseRef.current(partId);
          }, wait);
        })
        .finally(() => {
          if (alive.current) setBusy(false);
        });
    },
    [stepId, reader, onChanged, preview, gone],
  );
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  const pickError = pickFailed ? <Alert variant="danger">{C.actionFailed}</Alert> : null;

  const options = body.options;
  const n = options.length;
  const introNow = phase.kind === "intro";
  const branch = phase.kind === "branch" ? (options.find((o) => o.partId === phase.partId) ?? null) : null;
  const branchNo = branch ? options.indexOf(branch) + 1 : 0;
  const playingPart: SeriesPart | null =
    phase.kind === "branch" ? branch : (phase.kind === "choice" && phase.fromIntro) || (introNow && phase.started) ? body.intro : null;
  const partDuration = playingPart?.durationSec ?? body.intro.durationSec;
  const watchedPct = playingPart ? (progress[playingPart.partId]?.watchedPercent ?? 0) : 0;

  const optionState = (o: SeriesOption): "now" | "done" | "paused" | "none" => {
    if (branch?.partId === o.partId) return "now";
    if (watchedEnd(progress, o.partId)) return "done";
    if (o.chosen && (progress[o.partId]?.positionSec ?? 0) > 0) return "paused";
    return "none";
  };
  const introState: "now" | "done" | "none" =
    introNow && phase.started ? "now" : !introNow || watchedEnd(progress, body.intro.partId) ? "done" : "none";

  const im = immersive;
  const muted = im ? "text-neutral-alpha-62" : "text-muted-foreground";

  const stateMark = (state: "now" | "done" | "paused" | "none", partId: string) =>
    gone ? null : state === "done" ? (
      <Badge variant="success">{S.state.done}</Badge>
    ) : state === "now" ? (
      <span className={cn("text-sm font-extrabold", im ? "text-white" : "text-primary-action")}>{S.state.now}</span>
    ) : (
      <span className={cn("text-sm font-semibold tabular-nums", muted)}>
        {state === "paused" ? S.state.paused(progress[partId]?.positionSec ?? 0) : S.state.none}
      </span>
    );

  const photo = (o: SeriesOption) =>
    o.expert.photo ? (
      <img
        src={o.expert.photo.url}
        alt={o.expert.photo.alt}
        className="size-10 flex-none object-cover"
      />
    ) : (
      <Avatar variant="tint" aria-hidden="true" className="flex-none">
        {expertInitials(o.expert.name)}
      </Avatar>
    );

  const showWatched = (o: SeriesOption) => !gone && watchedEnd(progress, o.partId);
  const pickLabel = (o: SeriesOption) => {
    const { name, photo } = o.expert;
    const speaker = photo ? name : [expertInitials(name), name].filter(Boolean).join(" ");
    const label = S.pick(speaker, o.approach);
    return showWatched(o) ? `${label}. ${S.state.done}` : label;
  };

  const expandButton = (
    <Button
      ref={expandRef}
      type="button"
      variant="outline"
      size="icon"
      aria-label={S.expand}
      title={S.expand}
      onClick={() => setImmersive(true)}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" aria-hidden="true">
        <path d="M14 4h6v6M10 20H4v-6M20 4l-6 6M4 20l6-6" />
      </svg>
    </Button>
  );

  // ── the closing screen (EARS-39) and its resume form (EARS-40) ──
  const closingLast = phase.kind === "closing" && !gone ? (options.find((o) => o.partId === phase.lastPartId) ?? options[0]!) : null;
  const closingResuming =
    closingLast !== null && !watchedEnd(progress, closingLast.partId) && (progress[closingLast.partId]?.positionSec ?? 0) > 0;
  // Canvas parity (`doctor-series.dc.html` `cl.showNext` / `footNext`): the
  // closing screen holds the step's one «Дальше» in its own actions; under
  // the resume form it stays the host footer's.
  const holdsNext = closingLast !== null && !closingResuming && !preview;
  useEffect(() => onHoldsNext?.(holdsNext), [holdsNext, onHoldsNext]);
  const closing = (() => {
    if (closingLast === null) return null;
    const last = closingLast;
    const lastWatched = watchedEnd(progress, last.partId);
    const lastPos = progress[last.partId]?.positionSec ?? 0;
    const resuming = closingResuming;
    const allWatched = options.every((o) => watchedEnd(progress, o.partId));
    const others = options.filter((o) => !watchedEnd(progress, o.partId) && !(resuming && o.partId === last.partId));
    const otherOne = others.length === 1 ? others[0]! : null;
    const title = allWatched ? S.closing.allTitle(n) : lastWatched ? S.closing.oneTitle : resuming ? S.closing.resumeTitle : S.closing.notCounted;
    const text = allWatched
      ? S.closing.allText(n)
      : lastWatched
        ? S.closing.oneText(last.expert.name, last.approach, otherOne ? { name: otherOne.expert.name, approach: otherOne.approach } : null)
        : resuming
          ? S.closing.resumeText(lastPos, last.expert.name, last.approach)
          : S.closing.notWatchedText(last.expert.name, last.approach);
    return (
      <div
        className={cn(
          "flex flex-col items-start gap-4",
          im ? "w-full max-w-xl self-start border-2 border-border bg-card p-6 text-foreground" : "max-w-2xl",
        )}
      >
        {body.done ? <Badge variant="success">{S.closing.counted}</Badge> : <Badge variant="label">{S.closing.notCounted}</Badge>}
        <h3 className="m-0 text-2xl font-extrabold leading-tight">{title}</h3>
        <p className="m-0 text-base leading-prose">{text}</p>
        {body.done ? null : <Alert variant="info">{S.closing.rule}</Alert>}
        <ul aria-label={S.closing.heard} className="m-0 flex list-none flex-col self-stretch border-2 border-border p-0">
          {options.map((o, i) => {
            const st = optionState(o);
            return (
              <li
                key={o.partId}
                className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3", i > 0 && "border-t border-hairline")}
              >
                {photo(o)}
                <span className="flex min-w-0 flex-1 basis-36 flex-col gap-0.5">
                  {o.expert.name ? <span className="break-words text-base font-extrabold leading-snug">{o.expert.name}</span> : null}
                  <span className="text-sm font-semibold text-muted-foreground">{o.approach}</span>
                </span>
                {st === "done" ? (
                  <Badge variant="success">{S.state.done}</Badge>
                ) : (
                  <span className="text-sm font-semibold tabular-nums text-muted-foreground">
                    {st === "paused" ? S.state.paused(progress[o.partId]?.positionSec ?? 0) : S.state.none}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {pickError}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {resuming ? (
            <Button
              type="button"
              disabled={!hydrated}
              onClick={() => {
                cancelPick();
                setClock(lastPos);
                setPhase({ kind: "branch", partId: last.partId, startSec: lastPos });
              }}
            >
              {S.closing.resume(lastPos)}
            </Button>
          ) : null}
          {otherOne ? (
            <Button type="button" variant="outline" disabled={!hydrated || busy} onClick={() => choose(otherOne.partId)}>
              {S.closing.other}
            </Button>
          ) : others.length >= 2 ? (
            <Button type="button" variant="outline" disabled={!hydrated} onClick={() => setPhase({ kind: "choice", fromIntro: false })}>
              {S.closing.choose}
            </Button>
          ) : null}
          {resuming || preview ? null : (
            <Button asChild variant={nextHref ? "default" : "outline"}>
              <NextLink href={nextHref ?? pathHref}>{nextHref ? C.next : C.toPath}</NextLink>
            </Button>
          )}
        </div>
      </div>
    );
  })();

  // ── the player, the choice over its paused frame and the parts (EARS-39) ──
  const sideText = introNow
    ? S.side.intro
    : phase.kind === "choice"
      ? S.side.choice
      : branch
        ? S.side.branch(branch.expert.name, branch.approach)
        : "";

  const play = phase.kind === "closing" ? null : (
    <div className={cn("flex gap-6", im ? "flex-col lg:flex-row lg:items-start lg:justify-center lg:gap-10" : "flex-col lg:flex-row lg:items-start")}>
      <div
        role="region"
        aria-label={S.region}
        className={cn("flex w-full flex-none flex-col gap-2", im ? "lg:w-90" : "lg:w-80")}
      >
        <div className="relative">
          {playingPart ? (
            <SeriesPlayer
              key={`${playingPart.partId}:${phase.kind === "branch" ? phase.startSec : 0}`}
              part={playingPart}
              title={step.step.title}
              stepId={stepId}
              reader={reader}
              startSec={phase.kind === "branch" ? phase.startSec : 0}
              silent={preview}
              onChanged={onChanged}
              onProgress={onProgress}
              onTime={setClock}
              onEnd={() =>
                setPhase((cur) =>
                  gone
                    ? cur
                    : cur.kind === "intro"
                    ? { kind: "choice", fromIntro: true }
                    : cur.kind === "branch"
                      ? { kind: "closing", lastPartId: cur.partId }
                      : cur,
                )
              }
            />
          ) : phase.kind === "choice" ? (
            <div aria-hidden="true" className="aspect-9/16 w-full border-2 border-border bg-primary-surface" />
          ) : (
            <div className="flex aspect-9/16 w-full items-center justify-center border-2 border-border bg-primary-surface text-primary-surface-foreground">
              <Button size="lg" disabled={!hydrated || gone} onClick={() => setPhase({ kind: "intro", started: true })}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5l12 7-12 7z" />
                </svg>
                {S.watch}
              </Button>
            </div>
          )}
          {/* canvas parity: the part label lies over the 9:16 frame and never takes the provider's clicks */}
          <div
            data-part-label=""
            className={cn(
              "pointer-events-none absolute left-0 top-0 z-20 flex flex-col gap-0.5 bg-linear-to-b from-neutral-950/60 to-transparent p-3 pb-6 text-white",
              phase.kind === "choice" ? "right-14" : "right-0",
            )}
          >
            <span className="flex flex-wrap gap-x-3 gap-y-1 text-eyebrow font-extrabold uppercase tracking-eyebrow">
              <span>{branch ? S.optionLabel(branchNo, n) : S.intro}</span>
              {phase.kind === "choice" ? <span>{S.paused}</span> : null}
            </span>
            {branch ? (
              <span className="text-sm font-semibold leading-snug">
                {[branch.expert.name, branch.approach].filter(Boolean).join(" · ")}
              </span>
            ) : null}
          </div>
          {phase.kind === "choice" ? (
            <div
              role="group"
              aria-labelledby={choiceHeading}
              className="absolute inset-0 z-10 flex flex-col justify-end gap-3 overflow-y-auto bg-neutral-950/60 p-4 text-white"
            >
              {im ? null : <div className="absolute right-3 top-3">{expandButton}</div>}
              <h3 id={choiceHeading} className="m-0 text-2xl font-extrabold leading-tight">
                {body.choice.heading}
              </h3>
              <p className="m-0 text-sm font-semibold leading-prose">{body.choice.prompt}</p>
              {pickError}
              {options.map((o) => (
                <button
                  key={o.partId}
                  type="button"
                  disabled={!hydrated || busy || gone}
                  aria-label={pickLabel(o)}
                  onClick={() => choose(o.partId)}
                  className={optionButton}
                >
                  {photo(o)}{" "}
                  <span className="flex min-w-0 flex-auto flex-col gap-0.5">
                    {o.expert.name ? <span className="break-words text-base font-extrabold leading-snug">{o.expert.name}</span> : null}{" "}
                    <span className="text-sm font-semibold text-muted-foreground">{o.approach}</span>
                  </span>{" "}
                  {showWatched(o) ? <Badge variant="success">{S.state.done}</Badge> : null}
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" aria-hidden="true" className="flex-none">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {playingPart && phase.kind !== "choice" && !gone ? (
          <div className={cn("flex items-center gap-3 text-xs font-bold tabular-nums", im ? "px-4 lg:px-0" : undefined)}>
            <span>{clockText(clock)}</span>
            <span role="img" aria-label={S.watched(watchedPct)} className={cn("h-1 flex-1", im ? "bg-neutral-alpha-16" : "bg-muted")}>
              <span className="block h-full bg-primary-action" style={{ width: `${watchedPct}%` }} />
            </span>
            <span>{clockText(partDuration)}</span>
            {im ? null : expandButton}
          </div>
        ) : null}
      </div>

      <div className={cn("flex min-w-0 flex-1 basis-64 flex-col gap-4", im ? "px-4 lg:max-w-sm lg:flex-none lg:px-0 lg:pt-4" : undefined)}>
        <p className="m-0 text-base leading-prose">{sideText}</p>
        <div>
          <div id={partsHeading} className={cn("text-eyebrow font-extrabold uppercase tracking-eyebrow", muted)}>
            {S.parts}
          </div>
          <ol
            aria-labelledby={partsHeading}
            className={cn("m-0 mt-2 flex list-none flex-col p-0", im ? "border border-neutral-alpha-16" : "border-2 border-border")}
          >
            <li className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3", introState === "now" && (im ? "bg-neutral-alpha-10" : "bg-tint"))}>
              <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                <span className="text-sm font-extrabold leading-snug">{S.intro}</span>
                <span className={cn("text-caption font-semibold tabular-nums", muted)}>{S.introMeta(body.intro.durationSec)}</span>
              </span>
              {stateMark(introState, body.intro.partId)}
            </li>
            {options.map((o) => {
              const st = optionState(o);
              return (
                <li
                  key={o.partId}
                  className={cn(
                    "flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3",
                    im ? "border-t border-neutral-alpha-16" : "border-t border-hairline",
                    st === "now" && (im ? "bg-neutral-alpha-10" : "bg-tint"),
                  )}
                >
                  <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                    <span className="break-words text-sm font-extrabold leading-snug">{S.partTitle(o.expert.name, o.approach)}</span>
                    <span className={cn("text-caption font-semibold tabular-nums", muted)}>{S.optionMeta(o.durationSec)}</span>
                  </span>
                  {stateMark(st, o.partId)}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );

  // EARS-41 — one tree for both presentations: the stage is this same element
  // fixed over the page, so the player's frame is never re-mounted (the part,
  // the position and whether it plays carry over) and the route stays.
  return (
    <div
      data-testid={im ? "series-immersive" : undefined}
      className={cn(
        im ? "fixed inset-0 z-50 flex flex-col overflow-y-auto bg-neutral-950 text-white" : "flex flex-col gap-4",
      )}
    >
      {im ? (
        <header className="flex items-center gap-4 border-b border-neutral-alpha-16 px-4 py-3 lg:px-gutter">
          <button
            ref={collapseRef}
            type="button"
            aria-label={S.collapseLabel}
            onClick={() => setImmersive(false)}
            className={collapseButton}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" aria-hidden="true">
              <path d="M4 14h6v6M20 10h-6V4M14 10l6-6M4 20l6-6" />
            </svg>
            <span>{S.collapse}</span>
          </button>
          <div className="flex min-w-0 flex-auto flex-col gap-0.5">
            <span className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-neutral-alpha-62">
              {S.immersiveKicker(lessonNo, stepNo, stepCount)}
            </span>
            <span className="text-base font-extrabold leading-snug">{step.step.title}</span>
          </div>
        </header>
      ) : null}
      <div className={cn(im ? "flex flex-auto flex-col items-center py-6 lg:px-gutter lg:py-8" : undefined)}>
        {play}
        {closing ? <div className={cn(im ? "w-full px-4 lg:px-0" : undefined)}>{closing}</div> : null}
      </div>
      {im ? (
        <footer className="border-t border-neutral-alpha-16 px-4 py-4 lg:px-gutter">
          <p className="m-0 text-caption font-semibold leading-prose text-neutral-alpha-62">{step.step.completionSentence}</p>
        </footer>
      ) : null}
    </div>
  );
}

/** One part on the provider player, keyed by part and start: its own reporter (EARS-10 per part). */
function SeriesPlayer({
  part,
  title,
  stepId,
  reader,
  startSec,
  silent,
  onChanged,
  onProgress,
  onTime,
  onEnd,
}: {
  part: SeriesPart;
  title: string;
  stepId: string;
  reader: string | undefined;
  startSec: number;
  silent: boolean;
  onChanged: (changed: readonly unknown[]) => void;
  onProgress: (p: PositionProgress) => void;
  onTime: (sec: number) => void;
  onEnd: () => void;
}) {
  const reporter = usePositionReporter({
    stepId,
    reader,
    partId: part.partId,
    durationSec: part.durationSec,
    startSec,
    silent,
    onChanged,
    onProgress,
    onEnd,
  });
  const player = useRef<RecordingPlayerControl | null>(null);
  useReaderGone(reader, () => player.current?.pause());
  const onClock = useCallback(
    (sec: number) => {
      onTime(Math.min(Math.floor(sec), part.durationSec));
      reporter.onClock(sec);
    },
    [onTime, part.durationSec, reporter],
  );
  return (
    <RecordingPlayer
      provider={part.provider}
      embedRef={part.embedRef}
      title={title}
      kindLabel={S.playerKind}
      unavailableTitle={C.videoUnavailable.title}
      unavailableBody={C.videoUnavailable.body}
      retryLabel={C.videoUnavailable.retry}
      controlRef={player}
      onClock={onClock}
      onMedia={reporter.onMedia}
      startSec={startSec}
      drmAuthToken={part.drmAuthToken}
      aspect="portrait"
      autoplay
    />
  );
}
