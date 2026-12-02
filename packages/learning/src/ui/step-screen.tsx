"use client";

import NextLink from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type {
  LearningAnswerValue,
  LearningAttempt,
  LearningAttemptResult,
  LearningLessonRead,
  LearningStatusReason,
  LearningStepRead,
} from "@ds/schemas";
import { Alert, Badge, Button, Link, cn } from "@ds/design-system";
import { PointsPlate, type PointsPlateBalances } from "@ds/design-system/blocks";
import { RecordingPlayer, type ProviderMedia } from "@ds/event-page/recording-player";

import {
  LearningClientError,
  createLearningClient,
  newLearningEventId,
  pointsPlateBalances,
} from "../client/index";
import { VIDEO_END_WINDOW_SEC } from "../catalog/video-end-window";
import {
  type LearningHostConfig,
  coursePathHref,
  registerHref,
  stepHref,
} from "./host-config";
import {
  ENTRY_TEST_COPY as E,
  LEARNING_UI_COPY as C,
  isRejudgedAttempt,
  lockReasonText,
  statusReasonText,
  stepTypeLabel,
} from "./learning-ui-copy";
import { StatusReasonAlert } from "./node-summary";
import { StepIcon } from "./step-icon";
import { QuestionView, ResultList, initialAnswer } from "./test-question";

// 024 EARS-15, EARS-16, EARS-18 — one screen per step per
// `design-source/doctor-lesson.dc.html` v18: the lesson header, the strip of
// the lesson's steps with their states, the step body by type, the step's and
// the lesson's completion sentences (EARS-17, from the read), and «Дальше»
// WHEN the order allows the next step. A locked step shows its reason only.

/**
 * How much provider playback time passes between two position facts (EARS-10);
 * the end of the media is always reported, so 100 % (D15) is reachable.
 */
export const VIDEO_REPORT_EVERY_SEC = 10;

/**
 * A refused position fact is retried after this wall time, doubling up to
 * {@link REPORT_RETRY_MAX_MS} and back to the start on an accepted one — an API
 * outage meets a bounded trickle of reports, not one per player tick.
 */
export const REPORT_RETRY_FIRST_MS = 10_000;
export const REPORT_RETRY_MAX_MS = 60_000;

export interface StepScreenProps {
  courseSlug: string;
  config: LearningHostConfig;
  lesson: LearningLessonRead;
  stepId: string;
  /** The step read; null for a guest or a locked step. */
  step: LearningStepRead | null;
  /** The 025 balances for the plate (024 design §8); see `CoursePath`. */
  points?: PointsPlateBalances | null;
}

const STRIP_TONE = {
  done: "bg-primary-action text-primary-foreground border-primary-action",
  here: "bg-tint text-tint-foreground border-border shadow-md",
  open: "bg-card text-tint-foreground border-primary",
  closed: "bg-muted text-muted-foreground border-hairline",
} as const;

type Connector = "none" | "reached" | "ahead";

function StripLine({ kind }: { kind: Connector }) {
  return (
    <span
      aria-hidden="true"
      data-connector={kind}
      className={cn(
        "h-0 min-w-1 flex-1 basis-0",
        kind === "reached" && "border-t-4 border-solid border-primary-action",
        kind === "ahead" && "border-t-4 border-dashed border-muted-2",
      )}
    />
  );
}

const noSubscribe = () => () => undefined;

/**
 * False in the server render and until hydration, true after: an action whose
 * handler is client-only is disabled until it can run, so a click before
 * hydration is not swallowed by a button with no handler attached yet.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

/** Called after a fact or a submitted attempt that the server says changed a status. */
type OnChanged = (changed: readonly unknown[]) => void;

export function StepScreen({ courseSlug, config, stepId, ...initial }: StepScreenProps) {
  // EARS-15 / EARS-17 — the screen shows the evaluated state: a fact or an
  // attempt that changes a status (the response's `changed`) re-reads the
  // lesson (the strip), the step («Дальше», the sentences) and the plate in
  // place; the step body keeps its own state (the player keeps playing). A
  // failed re-read keeps what is on screen.
  const [lesson, setLesson] = useState(initial.lesson);
  const [step, setStep] = useState(initial.step);
  const [points, setPoints] = useState(initial.points);
  const lessonId = initial.lesson.lesson.id;
  const hasPlate = initial.points != null;
  const onChanged = useCallback<OnChanged>(
    (changed) => {
      if (changed.length === 0) return;
      const client = createLearningClient();
      void Promise.all([client.lesson(lessonId), client.step(stepId)])
        .then(([l, s]) => {
          setLesson(l);
          setStep(s);
        })
        .catch(() => undefined);
      if (hasPlate)
        void client
          .myPoints()
          .then((a) => setPoints(pointsPlateBalances(a)))
          .catch(() => undefined);
    },
    [lessonId, stepId, hasPlate],
  );
  const l = lesson.lesson;
  const current = lesson.steps.find((s) => s.id === stepId) ?? null;
  const index = lesson.steps.findIndex((s) => s.id === stepId);
  const back = stepHref(config, courseSlug, stepId);
  // EARS-18 — the steps the lesson's entry test holds until it is submitted.
  const held = lesson.signedIn
    ? lesson.steps.flatMap((s, i) =>
        s.state.status === "locked" && s.state.reason.kind === "entry-test" ? [i + 1] : [],
      )
    : [];
  const entryLock =
    current && current.state.status === "locked" && current.state.reason.kind === "entry-test"
      ? current.state.reason
      : null;

  return (
    <div className="bg-background pb-16 text-foreground">
      <section className="px-gutter pt-10">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <nav aria-label={C.here} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Link href={coursePathHref(config, courseSlug)} size="sm" tone="neutral" weight="semibold">
              {C.breadcrumbPath}
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-foreground">{C.lessonLabel(l.number)}</span>
          </nav>
          <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
            {C.lessonEyebrow(
              l.number,
              l.stepCount,
              l.durationMin,
              lesson.steps.some((s) => s.test?.kind === "entry"),
            )}
          </div>
          <h1 className="m-0 text-panel-headline font-extrabold leading-display">{l.title}</h1>
        </div>
      </section>

      <section className="px-gutter pt-8">
        <div className="mx-auto max-w-4xl">
          <ol aria-label={C.stepsLabel} className="m-0 flex list-none items-start p-0">
            {lesson.steps.map((s, i) => {
              const here = s.id === stepId;
              const tone = here
                ? "here"
                : s.state.status === "done"
                  ? "done"
                  : s.state.status === "locked"
                    ? "closed"
                    : "open";
              // Exactly one «Вы здесь»: the step on screen (canvas v18). The
              // evaluated current step elsewhere in the strip is reachable — «Открыт».
              const word = here
                ? C.statusWord.current
                : C.statusWord[s.state.status === "current" ? "open" : s.state.status];
              const label = `Шаг ${i + 1}. ${s.title}. ${word}`;
              const box = cn(
                "inline-flex size-11 flex-none items-center justify-center border-2 no-underline md:size-14",
                STRIP_TONE[tone],
              );
              // The line into a step is solid once that step is reachable, dashed
              // while it is locked; nothing past either end (canvas v18).
              const into = (j: number): Connector =>
                j < 0 || j >= lesson.steps.length
                  ? "none"
                  : lesson.steps[j]!.state.status === "locked"
                    ? "ahead"
                    : "reached";
              return (
                <li key={s.id} className="flex min-w-0 flex-1 basis-0 flex-col items-center gap-2">
                  <div className="flex items-center self-stretch">
                    <StripLine kind={i === 0 ? "none" : into(i)} />
                    {tone === "closed" ? (
                      <span data-step-box role="img" aria-label={label} aria-disabled="true" className={box}>
                        <StepIcon kind={s.type} size={22} />
                      </span>
                    ) : (
                      <Link
                        variant="wrapper"
                        className="flex-none"
                        href={stepHref(config, courseSlug, s.id)}
                        aria-label={label}
                        aria-current={here ? "step" : undefined}
                      >
                        <span data-step-box className={cn(box, "[a:hover>&]:shadow-btn")}>
                          <StepIcon kind={s.type} size={22} />
                        </span>
                      </Link>
                    )}
                    <StripLine kind={into(i + 1)} />
                  </div>
                  <span
                    data-step-caption
                    className={cn(
                      "hidden max-w-full px-1 text-center text-xs leading-tight md:block",
                      here ? "font-extrabold" : "font-semibold",
                      tone === "closed" ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {stepTypeLabel(s)}
                  </span>
                </li>
              );
            })}
          </ol>
          {held.length > 0 ? (
            <p
              data-testid="entry-lock-note"
              className="m-0 mt-4 flex items-center gap-2 text-sm font-semibold leading-snug text-muted-foreground"
            >
              <LockIcon size={16} strokeWidth={2.5} />
              <span>{E.lockNote(Math.min(...held), Math.max(...held))}</span>
            </p>
          ) : null}
        </div>
      </section>

      <section className="px-gutter pt-8">
        <div className="mx-auto max-w-4xl">
          {/* 024 EARS-24 — a rule change reopened the lesson: the reason until the doctor completes it again. */}
          {lesson.signedIn && l.statusReason ? (
            <div className="mb-6">
              <StatusReasonAlert text={statusReasonText(l.statusReason, lesson.steps)} />
            </div>
          ) : null}
          {!lesson.signedIn ? (
            <GuestGate href={registerHref(config, back)} lesson={lesson} />
          ) : current && entryLock ? (
            <EntryLockedStep
              no={index + 1}
              of={lesson.steps.length}
              step={current}
              entry={lesson.steps.find((s) => s.id === entryLock.stepId) ?? null}
              entryNo={lesson.steps.findIndex((s) => s.id === entryLock.stepId) + 1}
              href={stepHref(config, courseSlug, entryLock.stepId)}
            />
          ) : !current || current.state.status === "locked" || !step ? (
            <Alert variant="info">
              {current && current.state.status === "locked"
                ? lockReasonText(current.state.reason)
                : C.errorStep.title}
            </Alert>
          ) : (
            <article className="border-2 border-border bg-card shadow-lg">
              <header className="flex flex-col gap-2 border-b-2 border-border px-6 py-5">
                <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
                  {C.stepKicker(index + 1, lesson.steps.length, step.step)}
                </div>
                <h2 className="m-0 text-xl font-extrabold leading-tight">{step.step.title}</h2>
              </header>
              <div className="flex flex-col gap-4 p-6">
                <StepBody
                  step={step}
                  onChanged={onChanged}
                  statusReason={l.statusReason}
                  steps={lesson.steps}
                  stepId={stepId}
                  config={config}
                  courseSlug={courseSlug}
                />
              </div>
              <footer className="flex flex-wrap items-center gap-4 border-t-2 border-border px-6 py-4">
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                  <p className="m-0 text-caption font-semibold leading-prose text-muted-foreground">
                    {step.step.completionSentence}
                  </p>
                  <p className="m-0 text-caption font-semibold leading-prose text-muted-foreground">
                    {step.lessonCompletionSentence}
                  </p>
                </div>
                {/* The move to the next step or the path is the host's router
                    navigation: the doctor app stays loaded (no full page load). */}
                {step.nextStepId ? (
                  <Button asChild>
                    <NextLink href={stepHref(config, courseSlug, step.nextStepId)}>{C.next}</NextLink>
                  </Button>
                ) : (
                  <Button asChild variant="outline">
                    <NextLink href={coursePathHref(config, courseSlug)}>{C.toPath}</NextLink>
                  </Button>
                )}
              </footer>
            </article>
          )}
        </div>
      </section>

      {points !== undefined ? (
        <section className="px-gutter pt-section">
          <div className="mx-auto max-w-4xl">
            <PointsPlate balances={points} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function GuestGate({ href, lesson }: { href: string; lesson: LearningLessonRead }) {
  return (
    <div className="flex flex-col gap-6">
      {lesson.lesson.description ? (
        <p className="m-0 text-lead leading-prose text-muted-foreground">{lesson.lesson.description}</p>
      ) : null}
      <div id="gate" className="flex flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-tint p-6 shadow-lg">
        <span aria-hidden="true" className="inline-flex flex-none text-tint-foreground">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square">
            <rect x="5" y="11" width="14" height="9" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
        <div className="min-w-0 flex-1 basis-60 text-base font-extrabold leading-snug text-tint-foreground">{C.gate}</div>
        <Button asChild>
          <a href={href}>{C.gateAction}</a>
        </Button>
      </div>
    </div>
  );
}

function LockIcon({ size, strokeWidth }: { size: number; strokeWidth: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="square"
      aria-hidden="true"
      className="flex-none"
    >
      <rect x="5" y="11" width="14" height="9" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

type LessonStep = LearningLessonRead["steps"][number];

/**
 * EARS-15 / EARS-18 — a step the entry test holds, opened directly: the
 * reason, the entry test's facts and the way to it — no content of the step
 * (`doctor-lesson.dc.html` `entryLockedView`).
 */
function EntryLockedStep({
  no,
  of,
  step,
  entry,
  entryNo,
  href,
}: {
  no: number;
  of: number;
  step: LessonStep;
  entry: LessonStep | null;
  entryNo: number;
  href: string;
}) {
  return (
    <article data-testid="entry-locked-step" className="border-2 border-border bg-card shadow-lg">
      <header className="flex flex-col gap-2 border-b-2 border-border px-6 py-5">
        <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
          {C.stepKicker(no, of, step)}
        </div>
        <h2 className="m-0 text-xl font-extrabold leading-tight">{step.title}</h2>
      </header>
      <div className="flex flex-col gap-4 p-6">
        <div className="flex flex-col items-start gap-4 border-2 border-hairline bg-muted p-6 text-foreground">
          <span aria-hidden="true" className="inline-flex text-muted-foreground">
            <LockIcon size={28} strokeWidth={2} />
          </span>
          <div className="text-lg font-extrabold leading-snug">{E.lockedTitle}</div>
          {entry ? (
            <p className="m-0 max-w-xl text-base leading-prose text-muted-foreground">
              {E.lockedBody(entryNo, entry.test?.questionCount ?? 0, entry.durationMin)}
            </p>
          ) : null}
          <Button asChild>
            <NextLink href={href}>{E.toEntry}</NextLink>
          </Button>
        </div>
      </div>
      <footer className="flex flex-wrap items-center gap-4 border-t-2 border-border px-6 py-4">
        <p className="m-0 min-w-0 flex-1 basis-64 text-caption font-semibold leading-prose text-muted-foreground">
          {E.lockedRule}
        </p>
      </footer>
    </article>
  );
}

interface TestContext {
  /** The lesson's steps: a corrective step of this lesson is named in the result (EARS-19). */
  steps: LearningLessonRead["steps"];
  /** The test step on screen: the entry test's result names the step after it (EARS-18). */
  stepId: string;
  config: LearningHostConfig;
  courseSlug: string;
}

function StepBody({
  step,
  onChanged,
  statusReason,
  ...test
}: { step: LearningStepRead; onChanged: OnChanged; statusReason: LearningStatusReason | undefined } & TestContext) {
  switch (step.body.type) {
    case "video":
      return <VideoBody step={step} body={step.body} onChanged={onChanged} />;
    case "download":
      return <DownloadBody step={step} body={step.body} onChanged={onChanged} />;
    case "test":
      return (
        <TestBody
          body={step.body}
          durationMin={step.step.durationMin}
          onChanged={onChanged}
          statusReason={statusReason}
          {...test}
        />
      );
  }
}

type Body<T extends LearningStepRead["body"]["type"]> = Extract<LearningStepRead["body"], { type: T }>;

/**
 * EARS-16 / EARS-10 — the 006 provider embed played exactly as a 014
 * recording (`RecordingPlayer`); the position reported is the provider
 * player's own clock (`onClock`), every {@link VIDEO_REPORT_EVERY_SEC} s of
 * playback and at the end; the server clamps it to the media length and to
 * `progress.maxPlaybackRate` / `progress.slackSec`. A provider with no clock
 * (cdnvideo, #4055) plays but reports nothing.
 */
function VideoBody({
  step,
  body,
  onChanged,
}: {
  step: LearningStepRead;
  body: Body<"video">;
  onChanged: OnChanged;
}) {
  const hydrated = useHydrated();
  const [playing, setPlaying] = useState(false);
  const [watched, setWatched] = useState(body.watchedPercent);
  // The player position last attempted. The cadence is measured on the
  // player's own clock, never on the server's clamped answer: after a forward
  // seek that answer stays below the clock, and measuring from it would send on
  // every tick. A refused attempt does not reset it either.
  const sent = useRef(body.positionSec);
  // #4060 — the longest media length the provider's own player reported
  // (whole seconds), or null: a shorter one reported later — a partial or
  // streaming length, an ad's — never shortens the media. The step ends at the
  // shorter of it and the read's length; the server decides how far it may
  // shorten the target.
  const media = useRef<number | null>(null);
  const endSec = useCallback(
    () => (media.current === null ? body.durationSec : Math.min(media.current, body.durationSec)),
    [body.durationSec],
  );
  // The newest position the player reported: what a retry sends.
  const latest = useRef(body.positionSec);
  const sending = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoff = useRef(REPORT_RETRY_FIRST_MS);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (retry.current) clearTimeout(retry.current);
      retry.current = null;
    };
  }, []);

  // A report is due when the clock moved VIDEO_REPORT_EVERY_SEC since the last
  // attempt (a seek back included), or the end was reached past it. A
  // completion the server allows only later is not polled for: a replay
  // reports it again.
  const due = useCallback(
    (position: number) =>
      Math.abs(position - sent.current) >= VIDEO_REPORT_EVERY_SEC ||
      (position >= endSec() - VIDEO_END_WINDOW_SEC && position > sent.current),
    [endSec],
  );

  const report = useCallback(
    (first: number) => {
      const attempt = (positionSec: number) => {
        if (retry.current) clearTimeout(retry.current);
        retry.current = null;
        sent.current = positionSec;
        sending.current = true;
        createLearningClient()
          .recordFact({
            eventId: newLearningEventId(step.step.id),
            stepId: step.step.id,
            source: "web",
            kind: "position",
            clientOccurredAt: new Date().toISOString(),
            // The length goes out only with the end of the media: the server
            // keeps a length only when the position has reached it.
            data:
              media.current === null ||
              positionSec < media.current - VIDEO_END_WINDOW_SEC
                ? { positionSec }
                : { positionSec, mediaDurationSec: media.current },
          })
          // The bar shows what the server accepted after its clamp.
          .then((res) => {
            backoff.current = REPORT_RETRY_FIRST_MS;
            onChanged(res.changed);
            if (res.progress) setWatched(res.progress.watchedPercent);
          })
          // A failed report changes nothing on screen. A network error, a 5xx
          // or a 429 retries the newest position after the backoff, so the end
          // still goes out once the API is back with the player stopped; a
          // tick report meanwhile replaces it. Any other refusal (401/403/422…)
          // is final for that position: retrying it cannot change the answer.
          .catch((e: unknown) => {
            if (!alive.current) return;
            const transient =
              !(e instanceof LearningClientError) || e.status >= 500 || e.status === 429;
            if (!transient) return;
            const wait = backoff.current;
            backoff.current = Math.min(wait * 2, REPORT_RETRY_MAX_MS);
            retry.current = setTimeout(() => {
              retry.current = null;
              if (alive.current && !sending.current) attempt(latest.current);
            }, wait);
          })
          // A position the player reached while this report was in flight
          // (the end, with the player then stopped) goes out now — no tick
          // may come to carry it.
          .finally(() => {
            sending.current = false;
            if (alive.current && !retry.current && due(latest.current)) attempt(latest.current);
          });
      };
      attempt(first);
    },
    [step.step.id, onChanged, due],
  );

  const onClock = useCallback(
    (sec: number) => {
      const end = endSec();
      const position = Math.min(Math.floor(sec), end);
      const atEnd = position >= end - VIDEO_END_WINDOW_SEC;
      latest.current = atEnd ? end : position;
      if (sending.current || !due(position)) return;
      report(latest.current);
    },
    [endSec, report, due],
  );

  // #4060 — the provider's media length and «ended». Fallback: an «ended»
  // with no length ever reported sends the last clock position as
  // `mediaDurationSec` — a client-derived length, not the provider's; the
  // player is at its end, and the server floors it at half the typed length.
  const onMedia = useCallback(
    (m: ProviderMedia) => {
      if (m.durationSec !== null && Math.floor(m.durationSec) >= 1)
        media.current = Math.max(media.current ?? 0, Math.floor(m.durationSec));
      if (!m.ended) return;
      if (media.current === null && latest.current >= 1) media.current = latest.current;
      const end = endSec();
      latest.current = end;
      if (sending.current || !due(end)) return;
      report(end);
    },
    [endSec, report, due],
  );

  return (
    <div className="flex flex-col gap-3">
      {playing ? (
        <RecordingPlayer
          provider={body.provider}
          embedRef={body.embedRef}
          title={step.step.title}
          kindLabel={C.videoKind}
          unavailableTitle={C.videoUnavailable.title}
          unavailableBody={C.videoUnavailable.body}
          retryLabel={C.videoUnavailable.retry}
          onClock={onClock}
          onMedia={onMedia}
          // EARS-16 — the tap that mounted the player is the doctor's intent to
          // watch: it starts playing, no second tap on the provider's button.
          autoplay
        />
      ) : (
        <div className="relative flex aspect-video items-center justify-center border-2 border-border bg-primary-surface text-primary-surface-foreground">
          <Button size="lg" disabled={!hydrated} onClick={() => setPlaying(true)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5l12 7-12 7z" />
            </svg>
            {C.watch}
          </Button>
        </div>
      )}
      <div className="flex items-center gap-3 text-xs font-bold tabular-nums">
        <span role="img" aria-label={C.watched(watched)} className="h-1 flex-1 bg-muted">
          <span className="block h-full bg-primary-action" style={{ width: `${watched}%` }} />
        </span>
        <span>{C.watched(watched)}</span>
      </div>
    </div>
  );
}

/** EARS-16 — «Скачать»: the signed read; opening it records `opened` (EARS-10). */
function DownloadBody({
  step,
  body,
  onChanged,
}: {
  step: LearningStepRead;
  body: Body<"download">;
  onChanged: OnChanged;
}) {
  const hydrated = useHydrated();
  const [opened, setOpened] = useState(body.opened);
  const open = () => {
    void createLearningClient()
      .recordFact({
        eventId: newLearningEventId(step.step.id),
        stepId: step.step.id,
        source: "web",
        kind: "opened",
        clientOccurredAt: new Date().toISOString(),
        data: {},
      })
      .then((res) => {
        setOpened(true);
        onChanged(res.changed);
      })
      .catch(() => undefined);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-section p-6">
      <span aria-hidden="true" className="inline-flex flex-none text-foreground">
        <StepIcon kind="download" size={40} />
      </span>
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
        <span className="text-base font-extrabold">{body.fileName}</span>
        <span className="text-sm font-semibold text-muted-foreground">{C.fileMeta(step.step.file?.format ?? null, body.fileSizeBytes)}</span>
        {opened ? <Badge variant="success">{C.opened}</Badge> : null}
      </div>
      {hydrated ? (
        <Button asChild>
          <a href={body.mediaUrl} target="_blank" rel="noopener noreferrer" download={body.fileName} onClick={open}>
            {C.download}
          </a>
        </Button>
      ) : (
        // Before hydration the link would open the file without recording `opened`.
        <Button disabled>{C.download}</Button>
      )}
    </div>
  );
}

/**
 * EARS-18 / EARS-34 / EARS-19 — the exit test: start (an open attempt comes
 * back), one question at a time in its format, submit the answers in the
 * shapes of EARS-33, the result against the threshold with every question's
 * answer, correct answer and explanation.
 */
function TestBody({
  body,
  durationMin,
  onChanged,
  statusReason,
  steps,
  stepId,
  config,
  courseSlug,
}: {
  body: Body<"test">;
  durationMin: number;
  onChanged: OnChanged;
  statusReason: LearningStatusReason | undefined;
} & TestContext) {
  const hydrated = useHydrated();
  const [attempt, setAttempt] = useState<LearningAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, LearningAnswerValue>>({});
  const [q, setQ] = useState(0);
  const [result, setResult] = useState<{ attempt: LearningAttempt; result: LearningAttemptResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setAttempt(await createLearningClient().startAttempt(body.testId));
      setAnswers({});
      setQ(0);
      setResult(null);
    } catch (e) {
      setError(
        e instanceof LearningClientError && e.code === "LEARNING_ATTEMPT_UNAVAILABLE"
          ? C.unavailableTest
          : C.actionFailed,
      );
    } finally {
      setBusy(false);
    }
  };

  const submit = async (all: Record<string, LearningAnswerValue>) => {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    try {
      const r = await createLearningClient().submitAttempt(attempt.attemptId, {
        // In the order served; a question with no answer is left out (unanswered).
        answers: attempt.questions.flatMap((x) => (all[x.id] ? [{ questionId: x.id, ...all[x.id] }] : [])),
      });
      setResult({ attempt, result: r });
      setAttempt(null);
      onChanged(r.changed);
    } catch {
      setError(C.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  const entry = body.kind === "entry";
  // EARS-18 — the step after the entry test, which its result leads to.
  const at = steps.findIndex((s) => s.id === stepId);
  const next = at >= 0 ? (steps[at + 1] ?? null) : null;
  const last = body.lastResult;

  if (entry && (result || (!attempt && last))) {
    const r = result?.result ?? null;
    const passed = r ? r.passed : last!.passed;
    const score = r ? r.score : last!.score;
    const attemptsLeft = r ? r.attemptsLeft : body.attemptsLeft;
    // EARS-19 — an entry test that does not count is blind: the score only.
    const blind = r ? r.blind : !body.counts;
    return (
      <EntryTestResult
        passed={passed}
        blind={blind}
        scoreLine={blind ? E.blindScoreLine(score) : E.scoreLine(score, r ? r.threshold : body.threshold)}
        afterLine={E.after({
          passed,
          counts: body.counts,
          next: next?.type ?? null,
          attemptsLeft,
          // «через N минут» is exact only right after the submission.
          pauseMin: r && r.nextAt ? body.pauseMin : 0,
        })}
        next={next ? { href: stepHref(config, courseSlug, next.id), label: E.toNext(at + 2, next.type) } : null}
        // A counting entry test not passed is taken again, its attempts allowing.
        retry={
          !passed && body.counts ? (
            <Button variant="outline" disabled={!hydrated || busy || attemptsLeft === 0} onClick={() => void start()}>
              {C.retryTest}
            </Button>
          ) : null
        }
        error={error ? <Alert variant="danger">{error}</Alert> : null}
        list={
          result && !blind ? (
            <ResultList
              questions={result.result.questions}
              served={result.attempt.questions}
              steps={steps}
              config={config}
              courseSlug={courseSlug}
            />
          ) : null
        }
      />
    );
  }

  if (entry && !attempt) {
    return (
      <div className="flex flex-col gap-4" data-testid="entry-test-intro">
        <p className="m-0 max-w-2xl text-lead leading-prose">{E.lead}</p>
        {/* Below `sm` the three facts do not fit side by side (the canvas draws desktop only): label and value share a row. */}
        <dl className="m-0 grid grid-cols-1 border-2 border-border bg-card sm:grid-cols-3">
          {(
            [
              [E.questions, String(body.questionCount)],
              [E.threshold, E.thresholdValue(body.threshold)],
              [E.time, E.timeValue(durationMin)],
            ] as const
          ).map(([term, value], i) => (
            <div
              key={term}
              className={cn(
                "flex min-w-0 items-baseline justify-between gap-4 p-4 sm:block",
                i > 0 && "border-t border-hairline sm:border-l sm:border-t-0",
              )}
            >
              <dt className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-muted-foreground">{term}</dt>
              <dd className="m-0 whitespace-nowrap text-xl font-extrabold tabular-nums sm:mt-1">{value}</dd>
            </div>
          ))}
        </dl>
        {body.counts ? (
          <Alert variant="info">
            <b>{E.countsTitle}</b>
            <br />
            {E.countsBody(body.threshold, body.attempts, body.pauseMin)}
          </Alert>
        ) : (
          <p className="m-0 text-sm font-semibold leading-prose text-muted-foreground">{E.notCounts}</p>
        )}
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <div>
          <Button disabled={!hydrated || busy || body.attemptsLeft === 0} onClick={() => void start()}>
            {E.start}
          </Button>
        </div>
      </div>
    );
  }

  if (result) {
    const r = result.result;
    const list = (
      <ResultList
        questions={r.questions}
        served={result.attempt.questions}
        steps={steps}
        config={config}
        courseSlug={courseSlug}
      />
    );
    return r.passed ? (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-success bg-success-tint px-6 py-4">
          <Badge variant="success">{C.lessonDone}</Badge>
          <span className="min-w-0 flex-1 basis-48 text-base font-extrabold">{C.passed(r.score, r.threshold)}</span>
        </div>
        {list}
      </div>
    ) : (
      <div className="flex flex-col gap-4">
        <Alert variant="warn">{C.failed(r.score, r.threshold)}</Alert>
        <p className="m-0 text-sm font-semibold leading-prose text-muted-foreground">
          {[C.attemptsLeft(r.attemptsLeft), r.nextAt ? C.nextAttemptAt(r.nextAt) : ""].filter(Boolean).join(" ")}
        </p>
        <div>
          <Button variant="outline" disabled={busy || r.attemptsLeft === 0} onClick={() => void start()}>
            {C.retryTest}
          </Button>
        </div>
        {list}
      </div>
    );
  }

  if (!attempt) {
    return (
      <div className="flex flex-col gap-4">
        <p className="m-0 text-base font-semibold">{C.testIntro(body.questionCount, body.threshold)}</p>
        {body.lastResult ? (
          <p className="m-0 text-sm font-semibold text-muted-foreground">
            {body.lastResult.passed
              ? C.passed(body.lastResult.score, body.threshold)
              : isRejudgedAttempt(statusReason, body.lastResult.score)
                ? // 024 EARS-24 — re-judged under the new pass mark the Alert above names.
                  C.rejudged(body.lastResult.score, body.threshold)
                : C.failed(body.lastResult.score, body.threshold)}
          </p>
        ) : null}
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <div>
          <Button disabled={!hydrated || busy || body.attemptsLeft === 0} onClick={() => void start()}>
            {C.startTest}
          </Button>
        </div>
      </div>
    );
  }

  const question = attempt.questions[q];
  if (!question) return null;
  const current = answers[question.id] ?? initialAnswer(question);
  return (
    <QuestionView
      // A new question mounts fresh controls (the match selection, the order focus).
      key={question.id}
      question={question}
      no={q + 1}
      of={attempt.questions.length}
      answer={current}
      onAnswer={(a) => setAnswers((all) => ({ ...all, [question.id]: a }))}
      busy={busy}
      error={error ? <Alert variant="danger">{error}</Alert> : null}
      onSubmit={() => {
        const all = current ? { ...answers, [question.id]: current } : answers;
        setAnswers(all);
        if (q + 1 < attempt.questions.length) setQ(q + 1);
        else void submit(all);
      }}
    />
  );
}

/** EARS-18 — the submitted entry test: its result and the open lesson (`doctor-lesson.dc.html` `entryResult`). */
function EntryTestResult({
  passed,
  blind,
  scoreLine,
  afterLine,
  next,
  retry,
  error,
  list,
}: {
  passed: boolean;
  /** EARS-19 — «Ответы приняты» and the score only (`entryBlind`). */
  blind: boolean;
  scoreLine: string;
  afterLine: string;
  next: { href: string; label: string } | null;
  retry: ReactNode;
  error: ReactNode;
  list: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4" data-testid="entry-test-result">
      {blind ? (
        <Alert variant="info">
          <b>{E.blindTitle}</b>
          <br />
          {scoreLine}
        </Alert>
      ) : passed ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-success bg-success-tint px-6 py-4">
          <Badge variant="success">{E.passedBadge}</Badge>
          <span className="min-w-0 flex-1 basis-48 text-base font-extrabold">{scoreLine}</span>
        </div>
      ) : (
        <Alert variant="info">
          <b>{scoreLine}</b>
          <br />
          {E.failedBody}
        </Alert>
      )}
      <p className="m-0 text-sm font-semibold leading-prose text-muted-foreground">{afterLine}</p>
      {error}
      {next || retry ? (
        <div className="flex flex-wrap gap-3">
          {next ? (
            <Button asChild>
              <NextLink href={next.href}>{next.label}</NextLink>
            </Button>
          ) : null}
          {retry}
        </div>
      ) : null}
      {list}
    </div>
  );
}
