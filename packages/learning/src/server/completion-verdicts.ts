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

/** What a doctor has of a course's items. */
export interface LearningEarned {
  /** Projected `done`. */
  done: ReadonlySet<string>;
  /**
   * Taken by a «require again» and not done anew since, each with that change.
   * One still projected `done` is withheld: the doctor sees it done, but does
   * not have it.
   */
  taken: ReadonlyMap<string, string>;
}

export const NOTHING_EARNED: LearningEarned = {
  done: new Set(),
  taken: new Map(),
};

/**
 * EARS-31 — what each of these doctors has of the items. The ONE decision of
 * «taken»: the latest `completion-rejudged` of the item says not done, and its
 * row has not turned `done` since (`since`). Without `personIds`: every doctor
 * with an item projected `done`.
 */
export async function earnedOf(
  db: LearningServerDeps["db"] | LearningTx,
  itemIds: readonly string[],
  personIds?: readonly string[],
): Promise<Map<string, LearningEarned>> {
  const out = new Map<
    string,
    { done: Set<string>; taken: Map<string, string> }
  >();
  if (itemIds.length === 0 || personIds?.length === 0) return out;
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
  const of = (personId: string) => {
    const own = out.get(personId) ?? { done: new Set(), taken: new Map() };
    out.set(personId, own);
    return own;
  };
  const since = new Map<string, Date>();
  for (const r of rows) {
    of(r.personId).done.add(r.itemId);
    since.set(`${r.personId}:${r.itemId}`, r.since);
  }
  const people = personIds ?? [...out.keys()];
  if (people.length === 0) return out;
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
        inArray(learningFacts.personId, [...people]),
      ),
    )
    .orderBy(
      learningFacts.personId,
      learningFacts.itemRef,
      desc(learningFacts.occurredAt),
      desc(learningFacts.recordedAt),
    );
  for (const { personId, itemId, data, at } of verdicts) {
    const verdict = data as { done: boolean; ruleChangeId?: string };
    const doneSince = since.get(`${personId}:${itemId}`);
    if (!verdict.done && !(doneSince && doneSince > at))
      of(personId).taken.set(itemId!, verdict.ruleChangeId!);
  }
  return out;
}

/** The items a «require again» withholds: taken, and still projected `done`. */
export const withheldOf = (earned: LearningEarned): string[] =>
  [...earned.taken.keys()].filter((id) => earned.done.has(id));

/** What decided on an earned completion: a rule change, or a lesson's republish. */
type VerdictBy =
  { ruleChangeId: string } | { republishedLessonId: string; version: number };

/** A decision on one earned completion of a doctor. */
export type LearningVerdict = {
  by: VerdictBy;
  personId: string;
  itemId: string;
  at: Date;
} & (
  { kind: "completion-kept" } | { kind: "completion-rejudged"; done: boolean }
);

/** Facts per INSERT: a statement takes 65,535 bind parameters, a fact seven. */
const VERDICT_BATCH = 1000;

/**
 * EARS-31 — the append-only facts of decisions on earned completions; a
 * repeat adds nothing. `completion-kept` is a credit the evaluator counts;
 * `completion-rejudged` records that a «require again» took the item, or that a
 * later change or a republish left it done after all ({@link earnedOf}); the
 * evaluator ignores it.
 */
export async function recordVerdicts(
  tx: LearningTx,
  verdicts: readonly LearningVerdict[],
): Promise<void> {
  for (let i = 0; i < verdicts.length; i += VERDICT_BATCH)
    await tx
      .insert(learningFacts)
      .values(verdicts.slice(i, i + VERDICT_BATCH).map(factOf))
      .onConflictDoNothing({
        target: [learningFacts.personId, learningFacts.eventId],
      });
}

function factOf(verdict: LearningVerdict): typeof learningFacts.$inferInsert {
  const { by, kind, personId, itemId, at } = verdict;
  const [key, cause] =
    "ruleChangeId" in by
      ? [by.ruleChangeId, by]
      : [
          `republish:${by.republishedLessonId}:${by.version}`,
          { republishedLessonId: by.republishedLessonId },
        ];
  return {
    eventId: `${SERVER_EVENT_PREFIX}${kind}:${key}:${itemId}`,
    personId,
    kind,
    itemRef: itemId,
    data: {
      item: itemId,
      ...cause,
      ...(verdict.kind === "completion-rejudged" ? { done: verdict.done } : {}),
    },
    source: "system",
    occurredAt: at,
  };
}
