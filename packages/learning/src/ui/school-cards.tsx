import type { LearningSchoolCourse } from "@ds/schemas";
import { FeedCard, type FeedContentCardData } from "@ds/design-system/blocks";

import { coursePathHref, type LearningHostConfig } from "./host-config";
import {
  DOCUMENT_LABEL,
  SCHOOL_UI_COPY as C,
  academicHoursText,
} from "./learning-ui-copy";

/**
 * The fields of a course its card draws — the 023 course read
 * (`LearningSchoolCourse`) and the 018 feed's course item (`FeedCourseItem`)
 * both carry them, so one mapping serves both.
 */
export type CourseCardSource = Pick<
  LearningSchoolCourse,
  | "title"
  | "description"
  | "lessonCount"
  | "academicHours"
  | "document"
  | "partner"
  | "state"
  | "nextLessonNumber"
>;

/** Where the card stands: the course link and the school it belongs to. */
export interface CourseCardPlace {
  href: string;
  schoolTitle: string;
}

/**
 * 023 EARS-5, EARS-22 — a school course as the doctor content card (`FeedCard`
 * variant Б): the ONE course-card mapping, shared by the school screen (the
 * up-to-six list and «Вы учитесь») and the 018 specialty feed's
 * «Школы и курсы» block, so a course reads the same on both.
 */
export function courseCard(
  c: CourseCardSource,
  place: CourseCardPlace,
): FeedContentCardData {
  const state = c.state === "done" || c.state === "started" ? c.state : null;
  return {
    kind: "content",
    href: place.href,
    kicker: C.courseKicker,
    scope: place.schoolTitle,
    title: c.title,
    description: c.description || null,
    metric: {
      value: String(c.lessonCount),
      label: C.lessonsWord(c.lessonCount),
    },
    facts: [
      c.academicHours > 0 ? academicHoursText(c.academicHours) : null,
      DOCUMENT_LABEL[c.document.kind],
    ].filter((f): f is string => f !== null),
    state,
    partner: c.partner,
    cta:
      state === "done"
        ? C.cta.done
        : state === "started"
          ? C.cta.started(c.nextLessonNumber)
          : C.cta.open,
  };
}

/** The school screen's course card: the course path on this host. */
export function schoolCourseCard(
  config: LearningHostConfig,
  schoolTitle: string,
  c: LearningSchoolCourse,
): FeedContentCardData {
  return courseCard(c, { href: coursePathHref(config, c.slug), schoolTitle });
}

/** The course cards in a vertical list (canvas `courseGap`: 12px phone, 16px desktop). */
export function CourseCards({ cards }: { cards: FeedContentCardData[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0 layout:gap-4">
      {cards.map((card) => (
        <li key={card.href}>
          <FeedCard card={card} />
        </li>
      ))}
    </ul>
  );
}
