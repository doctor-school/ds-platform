import { withReturnTarget } from "@ds/schemas";

/**
 * 024 design §8 — the host-config fields the doctor storefront passes to the
 * course path and step screens (ADR-0013 §A1: data only, no adapters).
 */
export type LearningHostConfig = {
  routes: {
    /** The course route prefix: `${courses}/${slug}` and `${courses}/${slug}/steps/${id}`. */
    courses: string;
    /** 023 EARS-4 — the school route prefix: `${schools}/${slug}`. */
    schools: string;
    /** The sign-up door of the guest gate (it returns the doctor to `?from=`). */
    register: string;
    /** EARS-59, EARS-60 — the event page base: an event's page is `${eventPage}/${slug}`. */
    eventPage: string;
  };
  /** EARS-59, EARS-60 — the «Мои события» read that decides «Вы записаны», the events feed's own. */
  myEventsPath: string;
};

export const coursePathHref = (c: LearningHostConfig, slug: string): string =>
  `${c.routes.courses}/${encodeURIComponent(slug)}`;

/** 023 EARS-4 — the school screen; the course header's breadcrumb leads back to it. */
export const schoolHref = (c: LearningHostConfig, slug: string): string =>
  `${c.routes.schools}/${encodeURIComponent(slug)}`;

export const stepHref = (
  c: LearningHostConfig,
  slug: string,
  stepId: string,
): string => `${coursePathHref(c, slug)}/steps/${encodeURIComponent(stepId)}`;

/** The guest gate's door, carrying the page as the same-origin return target. */
export const registerHref = (c: LearningHostConfig, back: string): string =>
  withReturnTarget(c.routes.register, back);
