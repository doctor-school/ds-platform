import { events, type learningLessons } from "@ds/db";
import {
  LEARNING_LESSON_EVENT_REFUSALS as REFUSED,
  type LearningEventParticipation,
  type LearningLessonEventAction,
} from "@ds/schemas";
import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  fieldError,
  LearningServerError,
  type LearningDb,
  type LearningEventClockPort,
  type LearningTx,
} from "./deps.js";
import { requirementsInForce } from "./repository.js";
import {
  metBy,
  type LearningRequirement,
  type LessonEventRow,
} from "./required-events.js";

// 024 EARS-57, EARS-63, EARS-65 — one change of a lesson's events, judged over
// the rows as they stand: the same function answers the change dialog's
// question and the save, so the two cannot differ. It writes nothing.

type Handle = LearningDb | LearningTx;
type EventRow = typeof events.$inferSelect;

export type LessonEventChange =
  | {
      change: "add";
      eventId: string;
      participation: LearningEventParticipation;
      substituteForId: string | null;
    }
  | {
      change: "set";
      lessonEventId: string;
      participation: LearningEventParticipation;
      substituteForId: string | null;
    }
  | { change: "remove"; lessonEventId: string };

function rowOf(rows: readonly LessonEventRow[], id: string): LessonEventRow {
  const row = rows.find((r) => r.id === id);
  if (!row)
    throw new LearningServerError("NOT_FOUND", "lesson event not found");
  return row;
}

const counts = (r: {
  participation: LearningEventParticipation;
  substituteForId: string | null;
}): string =>
  r.participation === "required" ? `required:${r.substituteForId}` : "optional";

/** EARS-65 — whether the change alters what the course requires (an optional event never does). */
export function changesRequirement(
  rows: readonly LessonEventRow[],
  change: LessonEventChange,
): boolean {
  switch (change.change) {
    case "add":
      return change.participation === "required";
    case "set":
      return counts(rowOf(rows, change.lessonEventId)) !== counts(change);
    case "remove":
      return rowOf(rows, change.lessonEventId).participation === "required";
  }
}

/** EARS-57 — why staff may not add the event to a lesson; null = they may. */
function eventRefusal(e: EventRow | undefined): string | null {
  if (!e) return REFUSED.unknown;
  if (e.recordStatus === "retired") return REFUSED.removed;
  if (e.audience === "experts") return REFUSED.expertsOnly;
  if (e.state === "hidden") return REFUSED.hidden;
  if (e.state === "cancelled") return REFUSED.cancelled;
  return null;
}

/** EARS-63 — a doctor may still attend it: a draft and an event ahead or live count, a passed one does not. */
const stillAttendable = (
  e: EventRow | undefined,
  clock: LearningEventClockPort,
  now: Date,
): boolean => eventRefusal(e) === null && !clock.hasPassed(e!, now);

async function eventsById(
  db: Handle,
  ids: readonly string[],
): Promise<Map<string, EventRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select()
    .from(events)
    .where(inArray(events.id, [...new Set(ids)]));
  return new Map(rows.map((e) => [e.id, e]));
}

/**
 * The lesson's event rows after the change, or a field error naming why not.
 * WHILE a lesson published before is hidden, what it requires stays as it is
 * (EARS-65): the change would be judged on the course without that lesson.
 */
export async function planLessonEventChange(
  db: Handle,
  lesson: typeof learningLessons.$inferSelect,
  rows: readonly LessonEventRow[],
  change: LessonEventChange,
  clock: LearningEventClockPort,
  now: Date,
): Promise<LessonEventRow[]> {
  if (
    lesson.state !== "published" &&
    requirementsInForce(lesson) &&
    changesRequirement(rows, change)
  )
    throw fieldError("participation", REFUSED.lessonUnpublished);
  if (change.change === "add") {
    const [event] = await db
      .select()
      .from(events)
      .where(eq(events.id, change.eventId));
    const refusal = eventRefusal(event);
    if (refusal) throw fieldError("eventId", refusal);
    if (rows.some((r) => r.eventId === change.eventId))
      throw fieldError("eventId", REFUSED.alreadyInLesson);
    const added: LessonEventRow = {
      id: randomUUID(),
      lessonId: lesson.id,
      eventId: change.eventId,
      position: (rows.at(-1)?.position ?? 0) + 1,
      participation: change.participation,
      substituteForId: change.substituteForId,
    };
    await assertSubstitute(db, rows, added, clock, now);
    return [...rows, added];
  }

  const current = rowOf(rows, change.lessonEventId);
  const hasSubstitutes = rows.some((r) => r.substituteForId === current.id);
  if (change.change === "remove") {
    if (hasSubstitutes)
      throw fieldError("participation", REFUSED.substitutesAttached);
    return rows.filter((r) => r !== current);
  }
  const next: LessonEventRow = {
    ...current,
    participation: change.participation,
    substituteForId: change.substituteForId,
  };
  if (counts(next) === counts(current)) return [...rows];
  if (hasSubstitutes && next.participation === "optional")
    throw fieldError("participation", REFUSED.substitutesAttached);
  if (next.substituteForId !== null) {
    if (next.substituteForId === current.id)
      throw fieldError("substituteForId", REFUSED.substituteOfItself);
    if (hasSubstitutes)
      throw fieldError("substituteForId", REFUSED.substituteHasSubstitutes);
    const event = (await eventsById(db, [current.eventId])).get(
      current.eventId,
    );
    const refusal = eventRefusal(event);
    if (refusal) throw fieldError("eventId", refusal);
    await assertSubstitute(db, rows, next, clock, now);
  }
  return rows.map((r) => (r === current ? next : r));
}

/** EARS-63 — a substitute stands in for a required event nobody can attend any more. */
async function assertSubstitute(
  db: Handle,
  rows: readonly LessonEventRow[],
  row: LessonEventRow,
  clock: LearningEventClockPort,
  now: Date,
): Promise<void> {
  if (row.substituteForId === null) return;
  const refuse = (message: string) => fieldError("substituteForId", message);
  const target = rows.find((r) => r.id === row.substituteForId);
  if (!target) throw refuse(REFUSED.substituteTargetUnknown);
  if (target.participation !== "required")
    throw refuse(REFUSED.substituteTargetOptional);
  if (target.substituteForId !== null)
    throw refuse(REFUSED.substituteTargetIsSubstitute);
  const others = rows.filter(
    (r) => r.substituteForId === target.id && r.id !== row.id,
  );
  const byId = await eventsById(
    db,
    [target, ...others].map((r) => r.eventId),
  );
  if (stillAttendable(byId.get(target.eventId), clock, now))
    throw refuse(REFUSED.requiredStillAttendable);
  if (others.some((r) => stillAttendable(byId.get(r.eventId), clock, now)))
    throw refuse(REFUSED.substituteStillAttendable);
}

/**
 * EARS-65 — per requirement (its row's id), what the staff have to do WHILE no
 * event that meets it is shown to doctors, not cancelled and not over. The
 * reason is the one the staff can lift where there is one (close an event left
 * on air, publish a draft), else that of the event attached last.
 */
export async function requirementActions(
  db: Handle,
  requirements: readonly LearningRequirement[],
  clock: LearningEventClockPort,
  now: Date,
): Promise<Map<string, LearningLessonEventAction>> {
  const byId = await eventsById(db, requirements.flatMap(metBy));
  const reasonOf = (
    eventId: string,
  ): LearningLessonEventAction["reason"] | null => {
    const e = byId.get(eventId);
    if (!e || e.recordStatus === "retired") return "removed";
    if (e.audience === "experts") return "experts-only";
    if (e.state === "hidden" || e.state === "cancelled" || e.state === "draft")
      return e.state;
    if (clock.isStillOnAir(e, now)) return "still-on-air";
    return clock.hasPassed(e, now) ? "passed" : null;
  };
  const out = new Map<string, LearningLessonEventAction>();
  for (const r of requirements) {
    const reasons = metBy(r).map(reasonOf);
    if (reasons.includes(null)) continue;
    out.set(r.id, {
      reason:
        (["still-on-air", "draft"] as const).find((x) => reasons.includes(x)) ??
        reasons.at(-1)!,
      substituteAllowed: ![r, ...r.substitutes].some((s) =>
        stillAttendable(byId.get(s.eventId), clock, now),
      ),
    });
  }
  return out;
}
