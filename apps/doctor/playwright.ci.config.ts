import { defineConfig, devices } from "@playwright/test";

/**
 * Doctor-storefront CI Playwright config — the BACKEND-FREE tier, the sibling of
 * `apps/portal/playwright.ci.config.ts` (which CI runs as `playwright-axe-portal`).
 *
 * It owns a `webServer` that boots the already-BUILT app with `next start`, so
 * the CI job must run the build first. No api / Postgres / Zitadel / Mailpit and
 * no special build env: the `/v1/*` BFF is reached through a rewrite at REQUEST
 * time, and every server-side api read on these routes is written to DEGRADE
 * rather than throw when there is nothing to read from.
 *
 * Unlike the portal's, the readiness probe IS `/`. The root now does server-side
 * reads (`@ds/auth-flow/server` for the header, `lib/specialty-choice.ts` for the
 * remembered specialty, #1482), but both resolve «unknown» on an unreachable api
 * instead of failing the render, so the route still answers 200 with no backend
 * and the storefront falls back to its client-side read. A future route that
 * CANNOT degrade that way is what would change the probe — not this one.
 *
 * Run locally (after `pnpm --filter @ds/doctor build`):
 *   pnpm --filter @ds/doctor test:e2e:ci
 */
const PORT = Number(process.env.DOCTOR_CI_PORT ?? 3211);
const BASE = `http://127.0.0.1:${PORT}`;

// #3172 — the sign-in entries (`/login`, `/register`, `/reset`, `/verify`)
// answer a 303 built by the API's internal transaction endpoint; the tier
// boots the shared double of that endpoint
// (`packages/e2e/doubles/storefront-internal-api.mjs`), whose authorize URL
// points back at itself so a followed entry lands on a real answer.
const DOUBLE_PORT = Number(process.env.STOREFRONT_DOUBLE_PORT ?? 3217);
const DOUBLE = `http://127.0.0.1:${DOUBLE_PORT}`;
const DOUBLE_TOKEN = "storefront-double-token";

export default defineConfig({
  testDir: "./e2e",
  // Every backend-REQUIRING spec lives in its own tier: the specialty
  // consumption flow, the 021 EARS-2 return context and the 019 events specs
  // (EARS-3 day groups, EARS-8 URL state, EARS-4 month calendar, EARS-12 the
  // guest read path and its return) each boot the
  // app against their own upstream double (this tier boots no api at all).
  // `register-direct.spec.ts` (021 EARS-3, #1539) and `login-return-context.spec.ts`
  // (021 #1945 — the sign-in landing resolves `?returnTo=` server-side) need the same api double as
  // the return-context tier (a remembered specialty, a gate arrival), so it
  // rides `playwright.return-context.config.ts` and is not collected here.
  // Every `events-*.spec.ts` asserts `[data-events-feed]`, which only exists
  // when something answers `GET /v1/storefront/doctor/events`, so they all
  // belong to `playwright.events.config.ts` and none can be collected here.
  // The ignore is a GLOB, not a file list: a new `events-*` spec that a list
  // forgot would be collected here and fail against an upstream that is absent
  // by contract (#1521), which is exactly the failure this tier must not own.
  // The 006 room tier (#1912) is dev-stand-gated in a stronger sense still: it
  // needs a real api + Postgres + a provisioned doctor session, so it rides
  // `playwright.room.config.ts` and is never collected by a backend-free run.
  testIgnore: [
    // #2478: the not-found page needs the session read for its signed-in half;
    // it runs on the events tier, whose upstream double answers it.
    "not-found.spec.ts",
    // #1652: a failed read of the events tier's upstream double.
    "server-error.spec.ts",
    "specialty-consumption.spec.ts",
    "register-return-context.spec.ts",
    // 021 EARS-10 (#1546): the post-confirmation landing is a decision of the
    // upstream, so this spec rides the return-context tier beside its double.
    "register-return.spec.ts",
    // 020 EARS-5 (#1768): the event page the hand-off starts on is read from
    // the upstream on the SERVER, so this spec rides the return-context tier.
    "register-return-handoff.spec.ts",
    // 021 EARS-16 (#1552): the parity matrix drives the gate arrival and the
    // upstream's register/confirm answers, so it rides the return-context tier.
    "register-mobile.spec.ts",
    // 020 EARS-20 (#1777): the parity matrix drives the upstream's lifecycle,
    // participation and registration answers, so it rides the return-context
    // tier and must never be collected by a backend-free run (#1521).
    "event-page-parity.spec.ts",
    "register-direct.spec.ts",
    "login-return-context.spec.ts",
    "events-*.spec.ts",
    // 017 EARS-9 (#1485): the home nearest-events block reads the events
    // stand-in's feed, so it rides the events tier beside its double.
    "home-events.spec.ts",
    // 018 EARS-1/EARS-4 (#1496/#1499): the specialty feed reads its envelope
    // and nearest events from the events stand-in, so both specs ride the
    // events tier beside its double (`playwright.events.config.ts`).
    "feed-layout.spec.ts",
    "feed-events.spec.ts",
    // #3674: the ways into the feed (home choice, «Моя лента») land on the
    // feed envelope the events stand-in serves, so they ride the same tier.
    "feed-entry.spec.ts",
    // #3728: the feed canvas-structure check reads the events block the
    // events stand-in serves, so it rides the same tier.
    "feed-canvas-structure.spec.ts",
    // 018 EARS-7 (#1502): the value block arrives in the feed envelope the
    // events stand-in serves, so its spec rides the same tier.
    "feed-value-block.spec.ts",
    // 018 EARS-8 (#1503): the adjacent-areas block reads its own block read
    // from the events stand-in, so its spec rides the same tier.
    "feed-adjacent.spec.ts",
    // 018 EARS-5 (#1500): the schools block reads its own block read from
    // the events stand-in, so its spec rides the same tier.
    "feed-schools.spec.ts",
    // 018 EARS-6 (#1501): the lessons block reads its own block read from
    // the events stand-in, so its spec rides the same tier.
    "feed-lessons.spec.ts",
    // 024 EARS-14 (#4016): the failed read of the course path is made to fail by
    // the events stand-in, so its spec rides the same tier.
    "learning-path-states.spec.ts",
    "specialty-feed-pick-live.spec.ts",
    // #3757: the home canvas-structure check reads the events block and the
    // specialty book the events stand-in serves; the documents check rides
    // the same tier as the other page canvas-structure checks.
    "home-canvas-structure.spec.ts",
    "documents-canvas-structure.spec.ts",
    // #1955: the signed-in redirect and the login return-context copy are both
    // server reads against an api — they ride the return-context tier.
    "login-arrival.spec.ts",
    "room.spec.ts",
    "a11y/room-axe.e2e.spec.ts",
    // 052 V-11 (#5026): the poll in the room needs the three server reads of the
    // room page, which the events stand-in answers.
    "room-poll.spec.ts",
    // 006 EARS-23 (#5233): the same reads for a room on Kinescope.
    "room-kinescope.spec.ts",
    // 005 EARS-1/2/3/4 (#2005): one-tap registration drives the REAL
    // `POST /v1/events/:slug/registration` against a provisioned doctor account,
    // so it is dev-stand-gated in the same strong sense as the room tier and
    // rides `playwright.event-register.config.ts`.
    "event-register-one-tap.spec.ts",
    // 014 EARS-9 (#1972): «Мои события» reads the doctor's own registrations
    // over a REAL signed-in session, so it rides the same live config.
    "my-events.spec.ts",
    // #2073: the signed-in `/account` axe scan and 390 px check ride that same
    // live config.
    "a11y/account-axe.e2e.spec.ts",
    "account-mobile.spec.ts",
    // #2180: the signed-in auth cluster is a SERVER read of the session cookie
    // and the header search must narrow a REAL feed, so both ride the live
    // `playwright.shell.config.ts`. The guest half of the shared chrome stays
    // here, in `shell.spec.ts`.
    "shell-live.spec.ts",
    // #3758: the signed-in `/account` canvas-structure check — same live tier.
    "account-canvas-structure-live.spec.ts",
    "account-profile-edit-live.spec.ts",
    // #3889: the event-page canvas-structure check reads golden slugs on the
    // live event-page tier (`playwright.event-page.config.ts`).
    "event-page-canvas-structure-live.spec.ts",
    // 020 EARS-30 (#4436): the cancelled page provisions its events through
    // the real admin and api, so it rides the live event-page tier.
    "event-page-states.spec.ts",
    // 031 (#3614): the expert page needs its reads: the events stand-in makes
    // them fail one at a time, and the live event-page tier reads golden rows.
    "expert-page.spec.ts",
    "expert-page-live.spec.ts",
    // #2027 wave 1 (rows 73 + 77): the duplicate-registration notice is a REAL
    // email through Mailpit, so the spec rides the live
    // `playwright.register-live.config.ts`.
    "register-existing.spec.ts",
    // 046 V-15 / V-18 (#2433): «Мои заявки на Конгресс» is a signed-in server
    // route whose every state is an api decision over real rows (intake window,
    // registration, status machine) and whose guest leg signs in by a REAL
    // emailed code, so the section spec and its axe scan ride the live
    // `playwright.congress.config.ts`.
    "congress-submissions.spec.ts",
    "congress-submission-stage.spec.ts",
    "a11y/congress-axe.e2e.spec.ts",
    // 003 EARS-44 (#2626): the hand-off reference is minted only by a REAL
    // Congress sign-up and the code arrives through Mailpit, so the live
    // journey rides `playwright.congress.config.ts`.
    "login-handoff-live.spec.ts",
    // #3151: the /account expired-session bounce and password hand-off need a
    // REAL session store and a mailed reset code, so the spec rides the live
    // `playwright.register-live.config.ts`.
    "account-auth-paths-live.spec.ts",
  ],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node ../../packages/e2e/doubles/storefront-internal-api.mjs",
      url: `${DOUBLE}/health`,
      env: {
        STOREFRONT_DOUBLE_PORT: String(DOUBLE_PORT),
        STOREFRONT_DOUBLE_TOKEN: DOUBLE_TOKEN,
        STOREFRONT_DOUBLE_AUTHORIZE: `${DOUBLE}/oauth/v2/authorize`,
      },
      timeout: 30_000,
      reuseExistingServer: false,
    },
    {
      // Bound like the image (Dockerfile HOSTNAME=0.0.0.0): on a 127.0.0.1 bind
      // Next hands the proxy a `localhost` URL, so a gate rewrite reads as
      // external and loses its status (003 EARS-72 refusal page, #3379).
      command: `pnpm --filter @ds/doctor exec next start -H 0.0.0.0 -p ${PORT} --keepAliveTimeout 125000`,
      url: BASE,
      env: {
        INTERNAL_API_URL: DOUBLE,
        INTERNAL_API_TOKEN: DOUBLE_TOKEN,
        // 029 V-8 (#4244): the SERVER-side api reads (`serverApiBase()`) go to
        // the same double, which answers them `404` — the same «unknown» every
        // such read already degrades to on an unreachable api — and records
        // each one (`GET /__requests`), so a spec can prove what a route did
        // NOT read upstream. Browser `/v1/*` rewrites are fixed at build time
        // and are untouched by this.
        API_PROXY_TARGET: DOUBLE,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
