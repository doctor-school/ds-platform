import {
  learningCourses,
  learningFacts,
  learningNodeStatus,
  learningRuleChanges,
  type LearningCourseRow,
} from "@ds/db";
import type {
  LearningEarnedProgress,
  LearningNodeState,
  LearningRuleChangePreview,
  LearningScopeKind,
  LearningSettingKey,
  LearningSettingValues,
  LearningStatusReason,
} from "@ds/schemas";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  isHeld,
  type LearningCourseEvaluator,
  type LearningEvaluation,
} from "../evaluator/evaluator.js";

import type { LearningFactModel } from "../model.js";
import type { LearningLayers } from "../rules/resolver.js";
import {
  earnedOf,
  NOTHING_EARNED,
  recordVerdicts,
  withheldOf,
  type LearningEarned,
  type LearningVerdict,
} from "./completion-verdicts.js";
import type { LearningServerDeps, LearningTx } from "./deps.js";
import {
  awaitCourseWrites,
  lockPersonCourse,
  project,
  type LearningEvaluated,
  type LearningKeep,
  type LearningStatusChange,
} from "./projector.js";
import {
  changeCovers,
  changesGoverning,
  countingFacts,
  courseById,
  courseOfLesson,
  courseOfModule,
  courseOfStep,
  evaluateLoaded,
  loadCourseInForce,
  loadFactRecords,
  loadLayersFor,
  requireAgainChanges,
  scopesOf,
  withHiddenOf,
  type CourseInForce,
  type LearningFactRecord,
  type LearningRequireAgainChange,
  type LearningRuleChangeSubject,
  type LoadedCourse,
} from "./repository.js";
import type { LearningRequirement } from "./required-events.js";

// 024 EARS-24, EARS-31 (024-design §5) — a rule change on a published course.
// The preview evaluates every affected doctor's facts under the old and the new
// rules and writes nothing. The save writes, in one transaction, the layer, one
// `learning_rule_changes` row, under «keep» (owner D16) a `completion-kept`
// fact for every item that was done and would no longer be, under «require
// again» a `completion-rejudged` one (completion-verdicts.ts), and the
// status-reason anchor (024 EARS-24, 024-design §5) of two kinds of item the
// saved change moves: (a) an item moved from done to not done carries the
// reason until it is done again; (b) an item that was neither done nor locked
// and that the change locks carries it only while locked
// (`reason_while_locked`); (c) an item the change unlocks or moves otherwise
// gets none. Then it returns. After COMMIT the doctors' statuses are recomputed
// in the background with the change as the cause. It always runs: a doctor may
// finish an item between the evaluation of the save and its COMMIT, under the
// old rules, and under «keep» the recompute writes that item's
// `completion-kept` before it projects. It is the projection diff, so it is
// idempotent: a run interrupted before `recomputed_at` is set is resumed by
// {@link resumeRuleChanges}. Reads compute live from facts and rules and the
// reason is read from its anchor, so a doctor never sees a stale status or a
// missing reason while it runs.

type Handle = LearningServerDeps["db"] | LearningTx;
type LearningNodeStatus = LearningStatusChange["status"];

/**
 * Doctors read per pass of the recompute (one facts read, one projection read);
 * each doctor whose projection differs is its own short transaction.
 */
export const RULE_CHANGE_BATCH = 50;

/** Doctors evaluated per facts read in the preview and the save. */
const ASSESS_BATCH = 500;

/** Every once-published course whose items resolve through the scope (EARS-5). */
export async function governedCoursesUnder(
  db: Handle,
  kind: LearningScopeKind,
  scopeId: string,
  opts: { lock?: boolean } = {},
): Promise<LearningCourseRow[]> {
  // EARS-30, EARS-31 — a course once published (`first_published_at`, never
  // cleared) keeps its doctors' progress whatever its current state, so its
  // rules stay governed as published: an unpublish does not turn them into a
  // draft's.
  const governed = isNotNull(learningCourses.firstPublishedAt);
  let where;
  if (kind === "platform") where = governed;
  else if (kind === "school")
    where = and(governed, eq(learningCourses.schoolId, scopeId));
  else {
    const course =
      kind === "course"
        ? await courseById(db, scopeId)
        : kind === "module"
          ? (await courseOfModule(db, scopeId))?.course
          : kind === "lesson"
            ? (await courseOfLesson(db, scopeId))?.course
            : (await courseOfStep(db, scopeId))?.course;
    if (!course) return [];
    where = and(governed, eq(learningCourses.id, course.id));
  }
  const query = db.select().from(learningCourses).where(where);
  return opts.lock ? query.for("update") : query;
}

/**
 * What a rule change replaces (EARS-31, EARS-65): the values of one scope, or
 * the requirements the events of a course's lessons make.
 */
export type LearningRuleChangeOf =
  | {
      subject: "settings";
      kind: LearningScopeKind;
      scopeId: string;
      values: LearningSettingValues;
    }
  | {
      subject: "required-events";
      courseId: string;
      requirements: LearningRequirement[];
    };

const scopeOf = (
  change: LearningRuleChangeOf,
): {
  subject: LearningRuleChangeSubject;
  kind: LearningScopeKind;
  scopeId: string;
} =>
  change.subject === "settings"
    ? { subject: "settings", kind: change.kind, scopeId: change.scopeId }
    : { subject: change.subject, kind: "course", scopeId: change.courseId };

/** The doctors holding any fact on a course's items (of `among`, when given), in ascending id. */
export async function doctorsOnCourse(
  db: Handle,
  loaded: LoadedCourse,
  among?: readonly string[],
): Promise<string[]> {
  const stepIds = loaded.steps.map((s) => s.id);
  const itemIds = [
    loaded.row.id,
    ...loaded.modules.map((m) => m.id),
    ...loaded.lessons.map((l) => l.id),
    ...stepIds,
  ];
  const rows = await db
    .selectDistinct({ personId: learningFacts.personId })
    .from(learningFacts)
    .where(
      and(
        among ? inArray(learningFacts.personId, [...among]) : undefined,
        or(
          stepIds.length > 0
            ? inArray(learningFacts.stepId, stepIds)
            : undefined,
          inArray(learningFacts.itemRef, itemIds),
        ),
      ),
    )
    .orderBy(learningFacts.personId);
  return rows.map((r) => r.personId);
}

/** One doctor's statuses under the old vs the new rules. */
export interface LearningStatusDiff {
  /** Any item's status differs. */
  changed: boolean;
  /** Items done under the old rules and not under the new ones. */
  lostDone: string[];
  /** Some item done under the new rules and not under the old ones. */
  gainedDone: boolean;
}

/** The kind of every item of a course tree. */
function kindsOf(
  loaded: LoadedCourse,
): Map<string, "course" | "module" | "lesson" | "step"> {
  const out = new Map<string, "course" | "module" | "lesson" | "step">([
    [loaded.row.id, "course"],
  ]);
  for (const m of loaded.modules) out.set(m.id, "module");
  for (const l of loaded.lessons) out.set(l.id, "lesson");
  for (const st of loaded.steps) out.set(st.id, "step");
  return out;
}

export function diffEvaluations(
  before: LearningEvaluation,
  after: LearningEvaluation,
): LearningStatusDiff {
  const lostDone: string[] = [];
  let changed = false;
  let gainedDone = false;
  const ids = new Set([...before.states.keys(), ...after.states.keys()]);
  for (const id of ids) {
    const a = before.states.get(id)?.status;
    const b = after.states.get(id)?.status;
    if (a === b) continue;
    changed = true;
    if (a === "done") lostDone.push(id);
    else if (b === "done") gainedDone = true;
  }
  return { changed, lostDone, gainedDone };
}

/** EARS-24 — an item a change anchors its reason to, and how long it holds. */
export interface ReasonAnchor {
  itemId: string;
  /**
   * The change only locked the item again (it was not done): the reason holds
   * while the item stays locked. Otherwise the change moved it off done and
   * the reason holds until the item is done again.
   */
  whileLocked: boolean;
}

/**
 * EARS-24 — the items that carry a change as their reason: an item it moves
 * off done (until done again) and an item it locks again that was not done
 * (while locked). An item it unlocks or otherwise moves carries no reason.
 */
export function movedByChange(
  before: LearningEvaluation,
  after: LearningEvaluation,
): ReasonAnchor[] {
  const out: ReasonAnchor[] = [];
  for (const [id, state] of after.states) {
    const was = before.states.get(id)?.status;
    if (state.status === "done" || was === state.status) continue;
    if (isHeld(was) && isHeld(state.status)) continue;
    if (was === "done") out.push({ itemId: id, whileLocked: false });
    else if (isHeld(state.status)) out.push({ itemId: id, whileLocked: true });
  }
  return out;
}

/** The containers a hidden lesson bears on: it is on no doctor's path itself. */
const isContainer = (kind: string | undefined): boolean =>
  kind === "module" || kind === "course";

/**
 * EARS-31 — the statuses a rule change may project WHILE a once-published
 * lesson is hidden: those of the visible course, but a module or a course needs
 * both the visible part and the `judged` one to turn done, and one the doctor
 * has projected `done` stays so while either is done.
 */
export function holdForHidden(
  visible: LearningEvaluation,
  judged: LearningEvaluation,
  projectedDone: ReadonlySet<string>,
): LearningEvaluation {
  const states = new Map(visible.states);
  for (const [id, state] of visible.states) {
    const other = judged.states.get(id);
    if (!isContainer(visible.kinds.get(id)) || !other) continue;
    const done = state.status === "done";
    if (done !== (other.status === "done") && done !== projectedDone.has(id))
      states.set(id, other);
  }
  return { ...visible, states };
}

/**
 * One doctor's records evaluated on the visible course, and `judged`: the ONE
 * reading a rule change and a republish decide by (024-design §5, «A change
 * WHILE a lesson is hidden»). The hidden lessons a module or a course is judged
 * with: `all` for one the doctor does not have, `own` (those they have) for one
 * they do, `once` (the taken ones too) for one that was taken. A rule may count
 * steps, so one also stands by the lessons they lost (`once`) and by those whose
 * steps alone they have done (`walked`).
 */
function evaluateInForce(input: {
  course: CourseInForce;
  layers: LearningLayers;
  records: readonly LearningFactRecord[];
  changes: readonly LearningRequireAgainChange[];
  earned: LearningEarned;
  kept?: readonly string[];
  now: Date;
}): { visible: LearningEvaluated; judged: LearningEvaluation } {
  const { course, layers, records, changes, kept = [], now } = input;
  const { visible: shown, whole } = course;
  const { done, taken } = input.earned;
  // A change of a hidden lesson re-judges the credit of its module and course
  // also where that lesson is left out: the credits count by the tree given.
  const factsOn = (tree: LoadedCourse) => [
    ...countingFacts(records, tree, changes),
    ...kept.map((itemId) => ({ kind: "completion-kept" as const, itemId })),
  ];
  const run = (loaded: LoadedCourse, facts: readonly LearningFactModel[]) =>
    evaluateLoaded({ loaded, layers, facts, now });
  const visible = run(shown, factsOn(shown));
  if (whole === shown) return { visible, judged: visible.evaluation };
  const facts = factsOn(whole);
  const all = run(whole, facts).evaluation;
  const withHidden = (counts: (lessonId: string) => boolean) =>
    run(withHiddenOf(whole, counts), facts).evaluation;
  const had = (id: string) => done.has(id) || taken.has(id);
  const own = withHidden((id) => done.has(id) && !taken.has(id));
  const once = withHidden(had);
  const walked = withHidden(
    (id) =>
      had(id) ||
      whole.steps.filter((s) => s.lessonId === id).every((s) => had(s.id)),
  );
  const states = new Map(all.states);
  for (const [id, state] of visible.evaluation.states) states.set(id, state);
  for (const [id, kind] of all.kinds) {
    if (!isContainer(kind)) continue;
    const by = !had(id)
      ? [all]
      : taken.has(id)
        ? [once, walked]
        : [own, once, walked];
    const state = (by.find((e) => isDone(e, id)) ?? by[0]!).states.get(id);
    if (state) states.set(id, state);
    else states.delete(id);
  }
  return { visible, judged: { ...all, states } };
}

const isDone = (e: LearningEvaluation, itemId: string): boolean =>
  e.states.get(itemId)?.status === "done";

interface DoctorAssessment extends LearningStatusDiff {
  personId: string;
  kinds: Map<string, "course" | "module" | "lesson" | "step">;
  /** The items the saved change anchors its reason to (after «keep» holds what it keeps). */
  moved: ReasonAnchor[];
  /** The items the change takes for good, or gives back ({@link earnedOf}). */
  rejudged: { itemId: string; done: boolean }[];
  /** Each item's status before the change. */
  prior: Map<string, string>;
}

/**
 * Evaluate every affected doctor before and after one change. With `rejudge`
 * (a «require again» change, and the preview) the new side no longer counts the
 * earlier kept credits this change covers (EARS-31); without it («keep») the
 * saved side also holds every item that would stop being done, as its
 * `completion-kept` fact will.
 *
 * Both sides judge by {@link evaluateInForce}, on the rows of before the change.
 */
async function assess(
  db: Handle,
  change: LearningRuleChangeOf,
  now: Date,
  rejudge: boolean,
): Promise<DoctorAssessment[]> {
  const out: DoctorAssessment[] = [];
  const scope = scopeOf(change);
  const { kind, scopeId } = scope;
  for (const course of await governedCoursesUnder(db, kind, scopeId)) {
    const inForce = await loadCourseInForce(db, course);
    const { visible, whole } = inForce;
    const kinds = kindsOf(whole);
    const oldLayers = await loadLayersFor(db, scopesOf(whole));
    const old = { course: inForce, layers: oldLayers };
    let next = old;
    if (change.subject === "settings")
      next = {
        course: inForce,
        layers: oldLayers.withValues(kind, scopeId, change.values),
      };
    else {
      const { requirements } = change;
      const after = { ...whole, requirements };
      next = {
        course: {
          whole: after,
          visible: whole === visible ? after : { ...visible, requirements },
        },
        layers: oldLayers,
      };
    }
    // The facts of both sides: an event only one of them requires counts there.
    const read = {
      ...whole,
      requirements: [...whole.requirements, ...next.course.whole.requirements],
    };
    const changes = await requireAgainChanges(db, [whole]);
    const changesAfter = rejudge
      ? [...changes, { ...scope, at: now }]
      : changes;
    const doctors = await doctorsOnCourse(db, whole);
    for (let i = 0; i < doctors.length; i += ASSESS_BATCH) {
      const batch = doctors.slice(i, i + ASSESS_BATCH);
      const records = await loadFactRecords(db, batch, [read]);
      const earnedBy = await earnedOf(db, [...kinds.keys()], batch);
      for (const personId of batch) {
        const own = records.get(personId)?.[0] ?? [];
        const earned = earnedBy.get(personId) ?? NOTHING_EARNED;
        const run = (
          side: typeof old,
          counted: readonly LearningRequireAgainChange[],
          kept: readonly string[] = [],
        ) =>
          evaluateInForce({
            ...side,
            records: own,
            changes: counted,
            earned,
            kept,
            now,
          });
        const was = run(old, changes);
        const will = run(next, changesAfter);
        const seen = (e: ReturnType<typeof run>): LearningEvaluation => ({
          ...e.judged,
          states: new Map(
            [...e.judged.states].filter(([id]) =>
              was.visible.evaluation.states.has(id),
            ),
          ),
        });
        const before = seen(was);
        const diff = diffEvaluations(before, seen(will));
        // Of a hidden lesson: done as the doctors saw it, and no longer.
        const hidden = [...was.judged.states.keys()].filter(
          (id) =>
            !was.visible.evaluation.states.has(id) &&
            isDone(was.judged, id) &&
            !isDone(will.judged, id),
        );
        const lostDone = [...diff.lostDone, ...hidden];
        const saved =
          !rejudge && lostDone.length > 0
            ? run(next, changesAfter, lostDone)
            : will;
        out.push({
          personId,
          kinds,
          changed: diff.changed || hidden.length > 0,
          lostDone,
          gainedDone: diff.gainedDone,
          // An item the doctor still sees done carries no reason; one of a
          // hidden lesson shows it once the lesson is back.
          moved: [
            ...movedByChange(before, seen(saved)).filter(
              ({ itemId }) => !isDone(saved.visible.evaluation, itemId),
            ),
            ...(rejudge ? hidden : []).map((itemId) => ({
              itemId,
              whileLocked: false,
            })),
          ],
          rejudged: [
            ...(rejudge ? lostDone : []).map((itemId) => ({
              itemId,
              done: false,
            })),
            ...withheldOf(earned)
              .filter((id) => isDone(saved.judged, id))
              .map((itemId) => ({ itemId, done: true })),
          ],
          prior: new Map([
            ...[...before.states].map(([id, s]) => [id, s.status] as const),
            ...hidden.map((id) => [id, "done"] as const),
          ]),
        });
      }
    }
  }
  return out;
}

/**
 * EARS-31 — the change dialog's count; nothing is written. It counts what the
 * new rules decide, so a doctor whose earlier kept credit the change covers
 * is counted (the «require again» side of the question).
 */
export async function previewRuleChange(
  db: Handle,
  change: LearningRuleChangeOf,
  now: Date,
): Promise<LearningRuleChangePreview> {
  const affected = new Set<string>();
  const toDone = new Set<string>();
  const toNotDone = new Set<string>();
  for (const d of await assess(db, change, now, true)) {
    if (d.changed) affected.add(d.personId);
    if (d.gainedDone) toDone.add(d.personId);
    if (d.lostDone.length > 0) toNotDone.add(d.personId);
  }
  return {
    affectedDoctors: affected.size,
    toDone: toDone.size,
    toNotDone: toNotDone.size,
  };
}

/** What a `learning_rule_changes` row records of a change. */
interface RuleChangeRecord {
  /** The values, or the course's requirements, as the row records them. */
  before: object;
  after: object;
  earnedProgress: LearningEarnedProgress;
  actorSub: string | null;
  now: Date;
}

/** The row of a change, not recomputed yet; its id, for {@link finishRuleChange}. */
async function insertRuleChange(
  tx: LearningTx,
  scope: ReturnType<typeof scopeOf>,
  record: RuleChangeRecord,
): Promise<string> {
  const { before, after, earnedProgress, actorSub, now } = record;
  const [change] = await tx
    .insert(learningRuleChanges)
    .values({
      subject: scope.subject,
      scopeKind: scope.kind,
      scopeId: scope.scopeId,
      before,
      after,
      earnedProgress,
      actorSub,
      at: now,
    })
    .returning({ id: learningRuleChanges.id });
  return change!.id;
}

/**
 * EARS-62 — the first publish of a lesson with required events changes what the
 * course requires, so it is recorded and recomputed as a change of them. It asks
 * nobody about earned completions: {@link keepRepublishedCompletion} keeps them.
 */
export function recordFirstPublish(
  tx: LearningTx,
  courseId: string,
  record: Omit<RuleChangeRecord, "earnedProgress">,
): Promise<string> {
  return insertRuleChange(
    tx,
    { subject: "required-events", kind: "course", scopeId: courseId },
    { ...record, earnedProgress: "keep" },
  );
}

/**
 * EARS-31 — what becomes of `done` items the rules no longer count, WHILE
 * changes are not recomputed yet: an item was finished under the rules of
 * before the first of them that covers it. Under «keep» it gets its
 * `completion-kept`, dated as that change, so a later «require again» covers
 * it; a «require again» lets it go. It serves the recompute (`ruleChangeId`,
 * which a repeated run finds recomputed already) and a doctor's own write,
 * which cannot take a completion back by itself and does what the recompute
 * would. A withdrawn attendance mark is not such a write: {@link holdHidden}
 * alone serves it. No change keeps what a «require again» took, and a doctor's
 * own write holds what a hidden lesson decides ({@link heldByHidden}).
 */
export function keepWhilePending(
  tx: LearningTx,
  of: { loaded: LoadedCourse; personId: string; ruleChangeId?: string },
  evaluate: () => Promise<LearningEvaluated>,
): LearningKeep {
  return async (projected, again) => {
    const held = of.ruleChangeId
      ? new Map<string, LearningNodeStatus>()
      : await heldByHidden(tx, of, projected, again);
    const lost = projected.filter((id) => !held.has(id));
    if (lost.length === 0 && held.size === 0) return null;
    const pending = await tx
      .select()
      .from(learningRuleChanges)
      .where(
        and(
          or(
            isNull(learningRuleChanges.recomputedAt),
            of.ruleChangeId
              ? eq(learningRuleChanges.id, of.ruleChangeId)
              : undefined,
          ),
          changesGoverning([of.loaded]),
        ),
      )
      .orderBy(learningRuleChanges.at);
    const taken = (await earnedOf(tx, lost, [of.personId])).get(
      of.personId,
    )?.taken;
    const kept: LearningVerdict[] = [];
    for (const itemId of lost) {
      if (taken?.has(itemId)) continue;
      const change = pending.find((c) =>
        changeCovers(
          of.loaded,
          {
            subject: c.subject as LearningRuleChangeSubject,
            kind: c.scopeKind as LearningScopeKind,
            scopeId: c.scopeId,
          },
          itemId,
        ),
      );
      if (change?.earnedProgress !== "keep") continue;
      kept.push({
        kind: "completion-kept",
        by: { ruleChangeId: change.id },
        personId: of.personId,
        itemId,
        at: change.at,
      });
    }
    if (kept.length === 0 && held.size === 0) return null;
    await recordVerdicts(tx, kept);
    return withHeld(await evaluate(), held);
  };
}

/**
 * EARS-31 — the `keep` of a withdrawn attendance mark: it takes back a
 * completion that needed the mark, a pending «keep» included, and stores no
 * credit. What a hidden lesson decides it leaves alone, as every write of the
 * doctor's facts does ({@link heldByHidden}).
 */
export function holdHidden(
  tx: LearningTx,
  of: { loaded: LoadedCourse; personId: string },
  evaluate: () => Promise<LearningEvaluated>,
): LearningKeep {
  return async (lost, again) => {
    const held = await heldByHidden(tx, of, lost, again);
    return held.size === 0 ? null : withHeld(await evaluate(), held);
  };
}

function withHeld(
  next: LearningEvaluated,
  held: ReadonlyMap<string, LearningNodeStatus>,
): LearningEvaluated {
  const states = new Map(next.evaluation.states);
  for (const [id, status] of held)
    states.set(id, { status } as LearningNodeState);
  return { ...next, evaluation: { ...next.evaluation, states } };
}

/**
 * EARS-31 — the modules and the course a doctor's own write, or a withdrawn
 * attendance mark, leaves as they are projected WHILE a lesson is hidden, though the visible part says otherwise:
 * one they have stays done while it is with the hidden lessons they have done;
 * one a «require again» took stays not done when this fact did not finish it
 * and the hidden lesson that lost it is still not done.
 */
async function heldByHidden(
  tx: LearningTx,
  of: { loaded: LoadedCourse; personId: string },
  lost: readonly string[],
  again: ReadonlyMap<string, LearningNodeStatus | undefined>,
): Promise<Map<string, LearningNodeStatus>> {
  const held = new Map<string, LearningNodeStatus>();
  const { row, modules } = of.loaded;
  const containers = new Set([row.id, ...modules.map((m) => m.id)]);
  const mayLose = lost.filter((id) => containers.has(id));
  const mayGain = [...again.keys()].filter((id) => containers.has(id));
  if (mayLose.length + mayGain.length === 0) return held;
  const course = await loadCourseInForce(tx, row);
  const { visible, whole } = course;
  if (whole === visible) return held;
  const people = [of.personId];
  const earned =
    (await earnedOf(tx, [...kindsOf(whole).keys()], people)).get(of.personId) ??
    NOTHING_EARNED;
  const taken = mayGain.filter((id) => earned.taken.has(id));
  if (mayLose.length + taken.length === 0) return held;
  const { judged } = evaluateInForce({
    course,
    layers: await loadLayersFor(tx, scopesOf(whole)),
    records: (await loadFactRecords(tx, people, [whole])).get(of.personId)![0]!,
    changes: await requireAgainChanges(tx, [whole]),
    earned,
    now: new Date(),
  });
  for (const id of mayLose) if (isDone(judged, id)) held.set(id, "done");
  for (const id of taken)
    if (!isDone(judged, id)) held.set(id, again.get(id) ?? "open");
  return held;
}

const byItem = (a: { itemId: string }, b: { itemId: string }): number =>
  a.itemId < b.itemId ? -1 : 1;

/**
 * EARS-31 — inside the saving transaction, BEFORE the change is written: the
 * `learning_rule_changes` row, the facts of the verdicts, and the status-reason
 * anchor (EARS-24) of every item the saved change moves off done or locks
 * again. Returns the change's id, for {@link finishRuleChange}.
 */
export async function recordRuleChange(
  tx: LearningTx,
  input: RuleChangeRecord & { change: LearningRuleChangeOf },
): Promise<string> {
  const keep = input.earnedProgress === "keep";
  const assessed = await assess(tx, input.change, input.now, !keep);
  const ruleChangeId = await insertRuleChange(tx, scopeOf(input.change), input);
  const verdicts: LearningVerdict[] = [];
  for (const d of assessed) {
    if (d.moved.length > 0) {
      // EARS-24 — the reason anchor of every item the change moves off done
      // (held until it is done again) or locks again (held while locked); the
      // projector clears it. An item still holding an earlier off-done anchor
      // keeps that lifetime. A row not projected yet starts at the status the
      // doctor had before the change; the recompute moves it. The save takes no
      // doctor's lock, so it writes the rows in ascending doctor and item, the
      // order of a republish.
      await tx
        .insert(learningNodeStatus)
        .values(
          [...d.moved].sort(byItem).map(({ itemId, whileLocked }) => ({
            personId: d.personId,
            itemKind: d.kinds.get(itemId) ?? "step",
            itemId,
            status: d.prior.get(itemId) ?? "open",
            since: input.now,
            causeKind: "fact",
            causeId: null,
            reasonRuleChangeId: ruleChangeId,
            reasonWhileLocked: whileLocked,
          })),
        )
        .onConflictDoUpdate({
          target: [learningNodeStatus.personId, learningNodeStatus.itemId],
          set: {
            reasonRuleChangeId: ruleChangeId,
            reasonWhileLocked: sql`excluded.reason_while_locked AND (${learningNodeStatus.reasonRuleChangeId} IS NULL OR ${learningNodeStatus.reasonWhileLocked})`,
          },
        });
    }
    const verdict = {
      by: { ruleChangeId },
      personId: d.personId,
      at: input.now,
    };
    for (const item of d.rejudged)
      verdicts.push({ kind: "completion-rejudged", ...verdict, ...item });
    if (!keep) continue;
    for (const itemId of d.lostDone)
      verdicts.push({ kind: "completion-kept", ...verdict, itemId });
  }
  await recordVerdicts(tx, verdicts);
  return ruleChangeId;
}

/**
 * EARS-31 — after COMMIT: recompute every affected doctor's statuses with the
 * change as the cause (EARS-11) and emit the transitions (EARS-12), then mark
 * the change recomputed. Idempotent — the projection diff writes only what
 * differs — so a re-run resumes an interrupted one.
 *
 * An item still projected `done` that the new rules do not count was finished
 * under the old ones after the save evaluated the doctor: {@link keepWhilePending}
 * decides whether it stays. A `done` lost to a withdrawn mark is never seen
 * here: the withdrawal projects in its own transaction.
 *
 * WHILE a once-published lesson is hidden: {@link holdForHidden}.
 */
export async function recomputeRuleChange(
  deps: LearningServerDeps,
  ruleChangeId: string,
): Promise<void> {
  const [change] = await deps.db
    .select()
    .from(learningRuleChanges)
    .where(eq(learningRuleChanges.id, ruleChangeId));
  if (!change) return;
  const courses = await governedCoursesUnder(
    deps.db,
    change.scopeKind as LearningScopeKind,
    change.scopeId,
  );
  const now = () => deps.now?.() ?? new Date();
  for (const course of courses) {
    await awaitCourseWrites(deps, course.id);
    const doctors = await doctorsOnCourse(
      deps.db,
      (await loadCourseInForce(deps.db, course)).whole,
    );
    for (let i = 0; i < doctors.length; i += RULE_CHANGE_BATCH) {
      const batch = doctors.slice(i, i + RULE_CHANGE_BATCH);
      // One read per pass: the tree, the rules, the batch's facts and its
      // projection; only a doctor whose projection differs takes a write.
      const inForce = await loadCourseInForce(deps.db, course);
      const { visible, whole } = inForce;
      const layers = await loadLayersFor(deps.db, scopesOf(whole));
      const changes = await requireAgainChanges(deps.db, [whole]);
      const records = await loadFactRecords(deps.db, batch, [whole]);
      const projected = await projectionOf(deps.db, batch, kindsOf(visible));
      const items = [...kindsOf(whole).keys()];
      const earnedBy = await earnedOf(deps.db, items, batch);
      const evaluate = (
        own: {
          records: readonly LearningFactRecord[];
          changes: readonly LearningRequireAgainChange[];
          earned: LearningEarned;
        },
        at: Date,
      ): LearningEvaluated => {
        const e = evaluateInForce({
          course: inForce,
          layers,
          ...own,
          now: at,
        });
        return {
          evaluator: e.visible.evaluator,
          evaluation: holdForHidden(
            e.visible.evaluation,
            e.judged,
            own.earned.done,
          ),
        };
      };
      for (const personId of batch) {
        const live = evaluate(
          {
            records: records.get(personId)?.[0] ?? [],
            changes,
            earned: earnedBy.get(personId) ?? NOTHING_EARNED,
          },
          now(),
        ).evaluation;
        if (matchesProjection(live, projected.get(personId))) continue;
        const projection = await deps.transaction(async (tx) => {
          await lockPersonCourse(tx, personId, course.id);
          const at = now();
          const evaluateNow = async () => {
            const own = await loadFactRecords(tx, [personId], [whole]);
            const earned = await earnedOf(tx, items, [personId]);
            return evaluate(
              {
                records: own.get(personId)?.[0] ?? [],
                changes: await requireAgainChanges(tx, [whole]),
                earned: earned.get(personId) ?? NOTHING_EARNED,
              },
              at,
            );
          };
          return project(deps, tx, {
            personId,
            ...(await evaluateNow()),
            cause: { kind: "rule-change", id: ruleChangeId },
            at,
            keep: keepWhilePending(
              tx,
              { loaded: whole, personId, ruleChangeId },
              evaluateNow,
            ),
          });
        });
        await projection.afterCommit();
      }
    }
  }
  await deps.db
    .update(learningRuleChanges)
    .set({ recomputedAt: now() })
    .where(eq(learningRuleChanges.id, ruleChangeId));
}

/** The projected statuses of a batch of doctors on a course's items. */
async function projectionOf(
  db: Handle,
  personIds: readonly string[],
  kinds: Map<string, string>,
): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  if (personIds.length === 0) return out;
  const rows = await db
    .select({
      personId: learningNodeStatus.personId,
      itemId: learningNodeStatus.itemId,
      status: learningNodeStatus.status,
    })
    .from(learningNodeStatus)
    .where(
      and(
        inArray(learningNodeStatus.personId, [...personIds]),
        inArray(learningNodeStatus.itemId, [...kinds.keys()]),
      ),
    );
  for (const r of rows) {
    const own = out.get(r.personId) ?? new Map<string, string>();
    own.set(r.itemId, r.status);
    out.set(r.personId, own);
  }
  return out;
}

/** Every evaluated status already projected as it is. */
export function matchesProjection(
  evaluation: LearningEvaluation,
  projected: ReadonlyMap<string, string> | undefined,
): boolean {
  for (const [itemId, state] of evaluation.states)
    if (projected?.get(itemId) !== state.status) return false;
  return true;
}

/** Tries of the recompute right after a save, and the pause after each failed one. */
const FINISH_ATTEMPTS = 3;
const FINISH_RETRY_MS = 2_000;

/**
 * EARS-31 — the recompute right after a save committed. The save is already
 * the truth (reads compute live from facts and rules), so a failing recompute
 * never turns it into an error: a transient failure is retried a bounded
 * number of times (the recompute is idempotent), then the change keeps
 * `recomputed_at` NULL and the startup resume ({@link resumeRuleChanges})
 * finishes it. True when finished.
 */
export async function finishRuleChange(
  deps: LearningServerDeps,
  ruleChangeId: string,
  recompute: (
    deps: LearningServerDeps,
    ruleChangeId: string,
  ) => Promise<void> = recomputeRuleChange,
  onFailed: (ruleChangeId: string, error: unknown) => void = (id, error) =>
    console.error(
      `learning rule change ${id} recompute failed, left for the resume: ${error instanceof Error ? error.message : String(error)}`,
    ),
  pause: (attempt: number) => Promise<void> = (attempt) =>
    new Promise((resolve) => setTimeout(resolve, FINISH_RETRY_MS * attempt)),
): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      await recompute(deps, ruleChangeId);
      return true;
    } catch (error) {
      if (attempt >= FINISH_ATTEMPTS) {
        onFailed(ruleChangeId, error);
        return false;
      }
      await pause(attempt);
    }
  }
}

/**
 * Resume every rule change whose recompute never finished (host boot), oldest
 * first. A change that fails again stays unfinished for the next resume and
 * never keeps the later ones from finishing; returns the number finished.
 */
export async function resumeRuleChanges(
  deps: LearningServerDeps,
  recompute: (
    deps: LearningServerDeps,
    ruleChangeId: string,
  ) => Promise<void> = recomputeRuleChange,
  onFailed: (ruleChangeId: string, error: unknown) => void = () => {},
): Promise<number> {
  const pending = await deps.db
    .select({ id: learningRuleChanges.id })
    .from(learningRuleChanges)
    .where(isNull(learningRuleChanges.recomputedAt))
    .orderBy(learningRuleChanges.at);
  let finished = 0;
  for (const { id } of pending) {
    try {
      await recompute(deps, id);
      finished += 1;
    } catch (error) {
      onFailed(id, error);
    }
  }
  return finished;
}

/**
 * Owner D16 (EARS-31) — a lesson of a published course republished after a
 * change (unpublish → edit → publish) keeps earned completion: inside the
 * publishing transaction, every doctor whose projection holds the lesson, one
 * of its steps, its module or its course `done` and whom the changed tree
 * would no longer count done gets a `completion-kept` fact for that item (a
 * card or a question stage added to a step the doctor has finished).
 *
 * What a «require again» withholds ({@link earnedOf}) gets none: it is judged on
 * the course as republished, the credits of the others counted (024-design §5).
 * That moves the doctor's statuses, so such a doctor is locked on the course and
 * read again: the last locks of the publish, in ascending person id as every
 * other writer of several doctors takes them. No holder of one waits for the
 * rows or the events the publish holds.
 *
 * EARS-62 — it keeps no course for a doctor who lacks participation: only the
 * requirements the lesson's FIRST publish brings into force are forgiven to a
 * course done before it.
 */
export async function keepRepublishedCompletion(
  tx: LearningTx,
  input: {
    course: LearningCourseRow;
    moduleId: string;
    lessonId: string;
    lessonVersion: number;
    /** The publish brings the lesson's requirements into force. */
    first: boolean;
    now: Date;
  },
): Promise<void> {
  const { visible, whole } = await loadCourseInForce(tx, input.course);
  const items = [...kindsOf(whole).keys()];
  const earnedBy = await earnedOf(tx, items);
  const bearsOn = new Set([
    input.lessonId,
    input.moduleId,
    input.course.id,
    ...visible.steps
      .filter((s) => s.lessonId === input.lessonId)
      .map((s) => s.id),
  ]);
  if (earnedBy.size === 0) return;
  const layers = await loadLayersFor(tx, scopesOf(whole));
  const changes = await requireAgainChanges(tx, [whole]);
  const own = new Set(
    visible.requirements
      .filter((r) => r.lessonId === input.lessonId)
      .map((r) => r.id),
  );
  const by = {
    republishedLessonId: input.lessonId,
    version: input.lessonVersion,
  };
  for (const personId of [...earnedBy.keys()].sort()) {
    let earned = earnedBy.get(personId)!;
    if (withheldOf(earned).some((id) => bearsOn.has(id))) {
      await lockPersonCourse(tx, personId, input.course.id);
      earned =
        (await earnedOf(tx, items, [personId])).get(personId) ?? NOTHING_EARNED;
    }
    const done = [...earned.done].filter((id) => bearsOn.has(id));
    if (done.length === 0) continue;
    const records = await loadFactRecords(tx, [personId], [whole]);
    const evaluate = (kept: readonly string[]) =>
      evaluateInForce({
        course: { visible, whole },
        layers,
        records: records.get(personId)?.[0] ?? [],
        changes,
        earned,
        kept,
        now: input.now,
      });
    const live = evaluate([]);
    const lacksParticipation = live.visible.evaluator
      .unmetRequiredEvents()
      .some((r) => !(input.first && own.has(r.id)));
    const credited = done.filter(
      (itemId) =>
        !earned.taken.has(itemId) &&
        !isDone(live.visible.evaluation, itemId) &&
        !(itemId === input.course.id && lacksParticipation),
    );
    const verdict = { by, personId, at: input.now };
    await recordVerdicts(
      tx,
      credited.map((itemId) => ({
        kind: "completion-kept",
        ...verdict,
        itemId,
      })),
    );

    const withheld = done.filter((id) => earned.taken.has(id)).sort();
    if (withheld.length === 0) continue;
    const now = evaluate(credited);
    for (const itemId of withheld) {
      if (isDone(now.judged, itemId)) {
        await recordVerdicts(tx, [
          { kind: "completion-rejudged", ...verdict, itemId, done: true },
        ]);
        continue;
      }
      // Done without another hidden lesson that withholds it: until that one is back.
      if (isDone(now.visible.evaluation, itemId)) continue;
      await tx
        .update(learningNodeStatus)
        .set({
          status: now.visible.evaluation.states.get(itemId)!.status,
          since: input.now,
          causeKind: "rule-change",
          causeId: earned.taken.get(itemId)!,
        })
        .where(
          and(
            eq(learningNodeStatus.personId, personId),
            eq(learningNodeStatus.itemId, itemId),
          ),
        );
    }
  }
}

// ── EARS-24 — the status reason ─────────────────────────────────────────────

/** The settings a change touched on its scope, before → after (null = not set there). */
export function changedSettings(
  before: LearningSettingValues,
  after: LearningSettingValues,
): LearningStatusReason["changed"] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: LearningStatusReason["changed"] = [];
  for (const key of [...keys].sort()) {
    const b = (before as Record<string, unknown>)[key] ?? null;
    const a = (after as Record<string, unknown>)[key] ?? null;
    if (canonical(b) === canonical(a)) continue;
    out.push({ key: key as LearningSettingKey, before: b, after: a });
  }
  return out;
}

/**
 * EARS-24 — the reason of each given lesson a rule change anchored
 * (`reason_rule_change_id`, written by the save): a lesson it moved off done
 * keeps it whatever status it takes since; a lesson it only locked again
 * shows it while it is locked. A lesson done now has no reason, whatever the
 * anchor says — the live status decides before the projection catches up.
 */
export async function lessonStatusReasons(
  db: Handle,
  personId: string,
  lessonIds: readonly string[],
  evaluator: LearningCourseEvaluator,
  evaluation: LearningEvaluation,
): Promise<Map<string, LearningStatusReason>> {
  const reasons = new Map<string, LearningStatusReason>();
  if (lessonIds.length === 0) return reasons;
  const rows = await db
    .select({
      itemId: learningNodeStatus.itemId,
      whileLocked: learningNodeStatus.reasonWhileLocked,
      change: learningRuleChanges,
    })
    .from(learningNodeStatus)
    .innerJoin(
      learningRuleChanges,
      eq(learningRuleChanges.id, learningNodeStatus.reasonRuleChangeId),
    )
    .where(
      and(
        eq(learningNodeStatus.personId, personId),
        inArray(learningNodeStatus.itemId, [...lessonIds]),
        // EARS-62 — a change of the required events moves no lesson.
        eq(learningRuleChanges.subject, "settings"),
      ),
    );
  for (const { itemId, whileLocked, change } of rows) {
    const status = evaluation.states.get(itemId)?.status;
    if (!status || status === "done") continue;
    if (whileLocked && !isHeld(status)) continue;
    reasons.set(itemId, {
      ruleChangeId: change.id,
      at: change.at.toISOString(),
      scope: {
        kind: change.scopeKind as LearningScopeKind,
        id: change.scopeId,
      },
      changed: changedSettings(
        change.before as LearningSettingValues,
        change.after as LearningSettingValues,
      ),
      needed: {
        status,
        completionSentence: evaluator.sentence({ kind: "lesson", id: itemId }),
      },
    });
  }
  return reasons;
}

/** A JSON text independent of key order (jsonb stores keys reordered). */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([x], [y]) =>
            x < y ? -1 : x > y ? 1 : 0,
          ),
        )
      : v,
  );
}
