import {
  learningMentoringRequests,
  users,
  type LearningMentoringRequestRow,
} from "@ds/db";
import type {
  LearningFeedbackListQuery,
  LearningMentoringRequest,
  LearningMentoringRequestList,
} from "@ds/schemas";
import { and, desc, eq, sql } from "drizzle-orm";
import type { LearningDb, LearningTx } from "./deps.js";

// 023 EARS-16 (#4022, 023-design §2) — the mentoring requests of a school: the
// doctor's one open request and the staff's list. Who may ask is the school's
// resolved setting over the evaluator's answer, so the caller proves it.

type Handle = LearningDb | LearningTx;

const toRequest = (r: LearningMentoringRequestRow): LearningMentoringRequest => ({
  id: r.id,
  schoolId: r.schoolId,
  requestedAt: r.requestedAt.toISOString(),
});

const isOpen = eq(learningMentoringRequests.state, "open");

/** The doctor's open request to the school, or null. */
export async function openMentoringRequest(
  db: Handle,
  personId: string,
  schoolId: string,
): Promise<LearningMentoringRequest | null> {
  const [row] = await db
    .select()
    .from(learningMentoringRequests)
    .where(
      and(
        eq(learningMentoringRequests.personId, personId),
        eq(learningMentoringRequests.schoolId, schoolId),
        isOpen,
      ),
    );
  return row ? toRequest(row) : null;
}

/**
 * Store the doctor's request, or answer the open one: the partial unique index
 * makes a second send, a parallel one too, wait for the first and store nothing.
 */
export async function storeMentoringRequest(
  tx: LearningTx,
  personId: string,
  schoolId: string,
  at: Date,
): Promise<LearningMentoringRequest> {
  const [written] = await tx
    .insert(learningMentoringRequests)
    .values({ personId, schoolId, requestedAt: at })
    .onConflictDoNothing({
      target: [
        learningMentoringRequests.personId,
        learningMentoringRequests.schoolId,
      ],
      // The index's own predicate, with no bind parameter Postgres could not match.
      where: sql`state = 'open'`,
    })
    .returning();
  if (written) return toRequest(written);
  return (await openMentoringRequest(tx, personId, schoolId))!;
}

/** EARS-26 — one page of the school's open requests, newest first, with the account's current name and email. */
export async function mentoringRequestsOfSchool(
  db: LearningDb,
  schoolId: string,
  { page, pageSize }: LearningFeedbackListQuery,
): Promise<LearningMentoringRequestList> {
  const ofSchool = and(eq(learningMentoringRequests.schoolId, schoolId), isOpen);
  const [rows, total] = await Promise.all([
    db
      .select({
        id: learningMentoringRequests.id,
        name: users.displayName,
        email: users.email,
        requestedAt: learningMentoringRequests.requestedAt,
      })
      .from(learningMentoringRequests)
      .innerJoin(users, eq(users.id, learningMentoringRequests.personId))
      .where(ofSchool)
      .orderBy(
        desc(learningMentoringRequests.requestedAt),
        desc(learningMentoringRequests.id),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(learningMentoringRequests, ofSchool),
  ]);
  return {
    data: rows.map((r) => ({ ...r, requestedAt: r.requestedAt.toISOString() })),
    total,
    page,
    pageSize,
  };
}
