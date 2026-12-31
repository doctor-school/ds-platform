"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { expertInitials, type LearningCoursePath } from "@ds/schemas";
import {
  Alert,
  Badge,
  Button,
  Link,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
} from "@ds/design-system";
import { EmptyState, EventSpeakerCard, PointsPlate, type PointsPlateBalances } from "@ds/design-system/blocks";
import { useViewerZone } from "@ds/events-storefront/ui";

import { createLearningClient } from "../client/index";
import {
  type LearningHostConfig,
  coursePathHref,
  expertHref,
  registerHref,
  stepHref,
  testOutHref,
} from "./host-config";
import { CourseHeader } from "./course-header";
import { NodeSummary, summaryAction, type TestOutLinks } from "./node-summary";
import { LEARNING_UI_COPY as C, TEST_OUT_COPY as T, openingText } from "./learning-ui-copy";
import { KickerDot, KickerParts } from "./kicker-parts";
import { PathEvent } from "./path-event";
import {
  type NodeTone,
  type OutlineLesson,
  type PathNode,
  type PathView,
  type PhoneRow,
  SNAKE,
  SNAKE_EDGE,
  SNAKE_NODE_AT,
  buildPathView,
  keepTokensWhole,
  lessonInView,
  phoneLine,
  sectionCurves,
  sideOf,
  snakeGeometry,
  snakeLabelAt,
  snakePlace,
} from "./path-view";
import { PhoneLine } from "./phone-line";
import { StepIcon } from "./step-icon";
import { useClamped } from "./use-clamped";
import { usePause } from "./use-pause";

// 024 EARS-14 — the course path block per `design-source/doctor-course.dc.html`
// v16: the «snake» of step nodes in module sections, the «Вы здесь» step with
// «Продолжить» while the doctor is in progress («Начать курс» before the first
// done step, «Все уроки пройдены» after the last one; a guest's steps are
// plain), a locked node's reason, the «Модули и уроки» outline (one module
// open — the one in view — and the lesson in view marked, by the canvas
// scroll-spy), and the loading / empty / error states. Multi-module is the
// canvas default; one module drops the module plates and rows. No game layer
// (streaks, hearts, XP).

const NODE_TONE: Record<NodeTone, string> = {
  done: "bg-primary-action text-primary-foreground border-primary-action",
  here: "bg-tint text-tint-foreground border-border shadow-md",
  open: "bg-card text-tint-foreground border-primary",
  closed: "bg-muted text-muted-foreground border-hairline",
  plain: "bg-card text-foreground border-border",
  club: "bg-tint text-tint-foreground border-border",
  doc: "bg-background text-faint border-dashed border-faint",
};

/** The longest hyphenated token that fits a phone's label on one line. */
const PHONE_TOKEN = 12;

/** The canvas title letter-spacing token (no utility class carries it). */
const TITLE_TRACKING = { letterSpacing: "var(--font-letter-spacing-title)" } as const;

/** On a phone only a word that may be wider than the label is hyphenated; the canvas breaks no other. */
const LONG_WORDS = { ...TITLE_TRACKING, hyphenateLimitChars: "15" } as const;

const MARK_TONE: Record<OutlineLesson["tone"], string> = {
  done: "bg-primary-action border-primary-action",
  here: "bg-tint border-border",
  open: "bg-card border-primary",
  closed: "bg-muted border-hairline",
  plain: "bg-card border-border",
};

/** The canvas's smooth jump to a plate or a node (`scrollTo`). */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** The index of the outline module holding lesson `n` (the one open). */
function openModuleIndex(view: PathView, n: number): number {
  const i = view.outline.findIndex((m) => m.lessons.some((l) => l.number === n));
  return i < 0 ? 0 : i;
}

/**
 * The canvas `spy()`: on a scroll of the page (one read per animation frame) the
 * last lesson whose first step has passed the line becomes the lesson in view.
 * A module's first lesson starts at its module plate: the plate is taller than
 * the line, so once it has passed the line its module is the one in view (open
 * in the outline, its first lesson marked) — not the previous module's last
 * lesson until the first step below the plate reaches the line.
 * The line is the top row of the viewport (one row pitch), not the canvas's
 * middle: the canvas's lessons are four steps long, ours may be two or three,
 * and with the middle line the lesson after the one at the top already counts
 * once its first step is above the middle. A jump lands its node at
 * `--space-16` from the top, above the line, and the next lesson starts at
 * least a row below it — so the lesson jumped to stays the lesson in view.
 * The outline column scrolling itself is not the page moving and never counts.
 * Desktop only — the narrow axis has no outline.
 *
 * A jump the reader asked for («Продолжить», an outline row, a module row) has
 * already named the lesson in view, so the spy holds until that smooth scroll
 * settles (the page's `scrollend`, or a 1.5 s fallback): with short lessons the next
 * lesson's first step already sits above the line when the target lands at
 * the top, and the spy would otherwise hand the mark past «Вы здесь».
 * Returns `hold`, called before each such jump.
 */
function useScrollSpy(
  view: PathView | null,
  enabled: boolean,
  aside: React.RefObject<HTMLElement | null>,
  onLesson: (n: number) => void,
): () => void {
  const latest = useRef(onLesson);
  latest.current = onLesson;
  const held = useRef<(() => void) | null>(null);
  const hold = useCallback(() => {
    held.current?.();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const release = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("scrollend", onEnd, true);
      if (held.current === release) held.current = null;
    };
    // Only the page landing ends the jump — the outline column settling its
    // own follow-scroll fires `scrollend` too.
    const onEnd = (e: Event) => {
      if (!(e.target instanceof Element)) release();
    };
    held.current = release;
    window.addEventListener("scrollend", onEnd, true);
    timer = setTimeout(release, 1500);
  }, []);
  useEffect(() => () => held.current?.(), []);
  useEffect(() => {
    if (!enabled || !view) return;
    const lessons = view.outline.flatMap((m) =>
      m.lessons.map((l, i) => ({
        number: l.number,
        plate: i === 0 && !view.single ? `module-${m.id}` : null,
        step: l.firstStepId ? `node-${l.firstStepId}` : null,
      })),
    );
    let frame = 0;
    const spy = () => {
      frame = 0;
      if (held.current) return;
      const tops = lessons.map((l) => {
        const el =
          (l.plate ? document.getElementById(l.plate) : null) ?? (l.step ? document.getElementById(l.step) : null);
        return el ? el.getBoundingClientRect().top : null;
      });
      const cur = lessonInView(tops, SNAKE.pitch);
      if (cur) latest.current(lessons[cur - 1]!.number);
    };
    const onScroll = (e: Event) => {
      if (frame || (e.target instanceof Element && aside.current?.contains(e.target))) return;
      frame = window.requestAnimationFrame(spy);
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      if (frame) window.cancelAnimationFrame?.(frame);
    };
  }, [view, enabled, aside]);
  return hold;
}

/**
 * At volume (26 modules) the outline column is taller than the viewport. On
 * load it shows its top — the summary and the start of the outline — as the
 * canvas does. Once the open module changes (the scroll-spy) or the reader asks
 * for a jump (`request` grows: «Продолжить», a lesson or module pick — the
 * module may already be the open one, as «Вы здесь» is after load), after the
 * height transition ends the column scrolls (by itself, never the page) the
 * least distance that shows the whole open module — so the outline visibly
 * follows the reader and the summary stays while it fits.
 */
function useOutlineFollow(aside: React.RefObject<HTMLElement | null>, openModule: number, request: number) {
  const shown = useRef<{ module: number; request: number } | null>(null);
  useEffect(() => {
    const prev = shown.current;
    shown.current = { module: openModule, request };
    // The module open on load (and a repeated run for it) is no change.
    if (!prev || (prev.module === openModule && prev.request === request)) return;
    const timer = setTimeout(() => {
      const column = aside.current;
      const block = column?.querySelector<HTMLElement>('[data-outline-module="open"]');
      if (!column || !block) return;
      const c = column.getBoundingClientRect();
      const b = block.getBoundingClientRect();
      const delta =
        b.top < c.top ? b.top - c.top : b.bottom > c.bottom ? Math.min(b.bottom - c.bottom, b.top - c.top) : 0;
      if (delta) column.scrollTo({ top: column.scrollTop + delta, behavior: "smooth" });
    }, 300);
    return () => clearTimeout(timer);
  }, [aside, openModule, request]);
}

/**
 * Whether the viewport is below the desktop grid. Behaviour only — the Sheet a
 * tap opens, the scroll-spy and the outline of a desktop: CSS alone picks the
 * layout (EARS-25), because the server cannot know the width.
 */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 63.99rem)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

export interface CoursePathProps {
  courseSlug: string;
  config: LearningHostConfig;
  /** The server read; null when it failed (the block then offers «Повторить»). */
  initial: LearningCoursePath | null;
  /**
   * The 025 balances (`GET /v1/me/points`) for the plate; null for a guest
   * (dashes); absent when the read failed — no plate rather than a number.
   */
  points?: PointsPlateBalances | null;
  /** EARS-59 — the doctor's registered events («Вы записаны»); none for a guest or a failed read. */
  registeredSlugs?: readonly string[];
  /** EARS-20 — the lesson whose test-out the doctor comes back from: selected, its pass above the path. */
  testedOutLessonId?: string;
  /** The instant the server rendered at (ms), see `usePause`. */
  now?: number;
}

export function CoursePath({
  courseSlug,
  config,
  initial,
  points,
  registeredSlugs = [],
  testedOutLessonId,
  now,
}: CoursePathProps) {
  const [path, setPath] = useState(initial);
  const [state, setState] = useState<"ready" | "loading" | "error">(
    initial ? "ready" : "error",
  );
  const narrow = useNarrow();
  const viewerZone = useViewerZone();

  const retry = useCallback(async () => {
    setState("loading");
    try {
      setPath(await createLearningClient().coursePath(courseSlug));
      setState("ready");
    } catch {
      setState("error");
    }
  }, [courseSlug]);

  const view = useMemo(() => (path ? buildPathView(path) : null), [path]);
  const documentRow = view?.documentRow ?? null;
  const opening = path ? openingText(path.course.rulesSummary) : null;
  const href = (id: string) => stepHref(config, courseSlug, id);
  const nodes = view ? view.sections.flatMap((sec) => sec.nodes) : [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [openedAt] = useState(() => now ?? Date.now());
  // Canvas `defaultSel`: the lesson just tested out of, or the one whose
  // test-out is paused as the path opens; «Вы здесь» while in progress, the
  // document once completed (a course without one has no such node), else the
  // first step.
  const selected =
    nodes.find((n) => n.id === selectedId) ??
    (testedOutLessonId ? nodes.find((n) => n.firstOfLesson && n.lessonId === testedOutLessonId) : undefined) ??
    pausedTestOut(nodes, openedAt) ??
    nodes.find((n) => n.here) ??
    (view?.phase === "completed" ? nodes.find((n) => n.kind === "doc") : undefined) ??
    nodes[0] ??
    null;
  const action = selected
    ? summaryAction(selected, path?.signedIn ?? false, {
        step: href(selected.id),
        register: registerHref(config, coursePathHref(config, courseSlug)),
      })
    : null;
  const testOut: TestOutLinks | undefined = selected?.lessonId
    ? {
        test: testOutHref(config, courseSlug, selected.lessonId),
        here: view?.goesOn ? { href: href(view.goesOn.stepId), lessonNumber: view.goesOn.lessonNumber } : null,
      }
    : undefined;
  // The lesson in view (canvas `navN`): the scroll-spy moves it; a pick sets it.
  const [navN, setNavN] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );
  const holdSpy = useScrollSpy(view, !narrow, asideRef, (n) => setNavN((prev) => (prev === n ? prev : n)));
  // Each jump the reader asks for brings the open module into the outline column.
  const [followRequest, setFollowRequest] = useState(0);
  /** A jump the reader asked for: the spy waits until it lands. */
  const jumpTo = (id: string) => {
    holdSpy();
    setFollowRequest((r) => r + 1);
    scrollToId(id);
  };
  const inView = navN ?? selected?.lessonNumber ?? view?.current?.lessonNumber ?? 1;
  const openModule = view ? openModuleIndex(view, inView) : 0;
  useOutlineFollow(asideRef, openModule, followRequest);

  const select = (n: PathNode) => {
    setSelectedId(n.id);
    if (n.lessonNumber) setNavN(n.lessonNumber);
    if (narrow) setSheetOpen(true);
  };
  /** An outline row or the finished band's document link: select the node and bring it into view (no Sheet). */
  const navPick = (nodeId: string, lessonNumber: number | null) => (e: React.MouseEvent) => {
    e.preventDefault();
    setSelectedId(nodeId);
    if (lessonNumber) setNavN(lessonNumber);
    jumpTo(`node-${nodeId}`);
  };
  /** «Продолжить — урок N»: the «Вы здесь» step, selected and flashed, in view. */
  const goHere = (e: React.MouseEvent) => {
    if (!view?.current) return;
    e.preventDefault();
    setSelectedId(view.current.stepId);
    setNavN(view.current.lessonNumber);
    setFlash(true);
    jumpTo(`node-${view.current.stepId}`);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 1600);
  };

  return (
    <div className="bg-background pb-16 text-foreground">
      {path ? <CourseHeader path={path} config={config} /> : null}

      {path?.signedIn && view && !view.empty && view.current ? (
        <section className="px-gutter pt-8">
          <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-card px-6 py-4 shadow-lg">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
              <div className="text-base font-extrabold">
                {C.progress(view.doneSteps, view.stepCount, view.single ? undefined : view.current.modulePosition)}
              </div>
              <div
                role="img"
                aria-label={C.progress(view.doneSteps, view.stepCount, view.single ? undefined : view.current.modulePosition)}
                className="h-2 border border-border bg-muted"
              >
                <div
                  className="h-full bg-primary-action"
                  style={{
                    width: `${view.stepCount ? (view.doneSteps / view.stepCount) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
            <Button asChild>
              <a href={`#node-${view.current.stepId}`} onClick={goHere}>
                {C.continueTo(view.current.lessonNumber)}
              </a>
            </Button>
          </div>
        </section>
      ) : null}

      {/* Canvas `notStarted`: the course's volume and «Начать курс» — no «Вы здесь» yet. */}
      {path?.signedIn && view && !view.empty && view.phase === "not-started" && view.startStepId ? (
        <section className="px-gutter pt-8">
          <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-card px-6 py-4 shadow-lg">
            <div className="min-w-0 flex-1 basis-64 text-base font-semibold text-muted-foreground">
              {C.notStarted(view.lessonCount, view.sections.length, path.modules.some((m) => m.club !== null))}
            </div>
            <Button asChild>
              <a href={href(view.startStepId)}>{C.startCourse}</a>
            </Button>
          </div>
        </section>
      ) : null}

      {/* Canvas `completed`: every lesson done; a course without a document names none (023 EARS-13). */}
      {path?.signedIn && view && !view.empty && view.phase === "completed" ? (
        <section className="px-gutter pt-8">
          <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-card px-6 py-4 shadow-lg">
            <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              <Badge variant="success">{C.allLessonsDone}</Badge>
            </div>
            {/* The canvas's `#doc` block is #4020; until then the document is its node on the path. */}
            {documentRow ? (
              <Link href={`#node-${documentRow.nodeId}`} onClick={navPick(documentRow.nodeId, null)}>
                {C.document.title}
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}

      {view ? (
        <TestOutBand nodes={nodes} passedLessonId={testedOutLessonId} here={view.goesOn?.lessonNumber ?? null} now={now} />
      ) : null}

      <section id="path" className="px-gutter pt-section">
        <div className="mx-auto max-w-content">
          <div className={cn("flex items-baseline gap-4", opening ? "mb-3" : "mb-8")}>
            <h2 className="m-0 whitespace-nowrap text-2xl font-extrabold leading-display tracking-tight">
              {C.pathHeading}
            </h2>
            <span aria-hidden="true" className="flex-1 border-t-2 border-border" />
          </div>
          {opening ? (
            <p className="mb-8 mt-0 text-sm font-semibold leading-prose text-muted-foreground">{opening}</p>
          ) : null}

          {state === "loading" ? (
            <div aria-busy="true" aria-label={C.loadingPath} className="flex flex-col gap-6">
              <div className="h-16">
                <Skeleton className="h-full w-full" />
              </div>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className={cn("flex justify-start", i % 2 === 1 && "justify-end")}>
                  <div className="h-18 w-5/12">
                    <Skeleton className="h-full w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : state === "error" ? (
            <div className="flex flex-col items-center gap-4">
              <EmptyState variant="error" title={C.errorPath.title} description={C.errorPath.description} />
              <Button variant="outline" size="sm" onClick={() => void retry()}>
                {C.retry}
              </Button>
            </div>
          ) : view?.empty ? (
            <EmptyState variant="no-records" title={C.emptyPath.title} description={C.emptyPath.description} />
          ) : view ? (
            <div
              className="block items-start gap-10 lg:grid"
              style={{ gridTemplateColumns: "minmax(0, 1fr) 22.5rem" }}
            >
              <div className="relative mx-auto flex w-full max-w-160 flex-col">
                {view.sections.map((sec, si) => {
                  const prev = view.sections[si - 1]?.nodes.at(-1)?.line ?? null;
                  const next = view.sections[si + 1]?.nodes[0]?.line ?? null;
                  // The phone's line, a part per row: rows and events in one order.
                  const rows = phoneLine(sec.nodes, prev, next).values();
                  return (
                    <div key={sec.id}>
                      {view.single ? null : (
                      <div
                        id={`module-${sec.id}`}
                        className="relative flex scroll-mt-6 flex-wrap items-center gap-x-4 gap-y-2 border-2 border-border bg-primary-surface px-6 py-4 text-primary-surface-foreground shadow-btn"
                      >
                        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                          <h3 className="m-0 text-lg font-extrabold leading-tight max-lg:wrap-anywhere max-lg:hyphens-auto" style={LONG_WORDS}>{sec.title}</h3>
                          <span className="text-caption font-semibold text-primary-surface-soft">{sec.meta}</span>
                        </div>
                        {sec.progress ? (
                          <span className="flex-none border-2 border-border bg-background px-3 py-1 text-sm font-extrabold tabular-nums text-foreground">
                            {sec.progress}
                          </span>
                        ) : null}
                      </div>
                      )}
                      <SnakeTrack nodes={sec.nodes} prev={prev} next={next}>
                        {sec.nodes.map((n) => (
                          <Fragment key={n.id}>
                            <SnakeNode
                              node={n}
                              line={rows.next().value!}
                              first={n === sec.nodes[0]}
                              selected={selected?.id === n.id}
                              flash={flash && selected?.id === n.id}
                              now={now}
                              onSelect={() => select(n)}
                            />
                            {n.events.map(({ event, place }) => (
                              <PathEvent
                                key={event.id}
                                event={event}
                                place={place}
                                line={rows.next().value!}
                                signedIn={path?.signedIn ?? false}
                                config={config}
                                viewerZone={viewerZone}
                                registeredSlugs={registeredSlugs}
                              />
                            ))}
                          </Fragment>
                        ))}
                      </SnakeTrack>
                    </div>
                  );
                })}
              </div>

              {/* Hidden on a phone by CSS from the first paint; dropped there once the width is known,
                  so its summary reads no lesson nobody sees. */}
              {narrow ? null : (
                <aside
                  ref={asideRef}
                  aria-label={C.outlineLabel}
                  className="sticky top-6 hidden min-w-0 flex-col self-start overflow-y-auto border-2 border-border bg-card shadow-lg lg:flex"
                  style={{ maxHeight: "calc(100vh - 2 * var(--space-6))" }}
                >
                  {selected ? (
                    <section
                      aria-label={C.summaryLabel}
                      className="flex-none border-b-2 border-border p-6"
                    >
                      <NodeSummary node={selected} action={action} testOut={testOut} now={now} />
                    </section>
                  ) : null}
                  <nav aria-label={C.outlineHeading} className="flex flex-none flex-col">
                    <div className="px-6 py-3 text-eyebrow font-extrabold uppercase tracking-eyebrow text-muted-foreground">
                      {C.outlineHeading}
                    </div>
                    {view.outline.map((m, mi) => {
                      const open = view.single || mi === openModule;
                      return (
                        <div key={m.id} className="flex flex-col" data-outline-module={open ? "open" : undefined}>
                          {view.single ? null : (
                            // The canvas module row (`nm.go`), a bespoke outline control:
                            // opens the module and brings its plate into view.
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => {
                                setNavN(m.lessons[0]?.number ?? null);
                                jumpTo(`module-${m.id}`);
                              }}
                              className="w-full text-left"
                            >
                              <span
                                className={cn(
                                  "flex min-h-11 w-full cursor-pointer items-center gap-3 border-t border-hairline px-6 py-2 text-sm font-extrabold transition-colors [button:focus-visible>&]:shadow-focus [button:hover>&]:bg-tint [button:hover>&]:text-tint-foreground",
                                  open ? "bg-primary-surface text-primary-surface-foreground" : "bg-card text-foreground",
                                )}
                              >
                                <span className="min-w-0 flex-auto">{m.title}</span>
                                {m.progress ? <span className="flex-none tabular-nums">{m.progress}</span> : null}
                              </span>
                            </button>
                          )}
                          <div
                            className="grid"
                            style={{
                              gridTemplateRows: open ? "1fr" : "0fr",
                              visibility: open ? "visible" : "hidden",
                              transition: `grid-template-rows .25s ease-out, visibility 0s linear ${open ? "0s" : ".25s"}`,
                            }}
                          >
                            <ol className="m-0 flex min-h-0 list-none flex-col overflow-hidden p-0">
                              {m.lessons.map((l) => (
                                <li key={l.id} className="flex flex-col">
                                  <OutlineRow
                                    href={`#node-${l.firstStepId ?? ""}`}
                                    label={l.label}
                                    current={l.number === inView}
                                    tone={l.tone}
                                    onClick={navPick(l.firstStepId ?? "", l.number)}
                                  >
                                    <span className="min-w-5 flex-none tabular-nums">{l.number}</span>{" "}
                                    <span title={l.title} className="min-w-0 flex-auto truncate">{l.title}</span>
                                  </OutlineRow>
                                </li>
                              ))}
                              {m.club ? (
                                <li className="flex flex-col">
                                  <OutlineRow
                                    href={`#node-${m.club.nodeId}`}
                                    label={m.club.label}
                                    tone={m.club.tone}
                                    ring={selected?.id === m.club.nodeId}
                                    onClick={navPick(m.club.nodeId, null)}
                                  >
                                    <span className="min-w-0 flex-auto">{C.club.outline}</span>
                                  </OutlineRow>
                                </li>
                              ) : null}
                            </ol>
                          </div>
                        </div>
                      );
                    })}
                    {documentRow ? (
                      <OutlineRow
                        href={`#node-${documentRow.nodeId}`}
                        label={documentRow.label}
                        tone={documentRow.tone}
                        ring={selected?.id === documentRow.nodeId}
                        strong
                        onClick={navPick(documentRow.nodeId, null)}
                      >
                        <span className="min-w-0 flex-auto">{C.document.title}</span>
                      </OutlineRow>
                    ) : null}
                  </nav>
                </aside>
              )}
            </div>
          ) : null}
        </div>
      </section>

      {path?.requiredEventsLeft ? (
        <RequiredEventsLeft left={path.requiredEventsLeft} document={path.document !== null} />
      ) : null}

      {path?.author ? (
        <section className="px-gutter pt-section">
          <div className="mx-auto max-w-content">
            <EventSpeakerCard
              heading={C.authorHeading}
              name={path.author.name}
              href={expertHref(config, path.author.slug)}
              roleKicker={path.author.role}
              affiliation={[path.author.credentials, path.author.affiliation]
                .filter(Boolean)
                .join(", ")}
              {...(path.author.photoUrl ? { photoUrl: path.author.photoUrl } : {})}
              initials={expertInitials(path.author.name)}
            />
          </div>
        </section>
      ) : null}

      {points !== undefined ? (
        <section className="px-gutter pt-section">
          <div className="mx-auto max-w-content">
            <PointsPlate balances={points} />
          </div>
        </section>
      ) : null}

      {narrow && selected ? (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>{selected.title}</SheetTitle>
              <SheetDescription>{selected.position ?? selected.kicker}</SheetDescription>
            </SheetHeader>
            <SheetBody>
              <NodeSummary
                node={selected}
                action={action}
                showTitle={false}
                testOut={testOut}
                now={now}
                steps={
                  selected.kind === "step"
                    ? nodes
                        .filter((n) => n.kind === "step" && n.lessonId === selected.lessonId)
                        .map((n, i) => ({ no: i + 1, label: `${n.kickerParts[0]} · ${n.title}` }))
                    : undefined
                }
              />
            </SheetBody>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

/** 024 EARS-20 — the failed test-out whose pause ends after `at`; of several, the one that ends last. */
const pausedTestOut = (nodes: readonly PathNode[], at: number): PathNode | undefined =>
  nodes
    .filter((n) => n.testOut?.lastResult && n.testOut.nextAt && Date.parse(n.testOut.nextAt) > at)
    .sort((a, b) => Date.parse(b.testOut!.nextAt!) - Date.parse(a.testOut!.nextAt!))[0];

/**
 * 024 EARS-20 — the result of a test-out above the path (canvas `toBannerPass`,
 * `toBannerFail`): a pass on the way back from the test, a fail WHILE its pause
 * lasts.
 */
function TestOutBand({
  nodes,
  passedLessonId,
  here,
  now,
}: {
  nodes: readonly PathNode[];
  passedLessonId: string | undefined;
  here: number | null;
  now: number | undefined;
}) {
  const failed = pausedTestOut(nodes, 0);
  const paused = usePause(failed?.testOut?.nextAt, now);
  const passed = passedLessonId ? nodes.find((n) => n.testedOut && n.lessonId === passedLessonId) : undefined;
  let band: React.ReactNode = null;
  if (passed?.testedOut && passed.lessonNumber) {
    const { score, threshold, creditedLessons } = passed.testedOut;
    band = (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-success bg-success-tint px-6 py-4">
        <Badge variant="success">{T.lessonPassed(passed.lessonNumber)}</Badge>
        <span className="min-w-0 flex-1 basis-56 text-base font-extrabold">
          {T.bandPassed(score, threshold, passed.lessonNumber, creditedLessons.map((l) => l.number))}
        </span>
      </div>
    );
  } else if (paused !== null && failed?.testOut?.lastResult && failed.lessonNumber) {
    const { score, threshold } = failed.testOut.lastResult;
    band = <Alert variant="warn">{T.bandFailed(score, threshold, failed.lessonNumber, paused, here)}</Alert>;
  }
  return band ? (
    <section data-testid="test-out-band" className="px-gutter pt-4">
      <div className="mx-auto max-w-content">{band}</div>
    </section>
  ) : null;
}

/**
 * EARS-64 — every lesson is done and a required event is not: what the course,
 * and the document it leads to, wait for (canvas `certEvents`). A course that
 * leads to no document has the sentence without the document's heading.
 */
function RequiredEventsLeft({ left, document }: { left: number; document: boolean }) {
  return (
    <section {...(document ? { "aria-labelledby": "course-document-heading" } : {})} className="px-gutter pt-section">
      <div className="mx-auto max-w-content">
        {document ? (
          <div className="mb-6 flex items-baseline gap-4">
            <h2
              id="course-document-heading"
              className="m-0 whitespace-nowrap text-2xl font-extrabold leading-display tracking-tight"
            >
              {C.document.title}
            </h2>
            <span aria-hidden="true" className="flex-1 border-t-2 border-border" />
          </div>
        ) : null}
        <p className="m-0 border-2 border-border bg-tint px-6 py-4 text-body-compact font-extrabold leading-normal text-tint-foreground shadow-lg">
          {C.event.left(left, document)}
        </p>
      </div>
    </section>
  );
}

/**
 * The rows of one section and the snake drawn through them. A row is one
 * pitch (the canvas) and grows with a taller label (a wrapped kicker, a
 * two-line title, «Вы здесь», a note), so no label runs into the next row.
 * The desktop's line is drawn through the middles of the rows, measured after
 * layout and again on resize, a font load or a label change; on a phone each row
 * draws its own part at any height (`PhoneLine`).
 */
function SnakeTrack({
  nodes,
  prev,
  next,
  children,
}: {
  nodes: PathNode[];
  prev: PathNode["line"] | null;
  next: PathNode["line"] | null;
  children: React.ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const heights = useRowHeights(track, nodes);
  const g = snakeGeometry(false);
  const curves = sectionCurves(nodes, g, prev, next, heights);
  return (
    // On a phone the first row stands off the module plate; its line starts at the plate.
    <div ref={track} className="relative pt-4 lg:pt-0">
      {/* The desktop's line; on a phone each row draws its own part (`PhoneLine`). */}
      <svg
        aria-hidden="true"
        width={g.width}
        height={curves.height}
        className="pointer-events-none absolute top-0 hidden overflow-visible lg:block"
        style={{ left: `calc(50% - ${g.width / 2}px)` }}
      >
        <path d={curves.locked} fill="none" strokeWidth={4} strokeLinecap="square" strokeDasharray="8 8" className="stroke-muted-2" />
        <path d={curves.open} fill="none" strokeWidth={4} strokeLinecap="square" strokeDasharray="8 8" className="stroke-primary-action" />
        <path d={curves.done} fill="none" strokeWidth={4} strokeLinecap="square" className="stroke-primary-action" />
        <path d={curves.branch} fill="none" strokeWidth={2} strokeLinecap="square" className="stroke-border" />
      </svg>
      {children}
    </div>
  );
}

/** The measured heights of a track's rows (`[data-snake-row]`), in order. */
function useRowHeights(track: React.RefObject<HTMLElement | null>, key: unknown): number[] | undefined {
  const [heights, setHeights] = useState<number[] | undefined>(undefined);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const rows = [...el.querySelectorAll<HTMLElement>(":scope > [data-snake-row]")];
    const measure = () => {
      const next = rows.map((r) => r.getBoundingClientRect().height);
      setHeights((prev) => (prev && prev.length === next.length && prev.every((h, i) => h === next[i]) ? prev : next));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const r of rows) observer?.observe(r);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [track, key]);
  return heights;
}

function SnakeNode({
  node,
  line,
  first,
  selected,
  flash,
  now,
  onSelect,
}: {
  node: PathNode;
  /** The phone's line through its row. */
  line: PhoneRow;
  /** The first row of its section: the line comes from the module plate. */
  first: boolean;
  selected: boolean;
  /** «Продолжить» just jumped here: the ring stands off further (canvas `flash`). */
  flash: boolean;
  /** The server's render instant (ms), see `usePause`. */
  now: number | undefined;
  onSelect: () => void;
}) {
  const paused = usePause(node.testOut?.nextAt, now);
  const S = SNAKE.side;
  const side = sideOf(node.place);
  const sides = { phone: side, wide: side } as const;
  const right = side > 0;
  const titleRef = useRef<HTMLSpanElement>(null);
  // Only a desktop clamps a step's title.
  const clamped = useClamped(titleRef, !right, node.title);
  const box = cn(
    "inline-flex size-full items-center justify-center border-2 [button:hover>&]:shadow-btn [button:focus-visible>&]:shadow-focus",
    NODE_TONE[node.tone],
    // The canvas selection ring (`--border-width-4` in `--color-ring`, offset
    // `--space-1`; `--space-2` while «Продолжить» flashes it).
    selected && "outline-4 outline-ring",
    selected && (flash ? "outline-offset-8" : "outline-offset-4"),
  );
  const boxStyle = {
    scrollMarginTop: "var(--space-16)",
    top: `calc(50% - ${S / 2}px)`,
    width: S,
    height: S,
  };
  const glyph = node.kind === "step" && node.stepType ? node.stepType : node.kind === "club" ? "club" : "doc";
  return (
    // The row is one pitch and grows with its label (the padding keeps a taller
    // label off its neighbours); the node and the lesson chip stay centred.
    <div
      data-snake-row=""
      className="relative flex flex-col justify-center py-2.5 lg:py-2"
      style={{ minHeight: SNAKE.pitch, ...snakePlace(sides) }}
    >
      <PhoneLine row={line} first={first} />
      {/* The chip across the line is the desktop's; on a phone the kicker names the lesson. */}
      {node.firstOfLesson && node.lessonNumber ? (
        <div
          className="absolute inset-y-0 hidden items-center lg:flex"
          style={{ [right ? "right" : "left"]: `calc(50% + ${SNAKE_EDGE + 8 - snakeGeometry(false).offset}px)` }}
        >
          <span className="border-2 border-border bg-background px-3 py-1 text-eyebrow font-extrabold uppercase tracking-eyebrow">
            {C.lessonLabel(node.lessonNumber)}
          </span>
        </div>
      ) : null}
      {/* The canvas node is a bespoke path control (no design-system node
          primitive; recorded in the #4011 build-ui report): the button carries
          only its position, the box inside it carries the look. */}
      <button
        type="button"
        id={`node-${node.id}`}
        aria-label={node.label}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn("absolute", SNAKE_NODE_AT)}
        style={boxStyle}
      >
        <span className={box}>
          <StepIcon kind={glyph} size={26} />
        </span>
      </button>
      <div
        className={cn("flex min-w-0 flex-col gap-1", snakeLabelAt(sides))}
      >
        {/* The label column is narrow (canvas geometry): the kicker breaks only
            after «·», a short hyphenated token never splits, and on a desktop
            the title clamps to two lines (whole on a phone); no part shrinks, so a wrapped kicker plus a
            reason never clips the title's second line. Chrome right-aligns a
            clamped line without its «…» and draws the «…» past the line's end,
            so a left-side title that is actually clamped (measured) is
            left-aligned and its «…» lands inside the box. */}
        <span className="shrink-0 text-xs font-bold tabular-nums text-faint">
          {node.firstOfLesson && node.lessonNumber ? (
            <span className="lg:hidden">
              <span className="whitespace-nowrap">{C.lessonLabel(node.lessonNumber)}</span>
              <KickerDot />
            </span>
          ) : null}
          <KickerParts parts={node.kickerParts} whole />
        </span>
        <span
          ref={titleRef}
          title={node.title}
          className={cn(
            "shrink-0 text-body-compact font-extrabold leading-tight max-lg:max-w-full max-lg:wrap-anywhere max-lg:hyphens-auto lg:line-clamp-2",
            clamped && "lg:text-left",
            node.tone === "closed" ? "text-muted-foreground" : "text-foreground",
          )}
          style={LONG_WORDS}
        >
          {keepTokensWhole(node.title).map((run, i) =>
            run.nowrap ? (
              // A phone's label is narrower: a longer token may break there.
              <span key={i} className={run.text.length <= PHONE_TOKEN ? "whitespace-nowrap" : "lg:whitespace-nowrap"}>
                {run.text}
              </span>
            ) : (
              <Fragment key={i}>{run.text}</Fragment>
            ),
          )}
        </span>
        {node.here ? (
          <span className="flex shrink-0">
            <Badge>{C.here}</Badge>
          </span>
        ) : null}
        {node.lockNote ? (
          <span className="shrink-0 text-xs font-semibold text-muted-foreground">{node.lockNote}</span>
        ) : null}
        {/* EARS-20 — the canvas's line on the lesson's first node: the pass, the pause, or the way to the test. */}
        {node.testedOut || (node.testOut && paused !== null) ? (
          <span className="shrink-0 text-xs font-semibold text-muted-foreground">
            {paused === null ? T.passedBadge : T.nodePaused(paused)}
          </span>
        ) : node.testOut ? (
          <span className="shrink-0 text-xs">
            <Link asChild variant="inline" weight="strong">
              <button type="button" onClick={onSelect} className={right ? "text-right lg:text-left" : "text-left lg:text-right"}>
                {T.nodeLink}
              </button>
            </Link>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A row of the «Модули и уроки» outline: an in-page link to its path node
 * (works before hydration; the click selects and scrolls smoothly). The lesson
 * in view differs only by colour, so neighbouring rows never shift.
 */
function OutlineRow({
  href,
  label,
  tone,
  current,
  ring,
  strong,
  onClick,
  children,
}: {
  href: string;
  label: string;
  tone: OutlineLesson["tone"];
  current?: boolean;
  ring?: boolean;
  strong?: boolean;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      variant="wrapper"
      tone="neutral"
      href={href}
      aria-label={label}
      {...(current === undefined ? {} : { "aria-current": current ? "true" : "false" })}
      onClick={onClick}
    >
      <span
        className={cn(
          "flex w-full items-center gap-3 border-t border-hairline px-6 py-2 text-left text-sm transition-colors hover:bg-tint hover:text-tint-foreground",
          strong ? "min-h-11 font-extrabold" : "min-h-9 font-semibold",
          current ? "bg-tint text-tint-foreground" : "bg-card",
          !current && (tone === "closed" ? "text-muted-foreground" : "text-foreground"),
          ring && "outline-2 -outline-offset-2 outline-ring",
        )}
      >
        <span aria-hidden="true" className={cn("size-3 flex-none border-2", MARK_TONE[tone])} />
        {children}
      </span>
    </Link>
  );
}
