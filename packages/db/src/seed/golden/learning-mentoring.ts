// 023 EARS-15…EARS-17 (#4022) — what the volume schools hold beyond lessons.
//
// The volume schools (`golden.learning.volumeSchools`), in their order, show one
// state each of the school screen's events, mentoring and community sections:
//
// | school | clubs | offers | who may ask | open requests | community |
// | --- | --- | --- | --- | --- | --- |
// | endocrinology | 1 scheduled, 1 hidden | both | platform seed | 3 | yes |
// | orthobiology | 4 scheduled | both | platform seed | 26 | yes |
// | neurology | 6 scheduled, 1 ended | mentoring | any doctor | 0 | no |
// | therapy | 3 ended | internship | any doctor | 200 | yes |
//
// Every other golden school has none of it: no club, no offer, no link. The
// clubs are volume эфиры by ordinal, away from «now», so a club keeps its event
// and its state at every pin (`learning-lesson-events.ts`); most are tagged with
// another specialty than the login doctors' «Кардиология».
//
// WHILE the setting is `course-done`, only a doctor who has done a course of the
// school may ask, so there the requests come from the reviewers. The login
// doctors hold no request, so a drive starts from the button.

import type {
  learningMentoringRequests,
  learningModules,
  learningSchools,
} from "../../schema/learning.js";
import {
  golden,
  goldenLearningVolumeOrdinal,
  goldenUuid,
  GOLDEN_GROUP,
} from "./ids.js";
import { goldenReviewerFinishedAt } from "./learning-reviews.js";
import { GOLDEN_LEARNERS, goldenLearnerId } from "./learning-results.js";
import type { GoldenLearningOwnLayer } from "./learning-volume.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";

const volumeEventId = (index: number): string =>
  goldenUuid(GOLDEN_GROUP.events, GOLDEN_VOLUME_ORDINAL_BASE + index);

const MENTORING_OFFER =
  "Пройдите курс — и продолжите у наставника школы: разборы ваших собственных случаев, техника под контролем эксперта, путь к новой специальности.";
const INTERNSHIP_OFFER =
  "Международная стажировка — по итогам курса и рекомендации наставника";

export interface GoldenSchoolBeyondLessons {
  /** The club event of the school's courses from the first on, one per course. */
  clubs: readonly number[];
  mentoringOffer: string | null;
  internshipOffer: string | null;
  /** The school's own `school.mentoringEligibility`; null = the platform seed. */
  eligibility: "any-doctor" | null;
  requests: number;
  communityUrl: string | null;
}

/** By the volume school's index. */
export const GOLDEN_SCHOOLS_BEYOND_LESSONS: readonly GoldenSchoolBeyondLessons[] =
  Object.freeze([
    {
      clubs: [449, 445],
      mentoringOffer: MENTORING_OFFER,
      internshipOffer: INTERNSHIP_OFFER,
      eligibility: null,
      requests: 3,
      communityUrl: "https://t.me/golden_school_endocrinology",
    },
    {
      clubs: [440, 451, 453, 456],
      mentoringOffer: MENTORING_OFFER,
      internshipOffer: INTERNSHIP_OFFER,
      eligibility: null,
      requests: 26,
      communityUrl: "https://t.me/golden_school_orthobiology",
    },
    {
      clubs: [446, 462, 463, 464, 465, 466, 271],
      mentoringOffer: MENTORING_OFFER,
      internshipOffer: null,
      eligibility: "any-doctor",
      requests: 0,
      communityUrl: null,
    },
    {
      clubs: [240, 270, 272],
      mentoringOffer: null,
      internshipOffer: INTERNSHIP_OFFER,
      eligibility: "any-doctor",
      requests: 200,
      communityUrl: "https://t.me/golden_school_therapy",
    },
  ]);

const REQUEST_ORDINAL_BASE = 4_022_000;
const HOUR = 3_600_000;

/** Doctor `i` of the 200: the learners, then the verified volume doctors. */
const requesterId = (i: number): string =>
  i < GOLDEN_LEARNERS
    ? goldenLearnerId(i)
    : goldenUuid(
        GOLDEN_GROUP.users,
        GOLDEN_VOLUME_ORDINAL_BASE + i - GOLDEN_LEARNERS,
      );

type SchoolRow = typeof learningSchools.$inferInsert;
type ModuleRow = typeof learningModules.$inferInsert;

/** The offers and the community link of a school; nothing for any but a volume school. */
export function goldenSchoolBeyondLessons(
  v: number,
): Pick<SchoolRow, "mentoringOffer" | "internshipOffer" | "communityUrl"> {
  const { mentoringOffer, internshipOffer, communityUrl } =
    GOLDEN_SCHOOLS_BEYOND_LESSONS[v]!;
  return { mentoringOffer, internshipOffer, communityUrl };
}

/** The club of course `c`'s one module. */
export function goldenVolumeModuleClub(
  v: number,
  c: number,
): Pick<ModuleRow, "clubEventId"> {
  const club = GOLDEN_SCHOOLS_BEYOND_LESSONS[v]!.clubs[c];
  return { clubEventId: club === undefined ? null : volumeEventId(club) };
}

/** The school layers that let any doctor ask, and the open requests. */
export function buildGoldenLearningMentoring(created: Date): {
  schoolLayers: GoldenLearningOwnLayer[];
  learningMentoringRequests: (typeof learningMentoringRequests.$inferInsert)[];
} {
  const schoolLayers: GoldenLearningOwnLayer[] = [];
  const requests: (typeof learningMentoringRequests.$inferInsert)[] = [];
  let ordinal = 0;
  GOLDEN_SCHOOLS_BEYOND_LESSONS.forEach((spec, v) => {
    const schoolId = golden.learning.volumeSchools[v]!.id;
    if (spec.eligibility)
      schoolLayers.push({
        // Past the course layers of the school: courses count from 1.
        id: goldenUuid(
          GOLDEN_GROUP.learningRuleLayers,
          goldenLearningVolumeOrdinal(v, 998),
        ),
        scopeKind: "school",
        scopeId: schoolId,
        values: { "school.mentoringEligibility": spec.eligibility },
        createdAt: created,
        updatedAt: created,
      });
    for (let i = 0; i < spec.requests; i++) {
      requests.push({
        id: goldenUuid(
          GOLDEN_GROUP.learningMentoringRequests,
          REQUEST_ORDINAL_BASE + ordinal++,
        ),
        personId: requesterId(i),
        schoolId,
        requestedAt: spec.eligibility
          ? new Date(created.getTime() + (40 * 24 + i * 3) * HOUR)
          : new Date(goldenReviewerFinishedAt(created, v, i).getTime() + 2 * HOUR),
        state: "open",
      });
    }
  });
  return { schoolLayers, learningMentoringRequests: requests };
}
