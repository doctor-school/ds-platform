import type { LearningOwnReviews, LearningSchoolReviews } from "@ds/schemas";

import { LearningClientError, type LearningClient } from "../client/index";

// 023 EARS-18, EARS-20 — the read of «Отзывы выпускников», called by the
// server page and by the section's own «Повторить».

/** What the section shows; null = the read of the published reviews failed. */
export type SchoolReviewsRead = {
  list: LearningSchoolReviews;
  /** The doctor's done courses with the own reviews, none for anyone else; null = their read failed. */
  own: LearningOwnReviews | null;
} | null;

/** The own reviews; a doctor whose session ended since the page was served reads as a guest. */
export const readOwnReviews = (
  client: LearningClient,
  schoolId: string,
): Promise<LearningOwnReviews> =>
  client.ownReviews(schoolId).catch((e: unknown) => {
    if (e instanceof LearningClientError && e.status === 401)
      return { courses: [] };
    throw e;
  });

/**
 * Both reads of the section: a visitor has no own reviews to ask for, and a
 * failed read of them never hides the published ones.
 */
export async function readSchoolReviews(
  client: LearningClient,
  school: { id: string; slug: string },
  graduate: boolean,
): Promise<NonNullable<SchoolReviewsRead>> {
  const [list, own] = await Promise.all([
    client.schoolReviews(school.slug),
    graduate
      ? readOwnReviews(client, school.id).catch(() => null)
      : { courses: [] },
  ]);
  return { list, own };
}
