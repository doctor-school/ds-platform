import type { AccountHostConfig } from "@ds/account/host-config";
import type { ApplyHostConfig } from "@ds/applications/route";
import type { InvestorsHostConfig } from "@ds/applications/route/investors";
import { ACADEMY_AUTH_FLOW } from "@ds/auth-flow/hosts";
import { bindEventGoneNotice } from "@ds/auth-flow/landing-notice";

/**
 * The Academy's auth-flow config lives in `@ds/auth-flow/hosts` (#3170): the
 * sign-in host mounts the same constant, and an app never imports another app.
 * Re-exported under this file's old names, so every route file of this host
 * keeps its one import.
 */
export {
  ACADEMY_AUTH_FLOW,
  ACADEMY_AUTH_FLOW_API,
  ACADEMY_STOREFRONT_OIDC,
} from "@ds/auth-flow/hosts";

/**
 * The Academy's account cabinet config (#2073, wave-4 gate D1) — a second export
 * of this file because the cabinet reads the auth-flow config above, and a host
 * config may not import another host module. `/account` mounts `@ds/account`
 * with it.
 */
export const ACADEMY_ACCOUNT = {
  authFlow: ACADEMY_AUTH_FLOW,
  // The `events-storefront` `routes.accountEvents` value (gate row 13), stated
  // as a literal for the same reason; a test pins the two equal.
  eventsHref: "/account/events",
  // 046 EARS-4 is a doctor-storefront section: the Academy mounts none (row 14).
  congress: null,
} satisfies AccountHostConfig;

/**
 * 033 EARS-1, EARS-3 — «Подать заявку» at `/apply` (`routes.apply`), mounted
 * from `@ds/applications` with this host's auth flow — a third export of this
 * file for the same reason as the cabinet's. The breadcrumb leads home and the
 * consent row to the legal documents list (policy and consents).
 */
export const ACADEMY_APPLY = {
  authFlow: ACADEMY_AUTH_FLOW,
  homeHref: "/",
  policyHref: "/documents",
  projectsHref: "/projects",
} satisfies ApplyHostConfig;

/**
 * 034 EARS-1, EARS-2 — «Инвесторам» at `/investors`, mounted from
 * `@ds/applications` with this host's bot-protection settings and copy (the
 * public investor intake is bot-protected); the breadcrumb leads home. Only the
 * Academy declares it: the doctor storefront has no investor page.
 */
export const ACADEMY_INVESTORS = {
  authFlow: ACADEMY_AUTH_FLOW,
  homeHref: "/",
} satisfies InvestorsHostConfig;

/**
 * 021 EARS-10 (amendment 2026-11-11) — the event-gone notice bound to this
 * host's default landing, the `/webinars` listing (`landing.afterLogin`): the
 * listing route hands it to `@ds/events-storefront`'s page as its leading slot.
 */
export const ACADEMY_EVENT_GONE_NOTICE = bindEventGoneNotice(
  ACADEMY_AUTH_FLOW,
  "afterLogin",
);
