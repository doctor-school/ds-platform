import { adaptDoctorEventsFeed } from "@ds/events-storefront/adapters";
import type {
  EventsStorefrontHostConfig,
  ExpertPageHostConfig,
} from "@ds/events-storefront/host-config";
import type { EventPageHostConfig } from "@ds/event-page/host-config";
import type { RoomPageHostConfig } from "@ds/room-page/host-config";

/**
 * What the doctor storefront states about itself so the shared events pages can
 * serve it (#1972, #2028, epic #2020 wave 2; gate §4.4). DATA only: its reads
 * (the specialty-targeted feed, the doctors' live read, «Мои события»), the
 * relay cookie a guest's reads carry (017 LD-2, gate row 13 — the name
 * `apps/doctor/lib/specialty-choice.ts` writes), session forwarding on the
 * feed, month and counts reads (019 EARS-3, #2885), the one adapter of §4.5
 * that maps the feed read, the routes `doctor.school` serves and its page head.
 * Every rule and every sentence lives in `@ds/events-storefront`.
 */
export const DOCTOR_EVENTS_STOREFRONT = {
  contentSet: {
    feedPath: "/v1/storefront/doctor/events",
    tenseParam: "tense",
    relayCookie: "__Host-ds_specialty",
    forwardSession: true,
    livePath: "/v1/storefront/doctor/events/live",
    myEventsPath: "/v1/storefront/doctor/me/events",
    monthPath: "/v1/storefront/doctor/events/month",
    countsPath: "/v1/storefront/doctor/events/month-counts",
    adapt: adaptDoctorEventsFeed,
  },
  filterSet: "doctor",
  headerCopy: {
    title: "События",
    // 019 LD-9 (#2871): the line follows the applied specialty scope.
    subline: {
      byScope: {
        mineAndAdjacent: "События по вашей специальности и смежным",
        all: "События по всем специальностям",
        picked: "События по выбранным специальностям",
      },
    },
  },
  routes: {
    listing: "/events",
    eventPage: "/events",
    login: "/login",
    accountEvents: "/account/events",
  },
} satisfies EventsStorefrontHostConfig;

/**
 * How many cards the doctor home's nearest events show (017 EARS-9, #1485):
 * the home mounts the events page's own feed block (`@ds/events-storefront/feed`)
 * over `DOCTOR_EVENTS_STOREFRONT`, capped to this many.
 */
export const DOCTOR_HOME_FEED_LIMIT = 3;

/**
 * What the doctor storefront states about itself so the ONE event page
 * (`@ds/event-page`) can serve it at `/events/:slug` (#2072, epic #2020 wave 3;
 * gate §4.4). DATA only: the storefront read path, the one cookie the page read
 * relays (017's remembered specialty, gate D4), the routes this host serves and
 * its breadcrumb word. Every rule and every other sentence lives in
 * `@ds/event-page`.
 */
export const DOCTOR_EVENT_PAGE = {
  contentSet: {
    pagePath: "/v1/storefront/doctor/events",
    relayCookie: DOCTOR_EVENTS_STOREFRONT.contentSet.relayCookie,
  },
  routes: {
    listing: DOCTOR_EVENTS_STOREFRONT.routes.listing,
    eventPage: DOCTOR_EVENTS_STOREFRONT.routes.eventPage,
    login: DOCTOR_EVENTS_STOREFRONT.routes.login,
    register: "/register",
  },
  copy: {
    breadcrumb: "События",
  },
  partnerPages: false,
} satisfies EventPageHostConfig;

/**
 * What the doctor storefront states about itself so the ONE expert page
 * (`@ds/events-storefront/expert-page`, 031) can serve it at `/experts/:slug`
 * (#3614). DATA only. This site has no experts catalogue, so it states none
 * (031 EARS-9), and no project pages: a project and a broadcast for experts
 * open on the Academy (EARS-5, EARS-7).
 */
export const DOCTOR_EXPERT_PAGE = {
  routes: {
    expertPage: "/experts",
    eventPage: {
      doctors: DOCTOR_EVENTS_STOREFRONT.routes.eventPage,
      experts: { sibling: "/webinars" },
    },
    projectPage: { sibling: "/projects" },
  },
} satisfies ExpertPageHostConfig;

/**
 * What the doctor storefront states about itself so the ONE live-room route
 * (`@ds/room-page`) can serve it at `/events/:slug/room` (#2073, wave-4 gate
 * D9, rows 22 / 24). DATA only: the room and event-page path templates, the
 * brand home (target and label — «На главную» → the storefront home), the login
 * route, the «Мои события» page the end card links to (006 EARS-7) and the same storefront read the event page makes. The room template is
 * the value `lib/room-config.ts` states for the room-return codec (pinned equal
 * by the test). Every rule lives in `@ds/room-page` / `@ds/room`.
 */
export const DOCTOR_ROOM_PAGE = {
  routes: {
    room: "/events/:slug/room",
    eventPage: "/events/:slug",
    brandHome: "/",
    login: DOCTOR_EVENTS_STOREFRONT.routes.login,
    accountEvents: DOCTOR_EVENTS_STOREFRONT.routes.accountEvents,
  },
  copy: {
    brandHome: "На главную",
  },
  eventRead: DOCTOR_EVENT_PAGE.contentSet,
} satisfies RoomPageHostConfig;
