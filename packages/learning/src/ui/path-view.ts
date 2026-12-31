import type {
  LearningCoursePath,
  LearningElementType,
  LearningLessonEvent,
  LearningNodeState,
  LearningPathTestOut,
  LearningPathTestedOut,
} from "@ds/schemas";

import {
  LEARNING_UI_COPY as C,
  stepTypeLabel,
  documentSentence,
  lockReasonText,
  statusReasonText,
  stepMetaParts,
} from "./learning-ui-copy";

// 024 EARS-13 / EARS-14 — the course path read projected onto the «snake» of
// `design-source/doctor-course.dc.html` v16: one node per step, lessons as runs
// of consecutive nodes, a club node per module, the document node last
// (none for a course that leads to no document).
//
// The canvas draws three viewers (`renderVals`): a guest — every lesson step
// `plain`, no state word, no reason, the line open throughout; a signed-in
// doctor who has not started (no done step) — done / open / closed from the
// read, no «Вы здесь»; a doctor in progress — the read's `current` (EARS-11)
// is «Вы здесь» (`hereG`). The server's `current` is the same in all three;
// only this projection differs.

/** The node mark of the canvas (`tones`): done · here · open · closed · plain · club · doc. */
export type NodeTone = "done" | "here" | "open" | "closed" | "plain" | "club" | "doc";

/** The canvas viewer: `guest` · `notStarted` · `inProgress` · `completed`. */
export type PathPhase = "guest" | "not-started" | "in-progress" | "completed";
type LineState = "done" | "open" | "closed";

export interface PathNode {
  id: string;
  kind: "step" | "club" | "doc";
  stepType: LearningElementType | null;
  tone: NodeTone;
  lessonId: string | null;
  lessonNumber: number | null;
  /** The «Урок N» chip on the lesson's first node. */
  firstOfLesson: boolean;
  kicker: string;
  /**
   * Where a step sits — «Урок N · модуль M · шаг s из S» (the module only on a
   * course of several modules; canvas `lessonKicker`); null for the club and
   * the document.
   */
  position: string | null;
  /** The state word of the accessible name («Пройден», «Вы здесь»…); "" for a guest. */
  status: string;
  /** The kicker's parts (type, then its canvas meta): each stays whole, the line breaks only after «·». */
  kickerParts: string[];
  title: string;
  /** The accessible name: «Урок N, шаг K. Тип. Название. Статус». */
  label: string;
  /**
   * The summary's reason: every locked step of a signed-in doctor (canvas
   * `sum.hasReason`), and the document WHILE it is not available, to a guest too.
   */
  reason: string | null;
  /** What the summary says of a node that is no step and has no reason: the club, an available document. */
  about: string | null;
  /**
   * The line under the node on the path: only the first locked step — the one
   * right after the doctor's next step (canvas `g === doneSteps + 2`).
   */
  lockNote: string | null;
  /**
   * 024 EARS-24 — the summary's reason Alert on a step a rule change reopened
   * (canvas `sum.ruleChanged`): every not-done step of a lesson carrying a
   * `statusReason`, or its last step when none is left undone. Its path line
   * reads «Условия урока изменились». Null once the doctor completes it again.
   */
  ruleChange: { title: string; body: string } | null;
  here: boolean;
  /** EARS-20 — on the first step of a lesson the doctor may test out of; its steps stay closed. */
  testOut: LearningPathTestOut | null;
  /** EARS-20 — on the first step of a lesson passed by its test-out test. */
  testedOut: LearningPathTestedOut | null;
  /** A step the doctor may open (not locked). */
  openable: boolean;
  /** EARS-21 — this doctor may redo the step now; false for the club and the document. */
  repeatAllowed: boolean;
  line: LineState;
  /** Its place on the line of the whole course, from 0: the sides alternate by it ({@link sideOf}). */
  place: number;
  /**
   * EARS-59, EARS-64 — the lesson's events, on the lesson's last step: they
   * stand after it. Never steps: the summary, the outline and «Вы здесь» know
   * nothing of them.
   */
  events: readonly PathEventAt[];
}

/**
 * An event on the path: `place` WHILE it is required and so stands on the line,
 * null beside it; `after` is the place on the line right before it, whose side
 * an event beside the line takes on a phone.
 */
export interface PathEventAt {
  event: LearningLessonEvent;
  place: number | null;
  after: number;
}

export interface PathSection {
  id: string;
  /** 1-based module position on the path. */
  position: number;
  title: string;
  meta: string;
  progress: string | null;
  nodes: PathNode[];
}

export interface OutlineLesson {
  id: string;
  number: number;
  title: string;
  tone: "done" | "here" | "open" | "closed" | "plain";
  firstStepId: string | null;
  label: string;
}

export interface OutlineModule {
  id: string;
  title: string;
  progress: string | null;
  lessons: OutlineLesson[];
  /** The module's club row (its path node id), when the course has clubs. */
  club: { nodeId: string; tone: OutlineLesson["tone"]; label: string } | null;
}

export interface PathView {
  sections: PathSection[];
  outline: OutlineModule[];
  /** The document row closing the outline (its path node id); null when the course leads to no document. */
  documentRow: { nodeId: string; tone: OutlineLesson["tone"]; label: string } | null;
  /** The canvas's exception: one module — no module plates, no module rows. */
  single: boolean;
  lessonCount: number;
  /** The progress band: the steps of the shown lessons (`stepCount`, so a locked step the path hides counts), and those done. */
  stepCount: number;
  doneSteps: number;
  phase: PathPhase;
  /** «Вы здесь» — only while the doctor is in progress (canvas `hereG`). */
  current: { stepId: string; lessonNumber: number; modulePosition: number } | null;
  /** EARS-20 — where a doctor goes on after a failed test-out; the read's current step in any phase. */
  goesOn: { stepId: string; lessonNumber: number } | null;
  /** The step «Начать курс» opens for a doctor who has not started. */
  startStepId: string | null;
  empty: boolean;
}

/** The canvas viewer of a read: a guest, or a doctor by their done steps. */
export function pathPhase(path: LearningCoursePath): PathPhase {
  if (!path.signedIn) return "guest";
  const lessons = path.modules.flatMap((m) => m.lessons);
  if (lessons.length > 0 && lessons.every((l) => l.state.status === "done")) return "completed";
  return lessons.some((l) => l.steps.some((s) => s.state.status === "done"))
    ? "in-progress"
    : "not-started";
}

/** A node's status word; the read's `current` that is not «Вы здесь» reads «Открыт». */
const wordOf = (status: LearningNodeState["status"], here: boolean): string =>
  here ? C.statusWord.current : C.statusWord[status === "current" ? "open" : status];

function tone(state: LearningNodeState, here: boolean): NodeTone {
  if (here) return "here";
  switch (state.status) {
    case "done":
      return "done";
    case "locked":
      return "closed";
    default:
      return "open";
  }
}

function line(state: LearningNodeState): LineState {
  return state.status === "done"
    ? "done"
    : state.status === "locked"
      ? "closed"
      : "open";
}

export function buildPathView(path: LearningCoursePath): PathView {
  const phase = pathPhase(path);
  const signedIn = path.signedIn;
  const guest = !signedIn;
  const hereStep = phase === "in-progress" ? (path.current?.stepId ?? null) : null;
  const several = path.modules.length > 1;
  let lessonCount = 0;
  let stepCount = 0;
  let doneSteps = 0;
  let current: PathView["current"] = null;
  let lockNoted = false;
  let places = 0;
  const eventAt = (event: LearningLessonEvent): PathEventAt => ({
    event,
    after: places - 1,
    place: event.participation === "required" ? places++ : null,
  });

  const sections: PathSection[] = path.modules.map((mod, mi) => {
    const nodes: PathNode[] = [];
    let modDone = 0;
    let modMin = 0;
    for (const lesson of mod.lessons) {
      lessonCount += 1;
      stepCount += lesson.stepCount;
      doneSteps += lesson.steps.filter((s) => s.state.status === "done").length;
      modMin += lesson.durationMin;
      if (lesson.state.status === "done") modDone += 1;
      const ruleText = !guest && lesson.statusReason ? statusReasonText(lesson.statusReason, lesson.steps) : null;
      const undone = lesson.steps.filter((s) => s.state.status !== "done");
      const reopened = new Set((undone.length > 0 ? undone : lesson.steps.slice(-1)).map((s) => s.id));
      lesson.steps.forEach((step, si) => {
        const here = step.id === hereStep;
        const ruleChange = ruleText && reopened.has(step.id) ? ruleText : null;
        if (here) current = { stepId: step.id, lessonNumber: lesson.number, modulePosition: mod.position };
        const t = guest ? "plain" : tone(step.state, here);
        const word = guest ? "" : wordOf(step.state.status, here);
        const typeLabel = stepTypeLabel(step);
        const kickerParts = [typeLabel, ...stepMetaParts(step)];
        const firstLocked = !guest && !lockNoted && step.state.status === "locked";
        if (firstLocked) lockNoted = true;
        nodes.push({
          id: step.id,
          kind: "step",
          stepType: step.type,
          tone: t,
          lessonId: lesson.id,
          lessonNumber: lesson.number,
          firstOfLesson: si === 0,
          position: C.stepPosition(lesson.number, several ? mod.position : undefined, si + 1, lesson.steps.length),
          status: word,
          kicker: kickerParts.join(" · "),
          kickerParts,
          title: step.title,
          label:
            `${C.lessonLabel(lesson.number)}, шаг ${si + 1}. ${typeLabel}. ${step.title}` +
            (word ? `. ${word}` : ""),
          reason:
            !guest && step.state.status === "locked"
              ? lockReasonText(step.state.reason)
              : null,
          // A locked node keeps what opens it, even when a rule change locked it
          // (its reason stays in the summary); an open one names the change.
          lockNote:
            step.state.status === "locked"
              ? firstLocked
                ? step.state.reason.kind === "previous"
                  ? C.lockNote
                  : lockReasonText(step.state.reason)
                : null
              : ruleChange
                ? ruleChange.title
                : null,
          about: null,
          ruleChange,
          testOut: si === 0 ? (lesson.testOut ?? null) : null,
          testedOut: si === 0 ? (lesson.testedOut ?? null) : null,
          here,
          openable: step.state.status !== "locked",
          repeatAllowed: step.repeatAllowed,
          line: guest ? "open" : line(step.state),
          place: places++,
          events: si === lesson.steps.length - 1 ? lesson.events.map(eventAt) : [],
        });
      });
    }
    if (mod.club) {
      nodes.push({
        id: `club-${mod.id}`,
        kind: "club",
        stepType: null,
        tone: guest ? "club" : mod.club.state.status === "locked" ? "closed" : mod.club.state.status === "done" ? "done" : "club",
        lessonId: null,
        lessonNumber: null,
        firstOfLesson: false,
        position: null,
        status: "",
        kicker: C.club.kicker,
        kickerParts: [C.club.kicker],
        title: C.club.title,
        label: `${C.club.kicker}. ${C.club.title}`,
        reason: null,
        about: C.club.summary,
        lockNote: null,
        ruleChange: null,
        testOut: null,
        testedOut: null,
        here: false,
        openable: false,
        repeatAllowed: false,
        line: guest ? "open" : line(mod.club.state),
        place: places++,
        events: [],
      });
    }
    if (path.document && mi === path.modules.length - 1) {
      nodes.push({
        id: "document",
        kind: "doc",
        stepType: null,
        tone: path.document.state.status === "done" ? "done" : "doc",
        lessonId: null,
        lessonNumber: null,
        firstOfLesson: false,
        position: null,
        status: "",
        kicker: C.document.kicker,
        kickerParts: [C.document.kicker],
        title: C.document.title,
        label: `${C.document.kicker}. ${C.document.title}`,
        reason: path.document.state.status === "done" ? null : documentSentence(path),
        about: path.document.state.status === "done" ? documentSentence(path) : null,
        lockNote: null,
        ruleChange: null,
        testOut: null,
        testedOut: null,
        here: false,
        openable: false,
        repeatAllowed: false,
        line: guest ? "open" : line(path.document.state),
        place: places++,
        events: [],
      });
    }
    return {
      id: mod.id,
      position: mod.position,
      title: C.moduleTitle(mod.position, mod.title),
      meta: C.moduleMeta(mod.lessons.length, mod.club !== null, modMin),
      progress: signedIn
        ? C.moduleProgress(modDone, mod.lessons.length)
        : null,
      nodes,
    };
  });

  // EARS-20 — a lesson reached only by its test-out keeps its steps closed, and so its row.
  const rowTone = (s: LearningNodeState): OutlineLesson["tone"] =>
    guest
      ? "plain"
      : s.status === "done"
        ? "done"
        : s.status === "locked" || s.status === "test-out-reachable"
          ? "closed"
          : "open";
  const outline = path.modules.map((mod): OutlineModule => {
    const done = mod.lessons.filter((l) => l.state.status === "done").length;
    return {
      id: mod.id,
      title: C.moduleTitle(mod.position, mod.title),
      progress: signedIn ? C.moduleProgress(done, mod.lessons.length) : null,
      lessons: mod.lessons.map((l): OutlineLesson => {
        const here = l.steps.some((s) => s.id === hereStep);
        const t: OutlineLesson["tone"] = here ? "here" : rowTone(l.state);
        const word = guest ? "" : wordOf(l.state.status, here);
        return {
          id: l.id,
          number: l.number,
          title: l.title,
          tone: t,
          firstStepId: l.steps[0]?.id ?? null,
          label: `${C.lessonLabel(l.number)}. ${l.title}` + (word ? `. ${word}` : ""),
        };
      }),
      club: mod.club
        ? {
            nodeId: `club-${mod.id}`,
            tone: rowTone(mod.club.state),
            label: `${C.club.outline}` + (guest ? "" : `. ${wordOf(mod.club.state.status, false)}`),
          }
        : null,
    };
  });
  const docState = path.document?.state ?? null;
  const goesOnAt = path.current;
  const goesOnLesson = goesOnAt
    ? path.modules.flatMap((m) => m.lessons).find((l) => l.id === goesOnAt.lessonId)
    : undefined;

  return {
    sections,
    outline,
    documentRow: docState
      ? {
          nodeId: "document",
          tone: rowTone(docState),
          label: C.document.title + (guest ? "" : `. ${wordOf(docState.status, false)}`),
        }
      : null,
    single: path.modules.length === 1,
    lessonCount,
    stepCount,
    doneSteps,
    phase,
    current,
    goesOn: goesOnAt && goesOnLesson ? { stepId: goesOnAt.stepId, lessonNumber: goesOnLesson.number } : null,
    startStepId:
      phase === "not-started"
        ? (path.current?.stepId ?? path.modules[0]?.lessons[0]?.steps[0]?.id ?? null)
        : null,
    empty: lessonCount === 0,
  };
}

// ── The snake geometry of the canvas (P = row pitch, S = node side, px) ─────

/**
 * `eventPitch` — an optional event's row; `requiredPitch` — a required one's,
 * which holds more marks; `pass` — how far left of the axis the line passes an
 * optional one (canvas `evH`, `ax`). On a phone the line goes round an optional
 * event, in a row of at least `roundPitch`.
 */
export const SNAKE = { pitch: 96, side: 56, eventPitch: 136, requiredPitch: 160, pass: 24, roundPitch: 176 } as const;

/** The side of the axis a place on the line is on: 1 right, -1 left. */
export const sideOf = (place: number): 1 | -1 => (place % 2 === 0 ? 1 : -1);

export interface SnakeGeometry {
  axis: number;
  offset: number;
  width: number;
}

export const snakeGeometry = (mobile: boolean): SnakeGeometry =>
  ({ axis: 120, offset: mobile ? 32 : 56, width: 240 });

/** From a node's middle to its label on a desktop. */
export const SNAKE_EDGE = SNAKE.side / 2 + 16;

/** From the axis to a label on a phone, where it has the free side to itself. */
const PHONE_LABEL_GAP = 8;

/** The side of the axis a node stands on, by the width: they differ for an event beside the line. */
export interface SnakeSides {
  phone: 1 | -1;
  wide: 1 | -1;
}

/**
 * EARS-25 — where a node and its label stand, on both widths at once: the
 * phone's (`-phone`) and the desktop's (`-wide`) go out as custom properties,
 * and the classes below pick one by the viewport, so the first paint is already
 * the right one, before any script.
 */
export function snakePlace(sides: SnakeSides): Record<`--${string}`, string> {
  const node = (side: 1 | -1, g: SnakeGeometry) => `calc(50% + ${side * g.offset - SNAKE.side / 2}px)`;
  const wide = snakeGeometry(false);
  return {
    "--snake-node-phone": node(sides.phone, snakeGeometry(true)),
    "--snake-node-wide": node(sides.wide, wide),
    // On either side the label is as far from the axis: the margin is on the line's side.
    "--snake-label-phone": `calc(50% + ${PHONE_LABEL_GAP}px)`,
    "--snake-label-wide": `calc(50% + ${wide.offset + SNAKE_EDGE}px)`,
  };
}

/** The least height of an event's row at both widths, picked by {@link SNAKE_EVENT_ROW}. */
export const snakeEventRow = (beside: boolean): Record<`--${string}`, string> => ({
  "--snake-row-phone": `${beside ? SNAKE.roundPitch : SNAKE.pitch}px`,
  "--snake-row-wide": `${beside ? SNAKE.eventPitch : SNAKE.requiredPitch}px`,
});
export const SNAKE_EVENT_ROW = "min-h-(--snake-row-phone) lg:min-h-(--snake-row-wide)";

/** A node's place across its row (`snakePlace`). */
export const SNAKE_NODE_AT = "left-(--snake-node-phone) lg:left-(--snake-node-wide)";

/** The label's column: on a phone the free side, opposite its node; on a desktop the node's own (`snakePlace`). */
export const snakeLabelAt = ({ phone, wide }: SnakeSides): string =>
  [
    phone > 0
      ? "mr-(--snake-label-phone) items-end text-right"
      : "ml-(--snake-label-phone) items-start text-left",
    wide > 0
      ? "lg:mr-0 lg:ml-(--snake-label-wide) lg:items-start lg:text-left"
      : "lg:ml-0 lg:mr-(--snake-label-wide) lg:items-end lg:text-right",
  ].join(" ");

/** The colour of the line between two steps. */
type LineTone = "done" | "open" | "locked";
const pair = (a: LineState, b: LineState): LineTone =>
  a === "done" && b === "done" ? "done" : a === "closed" || b === "closed" ? "locked" : "open";

/**
 * The desktop's S-curves of one section, split by the canvas's line states. Each node
 * sits at the middle of its row; a row is one pitch (the canvas) unless its
 * measured height (`heights`, by node) is given — a label taller than the
 * pitch grows its row, and the line runs through the grown rows unbroken.
 * EARS-59 — the events after a node have rows of their own (`heights` counts
 * them in order): the line runs through a required one (EARS-64) and past an
 * optional one on the axis's left, where `branch` leads to it. Its colour is
 * the one the steps around give it.
 */
export function sectionCurves(
  nodes: PathNode[],
  g: SnakeGeometry,
  prevLine: LineState | null,
  nextLine: LineState | null,
  heights?: readonly number[],
): { done: string; open: string; locked: string; branch: string; height: number } {
  const P = SNAKE.pitch;
  const ax = g.axis - SNAKE.pass;
  let y = 0;
  let row = 0;
  let branch = "";
  /** The middle of the next row, which is at least `min` tall. */
  const nextRow = (min: number): number => {
    const h = Math.max(min, heights?.[row] ?? min);
    row += 1;
    y += h;
    return y - h / 2;
  };
  const pts = nodes.map((n) => {
    const pt = { x: g.axis + sideOf(n.place) * g.offset, y: nextRow(P), ls: n.line };
    const pass = n.events.map(({ place }) => {
      if (place !== null) return { x: g.axis + sideOf(place) * g.offset, y: nextRow(SNAKE.requiredPitch) };
      const y = nextRow(SNAKE.eventPitch);
      branch += `M ${ax} ${y} L ${g.axis + g.offset - SNAKE.side / 2} ${y} `;
      return { x: ax, y };
    });
    return { ...pt, pass };
  });
  const height = y;
  const d: Record<LineTone, string> = { done: "", open: "", locked: "" };
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const my = (a.y + b.y) / 2;
    return `M ${a.x} ${a.y} C ${a.x} ${my}, ${b.x} ${my}, ${b.x} ${b.y} `;
  };
  /** From a node past its events to the next point. */
  const leave = (a: (typeof pts)[number], to: { x: number; y: number }[]) =>
    [...a.pass, ...to].map((b, i, chain) => curve(chain[i - 1] ?? a, b)).join("");
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (prevLine && first) d[pair(prevLine, first.ls)] += curve({ x: g.axis, y: 0 }, first);
  pts.forEach((p, i) => {
    const prev = pts[i - 1];
    if (prev) d[pair(prev.ls, p.ls)] += leave(prev, [p]);
  });
  if (nextLine && last) d[pair(last.ls, nextLine)] += leave(last, [{ x: g.axis, y: height }]);
  // Nothing follows: the line still reaches the last lesson's events.
  else if (last) d[pair(last.ls, last.ls)] += leave(last, []);
  return { ...d, branch, height };
}

/**
 * Half of a phone row's line, from the row's middle to its edge. `turn` — how
 * far from the edge the line leaves its side to meet the axis at the edge; 0 —
 * the neighbour stands on the same side and the line runs straight on.
 */
export interface PhoneHalf {
  line: LineTone;
  turn: 0 | 24 | 48;
}

/** The line of one row on a phone; `round` — it goes round an event beside it. */
export interface PhoneRow {
  side: 1 | -1;
  round: boolean;
  up: PhoneHalf | null;
  down: PhoneHalf | null;
}

/**
 * EARS-14, EARS-25 — the phone's line of one section, row by row, the events
 * included. Neighbours meet at the edge between their rows at a fixed point, so
 * each row draws its own part at whatever height its label gives it: nothing is
 * measured, and the first paint is already the right one.
 */
export function phoneLine(nodes: PathNode[], prevLine: LineState | null, nextLine: LineState | null): PhoneRow[] {
  const rows = nodes.flatMap((n, i) => {
    const before = i > 0 ? nodes[i - 1]!.line : prevLine;
    const nextStep = nodes[i + 1]?.line ?? nextLine;
    // The colour is the one the steps around give the line: an event changes nothing.
    const onward = pair(n.line, nextStep ?? n.line);
    return [
      { side: sideOf(n.place), round: false, into: before ? pair(before, n.line) : null, onward },
      ...n.events.map(({ place, after }) => ({
        side: sideOf(place ?? after),
        round: place === null,
        into: onward,
        onward,
      })),
    ];
  });
  const turn = (a: { side: 1 | -1; round: boolean }, b?: { side: 1 | -1; round: boolean }): PhoneHalf["turn"] =>
    b && a.side === b.side ? 0 : a.round || b?.round ? 24 : 48;
  return rows.map((r, i) => ({
    side: r.side,
    round: r.round,
    up: r.into && { line: r.into, turn: turn(r, rows[i - 1]) },
    down: i < rows.length - 1 || nextLine ? { line: r.onward, turn: turn(r, rows[i + 1]) } : null,
  }));
}

// ── Label wrapping on the narrow label column of the snake ──────────────────

export interface TextRun {
  text: string;
  /** A token kept on one line (rendered `white-space: nowrap`). */
  nowrap: boolean;
}

/**
 * A node label split into runs so a short token with an inner hyphen never
 * breaks at it («CHA₂DS₂-» / «VA»): such a token (≤ `max` characters) is one
 * nowrap run, the rest wraps at spaces. A longer hyphenated token may still
 * break — a word wider than the column is worse than a break at its hyphen.
 */
export function keepTokensWhole(text: string, max = 24): TextRun[] {
  const runs: TextRun[] = [];
  for (const piece of text.split(/(\s+)/)) {
    if (!piece) continue;
    // `\p{Pd}`: any dash punctuation — hyphen-minus, hyphen, non-breaking hyphen, en dash.
    const whole = /\S\p{Pd}\S/u.test(piece) && piece.length <= max;
    const last = runs[runs.length - 1];
    if (!whole && last && !last.nowrap) last.text += piece;
    else runs.push({ text: piece, nowrap: whole });
  }
  return runs;
}

/**
 * The canvas scroll-spy (`spy()`): walking the lessons in order, the lesson in
 * view is the last whose first step's top has passed `line` (the caller passes
 * one path row, `SNAKE.pitch`, below the viewport top — not the canvas's half
 * height, so the lesson at the top of the screen is the one marked);
 * a missing node stops the walk. 0 = none has passed yet. Returns a 1-based
 * index into `tops`.
 */
export function lessonInView(tops: (number | null)[], line: number): number {
  let cur = 0;
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i];
    if (top === null || top === undefined || top > line) break;
    cur = i + 1;
  }
  return cur;
}
