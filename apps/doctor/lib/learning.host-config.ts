import type { LearningHostConfig } from "@ds/learning/ui";

import { DOCTOR_EVENTS_STOREFRONT } from "./events-storefront.host-config";

/** 024 — the `@ds/learning/ui` host-config VALUES of the doctor storefront. */
export const DOCTOR_LEARNING = {
  routes: {
    courses: "/courses",
    schools: "/schools",
    register: "/register",
    signIn: "/login",
    eventPage: "/events",
    expertPage: "/experts",
  },
  myEventsPath: "/v1/storefront/doctor/me/events",
} satisfies LearningHostConfig;

/** 023 EARS-15 — the school's events section is the events page's block: its config, apart, as it holds an adapter. */
export const DOCTOR_SCHOOL_EVENTS = DOCTOR_EVENTS_STOREFRONT;
