import { defineConfig, devices } from "@playwright/test";

/**
 * 019 EARS-3 (#1518) + EARS-4 (#1519) — the `/events` route tier.
 *
 * A third tier rather than a case in `playwright.ci.config.ts`, because that one
 * is BACKEND-FREE by contract and `/events` cannot degrade into the assertions
 * this tier makes: day groups and the horizon only exist when something answers
 * `GET /v1/storefront/doctor/events`. So this tier boots a fixed upstream
 * stand-in beside the already-BUILT app (CI builds `@ds/doctor` before running
 * `test:e2e:ci`) and points the server-side reads at it via `API_PROXY_TARGET`.
 *
 * `API_PROXY_TARGET` is set on `next start` for the SERVER-side reads, and it must
 * ALSO be present at BUILD time: `rewrites()` is evaluated when the routes manifest
 * is emitted, so the `/v1/:path*` destination is frozen into the build (#1647) and a
 * start-time-only value is ignored. The 019 EARS-6 live block polls
 * `GET /v1/storefront/doctor/events/live` from the BROWSER, so a build baked with the
 * config default answers 404 and the block never clears itself.
 *
 * Run locally — the build carries the same upstream as the tier:
 *   API_PROXY_TARGET=http://127.0.0.1:3214 pnpm --filter @ds/doctor build
 *   pnpm --filter @ds/doctor exec playwright test --config=playwright.events.config.ts
 *
 * Overriding `DOCTOR_EVENTS_FAKE_API_PORT` therefore means rebuilding with the
 * matching `API_PROXY_TARGET`.
 */
const PORT = Number(process.env.DOCTOR_EVENTS_CI_PORT ?? 3213);
const BASE = `http://127.0.0.1:${PORT}`;
const API_PORT = Number(process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214);
const API = `http://127.0.0.1:${API_PORT}`;

// #3172 — the sign-in entries (`/login`, `/register`, `/reset`, `/verify`)
// answer a 303 built by the API's internal transaction endpoint; the tier
// boots the shared double of that endpoint
// (`packages/e2e/doubles/storefront-internal-api.mjs`), whose authorize URL
// points back at itself so a followed entry lands on a real answer.
const DOUBLE_PORT = Number(process.env.STOREFRONT_DOUBLE_PORT ?? 3217);
const DOUBLE = `http://127.0.0.1:${DOUBLE_PORT}`;
const DOUBLE_TOKEN = "storefront-double-token";

// #1652: the same build started without `ACADEMY_PUBLIC_ORIGIN`, which the
// storefront frame refuses to render without: every page there is a failed frame.
const BROKEN_FRAME_PORT = Number(process.env.DOCTOR_BROKEN_FRAME_PORT ?? 3222);
process.env.E2E_BROKEN_FRAME_URL = `http://127.0.0.1:${BROKEN_FRAME_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch:
    /(events-(feed|url-state|month-beside-feed|month-pills|guest|live|mobile|page|purity)|home-events|(home|documents|events)-canvas-structure|expert-page|feed-(layout|events|entry|canvas-structure|value-block|adjacent|schools|lessons)|learning-path-states|not-found|server-error|room-poll|room-kinescope)\.spec\.ts/,
  fullyParallel: false,
  // Files share one mutable upstream live scenario; do not race its controls.
  workers: 1,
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
      command: "node e2e/support/doctor-events-api.mjs",
      url: `${API}/health`,
      env: { DOCTOR_EVENTS_FAKE_API_PORT: String(API_PORT) },
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @ds/doctor exec next start -H 127.0.0.1 -p ${PORT} --keepAliveTimeout 125000`,
      url: BASE,
      env: {
        API_PROXY_TARGET: API,
        INTERNAL_API_URL: DOUBLE,
        INTERNAL_API_TOKEN: DOUBLE_TOKEN,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @ds/doctor exec next start -H 127.0.0.1 -p ${BROKEN_FRAME_PORT} --keepAliveTimeout 125000`,
      // A static file: no page of this server answers below 500.
      url: `http://127.0.0.1:${BROKEN_FRAME_PORT}/icon.svg`,
      env: { API_PROXY_TARGET: API, ACADEMY_PUBLIC_ORIGIN: "" },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
