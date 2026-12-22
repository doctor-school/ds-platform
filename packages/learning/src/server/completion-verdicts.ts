import { learningFacts, learningNodeStatus } from "@ds/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  SERVER_EVENT_PREFIX,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";

// 024 EARS-31 (024-design §2 «Facts», §5) — what a rule change or a republish
// decided on a doctor's earned completion: the facts it is recorded in, and
// the one reading of them.

/**
 * EARS-31 — the items each of these doctors has projected `done`, each with the
 * «require again» change that withholds it, or null. The ONE decision of
 * «withheld»: the latest `completion-rejudged` of the item says not done, and
 * the item has not been done anew since (`since` of its row).
 */
export async function doneRowsOf(
  db: LearningServerDeps["db"] | LearningTx,
  itemIds: readonly string[],
  personIds?: readonly string[],
): Promise<Map<string, Map<string, string | null>>> {
  const out = new Map<string, Map<string, string | null>>();
  if (personIds?.length === 0) return out;
  const rows = await db
    .select({
      personId: learningNodeStatus.personId,
      itemId: learningNodeStatus.itemId,
      since: learningNodeStatus.since,
    })
    .from(learningNodeStatus)
    .where(
      and(
        personIds
          ? inArray(learningNodeStatus.personId, [...personIds])
          : undefined,
        inArray(learningNodeStatus.itemId, [...itemIds]),
        eq(learningNodeStatus.status, "done"),
      ),
    );
  if (rows.length === 0) return out;
  const verdicts = await db
    .selectDistinctOn([learningFacts.personId, learningFacts.itemRef], {
      personId: learningFacts.personId,
      itemId: learningFacts.itemRef,
      data: learningFacts.data,
      at: learningFacts.occurredAt,
    })
    .from(learningFacts)
    .where(
      and(
        eq(learningFacts.kind, "completion-rejudged"),
        inArray(learningFacts.itemRef, [...itemIds]),
        inArray(learningFacts.personId, [
          ...new Set(rows.map((r) => r.personId)),
        ]),
      ),
    )
    .orderBy(
      learningFacts.personId,
      learningFacts.itemRef,
      desc(learningFacts.occurredAt),
      desc(learningFacts.recordedAt),
    );
  const latest = new Map(verdicts.map((v) => [`${v.personId}:${v.itemId}`, v]));
  for (const { personId, itemId, since } of rows) {
    const verdict = latest.get(`${personId}:${itemId}`);
    const data = verdict?.data as
      { done: boolean; ruleChangeId?: string } | undefined;
    const own = out.get(personId) ?? new Map<string, string | null>();
    out.set(personId, own);
    own.set(
      itemId,
      data?.done === false && verdict!.at >= since ? data.ruleChangeId! : null,
    );
  }
  return out;
}

/** The items of {@link doneRowsOf} a «require again» withholds. */
export const withheldOf = (
  done: ReadonlyMap<string, string | null> | undefined,
): string[] =>
  [...(done ?? [])].filter(([, change]) => change !== null).map(([id]) => id);

/** What decided on an earned completion: a rule change, or a lesson's republish. */
type VerdictBy =
  { ruleChangeId: string } | { republishedLessonId: string; version: number };

/**
 * EARS-31 — the append-only fact of a decision on an earned completion; a
 * repeat adds nothing. `completion-kept` is a credit the evaluator counts;
 * `completion-rejudged` only records whether the rules leave the item done, for
 * a change saved WHILE a lesson is hidden and at the republish
 * ({@link doneRowsOf}); the evaluator ignores it.
 */
export async function recordVerdict(
  tx: LearningTx,
  verdict: {
    by: VerdictBy;
    personId: string;
    itemId: string;
    at: Date;
  } & (
    { kind: "completion-kept" } | { kind: "completion-rejudged"; done: boolean }
  ),
): Promise<void> {
  const { by, kind, personId, itemId, at } = verdict;
  const [key, cause] =
    "ruleChangeId" in by
      ? [by.ruleChangeId, by]
      : [
          `republish:${by.republishedLessonId}:${by.version}`,
          { republishedLessonId: by.republishedLessonId },
        ];
  await tx
    .insert(learningFacts)
    .values({
      eventId: `${SERVER_EVENT_PREFIX}${kind}:${key}:${itemId}`,
      personId,
      kind,
      itemRef: itemId,
      data: {
        item: itemId,
        ...cause,
        ...(verdict.kind === "completion-rejudged"
          ? { done: verdict.done }
          : {}),
      },
      source: "system",
      occurredAt: at,
    })
    .onConflictDoNothing({
      target: [learningFacts.personId, learningFacts.eventId],
    });
}
