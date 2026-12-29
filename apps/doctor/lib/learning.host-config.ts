import type { LearningHostConfig } from "@ds/learning/ui";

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
