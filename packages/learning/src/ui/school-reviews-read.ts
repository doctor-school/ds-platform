import type { LearningOwnReviews, LearningSchoolReviews } from "@ds/schemas";

import type { LearningClient } from "../client/index";

// 023 EARS-18, EARS-20 — the read of «Отзывы выпускников», called by the
// server page and by the section's own «Повторить».

/** What the section shows; null = the read failed. */
export type SchoolReviewsRead = {
  list: LearningSchoolReviews;
  /** The doctor's done courses with the own reviews; none for anyone else. */
  own: LearningOwnReviews;
} | null;

/** Both reads of the section: a visitor has no own reviews to ask for. */
export async function readSchoolReviews(
  client: LearningClient,
  school: { id: string; slug: string },
  graduate: boolean,
): Promise<NonNullable<SchoolReviewsRead>> {
  const [list, own] = await Promise.all([
    client.schoolReviews(school.slug),
    graduate ? client.ownReviews(school.id) : { courses: [] },
  ]);
  return { list, own };
}
