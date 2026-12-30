import { GOLDEN_WORKER_POOL_SIZE } from "@ds/db/seed/golden";
import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";

import { HOSTS, SIGN_IN_HOST } from "./hosts.js";
import { authLimitTagsFor } from "./lib/default-auth-limits.js";
import {
  ordinaryStorefrontTagsFor,
  publicFeedStatePattern,
  publicReadonlyPattern,
  publicRecordFormPattern,
  publicProjectRefusalPattern,
  publicSpecialtyMemoryPattern,
  quarantinedPattern,
  signInHostTags,
} from "./lib/host-tags.js";
import { publicLogEnabled, reportersFor } from "./lib/reporters.js";

/**
 * The C6 REGRESSION SUITE — staging/regression-contour tech spec §6 (Issue #2067).
 *
 * §6.1: «the spec's feature file is the suite». The features are the spec
 * triplet's own `NNN-scenarios.feature` files under
 * `apps/docs/content/specs/features/`, not a parallel copy in a test folder, so a
 * scenario cannot exist without the requirement it verifies and `author-ears-spec`
 * step 7 already produces one for every new feature.
 *
 * ── Host selection ───────────────────────────────────────────────────────────
 * One project per storefront, named by its host id, which is what the `host`
 * fixture reads (`steps/support/fixtures.ts`). Every spec feature file declares
 * ONE Feature-level `@host:academy | @host:doctor | @host:both | @host:admin`
 * tag, and each project selects POSITIVELY: its own tag OR `@host:both`
 * (`lib/host-tags.ts` builds the expression). `@host:admin` is selected by no
 * storefront project — admin journeys belong to the admin suite in `apps/admin`,
 * and running them here would only report false reds.
 * Positive selection means an UNTAGGED feature runs on neither storefront, so
 * the `bddgen` script runs `bin/check-host-tags.ts` first: an untagged file
 * fails generation and names itself, rather than silently vanishing from both
 * suites.
 *
 * ── The sign-in host (#3345) ─────────────────────────────────────────────────
 * A door scenario bound to the sign-in host (scenario-level `@host:login`,
 * required by `tools/lint/scenario-coverage-lint.ts` for every door the
 * route-mount registry marks `mounted` on `apps/login`) runs in the `login`
 * project, NOT in its storefront's: the journey starts on the storefront entry
 * (`metadata.storefront`, read by the `host` fixture) and does its credential
 * work on `login-<slot>`. That project generates with `missingSteps:
 * "fail-on-gen"` — a bound scenario with no step definitions fails `bddgen`,
 * because a binding that can only skip is the silent gap the rule exists to
 * close; a door scenario without steps is parked with `@quarantine:login(#N)`.
 *
 * ── Missing steps ────────────────────────────────────────────────────────────
 * `missingSteps: "skip-scenario"`. The three alternatives playwright-bdd 9.2
 * offers are the wrong trade here: `fail-on-gen` makes `bddgen` exit non-zero for
 * every scenario whose step text is still pre-contract step prose, which would
 * put the generation step permanently red and teach the team to skip it; `fail-on-run` reports the same scenarios as FAILURES, which
 * makes a red suite the normal state and destroys the signal of a real
 * regression. `skip-scenario` keeps generation green AND lists every
 * unimplemented scenario in the run output as skipped — visible and countable,
 * never silently dropped, which is precisely how the §6.4 coverage lint can tell
 * «not yet written» from «gone».
 *
 * ── Retries ──────────────────────────────────────────────────────────────────
 * `retries: 0` (§6.5): a retry in here would turn a flake into a silent pass. On a slot
 * `tools/staging/e2e-stage.mjs` runs a failed test once more in a process of its own
 * and names it: only a test that fails twice holds a release (#5158).
 *
 * Run against a raised slot:
 *   E2E_PORTAL_URL=https://pr-123.stage.doctor.school \
 *   E2E_DOCTOR_URL=https://d-pr-123.stage.doctor.school \
 *   DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED=… pnpm --filter @ds/e2e test:e2e
 * No `webServer`: the slot's topology belongs to `tools/staging`, never to a
 * test config.
 */
/**
 * ── Where the reports land ───────────────────────────────────────────────────
 * `pnpm e2e:stage <slot>` (tools/staging/e2e-stage.mjs) exports `E2E_REPORT_DIR`
 * pointing at one per-run directory under `packages/e2e/playwright-report/`, so a
 * regression run over a slot keeps its HTML + JSON side by side and a second run
 * cannot overwrite the evidence the operator is about to paste. Unset — a bare
 * `pnpm --filter @ds/e2e test:e2e` — keeps the plain `test-results/` default.
 *
 * ── The scenario filter ──────────────────────────────────────────────────────
 * `E2E_GREP` rather than `playwright test --grep <re>`: `e2e-stage.mjs` runs `pnpm`
 * through a shell (the `.cmd` shims on the Windows operator box), and a perfectly
 * ordinary alternation — `"вход|выход"` — would be parsed as a pipeline on the way.
 * An env var is not parsed by anything.
 *
 * ── Basic auth ───────────────────────────────────────────────────────────────
 * Every staging hostname sits behind ONE basic-auth pair (`tools/staging/README.md`).
 * The pair arrives as `E2E_HTTP_USER` / `E2E_HTTP_PASS` and becomes Playwright
 * `httpCredentials` — never a hand-built `authorization` header in a step, which
 * would have to be re-added on every new request the journey makes.
 */
const reportDir = process.env.E2E_REPORT_DIR;
const grep = process.env.E2E_GREP
  ? new RegExp(process.env.E2E_GREP)
  : undefined;
const httpCredentials =
  process.env.E2E_HTTP_USER && process.env.E2E_HTTP_PASS
    ? {
        username: process.env.E2E_HTTP_USER,
        password: process.env.E2E_HTTP_PASS,
      }
    : undefined;

/**
 * ── Parallel workers (#2805) ─────────────────────────────────────────────────
 * The suite runs `fullyParallel` on `E2E_WORKERS` workers (default 4). What made
 * it serial was the SHARED golden account: two workers signed in as one golden
 * doctor would revoke each other's session on logout and read each other's
 * sign-in mail. Now every worker signs in as its own account of the golden worker
 * pool (`golden.workerPool` in `@ds/db`, resolved by `parallelIndex` in
 * `lib/worker-golden.ts`); every other journey already registers its own
 * `randomUUID` account (`lib/owned-registration.ts`) or only reads. The pool is
 * finite, so a worker count beyond it is refused HERE, before any test runs,
 * rather than letting two workers share an account. The per-IP auth limit that
 * parallel sign-ins would trip is already lifted on every stage slot
 * (`infra/deploy/compose/slot/compose.yml`, #2684) and in CI.
 */
const workers = Number(process.env.E2E_WORKERS ?? 4);
// #5178: a part of the stage suite starts at its own account of the pool. Read here and
// not through `lib/worker-golden.ts`: what this config imports decides what CI runs
// (`E2E_RUN_SELECTION_MODULES`), and the accounts do not.
const poolLeft =
  GOLDEN_WORKER_POOL_SIZE - Number(process.env.E2E_GOLDEN_ACCOUNT_OFFSET ?? 0);
if (!Number.isInteger(workers) || workers < 1 || !(workers <= poolLeft)) {
  throw new Error(
    `E2E_WORKERS=${process.env.E2E_WORKERS} — the suite runs on 1..${poolLeft} workers, ` +
      `one golden worker-pool account each (GOLDEN_WORKER_POOL_SIZE in @ds/db).`,
  );
}

const FEATURES = "../../apps/docs/content/specs/features/*/*-scenarios.feature";
const STEPS = ["steps/**/*.ts"];

/** One generated test dir per host — the tag filter differs, so the output must. */
const testDirFor = (
  hostId: keyof typeof HOSTS | "login",
  tags: string,
  missingSteps: "skip-scenario" | "fail-on-gen" = "skip-scenario",
) =>
  defineBddConfig({
    features: FEATURES,
    // `featuresRoot` anchors the generated paths at the spec tree, so a generated
    // file's path names the feature it came from.
    featuresRoot: "../../apps/docs/content/specs/features",
    steps: STEPS,
    outputDir: `.features-gen/${hostId}`,
    tags,
    missingSteps,
  });

const academyTestDir = testDirFor(
  "academy",
  ordinaryStorefrontTagsFor(authLimitTagsFor("academy", process.env)),
);
const doctorTestDir = testDirFor(
  "doctor",
  ordinaryStorefrontTagsFor(authLimitTagsFor("doctor", process.env)),
);
const loginTestDir = testDirFor("login", signInHostTags(), "fail-on-gen");

export default defineConfig({
  // Parallel: one golden worker-pool account per worker (see `workers` above).
  fullyParallel: true,
  workers,
  forbidOnly: !!process.env.CI,
  ...(grep ? { grep } : {}),
  // `E2E_GREP_INVERT`: the box-observing tests a PR-slot Actions run leaves out by
  // name (`tools/staging/box-observing.mjs`, #4202).
  grepInvert: new RegExp(
    [
      publicFeedStatePattern.source,
      publicReadonlyPattern.source,
      publicSpecialtyMemoryPattern.source,
      publicRecordFormPattern.source,
      publicProjectRefusalPattern.source,
      quarantinedPattern.source,
      ...(process.env.E2E_GREP_INVERT ? [process.env.E2E_GREP_INVERT] : []),
    ].join("|"),
  ),
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  // `E2E_PUBLIC_LOG=1` (the stage workflow, #2985): the console gets the
  // summary-only reporter and the full evidence lands only in `E2E_REPORT_DIR`
  // (`lib/reporters.ts`).
  reporter: reportersFor({
    publicLog: publicLogEnabled(process.env),
    reportDir,
  }) as NonNullable<Parameters<typeof defineConfig>[0]["reporter"]>,
  outputDir: "test-results/artifacts",
  use: {
    locale: "ru-RU",
    trace: "retain-on-failure",
    httpCredentials,
  },
  // The project NAMES below are hand-kept in a second place: `PROJECTS` /
  // `HOST_PROJECTS` in `tools/staging/e2e-stage.mjs`, which validates `--project`
  // before ever launching Playwright. Rename one here and you must rename it
  // there, or the selection fails at run time instead of at selection time.
  projects: [
    {
      name: "academy",
      testDir: academyTestDir,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: process.env[HOSTS.academy.baseUrlEnv],
      },
    },
    {
      name: "doctor",
      testDir: doctorTestDir,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: process.env[HOSTS.doctor.baseUrlEnv],
      },
    },
    // ── The three derived walks (§6.3) ────────────────────────────────────────
    // One project, not one per host. The Gherkin projects above exist per host
    // because `bddgen` writes a different generated DIRECTORY per host tag
    // filter; the walks have no such artifact — they read the host from `HOSTS`
    // and address it absolutely via `baseUrlFor`, so a single project drives both
    // and every test title names the host it walked. `testMatch` keeps the
    // directory open for the walks' own support files without turning them into
    // tests.
    {
      name: "walks",
      testDir: "./derived",
      testMatch: /.*\.walk\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"] },
    },
    // ── The sign-in host (ADR-0015 §4) ───────────────────────────────────────
    // `login` (#3345): the door scenarios bound with `@host:login`. Its base
    // URL is the storefront the journeys start on — the 003 catalog is the
    // Academy's (`@host:academy`), and the lint refuses a binding in a feature
    // of any other storefront until this project grows a sibling for it.
    {
      name: "login",
      testDir: loginTestDir,
      metadata: { storefront: "academy" },
      use: {
        ...devices["Desktop Chrome"],
        baseURL: process.env[HOSTS.academy.baseUrlEnv],
      },
    },
    // `sign-in-host` (#3171): the host's own shape (no navigation model, no
    // legal documents, no events path), so it is neither a Gherkin host project
    // nor a walk target: plain specs in `./sign-in-host`, addressed at
    // `login-<slot>` through E2E_LOGIN_URL.
    {
      name: "sign-in-host",
      testDir: "./sign-in-host",
      testMatch: /.*\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: process.env[SIGN_IN_HOST.baseUrlEnv],
      },
    },
  ],
});
