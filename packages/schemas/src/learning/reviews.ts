import { z } from "zod";
import {
  LEARNING_FEEDBACK_TEXT_MAX,
  LearningDoctorTextSchema,
  LearningStarsSchema,
} from "./doctor.js";
import { LearningFeedbackListQuerySchema } from "./structure.js";

// 023 EARS-18…EARS-20 (#4021) — the graduate reviews of a school's courses
// (023-design §7, §8).

// ── The doctor and the public list (EARS-18, EARS-20) ─────────────────────────────────

/** The longest review of a course: the limit of a partner-step feedback. */
export const LEARNING_REVIEW_TEXT_MAX = LEARNING_FEEDBACK_TEXT_MAX;

/** Published reviews on one page of the school's list («Показать ещё»). */
export const LEARNING_REVIEWS_PAGE = 10;

/** 023-design §7 — `rejected` is «Не опубликован» for its author. */
export const LearningReviewStateSchema = z.enum([
  "pending",
  "published",
  "rejected",
]);
export type LearningReviewState = z.infer<typeof LearningReviewStateSchema>;

/** `PUT /v1/me/learning/courses/{courseId}/review` — replaces the doctor's earlier review of the course. */
export const SendLearningReviewRequestSchema = z.strictObject({
  stars: LearningStarsSchema,
  text: LearningDoctorTextSchema,
});
export type SendLearningReviewRequest = z.infer<
  typeof SendLearningReviewRequestSchema
>;

/** 023 EARS-18 — the doctor's own review with its moderation state. */
export const LearningOwnReviewSchema = z.strictObject({
  courseId: z.uuid(),
  stars: LearningStarsSchema,
  text: z.string(),
  state: LearningReviewStateSchema,
  submittedAt: z.iso.datetime(),
});
export type LearningOwnReview = z.infer<typeof LearningOwnReviewSchema>;

/**
 * `GET /v1/me/learning/schools/{schoolId}/reviews` — the courses of the school
 * the doctor has done, in school order, each with the doctor's own review;
 * empty for a doctor who may not leave one.
 */
export const LearningOwnReviewsSchema = z.strictObject({
  courses: z.array(
    z.strictObject({
      courseId: z.uuid(),
      title: z.string(),
      review: LearningOwnReviewSchema.nullable(),
    }),
  ),
});
export type LearningOwnReviews = z.infer<typeof LearningOwnReviewsSchema>;

/**
 * 023 EARS-20 — a published review as anyone reads it: the text with the
 * author's specialty and city, each null when the profile has none. Never the
 * name, a person id or the state.
 */
export const LearningSchoolReviewSchema = z.strictObject({
  id: z.uuid(),
  text: z.string(),
  specialty: z.string().nullable(),
  city: z.string().nullable(),
});
export type LearningSchoolReview = z.infer<typeof LearningSchoolReviewSchema>;

/** `GET /v1/learning/schools/{schoolSlug}/reviews?cursor=` — {@link LEARNING_REVIEWS_PAGE} reviews, the latest published first. */
export const LearningSchoolReviewsSchema = z.strictObject({
  /** The average stars of every published review, one decimal; null while there is none. */
  average: z.number().min(1).max(5).nullable(),
  /** Every published review of the school. */
  count: z.number().int().nonnegative(),
  data: z.array(LearningSchoolReviewSchema),
  nextCursor: z.string().nullable(),
});
export type LearningSchoolReviews = z.infer<typeof LearningSchoolReviewsSchema>;

// ── Moderation (EARS-19) ──────────────────────────────

/** `GET …/reviews?state=` — one page of the reviews in a state; the queue by default. */
export const LearningReviewListQuerySchema =
  LearningFeedbackListQuerySchema.extend({
    state: LearningReviewStateSchema.default("pending"),
  });
export type LearningReviewListQuery = z.infer<
  typeof LearningReviewListQuerySchema
>;

/**
 * 023 EARS-19 — a review as staff read it: the school, the course, the stars,
 * the text and the author line it is published with, never who wrote it.
 * `version` is the text's own: a publish or a reject names the one it read.
 */
export const LearningReviewAdminSchema = z.strictObject({
  id: z.uuid(),
  schoolTitle: z.string(),
  courseTitle: z.string(),
  stars: LearningStarsSchema,
  text: z.string(),
  specialty: z.string().nullable(),
  city: z.string().nullable(),
  state: LearningReviewStateSchema,
  submittedAt: z.iso.datetime(),
  version: z.number().int(),
});
export type LearningReviewAdmin = z.infer<typeof LearningReviewAdminSchema>;

/** The pending reviews by the longest wait, the decided ones by the latest decision. */
export const LearningReviewListSchema = z.strictObject({
  data: z.array(LearningReviewAdminSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type LearningReviewList = z.infer<typeof LearningReviewListSchema>;
