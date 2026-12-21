import {
  learningCourses,
  learningFacts,
  learningNodeStatus,
  learningRuleChanges,
  type LearningCourseRow,
} from "@ds/db";
import type {
  LearningEarnedProgress,
  LearningRuleChangePreview,
  LearningScopeKind,
  LearningSettingKey,
  LearningSettingValues,
  LearningStatusReason,
} from "@ds/schemas";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type {
  LearningCourseEvaluator,
  LearningEvaluation,
} from "../evaluator/evaluator.js";
import type { LearningLayers } from "../rules/resolver.js";
import {
  SERVER_EVENT_PREFIX,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";
import {
  awaitCourseWrites,
  lockPersonCourse,
  project,
  type LearningEvaluated,
  type LearningKeep,
} from "./projector.js";
import {
  changesGoverning,
  countingFacts,
  courseById,
  courseOfLesson,
  courseOfModule,
  courseOfStep,
  evaluateLoaded,
  loadCourseTree,
  loadFactRecords,
  loadFacts,
  loadLayersFor,
  requireAgainChanges,
  scopesOf,
  type LearningRuleChangeSubject,
  type LoadedCourse,
} from "./repository.js";
import type { LearningRequirement } from "./required-events.js";

// 024 EARS-24, EARS-31 (024-design §5) — a rule change on a published course.
// The preview evaluates every affected doctor's facts under the old and the new
// rules and writes nothing. The save writes, in one transaction, the layer, one
// `learning_rule_changes` row, under «keep» (owner D16) a `completion-kept`
// fact for every item that was done and would no longer be, and the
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
 * the requirements the events of a course's published lessons make.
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

/** The doctors holding any fact on a course's items (of `among`, when given). */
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
    );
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
    if (was === "done") out.push({ itemId: id, whileLocked: false });
    else if (state.status === "locked")
      out.push({ itemId: id, whileLocked: true });
  }
  return out;
}

interface DoctorAssessment extends LearningStatusDiff {
  personId: string;
  kinds: Map<string, "course" | "module" | "lesson" | "step">;
  /** The items the saved change anchors its reason to (after «keep» holds what it keeps). */
  moved: ReasonAnchor[];
  /** Each item's status before the change. */
  prior: Map<string, string>;
}

/**
 * Evaluate every affected doctor before and after one change. With `rejudge` (a «require again» change, and the preview) the new
 * side no longer counts the earlier kept credits this change covers (EARS-31);
 * without it («keep») the saved side also holds every item that would stop
 * being done, as its `completion-kept` fact will.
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
    const loaded = await loadCourseTree(db, course, true);
    const kinds = kindsOf(loaded);
    const oldLayers = await loadLayersFor(db, scopesOf(loaded));
    const old = { loaded, layers: oldLayers };
    const next =
      change.subject === "settings"
        ? {
            loaded,
            layers: oldLayers.withValues(kind, scopeId, change.values),
          }
        : {
            loaded: { ...loaded, requirements: change.requirements },
            layers: oldLayers,
          };
    // The facts of both sides: an event only one of them requires counts there.
    const read = {
      ...loaded,
      requirements: [...loaded.requirements, ...next.loaded.requirements],
    };
    const changes = await requireAgainChanges(db, [loaded]);
    const changesAfter = rejudge
      ? [...changes, { ...scope, at: now }]
      : changes;
    const doctors = await doctorsOnCourse(db, loaded);
    for (let i = 0; i < doctors.length; i += ASSESS_BATCH) {
      const batch = doctors.slice(i, i + ASSESS_BATCH);
      const records = await loadFactRecords(db, batch, [read]);
      for (const personId of batch) {
        const own = records.get(personId)?.[0] ?? [];
        const run = (
          side: { loaded: LoadedCourse; layers: LearningLayers },
          counted: Parameters<typeof countingFacts>[2],
          kept: readonly string[] = [],
        ) =>
          evaluateLoaded({
            ...side,
            facts: [
              ...countingFacts(own, loaded, counted),
              ...kept.map((itemId) => ({
                kind: "completion-kept" as const,
                itemId,
              })),
            ],
            now,
          }).evaluation;
        const before = run(old, changes);
        const after = run(next, changesAfter);
        const diff = diffEvaluations(before, after);
        const saved =
          !rejudge && diff.lostDone.length > 0
            ? run(next, changesAfter, diff.lostDone)
            : after;
        out.push({
          personId,
          kinds,
          ...diff,
          moved: movedByChange(before, saved),
          prior: new Map(
            [...before.states].map(([id, state]) => [id, state.status]),
          ),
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
 * EARS-62 — the publish or unpublish of a lesson with required events changes
 * what the course requires, so it is recorded and recomputed as a change of
 * them. It asks nobody about earned completions: they stay, those of a publish
 * by {@link keepRepublishedCompletion}.
 */
export function recordLessonStateChange(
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
 * EARS-31 — under a «keep» change not recomputed yet, `done` items of a doctor
 * that the new rules do not count were finished under the old ones: their
 * `completion-kept`, dated as the change, so a later «require again» covers
 * them. False when the change keeps none of them.
 */
async function keepLost(
  tx: LearningTx,
  change: { id: string; subject: string; at: Date },
  of: { courseId: string; personId: string; lost: readonly string[] },
): Promise<boolean> {
  // EARS-65 — required events bear on the course's own credit alone.
  const kept = of.lost.filter(
    (itemId) => change.subject === "settings" || itemId === of.courseId,
  );
  for (const itemId of kept)
    await keepCompletion(tx, {
      ruleChangeId: change.id,
      personId: of.personId,
      itemId,
      at: change.at,
    });
  return kept.length > 0;
}

/**
 * EARS-31 — the `keep` of a doctor's own write, which cannot take a completion
 * back by itself: between the COMMIT of a «keep» change and its recompute
 * reaching the doctor, the write does what the recompute would. As there, an
 * unfinished «require again» made before the change comes first and keeps
 * nothing. A withdrawn attendance mark is not such a write.
 */
export function keepWhilePending(
  tx: LearningTx,
  of: { loaded: LoadedCourse; personId: string },
  evaluate: () => Promise<LearningEvaluated>,
): LearningKeep {
  return async (lost) => {
    const pending = await tx
      .select()
      .from(learningRuleChanges)
      .where(
        and(
          isNull(learningRuleChanges.recomputedAt),
          changesGoverning([of.loaded]),
        ),
      )
      .orderBy(learningRuleChanges.at);
    let kept = false;
    for (const change of pending) {
      if (change.earnedProgress !== "keep") break;
      const some = await keepLost(tx, change, {
        courseId: of.loaded.row.id,
        personId: of.personId,
        lost,
      });
      kept ||= some;
    }
    return kept ? evaluate() : null;
  };
}

/** The `completion-kept` fact of an item a change would take back; a repeat adds nothing. */
async function keepCompletion(
  tx: LearningTx,
  kept: { ruleChangeId: string; personId: string; itemId: string; at: Date },
): Promise<void> {
  const { ruleChangeId, personId, itemId, at } = kept;
  await tx
    .insert(learningFacts)
    .values({
      eventId: `${SERVER_EVENT_PREFIX}completion-kept:${ruleChangeId}:${itemId}`,
      personId,
      kind: "completion-kept",
      itemRef: itemId,
      data: { item: itemId, ruleChangeId },
      source: "system",
      occurredAt: at,
    })
    .onConflictDoNothing({
      target: [learningFacts.personId, learningFacts.eventId],
    });
}

/**
 * EARS-31 — inside the saving transaction, BEFORE the change is written: the
 * `learning_rule_changes` row, under «keep» the `completion-kept` facts, and
 * the status-reason anchor (EARS-24) of every item the saved change moves off
 * done or locks again. Returns the change's id, for {@link finishRuleChange}.
 */
export async function recordRuleChange(
  tx: LearningTx,
  input: RuleChangeRecord & { change: LearningRuleChangeOf },
): Promise<string> {
  const keep = input.earnedProgress === "keep";
  const assessed = await assess(tx, input.change, input.now, !keep);
  const ruleChangeId = await insertRuleChange(tx, scopeOf(input.change), input);
  for (const d of assessed) {
    if (d.moved.length > 0) {
      // EARS-24 — the reason anchor of every item the change moves off done
      // (held until it is done again) or locks again (held while locked); the
      // projector clears it. An item still holding an earlier off-done anchor
      // keeps that lifetime. A row not projected yet starts at the status the
      // doctor had before the change; the recompute moves it.
      await tx
        .insert(learningNodeStatus)
        .values(
          d.moved.map(({ itemId, whileLocked }) => ({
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
    if (!keep) continue;
    for (const itemId of d.lostDone)
      await keepCompletion(tx, {
        ruleChangeId,
        personId: d.personId,
        itemId,
        at: input.now,
      });
  }
  return ruleChangeId;
}

/**
 * EARS-31 — after COMMIT: recompute every affected doctor's statuses with the
 * change as the cause (EARS-11) and emit the transitions (EARS-12), then mark
 * the change recomputed. Idempotent — the projection diff writes only what
 * differs — so a re-run resumes an interrupted one.
 *
 * Under «keep» an item still projected `done` that the new rules do not count
 * was finished under the old ones after the save evaluated the doctor: it gets
 * its `completion-kept` first, dated as the change, so a later «require again»
 * covers it. A `done` lost for another reason is never seen here: a withdrawn
 * mark projects in its own transaction, and an earlier «require again» still
 * unfinished is finished first.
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
  const keep = change.earnedProgress === "keep";
  const courses = await governedCoursesUnder(
    deps.db,
    change.scopeKind as LearningScopeKind,
    change.scopeId,
  );
  if (keep) {
    const earlier = await deps.db
      .select()
      .from(learningRuleChanges)
      .where(
        and(
          isNull(learningRuleChanges.recomputedAt),
          eq(learningRuleChanges.earnedProgress, "require-again"),
          lt(learningRuleChanges.at, change.at),
        ),
      )
      .orderBy(learningRuleChanges.at);
    for (const { id, scopeKind, scopeId } of earlier) {
      const under = await governedCoursesUnder(
        deps.db,
        scopeKind as LearningScopeKind,
        scopeId,
      );
      if (under.some((c) => courses.some((own) => own.id === c.id)))
        await recomputeRuleChange(deps, id);
    }
  }
  const now = () => deps.now?.() ?? new Date();
  for (const course of courses) {
    await awaitCourseWrites(deps, course.id);
    const doctors = await doctorsOnCourse(
      deps.db,
      await loadCourseTree(deps.db, course, true),
    );
    for (let i = 0; i < doctors.length; i += RULE_CHANGE_BATCH) {
      const batch = doctors.slice(i, i + RULE_CHANGE_BATCH);
      // One read per pass: the tree, the rules, the batch's facts and its
      // projection; only a doctor whose projection differs takes a write.
      const loaded = await loadCourseTree(deps.db, course, true);
      const layers = await loadLayersFor(deps.db, scopesOf(loaded));
      const changes = await requireAgainChanges(deps.db, [loaded]);
      const records = await loadFactRecords(deps.db, batch, [loaded]);
      const projected = await projectionOf(deps.db, batch, kindsOf(loaded));
      for (const personId of batch) {
        const live = evaluateLoaded({
          loaded,
          layers,
          facts: countingFacts(
            records.get(personId)?.[0] ?? [],
            loaded,
            changes,
          ),
          now: now(),
        }).evaluation;
        if (matchesProjection(live, projected.get(personId))) continue;
        const projection = await deps.transaction(async (tx) => {
          await lockPersonCourse(tx, personId, course.id);
          const at = now();
          const evaluate = async () =>
            evaluateLoaded({
              loaded,
              layers,
              facts: await loadFacts(tx, personId, loaded),
              now: at,
            });
          return project(deps, tx, {
            personId,
            ...(await evaluate()),
            cause: { kind: "rule-change", id: ruleChangeId },
            at,
            keep: async (lost) =>
              keep &&
              (await keepLost(tx, change, {
                courseId: course.id,
                personId,
                lost,
              }))
                ? evaluate()
                : null,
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
 */
export async function keepRepublishedCompletion(
  tx: LearningTx,
  input: {
    course: LearningCourseRow;
    moduleId: string;
    lessonId: string;
    lessonVersion: number;
    now: Date;
  },
): Promise<void> {
  const loaded = await loadCourseTree(tx, input.course, true);
  const items = [
    input.lessonId,
    input.moduleId,
    input.course.id,
    ...loaded.steps
      .filter((s) => s.lessonId === input.lessonId)
      .map((s) => s.id),
  ];
  const rows = await tx
    .select({
      personId: learningNodeStatus.personId,
      itemId: learningNodeStatus.itemId,
    })
    .from(learningNodeStatus)
    .where(
      and(
        inArray(learningNodeStatus.itemId, items),
        eq(learningNodeStatus.status, "done"),
      ),
    );
  if (rows.length === 0) return;
  const donePerPerson = new Map<string, string[]>();
  for (const r of rows)
    donePerPerson.set(r.personId, [
      ...(donePerPerson.get(r.personId) ?? []),
      r.itemId,
    ]);
  const layers = await loadLayersFor(tx, scopesOf(loaded));
  for (const [personId, done] of donePerPerson) {
    const facts = await loadFacts(tx, personId, loaded);
    const { evaluation } = evaluateLoaded({
      loaded,
      layers,
      facts,
      now: input.now,
    });
    for (const itemId of done) {
      if (evaluation.states.get(itemId)?.status === "done") continue;
      await tx
        .insert(learningFacts)
        .values({
          eventId: `${SERVER_EVENT_PREFIX}completion-kept:republish:${input.lessonId}:${input.lessonVersion}:${itemId}`,
          personId,
          kind: "completion-kept",
          itemRef: itemId,
          data: { item: itemId, republishedLessonId: input.lessonId },
          source: "system",
          occurredAt: input.now,
        })
        .onConflictDoNothing({
          target: [learningFacts.personId, learningFacts.eventId],
        });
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
    if (whileLocked && status !== "locked") continue;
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
