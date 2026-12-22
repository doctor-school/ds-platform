import { learningNodeStatus } from "@ds/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type {
  LearningCourseEvaluator,
  LearningEvaluation,
} from "../evaluator/evaluator.js";
import type { LearningEvent, LearningServerDeps, LearningTx } from "./deps.js";

// 024 EARS-11, EARS-12 — the status projector. It diffs the evaluator's
// statuses against the rebuildable `learning_node_status` projection, upserts
// the changed rows with their cause, and on a lesson's or module's transition to
// `done` records the 025 fact through `PointsEngine.record(tx, fact)` inside the
// causing transaction. The 025 event id is derived from the person and the item,
// so a re-completion replays as a 025 duplicate; a status turning back from
// `done` records nothing toward 025.

export interface LearningStatusChange {
  itemKind: "step" | "lesson" | "module" | "course";
  itemId: string;
  status: "done" | "current" | "open" | "locked" | "test-out-reachable";
}

export interface LearningProjection {
  changed: LearningStatusChange[];
  /** Run after COMMIT: the 025 publication and the in-process events. */
  afterCommit: () => Promise<void>;
}

export interface LearningEvaluated {
  evaluator: LearningCourseEvaluator;
  evaluation: LearningEvaluation;
}

/** See `keep` of {@link project}: the ids of the items about to stop being done. */
export type LearningKeep = (
  lost: readonly string[],
) => Promise<LearningEvaluated | null>;

const courseLock = (courseId: string): string => `learning:course:${courseId}`;

/**
 * Serialise one doctor's writes on one course (the projection diff is
 * read-modify-write), and hold the course shared for {@link awaitCourseWrites}.
 */
export async function lockPersonCourse(
  tx: LearningTx,
  personId: string,
  courseId: string,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(hashtext(${courseLock(courseId)}))`,
  );
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`learning:${personId}:${courseId}`}))`,
  );
}

/**
 * EARS-31 — after a rule change committed: wait for every write on the course
 * that may have read the rules of before it. A later write reads the new ones,
 * so what is projected once this returns is complete.
 */
export async function awaitCourseWrites(
  deps: Pick<LearningServerDeps, "transaction">,
  courseId: string,
): Promise<void> {
  await deps.transaction((tx) =>
    tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${courseLock(courseId)}))`,
    ),
  );
}

export function completionEventId(
  type: "lesson.completed" | "module.completed",
  personId: string,
  itemId: string,
): string {
  return `learning:${type}:${personId}:${itemId}`;
}

/**
 * EARS-31 — a row still projected `done` that a «require again» took: the
 * change's off-done anchor (`reason_rule_change_id`) is on it, and a transition
 * to `done` clears that.
 */
export const isTaken = sql<boolean>`(${learningNodeStatus.status} = 'done' AND ${learningNodeStatus.reasonRuleChangeId} IS NOT NULL AND NOT ${learningNodeStatus.reasonWhileLocked})`;

/** EARS-31 — these items are done again: no rule change holds them as taken. */
export async function releaseTaken(
  tx: LearningTx,
  personId: string,
  itemIds: readonly string[],
): Promise<void> {
  if (itemIds.length === 0) return;
  await tx
    .update(learningNodeStatus)
    .set({ reasonRuleChangeId: null })
    .where(
      and(
        eq(learningNodeStatus.personId, personId),
        inArray(learningNodeStatus.itemId, [...itemIds]),
        isTaken,
      ),
    );
}

export async function project(
  deps: Pick<LearningServerDeps, "points" | "events">,
  tx: LearningTx,
  input: {
    personId: string;
    evaluator: LearningCourseEvaluator;
    evaluation: LearningEvaluation;
    cause: { kind: "fact" | "rule-change"; id: string };
    at: Date;
    /**
     * EARS-31 — the live statuses before a doctor's own write. An item it
     * brings back to done is theirs again, also where the projection still
     * held it `done` (a rule change took it and is not recomputed yet).
     */
    was?: LearningEvaluation;
    /**
     * EARS-31 — asked only when stored `done` items would stop being done: the
     * evaluation to project instead, null when they are not kept.
     */
    keep?: LearningKeep;
  },
): Promise<LearningProjection> {
  const { personId, cause, at } = input;
  let { evaluator, evaluation } = input;
  const ids = [...evaluation.states.keys()];
  const existing =
    ids.length === 0
      ? []
      : await tx
          .select({
            itemId: learningNodeStatus.itemId,
            status: learningNodeStatus.status,
            taken: isTaken,
          })
          .from(learningNodeStatus)
          .where(
            and(
              eq(learningNodeStatus.personId, personId),
              inArray(learningNodeStatus.itemId, ids),
            ),
          );
  const before = new Map(existing.map((r) => [r.itemId, r.status]));
  const lost = [...evaluation.states]
    .filter(([id, s]) => s.status !== "done" && before.get(id) === "done")
    .map(([id]) => id);
  if (lost.length > 0)
    ({ evaluator, evaluation } = (await input.keep?.(lost)) ?? input);

  const regained = existing
    .filter(
      ({ itemId, taken }) =>
        taken &&
        input.was &&
        input.was.states.get(itemId)?.status !== "done" &&
        evaluation.states.get(itemId)?.status === "done",
    )
    .map((r) => r.itemId);
  await releaseTaken(tx, personId, regained);

  const changed: LearningStatusChange[] = [];
  const publishers: Array<() => Promise<void>> = [];
  const events: LearningEvent[] = [];
  const mode = evaluator.setting("course.deliveryMode", {
    kind: "course",
    id: evaluator.index.course.id,
  });

  for (const [itemId, state] of evaluation.states) {
    const previous = before.get(itemId);
    if (previous === state.status) continue;
    const itemKind = evaluation.kinds.get(itemId)!;
    // EARS-24 — a rule change is the cause only of a status it changed: an
    // item first projected by a recompute had no status before. The reason is
    // the save's anchor (`reason_rule_change_id`), cleared below.
    const rowCause =
      previous === undefined && cause.kind === "rule-change"
        ? { kind: "fact" as const, id: null }
        : cause;
    changed.push({ itemKind, itemId, status: state.status });
    await tx
      .insert(learningNodeStatus)
      .values({
        personId,
        itemKind,
        itemId,
        status: state.status,
        since: at,
        causeKind: rowCause.kind,
        causeId: rowCause.id,
      })
      .onConflictDoUpdate({
        target: [learningNodeStatus.personId, learningNodeStatus.itemId],
        set: {
          status: state.status,
          since: at,
          causeKind: rowCause.kind,
          causeId: rowCause.id,
          // EARS-24 — done again ends a rule change's reason; leaving locked
          // ends a reason held only while locked; any other transition keeps it.
          ...(state.status === "done"
            ? { reasonRuleChangeId: null, reasonWhileLocked: false }
            : state.status !== "locked"
              ? {
                  reasonRuleChangeId: sql`CASE WHEN ${learningNodeStatus.reasonWhileLocked} THEN NULL ELSE ${learningNodeStatus.reasonRuleChangeId} END`,
                  reasonWhileLocked: false,
                }
              : {}),
        },
      });
    if (state.status !== "done") continue;
    // `module.completed` goes to 025 on every first done: EARS-12 sends it
    // only WHILE the module's resolved `module.reward` includes points, and
    // that setting's platform seed is `points` (023-design §3); the setting
    // and the condition land with 023 (#4282 registers it, #4020 reads it).
    if (itemKind === "lesson" || itemKind === "module") {
      const type =
        itemKind === "lesson" ? "lesson.completed" : "module.completed";
      const recorded = await deps.points.record(tx, {
        type,
        eventId: completionEventId(type, personId, itemId),
        personId,
        ref: itemId,
        occurredAt: at,
        attributes: { mode },
      });
      publishers.push(recorded.publishAfterCommit);
    } else if (itemKind === "step") {
      events.push({ type: "StepCompleted", personId, stepId: itemId, at });
      const step = evaluator.index.steps.get(itemId)?.step;
      if (step?.type === "test") {
        events.push({
          type: "TestPassed",
          personId,
          testId: itemId,
          score: evaluator.facts.bestScore(itemId),
          at,
        });
      }
    } else if (itemKind === "course") {
      events.push({ type: "CourseCompleted", personId, courseId: itemId, at });
    }
  }

  return {
    changed,
    afterCommit: async () => {
      for (const publish of publishers) await publish();
      for (const event of events) await deps.events.publish(event);
    },
  };
}
