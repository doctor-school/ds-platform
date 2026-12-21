import { auditLedger, learningLessonEvents } from "@ds/db";
import type { LearningEventParticipation } from "@ds/schemas";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { LearningDb, LearningTx } from "./deps.js";

// 024 EARS-62, EARS-63 (024-design §13.4 «Input», «Every replacement ever
// marked») — what the events of lessons require: each required row that is no
// substitute, the events that meet it and through which row they do. A
// replacement is read from the `event.replacement_marked` rows of the audit
// ledger, the only complete list (`events.replacement_event_id` keeps the
// last one); the walks dedupe the events, so a loop of replacements ends.

type Handle = LearningDb | LearningTx;

/** The columns of an event row of a lesson the requirements are built from. */
export interface LessonEventRow {
  id: string;
  lessonId: string;
  eventId: string;
  position: number;
  participation: LearningEventParticipation;
  substituteForId: string | null;
}

/** An event row with every event that counts as it: its own and all its replacements. */
export interface LearningRequirementSource {
  id: string;
  eventId: string;
  /** The event first, then its replacements in the order the walk met them. */
  events: readonly string[];
}

/** One requirement of a course: a required event of a lesson that is no substitute. */
export interface LearningRequirement extends LearningRequirementSource {
  lessonId: string;
  /** In the lesson's order. */
  substitutes: readonly LearningRequirementSource[];
}

export const metBy = (r: LearningRequirement): string[] => [
  ...new Set([...r.events, ...r.substitutes.flatMap((s) => s.events)]),
];

/** The rows a mark by hand on which meets the requirement: its own and its substitutes'. */
export const markedOn = (r: LearningRequirement): string[] => [
  r.id,
  ...r.substitutes.map((s) => s.id),
];

/** The event rows of these lessons, in the staff's order. */
export function lessonEventRows(
  db: Handle,
  lessonIds: readonly string[],
): Promise<LessonEventRow[]> {
  if (lessonIds.length === 0) return Promise.resolve([]);
  return db
    .select({
      id: learningLessonEvents.id,
      lessonId: learningLessonEvents.lessonId,
      eventId: learningLessonEvents.eventId,
      position: learningLessonEvents.position,
      participation: learningLessonEvents.participation,
      substituteForId: learningLessonEvents.substituteForId,
    })
    .from(learningLessonEvents)
    .where(inArray(learningLessonEvents.lessonId, [...lessonIds]))
    .orderBy(asc(learningLessonEvents.position));
}

/** The requirements these rows make; only a required row reads the ledger. */
export async function requirementsOf(
  db: Handle,
  rows: readonly LessonEventRow[],
): Promise<LearningRequirement[]> {
  const required = rows.filter((r) => r.participation === "required");
  if (required.length === 0) return [];
  const replacements = await replacementsOf(db, [
    ...new Set(required.map((r) => r.eventId)),
  ]);
  const source = (r: LessonEventRow): LearningRequirementSource => ({
    id: r.id,
    eventId: r.eventId,
    events: [r.eventId, ...(replacements.get(r.eventId) ?? [])],
  });
  return required
    .filter((r) => r.substituteForId === null)
    .map((r) => ({
      ...source(r),
      lessonId: r.lessonId,
      substitutes: required
        .filter((s) => s.substituteForId === r.id)
        .map(source),
    }));
}

const MARKED = sql`a.event_type = 'event.replacement_marked'`;

/** Every event ever marked as a replacement of each given one, and theirs in turn. */
async function replacementsOf(
  db: Handle,
  eventIds: readonly string[],
): Promise<Map<string, string[]>> {
  const { rows } = await db.execute<{ root: string; id: string }>(sql`
    WITH RECURSIVE chain(root, id) AS (
      SELECT e.id, e.id FROM unnest(${sql.param([...eventIds])}::text[]) AS e(id)
      UNION
      SELECT chain.root, a.metadata->>'replacementEventId'
      FROM chain JOIN ${auditLedger} a
        ON ${MARKED} AND a.metadata->>'aggregateId' = chain.id
    )
    SELECT root, id FROM chain WHERE id IS NOT NULL AND id <> root`);
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.root, [...(out.get(r.root) ?? []), r.id]);
  return out;
}

/** The rows of lessons that attendance of this event may meet: `metBy`, read backward. */
export async function rowsMetBy(
  db: Handle,
  eventId: string,
): Promise<LessonEventRow[]> {
  const { rows } = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE origin(id) AS (
      SELECT ${eventId}::text
      UNION
      SELECT a.metadata->>'aggregateId'
      FROM origin JOIN ${auditLedger} a
        ON ${MARKED} AND a.metadata->>'replacementEventId' = origin.id
    )
    SELECT id FROM origin WHERE id IS NOT NULL`);
  return db
    .select({
      id: learningLessonEvents.id,
      lessonId: learningLessonEvents.lessonId,
      eventId: learningLessonEvents.eventId,
      position: learningLessonEvents.position,
      participation: learningLessonEvents.participation,
      substituteForId: learningLessonEvents.substituteForId,
    })
    .from(learningLessonEvents)
    .where(
      and(
        eq(learningLessonEvents.participation, "required"),
        inArray(
          learningLessonEvents.eventId,
          rows.map((r) => r.id),
        ),
      ),
    );
}

/** EARS-65 — the requirements as a `learning_rule_changes` row records them. */
export const requirementsRecord = (rows: readonly LessonEventRow[]) => ({
  requiredEvents: rows
    .filter((r) => r.participation === "required")
    .map(({ id, lessonId, eventId, substituteForId }) => ({
      id,
      lessonId,
      eventId,
      substituteForId,
    })),
});
