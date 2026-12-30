import { defineConfig, devices } from "@playwright/test";

/**
 * Portal CI Playwright config — the BACKEND-FREE tier (#400, resurrecting the
 * #274 tier that the #351 showcase retarget retired).
 *
 * This is the OTHER half of the repo's two-tier portal-E2E pattern. The sibling
 * `playwright.config.ts` is the operator-driven, dev-stand-gated LIVE tier (real
 * api + Zitadel + Mailpit, NOT in CI, no `webServer` — the operator owns the
 * topology). THIS config is the one CI runs (`playwright-axe-portal` job): it
 * owns a `webServer` that boots the already-built portal with `next start`.
 * `testMatch` pins it to the backend-free auth-page axe scan, the Academy home
 * (029: readability / axe, the 048 rail layout and the shell slots) and the
 * storefront entries. The home spec answers its feed, session and profile reads
 * in the browser, the auth spec mocks its mount-time BFF read, and the entry
 * spec runs against the internal-API double. The home's server-side public
 * reads reach the session double, which drops them (each block's failed
 * state) — except the 029 experts read, which a spec can switch to the empty
 * page (EARS-15); the experts block's present state, which needs the real API
 * and the golden seed, runs on the live tier only (`playwright.config.ts`). So this tier remains hermetic: no
 * Postgres / Zitadel / Mailpit / API. The showcase `playwright-axe` gate
 * covers DS primitives; this tier covers the composed product pages that
 * primitives cannot assert.
 *
 * Run locally (after `pnpm --filter @ds/portal build`):
 *   pnpm --filter @ds/portal test:e2e:ci
 */

const PORT = Number(process.env.PORTAL_CI_PORT ?? 3210);
const BASE = `http://127.0.0.1:${PORT}`;
// Readiness probe: NOT `/` — the portal home server-renders an api fetch, so
// with no backend it 500s and Playwright's webServer check (2xx–4xx) would
// never pass. `/login` is one of the backend-free pages this tier scans.
const READY_URL = `${BASE}/documents`;
// #3172 — the sign-in entries answer a 303 built by the API's internal
// transaction endpoint; this tier boots the shared double of that endpoint.
const DOUBLE_PORT = Number(process.env.STOREFRONT_DOUBLE_PORT ?? 3217);
const DOUBLE_TOKEN = "storefront-double-token";
// #2478: the session reads of the shell's auth cluster (`/v1/auth/session`,
// `/v1/me/profile`), so a signed-in visitor's header is reachable here.
const SESSION_DOUBLE_PORT = Number(
  process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218,
);
// #1652: the same build started without `DOCTOR_PUBLIC_ORIGIN`, which its root
// layout refuses to render without: every page there is a failed layout.
const BROKEN_LAYOUT_PORT = Number(
  process.env.PORTAL_BROKEN_LAYOUT_PORT ?? 3221,
);
process.env.E2E_BROKEN_LAYOUT_URL = `http://127.0.0.1:${BROKEN_LAYOUT_PORT}`;
export default defineConfig({
  testDir: "./e2e",
  // Only the backend-free axe, Academy and sign-in-entry specs run in CI (the
  // forms, their axe scan, password reveal and the bare /verify entry run on the
  // sign-in host tier, `apps/login/e2e`); live-Zitadel journeys
  // and the dev-stand-gated `e2e/a11y/` suite (`test:axe`) stay out. Anchored regex,
  // not a bare-basename glob: `e2e/a11y/a11y-axe.e2e.spec.ts` (the dev-stand
  // tier) shares the basename and a glob would drag its env-skipped tests in.
  testMatch: [
    /[\\/]e2e[\\/]a11y-axe\.e2e\.spec\.ts$/,
    /[\\/]e2e[\\/]academy-home\.e2e\.spec\.ts$/,
    // 003 EARS-61 (#3172): the entries' 303 against the internal-API double.
    /[\\/]e2e[\\/]storefront-entry\.e2e\.spec\.ts$/,
    // 003 EARS-72 (#3379): a refused entry's refusal page, same double.
    /[\\/]e2e[\\/]storefront-entry-refusal\.e2e\.spec\.ts$/,
    // 028 V-4: the documents surface reads a workspace package from disk and
    // issues no api call, so it is hermetic in exactly this tier.
    /[\\/]e2e[\\/]documents\.spec\.ts$/,
    // 045: the education-index demo pages render from a static fixture module
    // and issue no api/DB call, so they are hermetic in exactly this tier.
    /[\\/]e2e[\\/]education-index-demo\.spec\.ts$/,
    // #3682: the header-vs-canvas structure check reads `/documents`, which
    // renders the shared chrome with no backend.
    /[\\/]e2e[\\/]header-canvas-structure\.e2e\.spec\.ts$/,
    // #3829: the documents pages and the refusal page against their page
    // canvases — the same hermetic surfaces `documents.spec.ts` and
    // `storefront-entry-refusal.e2e.spec.ts` read.
    /[\\/]e2e[\\/]documents-canvas-structure\.e2e\.spec\.ts$/,
    /[\\/]e2e[\\/]refusal-canvas-structure\.e2e\.spec\.ts$/,
    // #2478: the not-found page, guest and signed in, against the session double.
    /[\\/]e2e[\\/]not-found\.e2e\.spec\.ts$/,
    // #1652: the failed page, inside the shell and without the root layout.
    /[\\/]e2e[\\/]server-error\.e2e\.spec\.ts$/,
    // 033: «Подать заявку» — gate, form and its states against the session
    // double, the browser's `/v1/me/applications*` calls answered in-spec.
    /[\\/]e2e[\\/]apply\.e2e\.spec\.ts$/,
    // 031: the expert page with one failed read, against the session double.
    /[\\/]e2e[\\/]expert-page\.e2e\.spec\.ts$/,
    // 031: the experts catalogue with a failed read, with nobody published and
    // with no project to pick, and the closing block of an expert page.
    /[\\/]e2e[\\/]experts-catalog\.e2e\.spec\.ts$/,
    // 032: the partner page of a guest, of a refused session and of a signed-in
    // visitor, and its failed reads, against the session double.
    /[\\/]e2e[\\/]partner-page\.e2e\.spec\.ts$/,
    // 032: the partners catalogue with a failed read, with nobody published and
    // with the event numbers of a signed-in visitor, a guest and a refused session.
    /[\\/]e2e[\\/]partners-catalog\.e2e\.spec\.ts$/,
    // 030: the projects catalogue with a failed read, with no public project and
    // with a search that finds nothing.
    /[\\/]e2e[\\/]projects-catalog\.e2e\.spec\.ts$/,
    // 052 V-11: the poll in the live room, whose three server reads the session
    // double answers; the spec answers the browser's requests and the live channel.
    /[\\/]e2e[\\/]room-poll\.e2e\.spec\.ts$/,
    // 006 EARS-23 (#5233): the same reads for a room on Kinescope.
    /[\\/]e2e[\\/]room-kinescope\.e2e\.spec\.ts$/,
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
  // Boot the already-built portal. `next start` serves the `.next` production
  // build, so the CI job must run the portal build first. No backend env is
  // needed; Academy persistence receives only the guarded temp directory below.
  webServer: [
    {
      command: "node ../../packages/e2e/doubles/storefront-internal-api.mjs",
      url: `http://127.0.0.1:${DOUBLE_PORT}/health`,
      env: {
        STOREFRONT_DOUBLE_PORT: String(DOUBLE_PORT),
        STOREFRONT_DOUBLE_TOKEN: DOUBLE_TOKEN,
      },
      timeout: 30_000,
      reuseExistingServer: false,
    },
    {
      command: "node ../../packages/e2e/doubles/storefront-session-api.mjs",
      url: `http://127.0.0.1:${SESSION_DOUBLE_PORT}/health`,
      env: { STOREFRONT_SESSION_DOUBLE_PORT: String(SESSION_DOUBLE_PORT) },
      timeout: 30_000,
      reuseExistingServer: false,
    },
    {
      // Bound like the image (Dockerfile HOSTNAME=0.0.0.0): on a 127.0.0.1 bind
      // Next hands the proxy a `localhost` URL, so a gate rewrite reads as
      // external and loses its status (003 EARS-72 refusal page, #3379).
      command: `pnpm --filter @ds/portal exec next start -H 0.0.0.0 -p ${PORT} --keepAliveTimeout 125000`,
      url: READY_URL,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        ...process.env,
        INTERNAL_API_URL: `http://127.0.0.1:${DOUBLE_PORT}`,
        INTERNAL_API_TOKEN: DOUBLE_TOKEN,
        API_PROXY_TARGET: `http://127.0.0.1:${SESSION_DOUBLE_PORT}`,
      },
    },
    {
      command: `pnpm --filter @ds/portal exec next start -H 0.0.0.0 -p ${BROKEN_LAYOUT_PORT} --keepAliveTimeout 125000`,
      // A static file: no page of this server answers below 500.
      url: `http://127.0.0.1:${BROKEN_LAYOUT_PORT}/icon.svg`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        ...process.env,
        DOCTOR_PUBLIC_ORIGIN: "",
        API_PROXY_TARGET: `http://127.0.0.1:${SESSION_DOUBLE_PORT}`,
      },
    },
  ],
});
