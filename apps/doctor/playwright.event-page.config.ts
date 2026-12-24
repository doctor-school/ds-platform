import { defineConfig, devices } from "@playwright/test";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { standRunFilter } from "@ds/e2e/stand-run-filter";

/**
 * 020 EARS-1 (#1764, slice 3) — the doctor event-page LIVE tier.
 *
 * A fourth tier, and a dev-stand-gated one, because `020 EARS-1`'s contract is
 * that BOTH storefronts answer from the ONE core: the cross-host identity row
 * compares the two real API bodies, which no fixed upstream stand-in can prove.
 * So this config starts nothing — the dev-stand topology (api + Postgres + the
 * built doctor app) is the operator's, exactly as the portal's live tier
 * (`apps/portal/playwright.config.ts`) works. Every test `test.skip`s when the
 * env is absent, so a stray CI invocation is inert.
 *
 * Run against a provisioned stand (after `pnpm --filter @ds/doctor build`):
 *   E2E_DOCTOR_URL=http://localhost:3004 E2E_API_URL=http://localhost:3000 \
 *   E2E_WEBINAR_SLUG=seed-005-upcoming \
 *   pnpm --filter @ds/doctor exec playwright test --config=playwright.event-page.config.ts
 * `seed-005-upcoming` is the `seed:events` fixture with speakers (its stdout
 * `eventPage` block); a staging slot hands this tier a golden slug instead
 * (`tools/staging/live-tiers.mjs` → `seededEnv`, #2996).
 */
export default defineConfig({
  // `pnpm e2e:stage --grep` narrows this leg; the box-observing tests stay out (#4096).
  ...standRunFilter(),
  testDir: "./e2e",
  // 020 EARS-1 (`event-page.spec.ts`) + 020 EARS-2 (`event-page-open-part.spec.ts`)
  // + #3889 the canvas-structure check (`event-page-canvas-structure-live.spec.ts`).
  // 020 EARS-30 (#4436): `event-page-states` — the cancelled page.
  // 031 (#3614): `expert-page-live` — the expert page, reached from an event page.
  testMatch:
    /(event-page(-open-part|-canvas-structure-live|-states)?|expert-page-live)\.spec\.ts$/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.E2E_DOCTOR_URL ?? "http://localhost:3004",
    // A staging slot's basic-auth pair (#3168); undefined on a local stand.
    httpCredentials: standHttpCredentials(),
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
