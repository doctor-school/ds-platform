import { defineConfig, devices } from "@playwright/test";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { standRunFilter } from "@ds/e2e/stand-run-filter";

/**
 * Plain `@playwright/test` FLOW specs for the admin app — the browser half of a
 * Verification row that is a user journey rather than a BDD scenario or an axe
 * scan (today: the 011 EARS-4/5 forced-enrollment arc,
 * `e2e/mfa-enrollment.spec.ts`).
 *
 * A third config rather than a widened one, because the two existing configs each
 * gate something specific and folding a flow spec into either would blur it:
 * `playwright.config.ts` runs only bddgen output from `e2e/features/*.feature`,
 * and `playwright.axe.config.ts` is the a11y scan whose green means "no WCAG
 * violation" — a failing flow spec inside it would report as an a11y failure.
 *
 * This tier RUNS IN CI: the `admin-e2e` job's «Admin flows tier» step invokes it
 * against a database that job migrates and seeds. It is not in the default turbo
 * `test` pipeline, and it is stand-gated wherever it runs: the specs provision a
 * real `platform_admin` against the stand's Zitadel and throw when the `IDP_*`
 * env is absent, so a stray invocation fails fast rather than pretending to
 * pass. Locally, run against a booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3201 ACADEMY_PUBLIC_ORIGIN=http://localhost:3001 \
 *   IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin test:flows
 *
 * The api must be booted with bot-protection off (the dev-stand recipe), because
 * the session bootstrap registers through `/v1/auth/register` — and, since the
 * 011 MFA arc costs several auth calls per test from ONE loopback address, with
 * the #1076 ops-window ceilings raised (`RATE_LIMIT_PER_IP_15MIN=…`,
 * `RATE_LIMIT_PER_USER_15MIN=…`). Without them the run trips the production
 * per-IP ceiling mid-suite and reports `login.errorThrottled` as a broken login;
 * the ceilings themselves are proven by `abuse-limits.e2e` + `mfa-challenge.e2e`,
 * not here.
 */
const stage = Boolean(process.env.E2E_STAGE_ADMIN_EMAIL);
const stageSpecs = [
  "stage-event-lifecycle.spec.ts",
  "stage-congress-review.spec.ts",
  "stage-recording-publish.spec.ts",
  "stage-feed-post-visibility.spec.ts",
  "stage-room-poll.spec.ts",
  "stage-stream-change.spec.ts",
  "stage-kinescope-broadcast.spec.ts",
];
/**
 * Flow specs that ALSO run on a slot, signed in as the stage agent admin there
 * and as a bootstrapped admin here (024 V-20, #4517 — S6 of the key-journey register).
 */
const slotFlowSpecs = ["learning-series.spec.ts"];

export default defineConfig({
  // `pnpm e2e:stage --grep` narrows this leg; the box-observing tests stay out (#4096).
  ...standRunFilter(),
  testDir: "./e2e",
  testMatch: stage ? [...stageSpecs, ...slotFlowSpecs] : "*.spec.ts",
  // The a11y scan is its own gate with its own config and its own meaning of
  // "green"; picking it up here would report a WCAG failure as a flow failure.
  testIgnore: stage ? "a11y/**" : ["a11y/**", ...stageSpecs],
  fullyParallel: false,
  workers: 1,
  // One CI retry (sibling convention: portal/doctor ci configs) — the tier
  // gates the required `ci` aggregate, and the #1676 signInAsAdmin login-lag
  // flake is open; a spec that reds once and greens on retry must not refuse
  // merges on unrelated PRs. Local runs keep retries 0 so rot surfaces loudly.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: process.env.E2E_ADMIN_URL ?? "http://localhost:3200",
    trace: "retain-on-failure",
    locale: "ru-RU",
    httpCredentials: standHttpCredentials(),
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
