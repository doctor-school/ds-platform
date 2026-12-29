/**
 * The storefront LIVE-TIER Playwright configs `pnpm e2e:stage` runs as legs (#3168).
 *
 * ── Classification rule ──────────────────────────────────────────────────────
 * Every `apps/{portal,doctor}/playwright*.config.ts` is one of two kinds:
 *
 * - **hermetic** — the config owns a `webServer` that boots the built app (and,
 *   where it needs one, an upstream double). CI runs it; a stand adds nothing.
 * - **live** — the config owns NO `webServer`: it drives a storefront the operator
 *   names with `E2E_PORTAL_URL` / `E2E_DOCTOR_URL`, backed by a real api, IdP and
 *   Mailpit. A bare CI runner can only skip it, so before #3168 these tiers were
 *   «green» without ever running (#3150: `register-live` selected by no workflow
 *   and no slot leg). A staging slot is where they run.
 *
 * `e2e-stage.test.mjs` holds the classification against the tree: a config that is
 * in neither list, a live config with a `webServer`, or a hermetic one without it
 * fails `pnpm test:tools` — a new live tier cannot be added and silently omitted.
 *
 * ── Env gating ───────────────────────────────────────────────────────────────
 * The storefront specs gate their env with `requireLiveStandEnv` (`@ds/e2e/
 * live-stand-env`): bare env ⇒ skip, partly-set env ⇒ a loud `beforeAll` failure.
 * A slot run always sets the storefront URL, so a spec whose remaining variables
 * the slot cannot provide (operator keys, a branch DATABASE_URL, a seeded slug
 * nobody exported) would read as a FAILURE that is really missing env. Each such
 * spec is declared here with the variables it requires; `e2e:stage` keeps it out of
 * the run (`--test-list-invert`) and prints it as «not run — missing <names>».
 * The test asserts every `requireLiveStandEnv` call in the configs' test dirs is
 * declared here with at least the names it passes, so this list cannot rot.
 *
 * `seededEnv` is what a slot CAN give beyond its URLs: the golden slugs carrying
 * the event shapes a tier's specs read ({@link GOLDEN_SLUGS}). `e2e:stage` hands
 * them to that tier's leg only, and an operator-exported value of the same name
 * wins. A tier whose specs share a variable with unrelated specs gets its own
 * config, so a seeded slug never switches on a spec nobody pointed at it.
 *
 * `configRequires` is the same, one level up: a config that THROWS at load without
 * its env (`playwright.events-live.config.ts`) is not launched at all.
 *
 * Paths are relative to the app directory; `rootDir` is the config's top-level
 * `testDir` (Playwright's `rootDir`, the base `--test-list-invert` lines resolve
 * against).
 */

/**
 * #2996 — the golden events (`seed:golden`, the ONLY seed a slot runs) carrying
 * each shape the event-page specs assert, handed to a tier as `seededEnv`.
 * Mirrored from `packages/db/src/seed/golden/` like `idp.mjs` mirrors its
 * accounts: `apps/api/test/scripts/stage-event-page-slugs.spec.ts` builds the
 * golden dataset and fails when a slug here stops carrying its shape. Named
 * fixtures where one has the shape; otherwise a volume event picked because it
 * keeps that shape at ANY seed instant (a slot seeds at its own `now`, and an
 * event starting near it flips to ended) — the spec checks several instants.
 */
export const GOLDEN_SLUGS = Object.freeze({
  /** The doctor congress with an open oral intake (046). */
  doctorCongress: "golden-doctor-congress",
  /** `golden.events.upcoming` — published, online, `experts`, one speaker. */
  academyUpcoming: "golden-event-upcoming",
  /** `golden.events.pastWithRecording` — ended, one published montage, one speaker. */
  academyEndedRecorded: "golden-event-past-recorded",
  /** Ended, nothing published, `recording_expected_by` set, speakers. */
  academyPreparingDated: "golden-volume-event-148",
  /** Published offline `experts` event with seats left. */
  academyOffline: "golden-volume-event-425",
  /** Published offline `experts` event with `seats_left = 0`. */
  academyOfflineSoldOut: "golden-volume-event-485",
  /** Published hybrid `experts` event with seats left. */
  academyHybrid: "golden-volume-event-420",
  /** Published hybrid `experts` event with `seats_left = 0`. */
  academyHybridSoldOut: "golden-volume-event-540",
  /** Published online `doctors` event with speakers (the doctor storefront reads only `doctors`). */
  doctorUpcoming: "golden-volume-event-418",
  /** Ended online `doctors` event with a published montage (the doctor event page's «прошло»). */
  doctorEndedRecorded: "golden-volume-event-145",
  /** Ended online doctor event with two playable cuts (014 EARS-6/8, #4119). */
  doctorEndedBothCuts: "golden-volume-event-151",
  /** `golden.events.hidden` — an `experts` event in the `hidden` state. */
  academyHidden: "golden-event-hidden",
  /** Archived `experts` event with a published montage and its hero badge. */
  academyArchivedRecorded: "golden-volume-event-4",
  /** Published online `experts` event with speakers — the 005 one-tap journey's second event. */
  academyUpcomingOneTap: "golden-volume-event-412",
  /** Published online `experts` event with speakers — the 004 EARS-8 marker spec's own event. */
  academyUpcomingMarker: "golden-volume-event-424",
});

/** `golden.materials.published` — the one published Academy news item (048). */
export const GOLDEN_MATERIAL_SLUG = "golden-material-published";

/**
 * `golden.learning.course` — the one published learning course (024, #4059):
 * two modules, lesson 1 video → download → exit test, lesson 2 video → exit
 * test, «Путь (Duolingo)» applied. The `live/doctor/learning` journey opens it.
 */
export const GOLDEN_LEARNING_COURSE_SLUG = "golden-course-path";

/**
 * `golden.learning.school` — the published school of that course (023, #4017):
 * the `live/doctor/learning` journey enters the course from its school screen.
 */
export const GOLDEN_LEARNING_SCHOOL_SLUG = "golden-school-cardiology";

/**
 * `golden.learning.volumeSchools` over six courses (023 EARS-5, #4017): the
 * schools of 22, 62 and 200 published courses. The school-volume journey reads
 * rows, «Показать ещё 10», «Найти курс» and «Вы учитесь» on each.
 */
export const GOLDEN_LEARNING_VOLUME_SCHOOL_SLUGS = [
  "golden-school-orthobiology",
  "golden-school-neurology",
  "golden-school-therapy",
];

/**
 * The golden «скоро» school (023 EARS-6/7, #4019, `learning-soon-volume.ts`):
 * published with no course. The school-interest journey takes a guest through
 * the capture and registration back to «Вы в списке».
 */
export const GOLDEN_LEARNING_SOON_SCHOOL_SLUG = "golden-school-heart-failure";

/**
 * The 12-module golden course (`learning-path-volume.ts`): the download of its
 * lesson 2 is a partner's (024 EARS-16, #4013, `learning-feedback.ts`), and its
 * lessons hold the events of 024 V-32 (#4839, `learning-lesson-events.ts`).
 */
export const GOLDEN_LEARNING_PARTNER_COURSE_SLUG =
  "golden-course-clinical-cardiology-12";

/**
 * The golden course of cards and a clinical case (024 EARS-2/16,
 * #4013, `learning-content-steps.ts`): lesson 1 is the journey's,
 * lesson 2 the volume.
 */
export const GOLDEN_LEARNING_CONTENT_COURSE_SLUG =
  "golden-course-content-steps";

const URL_DOCTOR = "E2E_DOCTOR_URL";
const URL_ACADEMY = "E2E_PORTAL_URL";
const ACCOUNT = ["E2E_DOCTOR_EMAIL", "E2E_DOCTOR_PASSWORD"];
const ACCOUNT_2 = ["E2E_DOCTOR2_EMAIL", "E2E_DOCTOR2_PASSWORD"];
const IDP_MAIL = ["IDP_ISSUER", "MAILPIT_URL"];
const CONGRESS_SIGNUP = [
  "CONGRESS_SIGNUP_EVENT_ID",
  "CONGRESS_SIGNUP_CONSENT_VERSION",
  "CONGRESS_SIGNUP_WINDOW_OPENS_AT",
  "CONGRESS_SIGNUP_WINDOW_CLOSES_AT",
  "CONGRESS_SIGNUP_EVENT_DAYS",
];

/**
 * `releaseCheck: { excluded: "<reason>" }` keeps a tier out of the release check
 * (`e2e-stage.mjs --expect-sha`), which prints «live: <tier> not in the release
 * check — <reason>» instead of running it; a plain slot run still runs it. The
 * reason is mandatory (`releaseCheckExclusion` refuses an entry without one).
 * No leg carries one today: every live leg is in the release check (#3229).
 */
export const LIVE_TIERS = Object.freeze([
  {
    name: "live/admin/event-lifecycle",
    host: "admin",
    app: "apps/admin",
    pkg: "@ds/admin",
    config: "playwright.flows.config.ts",
    rootDir: "e2e",
    include: [
      "e2e/stage-event-lifecycle.spec.ts",
      "e2e/stage-congress-review.spec.ts",
      "e2e/stage-recording-publish.spec.ts",
      "e2e/stage-feed-post-visibility.spec.ts",
      // 052 V-10 (#5026, #5027): what the poll scenarios below do not describe.
      "e2e/stage-room-poll.spec.ts",
      // 024 V-20 (#4517): staff compose and publish an interactive series (S6).
      "e2e/learning-series.spec.ts",
    ],
    seededEnv: { E2E_DOCTOR_CONGRESS_SLUG: GOLDEN_SLUGS.doctorCongress },
    gated: [],
  },
  {
    // 052 V-7…V-10 (#5027): the scenarios of the poll in the broadcast room, run from
    // the feature file on each storefront (D22, A13).
    name: "live/admin/room-polls",
    host: "admin",
    app: "apps/admin",
    pkg: "@ds/admin",
    config: "playwright.room-polls.config.ts",
    rootDir: ".",
    prepare: ["exec", "bddgen", "--config", "playwright.room-polls.config.ts"],
    gated: [],
  },
  {
    name: "live/academy/default",
    host: "academy",
    app: "apps/portal",
    pkg: "@ds/portal",
    config: "playwright.config.ts",
    rootDir: ".",
    // The `bdd` project's specs are generated; the `test:e2e` script runs this first.
    prepare: ["exec", "bddgen"],
    // #3229: the 004/005 journeys and the 004 EARS-8 marker spec read their events
    // under journey-only names (a local stand falls back to its `seed-005-*`
    // fixtures). Never an event-page slug name (`E2E_WEBINAR_SLUG*`): #2996 keeps
    // those on the event-page tier, so they cannot switch on this tier's
    // event-page specs. Each journey registers a FRESH doctor, so a slot's golden
    // events are never consumed.
    seededEnv: {
      E2E_JOURNEY_SLUG_UPCOMING: GOLDEN_SLUGS.academyUpcoming,
      E2E_JOURNEY_SLUG_ONE_TAP: GOLDEN_SLUGS.academyUpcomingOneTap,
      E2E_JOURNEY_SLUG_MARKER: GOLDEN_SLUGS.academyUpcomingMarker,
      E2E_JOURNEY_SLUG_ENDED: GOLDEN_SLUGS.academyEndedRecorded,
      E2E_JOURNEY_SLUG_HIDDEN: GOLDEN_SLUGS.academyHidden,
      // #3829: the reading page's canvas check reads the golden material.
      E2E_MATERIAL_SLUG: GOLDEN_MATERIAL_SLUG,
    },
    gated: [
      {
        file: "e2e/room.spec.ts",
        slotReason:
          "the golden dataset seeds only rutube streams — no YouTube, unavailable-provider, VK or CDNvideo room exists on a slot",
        requires: [
          URL_ACADEMY,
          ...ACCOUNT,
          "E2E_ROOM_SLUG_YOUTUBE",
          "E2E_ROOM_SLUG_RUTUBE",
          "E2E_ROOM_SLUG_UNAVAILABLE",
          "E2E_ROOM_SLUG_LIVE",
          "E2E_ROOM_HEARTBEAT_SECONDS",
        ],
      },
      {
        // #3229: the 006 provider-enum journeys, split out of room-journey.feature
        // so the rest of that journey runs on a slot. `bddgen` writes the spec.
        file: ".features-gen/e2e/features/room-provider-journey.feature.spec.js",
        slotReason:
          "the golden dataset seeds only rutube streams — no YouTube, unavailable-provider, VK or CDNvideo room exists on a slot",
        requires: [
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_ROOM_SLUG_YOUTUBE",
          "E2E_ROOM_SLUG_RUTUBE",
          "E2E_ROOM_SLUG_UNAVAILABLE",
        ],
      },
      {
        // #3229: the 006 EARS-4 heartbeat-cadence journeys, split out the same way.
        file: ".features-gen/e2e/features/room-heartbeat-journey.feature.spec.js",
        slotReason:
          "a slot api runs the production heartbeat cadence (60 s); the spec needs ROOM_HEARTBEAT_INTERVAL_SECONDS ≤ 10",
        requires: [
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_ROOM_SLUG_LIVE",
          "E2E_ROOM_HEARTBEAT_SECONDS",
        ],
      },
      {
        file: "e2e/room-access-branches.spec.ts",
        requires: [
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_ROOM_SLUG_LIVE",
          "E2E_WEBINAR_SLUG_NOT_LIVE",
        ],
      },
      {
        file: "e2e/room-chat.spec.ts",
        requires: [URL_ACADEMY, ...ACCOUNT, ...ACCOUNT_2, "E2E_ROOM_CHAT_SLUG"],
      },
      {
        file: "e2e/room-close.spec.ts",
        requires: [
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_ROOM_SLUG_LIVE",
          "E2E_ROOM_SLUG_ENDED",
        ],
      },
      {
        file: "e2e/room-display-name.spec.ts",
        requires: [URL_ACADEMY, ...IDP_MAIL, "E2E_ROOM_SLUG_LIVE"],
      },
      {
        file: "e2e/room-player-false-positive.spec.ts",
        slotReason:
          "the golden dataset seeds only rutube streams — no YouTube, unavailable-provider, VK or CDNvideo room exists on a slot",
        requires: [
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_ROOM_SLUG_VK",
          "E2E_ROOM_SLUG_CDNVIDEO",
        ],
      },
      {
        file: "e2e/room-presence-count.spec.ts",
        slotReason:
          "a slot api runs the production heartbeat cadence (60 s); the spec needs ROOM_HEARTBEAT_INTERVAL_SECONDS ≤ 10",
        requires: [
          URL_ACADEMY,
          ...ACCOUNT,
          ...ACCOUNT_2,
          "E2E_ROOM_CHAT_SLUG",
          "E2E_ROOM_HEARTBEAT_SECONDS",
        ],
      },
      {
        // #2911: 006 EARS-19 — a doctor and a staff session in one live room
        // whose presence-count setting is off.
        file: "e2e/room-presence-visibility.spec.ts",
        requires: [
          URL_ACADEMY,
          ...ACCOUNT,
          "E2E_STAFF_EMAIL",
          "E2E_STAFF_PASSWORD",
          "E2E_ROOM_HIDDEN_SLUG",
        ],
      },
      {
        // #3829: the signed-in /account against its account-profile canvas.
        file: "e2e/account-canvas-structure-live.spec.ts",
        requires: [URL_ACADEMY, ...ACCOUNT],
      },
      {
        // #3892: the live room against its room canvas, in the golden Academy
        // live room the golden doctor is registered for.
        file: "e2e/room-canvas-structure-live.spec.ts",
        requires: [URL_ACADEMY, ...ACCOUNT, "E2E_ROOM_SLUG_LIVE"],
      },
    ],
  },
  {
    name: "live/doctor/register-live",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.register-live.config.ts",
    rootDir: "e2e",
    gated: [
      {
        file: "e2e/register-existing.spec.ts",
        requires: [URL_DOCTOR, "MAILPIT_URL"],
      },
      {
        file: "e2e/signed-in-landing-live.spec.ts",
        slotReason:
          "permanently out of the release check: the spec narrows an account's project grant through the IdP management API, whose service token is kept out of a public repo's Actions env, and a box verb holding that token box-side cannot serve it either — the Actions release check reaches the box over https only, with no ssh",
        requires: [
          URL_DOCTOR,
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
          "IDP_PROJECT_ID",
          "E2E_LANDING_EVENT_SLUG",
        ],
      },
      {
        // #3151: the shared `@ds/e2e/account-auth-paths` body. Its reset request
        // is captcha-gated, so a slot needs the bot-protection test token.
        file: "e2e/account-auth-paths-live.spec.ts",
        requires: [URL_DOCTOR, "MAILPIT_URL", "E2E_CAPTCHA_TEST_TOKEN"],
      },
    ],
  },
  {
    name: "live/academy/account-live",
    host: "academy",
    app: "apps/portal",
    pkg: "@ds/portal",
    config: "playwright.account-live.config.ts",
    rootDir: "e2e",
    gated: [
      {
        // #3151: the same shared body the doctor register-live tier runs.
        file: "e2e/account-auth-paths-live.spec.ts",
        requires: [URL_ACADEMY, "MAILPIT_URL", "E2E_CAPTCHA_TEST_TOKEN"],
      },
    ],
  },
  {
    // 024 (#4011): the doctor's course path and step screens, with the Academy
    // not-found leg of EARS-27 — hence the portal URL on a doctor tier.
    name: "live/doctor/learning",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.learning-live.config.ts",
    rootDir: "e2e",
    // 024 V-19 (#4517): the interactive-series journey authors its course as
    // the stage agent admin on the slot's admin host, so this doctor leg gets
    // the admin origin and the staff credentials the admin legs get.
    staffAdmin: true,
    // #4059: the journey reads the golden course. It registers a FRESH doctor,
    // so the course's progress on a slot is never shared between runs.
    seededEnv: {
      E2E_LEARNING_COURSE_SLUG: GOLDEN_LEARNING_COURSE_SLUG,
      E2E_LEARNING_SCHOOL_SLUG: GOLDEN_LEARNING_SCHOOL_SLUG,
      // #4013: the partner-mark journey registers a FRESH doctor too.
      E2E_LEARNING_PARTNER_COURSE_SLUG: GOLDEN_LEARNING_PARTNER_COURSE_SLUG,
      // #4013: the cards and case journey registers a FRESH doctor too.
      E2E_LEARNING_CONTENT_COURSE_SLUG: GOLDEN_LEARNING_CONTENT_COURSE_SLUG,
      // #4839: the events of a lesson, in the same 12-module course; a FRESH doctor too.
      E2E_LEARNING_EVENTS_COURSE_SLUG: GOLDEN_LEARNING_PARTNER_COURSE_SLUG,
      // #4017: the school-volume journey also registers a FRESH doctor.
      E2E_LEARNING_VOLUME_SCHOOL_SLUGS:
        GOLDEN_LEARNING_VOLUME_SCHOOL_SLUGS.join(","),
      // #4019: the school-interest journey registers FRESH doctors too.
      E2E_LEARNING_SOON_SCHOOL_SLUG: GOLDEN_LEARNING_SOON_SCHOOL_SLUG,
    },
    gated: [
      {
        file: "e2e/learning-path-live.spec.ts",
        requires: [
          URL_DOCTOR,
          URL_ACADEMY,
          ...IDP_MAIL,
          "E2E_LEARNING_COURSE_SLUG",
          "E2E_LEARNING_SCHOOL_SLUG",
        ],
      },
      {
        // 024 EARS-16/23/28 (#4013): a fresh doctor's feedback on a partner's
        // material, then the stage agent admin reads it on the admin host (D17).
        file: "e2e/learning-partner-feedback-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "E2E_LEARNING_PARTNER_COURSE_SLUG",
          "E2E_STAGE_ADMIN_EMAIL",
          "DS_STAGE_AGENT_ADMIN_PASSWORD",
          "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        ],
      },
      {
        // 024 EARS-2/10/16 (#4013): the card and case steps.
        file: "e2e/learning-content-steps-live.spec.ts",
        requires: [URL_DOCTOR, ...IDP_MAIL, "E2E_LEARNING_CONTENT_COURSE_SLUG"],
      },
      {
        // 024 V-32 (#4839): an event opened from the path and from a step (D19).
        file: "e2e/learning-lesson-events-live.spec.ts",
        requires: [URL_DOCTOR, ...IDP_MAIL, "E2E_LEARNING_EVENTS_COURSE_SLUG"],
      },
      {
        file: "e2e/learning-path-volume-live.spec.ts",
        slotReason:
          "its signed-in journey needs a course of many modules whose first lesson has three steps, and the golden dataset has none; recorded in DEBT.md",
        requires: [URL_DOCTOR, ...IDP_MAIL, "E2E_LEARNING_MULTI_COURSE_SLUG"],
      },
      {
        // 024 V-19 (#4517): the interactive series, authored by the stage agent
        // admin on the admin host and played by a fresh doctor (D15).
        file: "e2e/learning-series-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "E2E_STAGE_ADMIN_EMAIL",
          "DS_STAGE_AGENT_ADMIN_PASSWORD",
          "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        ],
      },
      {
        // 024 V-27 (#4582): the stage agent admin uploads a lesson video, the
        // handoff reaches Kinescope `done`, a fresh doctor plays it under strict
        // DRM and a foreign token is refused (D16). The stage Kinescope project's
        // DRM callback is the `main` slot's API only (024-design §10.5), so the
        // spec itself skips on any slot whose `E2E_API_URL` is not `api-main.`.
        file: "e2e/learning-video-kinescope-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          "E2E_API_URL",
          ...IDP_MAIL,
          "E2E_STAGE_ADMIN_EMAIL",
          "DS_STAGE_AGENT_ADMIN_PASSWORD",
          "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        ],
      },
      {
        // 023 EARS-5 (#4017): the school screen at the golden volume schools 22 / 62 / 200.
        file: "e2e/school-volume-live.spec.ts",
        requires: [URL_DOCTOR, ...IDP_MAIL, "E2E_LEARNING_VOLUME_SCHOOL_SLUGS"],
      },
      {
        // 023 EARS-6/7 (#4019): the «скоро» school's interest capture (D14).
        file: "e2e/school-interest-live.spec.ts",
        requires: [URL_DOCTOR, ...IDP_MAIL, "E2E_LEARNING_SOON_SCHOOL_SLUG"],
      },
      {
        // 023 EARS-18…20 (#4021): a fresh graduate's review, published and
        // refused by the stage agent admin on the admin host (D24).
        file: "e2e/school-reviews-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "E2E_LEARNING_VOLUME_SCHOOL_SLUGS",
          "E2E_STAGE_ADMIN_EMAIL",
          "DS_STAGE_AGENT_ADMIN_PASSWORD",
          "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        ],
      },
      {
        // 023 EARS-15…17 (#4022): a fresh graduate asks for a mentor and the
        // stage agent admin reads the request in the school editor (D25).
        file: "e2e/school-mentoring-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "E2E_LEARNING_VOLUME_SCHOOL_SLUGS",
          "E2E_STAGE_ADMIN_EMAIL",
          "DS_STAGE_AGENT_ADMIN_PASSWORD",
          "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        ],
      },
      {
        // 024 EARS-34 (#4272): the exit test in the six question formats,
        // authored by staff on the admin host and answered on the doctor host.
        file: "e2e/learning-question-formats-live.spec.ts",
        slotReason:
          "the spec grants staff through the IdP management API, whose service token is kept out of a public repo's Actions env",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
      {
        // 024 EARS-8/15/18 (#4014): the lesson's entry test, authored by staff
        // on the admin host and taken on the doctor host.
        file: "e2e/learning-entry-test-live.spec.ts",
        slotReason:
          "the spec grants staff through the IdP management API, whose service token is kept out of a public repo's Actions env",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
      {
        // 024 EARS-20 (#4014): a lesson's test-out, authored by a rules editor
        // on the admin host, failed and passed on the doctor host.
        file: "e2e/learning-test-out-live.spec.ts",
        slotReason:
          "the spec grants `learning_rules_editor` through the IdP management API, whose service token is kept out of a public repo's Actions env",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
      {
        // 024 EARS-24 (#4012): the rule-change reason, authored by a rules
        // editor on the admin host and read on the doctor host.
        file: "e2e/learning-rule-change-live.spec.ts",
        slotReason:
          "the spec grants `learning_rules_editor` through the IdP management API, whose service token is kept out of a public repo's Actions env",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
      {
        // 024 V-36 (#4880): a course that waits for its required events, authored
        // by a rules editor on the admin host and read on the doctor host.
        file: "e2e/learning-required-events-live.spec.ts",
        slotReason:
          "the spec grants `learning_rules_editor` through the IdP management API, whose service token is kept out of a public repo's Actions env",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
    ],
  },
  {
    name: "live/doctor/congress",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.congress.config.ts",
    rootDir: "e2e",
    seededEnv: { E2E_DOCTOR_CONGRESS_SLUG: GOLDEN_SLUGS.doctorCongress },
    gated: [
      {
        file: "e2e/congress-submission-stage.spec.ts",
        requires: [URL_DOCTOR, "MAILPIT_URL", "E2E_DOCTOR_CONGRESS_SLUG"],
      },
      {
        file: "e2e/congress-submissions.spec.ts",
        slotReason:
          "the spec writes its congress fixture rows straight into the database, which on a slot is reachable only inside the box's docker network",
        requires: [URL_DOCTOR, ...IDP_MAIL, "DATABASE_URL"],
      },
      {
        file: "e2e/a11y/congress-axe.e2e.spec.ts",
        slotReason:
          "the spec writes its congress fixture rows straight into the database, which on a slot is reachable only inside the box's docker network",
        requires: [URL_DOCTOR, ...IDP_MAIL, "DATABASE_URL"],
      },
      {
        // Its congress sign-up checks the api's `CONGRESS_SIGNUP_*` block first
        // (`congressSignUpEnvProblem`).
        file: "e2e/login-handoff-live.spec.ts",
        slotReason:
          "its congress sign-up needs the api's CONGRESS_SIGNUP_* block, which lives only in the box's stage env — the release check in Actions reads no box env, and congress intake is closed",
        requires: [URL_DOCTOR, ...IDP_MAIL, ...CONGRESS_SIGNUP],
      },
    ],
  },
  {
    name: "live/doctor/event-page",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.event-page.config.ts",
    rootDir: "e2e",
    // The specs `test.skip` with a reason when their stand inputs are absent.
    gated: [
      {
        // 020 EARS-30 (#4436): an admin cancels events through the real
        // command; the doctor host renders the cancelled page.
        file: "e2e/event-page-states.spec.ts",
        slotReason:
          "the spec bootstraps a platform admin through the IdP management API, whose service token is kept out of a public repo's Actions env, and a storefront event-page leg is given no admin origin",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
        ],
      },
    ],
    // #2996: a `published` online doctors-audience event with speakers.
    // #3889: an ended online doctors-audience event with a published montage.
    seededEnv: {
      E2E_WEBINAR_SLUG: GOLDEN_SLUGS.doctorUpcoming,
      E2E_WEBINAR_SLUG_ENDED: GOLDEN_SLUGS.doctorEndedRecorded,
      E2E_DOCTOR_RECORDING_BOTH_CUTS_SLUG: GOLDEN_SLUGS.doctorEndedBothCuts,
    },
  },
  {
    // #2996: seed the Academy event-page specs without setting
    // `E2E_WEBINAR_SLUG` for the default tier.
    name: "live/academy/event-page",
    host: "academy",
    app: "apps/portal",
    pkg: "@ds/portal",
    config: "playwright.event-page.config.ts",
    rootDir: "e2e",
    gated: [
      {
        // 020 EARS-30 (#4436): an admin cancels events through the real
        // command; the Academy host renders the cancelled page.
        file: "e2e/event-page.spec.ts",
        slotReason:
          "the spec bootstraps a platform admin through the IdP management API, whose service token is kept out of a public repo's Actions env, and a storefront event-page leg is given no admin origin",
        requires: [
          URL_ACADEMY,
          "E2E_ADMIN_URL",
          "IDP_ISSUER",
          "IDP_SERVICE_TOKEN",
        ],
      },
    ],
    seededEnv: {
      E2E_WEBINAR_SLUG: GOLDEN_SLUGS.academyUpcoming,
      E2E_WEBINAR_SLUG_ENDED: GOLDEN_SLUGS.academyEndedRecorded,
      E2E_WEBINAR_SLUG_HIDDEN: GOLDEN_SLUGS.academyHidden,
      E2E_WEBINAR_SLUG_ARCHIVE: GOLDEN_SLUGS.academyArchivedRecorded,
      E2E_ENDED_WEBINAR_SLUG: GOLDEN_SLUGS.academyEndedRecorded,
      E2E_PREPARING_WEBINAR_SLUG: GOLDEN_SLUGS.academyPreparingDated,
      E2E_HYBRID_SLUG: GOLDEN_SLUGS.academyHybrid,
      E2E_HYBRID_SOLDOUT_SLUG: GOLDEN_SLUGS.academyHybridSoldOut,
      E2E_OFFLINE_SOLDOUT_SLUG: GOLDEN_SLUGS.academyOfflineSoldOut,
      E2E_SWEEP_SLUGS: [
        GOLDEN_SLUGS.academyUpcoming,
        GOLDEN_SLUGS.academyEndedRecorded,
        GOLDEN_SLUGS.academyOffline,
        GOLDEN_SLUGS.academyOfflineSoldOut,
        GOLDEN_SLUGS.academyHybrid,
        GOLDEN_SLUGS.academyHybridSoldOut,
      ].join(","),
    },
  },
  {
    name: "live/doctor/event-register",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.event-register.config.ts",
    rootDir: "e2e",
    seededEnv: { E2E_DOCTOR_ONE_TAP_LIVE_SLUG: GOLDEN_SLUGS.doctorUpcoming },
    gated: [
      {
        file: "e2e/event-register-one-tap-live.spec.ts",
        requires: [URL_DOCTOR, "MAILPIT_URL", "E2E_DOCTOR_ONE_TAP_LIVE_SLUG"],
      },
      {
        file: "e2e/event-register-one-tap.spec.ts",
        slotReason:
          "registration is append-only (005 has no cancel), so each run consumes two эфиры the account is not registered for; a slot's golden doctor is registered after the first run",
        requires: [
          URL_DOCTOR,
          ...ACCOUNT,
          "E2E_EVENT_SLUG_ONE_TAP",
          "E2E_EVENT_SLUG_RETURN",
          ...IDP_MAIL,
        ],
      },
      { file: "e2e/my-events.spec.ts", requires: [URL_DOCTOR, ...ACCOUNT] },
      {
        // 020 EARS-31 (#4437): an admin cancels an event a fresh doctor holds
        // a registration on; «Мои события» keeps it, marked.
        file: "e2e/my-events-cancelled-live.spec.ts",
        slotReason:
          "the spec bootstraps a platform admin through the IdP management API, whose service token is kept out of a public repo's Actions env, a doctor-host leg is given no admin origin, and the draft-cancelled contrast writes one registration on the branch DATABASE_URL",
        requires: [
          URL_DOCTOR,
          "E2E_ADMIN_URL",
          ...IDP_MAIL,
          "IDP_SERVICE_TOKEN",
          "DATABASE_URL",
        ],
      },
      {
        file: "e2e/a11y/account-axe.e2e.spec.ts",
        requires: [URL_DOCTOR, ...ACCOUNT],
      },
      {
        file: "e2e/account-mobile.spec.ts",
        requires: [URL_DOCTOR, ...ACCOUNT],
      },
    ],
  },
  {
    name: "live/doctor/events-live",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.events-live.config.ts",
    rootDir: "e2e",
    // The config throws at load without these (its `required` list).
    configRequires: [
      URL_DOCTOR,
      "E2E_EVENTS_LOADED_PATH",
      "E2E_EVENTS_EMPTY_PATH",
      "E2E_EVENTS_EXPECT_LIVE",
    ],
    gated: [],
  },
  {
    name: "live/doctor/feed-live",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.feed-live.config.ts",
    rootDir: "e2e",
    // 018 EARS-8 (#1503): golden specialties read over the golden managed
    // directions and adjacency — one reaching two adjacent specialties of
    // distinct weights (so the order never rests on name collation), one whose
    // own directions lead nowhere. Their own names, so they switch on no other
    // spec. `apps/api/test/scripts/stage-feed-adjacent-env.spec.ts` builds the
    // golden dataset and fails when these stop being what the feed answers.
    seededEnv: {
      E2E_FEED_ADJACENT_CODE: "pulmonologiya",
      E2E_FEED_ADJACENT_EXPECT: JSON.stringify([
        ["infekcionnye-bolezni", "Инфекционные болезни"],
        ["allergologiya-i-immunologiya", "Аллергология и иммунология"],
      ]),
      E2E_FEED_ADJACENT_EMPTY_CODE: "oftalmologiya",
    },
    // The config throws at load without these (its `required` list).
    configRequires: [
      URL_DOCTOR,
      "E2E_FEED_ADJACENT_CODE",
      "E2E_FEED_ADJACENT_EXPECT",
      "E2E_FEED_ADJACENT_EMPTY_CODE",
    ],
    gated: [
      {
        file: "e2e/specialty-feed-pick-live.spec.ts",
        requires: [
          URL_DOCTOR,
          "E2E_FEED_ADJACENT_CODE",
          "E2E_FEED_ADJACENT_EXPECT",
          "MAILPIT_URL",
        ],
      },
    ],
  },
  {
    name: "live/doctor/room",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.room.config.ts",
    rootDir: "e2e",
    seededEnv: {
      E2E_ROOM_CANVAS_SLUG: "golden-event-live",
      E2E_DOCTOR_ROOM_CHAT_SLUG: "golden-event-live",
    },
    // The room a11y twin is the `axe/doctor` leg's (gated on #1692), never run twice.
    exclude: ["e2e/a11y/room-axe.e2e.spec.ts"],
    gated: [
      {
        file: "e2e/room.spec.ts",
        slotReason:
          "the golden dataset seeds only rutube streams — no YouTube, unavailable-provider, VK or CDNvideo room exists on a slot; a slot api runs the production heartbeat cadence (60 s); the spec needs ROOM_HEARTBEAT_INTERVAL_SECONDS ≤ 10",
        requires: [
          URL_DOCTOR,
          ...ACCOUNT,
          "E2E_ROOM_SLUG_YOUTUBE",
          "E2E_ROOM_SLUG_RUTUBE",
          "E2E_ROOM_SLUG_UNAVAILABLE",
          "E2E_ROOM_SLUG_NOT_LIVE",
          "E2E_ROOM_HEARTBEAT_SECONDS",
          ...IDP_MAIL,
        ],
      },
      {
        file: "e2e/room-canvas-structure-live.spec.ts",
        requires: [URL_DOCTOR, ...ACCOUNT, "E2E_ROOM_CANVAS_SLUG"],
      },
      {
        file: "e2e/room-player-chat-live.spec.ts",
        requires: [
          URL_DOCTOR,
          ...ACCOUNT,
          ...ACCOUNT_2,
          "E2E_DOCTOR_ROOM_CHAT_SLUG",
        ],
      },
    ],
  },
  {
    name: "live/doctor/shell",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.shell.config.ts",
    rootDir: "e2e",
    gated: [
      { file: "e2e/shell-live.spec.ts", requires: [URL_DOCTOR, ...ACCOUNT] },
      {
        file: "e2e/account-canvas-structure-live.spec.ts",
        requires: [URL_DOCTOR, ...ACCOUNT],
      },
      {
        file: "e2e/account-profile-edit-live.spec.ts",
        requires: [URL_DOCTOR, "MAILPIT_URL", "E2E_SMS_SINK_URL"],
      },
    ],
  },
]);

/**
 * Live configs a leg OTHER than a `live/*` one already runs: the two storefront
 * a11y suites are the `axe/*` legs, gated on #1692 (`axeDecision`).
 */
export const AXE_LEG_CONFIGS = Object.freeze({
  "apps/portal/playwright.axe.config.ts": "axe/academy",
});

/** Hermetic configs (own `webServer`): CI's, never a slot leg. */
export const HERMETIC_CONFIGS = Object.freeze([
  "apps/portal/playwright.ci.config.ts",
  "apps/doctor/playwright.ci.config.ts",
  "apps/doctor/playwright.consumption.config.ts",
  "apps/doctor/playwright.events.config.ts",
  "apps/doctor/playwright.return-context.config.ts",
]);

/**
 * The golden event slugs a live spec targets on a slot (#3191). Every slot is
 * cloned from `ds_golden`, so these exist on each one; `e2e-stage.test.mjs` holds
 * them against `packages/db/src/seed/golden/ids.ts` so a renamed seed fails
 * `pnpm test:tools` instead of a slot run.
 */
export const GOLDEN_EVENT_SLUGS = Object.freeze({
  /** Published, upcoming, `experts` audience — the Academy's not-live эфир. */
  upcoming: GOLDEN_SLUGS.academyUpcoming,
  /** Live, `doctors` audience — the doctor storefront's only live эфир. */
  live: "golden-event-live",
  /** Live, `experts` audience — the Academy's room. */
  academyLive: "golden-event-live-academy",
  /** Ended, with a published recording. */
  pastWithRecording: GOLDEN_SLUGS.academyEndedRecorded,
});

/**
 * The live-leg env a slot derives from the golden dataset, per storefront host;
 * a tier's own `seededEnv` (#2996) wins over it for that tier's leg.
 * Only values a spec can READ without consuming them: a spec that would consume
 * a seeded state (one-tap registration) or needs a seed the golden dataset does
 * not hold is declared with `slotReason` in its gated entry instead.
 */
export const GOLDEN_LIVE_ENV = Object.freeze({
  academy: Object.freeze({
    E2E_WEBINAR_SLUG_NOT_LIVE: GOLDEN_EVENT_SLUGS.upcoming,
    E2E_WEBINAR_SLUG_LIVE: GOLDEN_EVENT_SLUGS.academyLive,
    E2E_ROOM_SLUG_LIVE: GOLDEN_EVENT_SLUGS.academyLive,
    E2E_ROOM_CHAT_SLUG: GOLDEN_EVENT_SLUGS.academyLive,
    E2E_ROOM_SLUG_ENDED: GOLDEN_EVENT_SLUGS.pastWithRecording,
  }),
  doctor: Object.freeze({
    E2E_WEBINAR_SLUG: GOLDEN_EVENT_SLUGS.live,
    E2E_LANDING_EVENT_SLUG: GOLDEN_EVENT_SLUGS.live,
    E2E_EVENTS_LOADED_PATH: "/events",
    // A window years past the golden horizon: the feed answers with no card.
    E2E_EVENTS_EMPTY_PATH: "/events?from=2035-01-01&to=2035-01-15",
    // `golden-event-live` is the doctor storefront's live эфир on every slot.
    E2E_EVENTS_EXPECT_LIVE: "present",
  }),
});
