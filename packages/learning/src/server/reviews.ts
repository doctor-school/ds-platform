import {
  doctorSpecialties,
  learningCourses,
  learningReviews,
  learningSchools,
  settlements,
  specialtiesMinzdrav,
  users,
  type LearningReviewRow,
} from "@ds/db";
import {
  LEARNING_REVIEWS_PAGE,
  taxonomyETag,
  type LearningOwnReview,
  type LearningReviewAdmin,
  type LearningReviewList,
  type LearningReviewListQuery,
  type LearningSchoolReviews,
  type SendLearningReviewRequest,
} from "@ds/schemas";
import { and, asc, count, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { LearningCommandResult, LearningComplete } from "./admin.service.js";
import {
  fieldError,
  LearningServerError,
  type LearningDb,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";

// 023 EARS-18…EARS-20 (#4021, 023-design §7) — the graduate reviews: the
// doctor's one review per course, its moderation and the public list. Who is a
// graduate is the evaluator's answer, so the caller proves it.

type Handle = LearningDb | LearningTx;

export const toOwnReview = (r: LearningReviewRow): LearningOwnReview => ({
  courseId: r.courseId,
  stars: r.stars,
  text: r.text,
  state: r.state,
  submittedAt: r.submittedAt.toISOString(),
});

/**
 * EARS-18 — store a graduate's review as `pending`, replacing the earlier one
 * under a new `version`. The very review that already waits is left as it is: a
 * retry after a lost answer must not turn the version staff have read stale.
 */
export async function storeReview(
  tx: LearningTx,
  personId: string,
  courseId: string,
  { stars, text }: SendLearningReviewRequest,
  at: Date,
): Promise<LearningOwnReview> {
  const [written] = await tx
    .insert(learningReviews)
    .values({ personId, courseId, stars, text, submittedAt: at })
    .onConflictDoUpdate({
      target: [learningReviews.personId, learningReviews.courseId],
      set: {
        stars,
        text,
        state: "pending",
        submittedAt: at,
        moderatedBySub: null,
        moderatedAt: null,
        version: sql`${learningReviews.version} + 1`,
      },
      setWhere: or(
        ne(learningReviews.state, "pending"),
        ne(learningReviews.stars, stars),
        ne(learningReviews.text, text),
      )!,
    })
    .returning();
  if (written) return toOwnReview(written);
  const [waiting] = await ownReviews(tx, personId, [courseId]);
  return waiting!;
}

/** EARS-18 — the doctor's own reviews of the given courses, whatever their state. */
export async function ownReviews(
  db: Handle,
  personId: string,
  courseIds: readonly string[],
): Promise<LearningOwnReview[]> {
  if (courseIds.length === 0) return [];
  const rows = await db
    .select()
    .from(learningReviews)
    .where(
      and(
        eq(learningReviews.personId, personId),
        inArray(learningReviews.courseId, [...courseIds]),
      ),
    );
  return rows.map(toOwnReview);
}

/**
 * The author line of a review: the primary specialty of the profile («Другое»
 * names none) and the city of the settlement book. The typed
 * `settlement_source_text` stays out: it is free text and may hold an address.
 */
const AUTHOR = {
  specialty: specialtiesMinzdrav.name,
  city: settlements.title,
};
const authorSpecialty = and(
  eq(doctorSpecialties.doctorId, learningReviews.personId),
  eq(doctorSpecialties.role, "primary"),
  eq(doctorSpecialties.status, "active"),
);
const namedSpecialty = and(
  eq(specialtiesMinzdrav.id, doctorSpecialties.specialtyId),
  eq(specialtiesMinzdrav.isOther, false),
);

// ── The public list (EARS-20) ───────────────────────────────────────────────

/** `moderated_at` to the microsecond, as the cursor carries it. */
const publishedAt = sql<string>`to_char(${learningReviews.moderatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const CURSOR =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

const encodeCursor = (at: string, id: string) =>
  Buffer.from(`${at} ${id}`, "utf8").toString("base64url");

function decodeCursor(cursor: string): { at: string; id: string } {
  const [, at, id] =
    CURSOR.exec(Buffer.from(cursor, "base64url").toString("utf8")) ?? [];
  // The round trip refuses a day no month has: Postgres would fail on it.
  const instant = at ? new Date(at) : null;
  if (
    !at ||
    !id ||
    !instant ||
    Number.isNaN(instant.getTime()) ||
    instant.toISOString().slice(0, 19) !== at.slice(0, 19)
  )
    throw fieldError("cursor", "not a cursor of this list");
  return { at, id };
}

/**
 * EARS-20 — the published reviews of the school's published courses, the latest
 * published first, with the average and the count of all of them.
 */
export async function schoolReviews(
  db: Handle,
  schoolId: string,
  cursor: string | null,
): Promise<LearningSchoolReviews> {
  const after = cursor === null ? null : decodeCursor(cursor);
  const published = and(
    eq(learningCourses.schoolId, schoolId),
    eq(learningCourses.state, "published"),
    eq(learningReviews.state, "published"),
  );
  const ofCourse = eq(learningCourses.id, learningReviews.courseId);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: learningReviews.id,
        text: learningReviews.text,
        ...AUTHOR,
        at: publishedAt,
      })
      .from(learningReviews)
      .innerJoin(learningCourses, ofCourse)
      .innerJoin(users, eq(users.id, learningReviews.personId))
      .leftJoin(settlements, eq(settlements.id, users.settlementId))
      .leftJoin(doctorSpecialties, authorSpecialty)
      .leftJoin(specialtiesMinzdrav, namedSpecialty)
      .where(
        and(
          published,
          after
            ? sql`(${learningReviews.moderatedAt}, ${learningReviews.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(learningReviews.moderatedAt), desc(learningReviews.id))
      .limit(LEARNING_REVIEWS_PAGE + 1),
    db
      .select({
        count: count(),
        average: sql<
          string | null
        >`round(avg(${learningReviews.stars}), 1)`,
      })
      .from(learningReviews)
      .innerJoin(learningCourses, ofCourse)
      .where(published),
  ]);
  const page = rows.slice(0, LEARNING_REVIEWS_PAGE);
  const last = page.at(-1);
  return {
    average: total?.average == null ? null : Number(total.average),
    count: total?.count ?? 0,
    data: page.map(({ at: _at, ...review }) => review),
    nextCursor:
      last && rows.length > page.length ? encodeCursor(last.at, last.id) : null,
  };
}

// ── Moderation (EARS-19) ────────────────────────────────────────────────────

const adminReviews = (db: Handle) =>
  db
    .select({
      id: learningReviews.id,
      schoolTitle: learningSchools.title,
      courseTitle: learningCourses.title,
      stars: learningReviews.stars,
      text: learningReviews.text,
      ...AUTHOR,
      state: learningReviews.state,
      submittedAt: learningReviews.submittedAt,
      version: learningReviews.version,
    })
    .from(learningReviews)
    .innerJoin(learningCourses, eq(learningCourses.id, learningReviews.courseId))
    .innerJoin(learningSchools, eq(learningSchools.id, learningCourses.schoolId))
    .innerJoin(users, eq(users.id, learningReviews.personId))
    .leftJoin(settlements, eq(settlements.id, users.settlementId))
    .leftJoin(doctorSpecialties, authorSpecialty)
    .leftJoin(specialtiesMinzdrav, namedSpecialty)
    .$dynamic();

const toAdminReview = (
  r: Awaited<ReturnType<typeof adminReviews>>[number],
): LearningReviewAdmin => ({
  ...r,
  submittedAt: r.submittedAt.toISOString(),
});

/**
 * EARS-19 — one page of the reviews in a state: the pending ones by the longest
 * wait, the decided ones by the latest decision. It never selects the person.
 */
export async function reviewsInState(
  db: LearningDb,
  { state, page, pageSize }: LearningReviewListQuery,
): Promise<LearningReviewList> {
  const inState = eq(learningReviews.state, state);
  const [rows, total] = await Promise.all([
    adminReviews(db)
      .where(inState)
      .orderBy(
        ...(state === "pending"
          ? [asc(learningReviews.submittedAt), asc(learningReviews.id)]
          : [desc(learningReviews.moderatedAt), desc(learningReviews.id)]),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(learningReviews, inState),
  ]);
  return { data: rows.map(toAdminReview), total, page, pageSize };
}

/**
 * EARS-19 — publish or reject a pending review, or reject a published one,
 * which takes it down, at the version staff read; a review its author changed
 * meanwhile is stale, never decided unseen.
 */
export async function moderateReview(
  deps: LearningServerDeps,
  reviewId: string,
  state: "published" | "rejected",
  expectedVersion: number,
  actorSub: string | null,
  complete: LearningComplete,
): Promise<LearningCommandResult<LearningReviewAdmin>> {
  return deps.transaction(async (tx) => {
    const [current] = await tx
      .select({ state: learningReviews.state, version: learningReviews.version })
      .from(learningReviews)
      .where(eq(learningReviews.id, reviewId))
      .for("update");
    if (!current)
      throw new LearningServerError("NOT_FOUND", "review not found");
    const stale = current.version !== expectedVersion;
    const takeDown =
      current.state === "published" && state === "rejected" && !stale;
    // Before the version: a colleague's decision is not a change by the doctor.
    if (current.state !== "pending" && !takeDown)
      throw new LearningServerError(
        "INVALID_TRANSITION",
        `the review is already ${current.state}`,
      );
    if (stale)
      throw new LearningServerError(
        "PRECONDITION_FAILED",
        "the review changed since it was read; reload and read it again",
      );
    await tx
      .update(learningReviews)
      .set({
        state,
        moderatedBySub: actorSub,
        moderatedAt: deps.now?.() ?? new Date(),
        version: current.version + 1,
      })
      .where(eq(learningReviews.id, reviewId));
    const [row] = await adminReviews(tx).where(eq(learningReviews.id, reviewId));
    const result = {
      status: 200 as const,
      body: toAdminReview(row!),
      etag: taxonomyETag(current.version + 1),
    };
    await complete(tx, result);
    return result;
  });
}
