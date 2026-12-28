"use client";

import NextLink from "next/link";
import { notFound } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LearningLessonRef, LearningPathPosition, LearningTestOutResult } from "@ds/schemas";
import { Alert, Badge, Button, Link, Skeleton } from "@ds/design-system";
import { EmptyState, PointsPlate, type PointsPlateBalances } from "@ds/design-system/blocks";

import { LearningClientError, createLearningClient } from "../client/index";
import { useAttemptFlow } from "./attempt-flow";
import { GuestGate } from "./guest-gate";
import {
  type LearningHostConfig,
  coursePathHref,
  registerHref,
  stepHref,
  testOutHref,
  testedOutPathHref,
} from "./host-config";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C, TEST_OUT_COPY as T } from "./learning-ui-copy";
import { SCREEN_TITLE, STAGE_BODY, STAGE_CARD, STAGE_FOOT, STAGE_HEAD } from "./stage-card";
import { ReaderGoneAlert } from "./step-facts";
import { ResultList } from "./test-question";
import { readTestOut, type TestOutView } from "./test-out-view";
import { usePause } from "./use-pause";

// 024 EARS-20 — a lesson's test-out test on its own screen, per
// `design-source/doctor-lesson.dc.html` («Досрочная сдача · шапка», `toAsk`,
// `toPass`, `toFail`): opened from the path, it is no step — no strip, no
// events. Opened on a lesson the doctor may test out of now, it starts the
// attempt by itself: the path's «Начать досрочную сдачу» was the start, and an
// open attempt comes back on a repeated one. The attempt is the step screen's
// (`useAttemptFlow`).

/** The doctor may start the test now: the lesson is reachable and no pause runs. */
const startable = (view: TestOutView): boolean =>
  view.signedIn &&
  view.read !== null &&
  view.lesson.state.status === "test-out-reachable" &&
  !(view.read.nextAt && Date.parse(view.read.nextAt) > Date.now());

export interface TestOutScreenProps {
  courseSlug: string;
  config: LearningHostConfig;
  lessonId: string;
  /** The server read; null when it failed (the screen then offers «Повторить»). */
  initial: TestOutView | null;
  /** The instant the server rendered at (ms): the pause reads the same on the first client render. */
  now?: number;
  /** The 025 balances for the plate; see `CoursePath`. */
  points?: PointsPlateBalances | null;
}

export function TestOutScreen({ courseSlug, config, lessonId, initial, now, points }: TestOutScreenProps) {
  const hydrated = useHydrated();
  const [view, setView] = useState<TestOutView | "not-found" | null>(initial);
  const [loading, setLoading] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  const reread = () => readTestOut(createLearningClient(), courseSlug, lessonId);
  const retry = async () => {
    setLoading(true);
    await reread()
      .then(setView)
      .catch(() => undefined);
    setLoading(false);
  };

  const flow = useAttemptFlow<LearningTestOutResult>({
    start: () => createLearningClient().startTestOut(lessonId),
    submit: (attemptId, body) => createLearningClient().submitTestOut(lessonId, attemptId, body),
    onRefused: async (e, at) => {
      const status = e instanceof LearningClientError ? e.status : null;
      if (status === 401) {
        setSignedOut(true);
        return { message: null, drop: true };
      }
      // The test was finished, paused, closed or changed elsewhere (another
      // tab, a staff edit): the screen shows it as it reads now.
      if (status === 403 || status === 404 || status === 409) {
        const next = await reread().catch(() => null);
        // EARS-18 — a lesson hidden for a staff edit answers 404 and reads as not
        // found: the attempt and its answers stay to send again once it is back.
        // A 403 or a 409 is refused on every resend, so it keeps nothing.
        const hidden = at === "submit" && status === 404 && next === "not-found";
        if (next && !hidden) {
          setView(next);
          return { message: next !== "not-found" && startable(next) ? C.actionFailed : null, drop: true };
        }
      }
      return { message: C.actionFailed, drop: false };
    },
    gone: signedOut,
  });
  const result = flow.result?.result ?? null;
  const read = view && view !== "not-found" ? view.read : null;
  // The pause of the read, or of the attempt just failed on this screen.
  const paused = usePause(result ? result.nextAt : read?.nextAt, now);

  // The first view opens the test; after that only the doctor starts it.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !view || view === "not-found") return;
    opened.current = true;
    if (startable(view)) void flow.start();
  });

  if (view === "not-found") notFound();

  if (loading || view === null) {
    return (
      <div className="bg-background px-gutter pb-16 pt-10 text-foreground">
        <div className="mx-auto max-w-4xl">
          {loading ? <Loading /> : <ReadError onRetry={() => void retry()} />}
        </div>
      </div>
    );
  }

  const { lesson, module, signedIn } = view;
  const n = lesson.number;
  const pathHref = coursePathHref(config, courseSlug);
  const status = lesson.state.status;
  const reachable = status === "test-out-reachable" && read !== null;
  // The test's outcome on screen: this attempt's, a pass shown on the path, or
  // the fail whose pause still runs.
  const outcome = result
    ? { ...result, credited: result.creditedLessons }
    : status === "done" && lesson.testedOut
      ? { ...lesson.testedOut, passed: true, credited: lesson.testedOut.creditedLessons, current: read?.current ?? null }
      : reachable && read.lastResult && paused !== null
        ? { ...read.lastResult, credited: [], current: read.current }
        : null;
  const asking = signedIn && !signedOut && reachable && !outcome;
  const credits = outcome?.passed ? outcome.credited.map((l) => l.number) : view.skipped;
  const start = (
    <Button disabled={!hydrated || flow.busy} onClick={() => void flow.start()}>
      {T.start}
    </Button>
  );

  let body: ReactNode;
  if (!signedIn) {
    body = (
      <GuestGate
        href={registerHref(config, testOutHref(config, courseSlug, lessonId))}
        description={view.description}
      />
    );
  } else if (signedOut) {
    body = <ReaderGoneAlert why="signed-out" />;
  } else if (!read || (!reachable && !outcome)) {
    body = (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="info">
          {status === "done"
            ? T.alreadyDone(n)
            : status === "open" || status === "current"
              ? T.alreadyOpen(n)
              : T.unreachable(n)}
        </Alert>
        <Button asChild>
          <NextLink href={pathHref}>{C.toPath}</NextLink>
        </Button>
      </div>
    );
  } else if (!outcome && !flow.question && flow.refusedAt === "start") {
    body = <ReadError onRetry={() => void flow.start()} />;
  } else if (!outcome && !flow.question && !flow.refusedAt && !read.nextAt) {
    body = <Loading />;
  } else {
    body = (
      <article data-testid="test-out" className={STAGE_CARD}>
        <header className={STAGE_HEAD}>
          <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
            {T.kicker(read.questionCount, read.threshold)}
          </div>
          <h2 className="m-0 text-xl font-extrabold leading-tight">{T.testTitle(n)}</h2>
        </header>
        <div className={STAGE_BODY}>
          {flow.question ??
            (outcome ? (
              <>
                {outcome.passed ? (
                  <Passed
                    lesson={n}
                    score={outcome.score}
                    threshold={outcome.threshold}
                    credited={outcome.credited}
                    current={outcome.current}
                    href={testedOutPathHref(config, courseSlug, lessonId)}
                  />
                ) : (
                  <Failed
                    score={outcome.score}
                    threshold={outcome.threshold}
                    paused={paused}
                    current={outcome.current}
                    href={outcome.current ? stepHref(config, courseSlug, outcome.current.step.id) : pathHref}
                    retry={paused === null ? start : null}
                  />
                )}
                {flow.error}
                {flow.result ? (
                  <ResultList
                    questions={flow.result.result.questions}
                    served={flow.result.attempt.questions}
                    steps={view.steps}
                    config={config}
                    courseSlug={courseSlug}
                  />
                ) : null}
              </>
            ) : (
              <>
                {flow.error}
                <div>{start}</div>
              </>
            ))}
        </div>
        <footer className={STAGE_FOOT}>
          <p className="m-0 text-caption font-semibold leading-prose text-muted-foreground">
            {T.rule(read.threshold, n, credits)}
          </p>
        </footer>
      </article>
    );
  }

  return (
    <div className="bg-background pb-16 text-foreground">
      <section className="px-gutter pt-10">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <nav aria-label={C.here} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Link href={pathHref} size="sm" tone="neutral" weight="semibold">
              {C.breadcrumbPath}
            </Link>
            <span aria-hidden="true">›</span>
            {module ? (
              <>
                <Link href={`${pathHref}#module-${module.id}`} size="sm" tone="neutral" weight="semibold">
                  {C.moduleTitle(module.position, module.title)}
                </Link>
                <span aria-hidden="true">›</span>
              </>
            ) : null}
            <span className="font-semibold text-foreground">{T.title}</span>
          </nav>
          <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
            {T.eyebrow(n, module?.position)}
          </div>
          <h1 className={SCREEN_TITLE}>{lesson.title}</h1>
          {asking && read ? (
            <p className="m-0 max-w-176 text-lead leading-prose text-muted-foreground">
              {T.lead(
                n,
                view.skipped,
                read.current ? { lesson: read.current.lesson.number, step: read.current.step.number } : null,
              )}
            </p>
          ) : null}
        </div>
      </section>

      <section className="px-gutter pt-8">
        <div className="mx-auto max-w-4xl">{body}</div>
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

/** The test on its way: its read, or the start of the attempt. */
function Loading() {
  return (
    <div aria-busy="true" aria-label={T.loading} role="status" className="flex flex-col gap-6">
      <div className="h-16">
        <Skeleton className="h-full w-full" />
      </div>
      <div className="h-64">
        <Skeleton className="h-full w-full" />
      </div>
    </div>
  );
}

function ReadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4">
      <EmptyState variant="error" title={T.error.title} description={T.error.description} />
      <Button variant="outline" size="sm" onClick={onRetry}>
        {C.retry}
      </Button>
    </div>
  );
}

const NOTE = "m-0 text-sm font-semibold leading-prose text-muted-foreground";

/** Canvas `toPass`: the lesson and what was skipped before it are credited. */
function Passed({
  lesson,
  score,
  threshold,
  credited,
  current,
  href,
}: {
  lesson: number;
  score: number;
  threshold: number;
  credited: readonly LearningLessonRef[];
  current: LearningPathPosition | null;
  href: string;
}) {
  const at = current?.lesson.number ?? null;
  const line = [T.creditedLine(credited.map((l) => l.number), lesson), at ? T.goesOn(at) : ""].filter(Boolean).join(" ");
  return (
    <>
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-success bg-success-tint px-6 py-4"
      >
        <Badge variant="success">{T.lessonPassed(lesson)}</Badge>
        <span className="min-w-0 flex-1 basis-48 text-base font-extrabold">{T.scoreLine(score, threshold)}</span>
      </div>
      {line ? <p className={NOTE}>{line}</p> : null}
      <div>
        <Button asChild>
          <NextLink href={href}>{T.toPathAt(at)}</NextLink>
        </Button>
      </div>
    </>
  );
}

/** Canvas `toFail`: nothing changed on the path; the next attempt after the pause, or at once without one. */
function Failed({
  score,
  threshold,
  paused,
  current,
  href,
  retry,
}: {
  score: number;
  threshold: number;
  /** Whole minutes left; null = no pause runs. */
  paused: number | null;
  current: LearningPathPosition | null;
  href: string;
  retry: ReactNode;
}) {
  return (
    <>
      <Alert variant="warn">
        <b>{T.scoreLine(score, threshold)}</b>
        <br />
        {T.failedBody}
      </Alert>
      {paused !== null ? <p className={NOTE}>{T.nextAttempt(paused)}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <NextLink href={href}>
            {current ? T.continueFrom(current.lesson.number, current.step.number) : C.toPath}
          </NextLink>
        </Button>
        {retry}
      </div>
    </>
  );
}
