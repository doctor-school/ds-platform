import { withReturnTarget } from "@ds/schemas";

/**
 * 024 design §8 — the host-config fields the doctor storefront passes to the
 * course path and step screens (ADR-0013 §A1: data only, no adapters).
 */
export type LearningHostConfig = {
  routes: {
    /** The course route prefix: `${courses}/${slug}`, with `/steps/${id}` and `/test-outs/${lessonId}` under it. */
    courses: string;
    /** 023 EARS-4 — the school route prefix: `${schools}/${slug}`. */
    schools: string;
    /** The sign-up door of the guest gate (it returns the doctor to `?from=`). */
    register: string;
    /** 023 EARS-18 — the sign-in of a doctor whose session ended (it returns the doctor too). */
    signIn: string;
    /** EARS-59, EARS-60 — the event page base: an event's page is `${eventPage}/${slug}`. */
    eventPage: string;
    /** 031 EARS-16 — the expert page base: a person is at `${expertPage}/${slug}`. */
    expertPage: string;
  };
  /** EARS-59, EARS-60 — the «Мои события» read that decides «Вы записаны», the events feed's own. */
  myEventsPath: string;
};

export const coursePathHref = (c: LearningHostConfig, slug: string): string =>
  `${c.routes.courses}/${encodeURIComponent(slug)}`;

/** 023 EARS-4 — the school screen; the course header's breadcrumb leads back to it. */
export const schoolHref = (c: LearningHostConfig, slug: string): string =>
  `${c.routes.schools}/${encodeURIComponent(slug)}`;

/** 031 EARS-16 — the page of a public expert, the author of a course or a school's leading one. */
export const expertHref = (c: LearningHostConfig, slug: string): string =>
  `${c.routes.expertPage}/${encodeURIComponent(slug)}`;

export const stepHref = (
  c: LearningHostConfig,
  slug: string,
  stepId: string,
): string => `${coursePathHref(c, slug)}/steps/${encodeURIComponent(stepId)}`;

/** 024 EARS-20 — the screen of a lesson's test-out test. */
export const testOutHref = (
  c: LearningHostConfig,
  slug: string,
  lessonId: string,
): string => `${coursePathHref(c, slug)}/test-outs/${encodeURIComponent(lessonId)}`;

/** 024 EARS-20 — back on the path after a test-out: the lesson selected, its result above the path. */
export const testedOutPathHref = (
  c: LearningHostConfig,
  slug: string,
  lessonId: string,
): string => `${coursePathHref(c, slug)}?testOut=${encodeURIComponent(lessonId)}`;

/** The guest gate's door, carrying the page as the same-origin return target. */
export const registerHref = (c: LearningHostConfig, back: string): string =>
  withReturnTarget(c.routes.register, back);

/** The sign-in, carrying the page as the same-origin return target. */
export const signInHref = (c: LearningHostConfig, back: string): string =>
  withReturnTarget(c.routes.signIn, back);
