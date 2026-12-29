// tools/ci/affected-areas.test.mjs — tests for the heavy-e2e area classifier
// (Issue #2592: every code PR paid every heavy e2e job, even a copy edit in one
// package nothing boots). `node --test` (pnpm test:tools).
//
// There is NO feature-spec behind these ids: #2592 is an engineering-task
// (AGENTS.md §3.8), so the `EARS-N` titles follow the tools/** house convention
// (ADR-0006 §4 numbering style) and reference no spec clause.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

import {
  HARMLESS,
  HEAVY_JOBS,
  classifyAffectedAreas,
  parseWorkspacePatterns,
  readWorkspaceAt,
  workspaceFromManifests,
  outputLines,
} from "./affected-areas.mjs";

// A miniature of the real graph: congress-submissions → doctor; schemas → api,
// portal, doctor, login (via auth-flow); design-system → every web app.
const WORKSPACE = workspaceFromManifests(
  ["apps/*", "packages/*", "tools/lint/guard-tests"],
  {
    "apps/api/package.json": {
      name: "@ds/api",
      dependencies: {
        "@ds/schemas": "workspace:*",
        "@ds/db": "workspace:*",
        "@ds/legal-content": "workspace:*",
      },
    },
    "apps/portal/package.json": {
      name: "@ds/portal",
      dependencies: {
        "@ds/auth-flow": "workspace:*",
        "@ds/legal-content": "workspace:*",
        "@ds/design-system": "workspace:*",
      },
    },
    "apps/doctor/package.json": {
      name: "@ds/doctor",
      dependencies: {
        "@ds/auth-flow": "workspace:*",
        "@ds/congress-submissions": "workspace:*",
        "@ds/design-system": "workspace:*",
        "@ds/legal-content": "workspace:*",
      },
    },
    "apps/login/package.json": {
      name: "@ds/login",
      dependencies: {
        "@ds/auth-flow": "workspace:*",
        "@ds/design-system": "workspace:*",
        "@ds/schemas": "workspace:*",
      },
      // Its PR-CI door tier runs the shared steps (#3345 item 4).
      devDependencies: { "@ds/e2e": "workspace:*" },
    },
    "apps/admin/package.json": {
      name: "@ds/admin",
      dependencies: { "@ds/design-system": "workspace:*" },
    },
    "apps/showcase/package.json": {
      name: "@ds/showcase",
      dependencies: { "@ds/design-system": "workspace:*" },
    },
    "apps/mobile/package.json": { name: "@ds/mobile", dependencies: {} },
    "packages/auth-flow/package.json": {
      name: "@ds/auth-flow",
      peerDependencies: { "@ds/schemas": "workspace:*" },
    },
    "packages/congress-submissions/package.json": {
      name: "@ds/congress-submissions",
      dependencies: { "@ds/design-system": "workspace:*" },
    },
    "packages/design-system/package.json": {
      name: "@ds/design-system",
      dependencies: { react: "^19" },
    },
    "packages/schemas/package.json": {
      name: "@ds/schemas",
      dependencies: { zod: "^4" },
    },
    "packages/db/package.json": { name: "@ds/db", dependencies: {} },
    "packages/legal-content/package.json": { name: "@ds/legal-content" },
    "packages/api-client/package.json": { name: "@ds/api-client" },
    "packages/e2e/package.json": { name: "@ds/e2e" },
    "tools/lint/guard-tests/package.json": {
      name: "@ds/lint-guard-tests",
      devDependencies: { "@ds/schemas": "workspace:*" },
    },
  },
);

const pr = (paths) =>
  classifyAffectedAreas({ event: "pull_request", paths, workspace: WORKSPACE });
const running = (result) =>
  Object.keys(result.jobs)
    .filter((job) => result.jobs[job])
    .sort();
const ALL = Object.keys(HEAVY_JOBS).sort();

test("EARS-1: a package nothing heavy boots runs only the jobs of its dependents", () => {
  const result = pr(["packages/congress-submissions/src/copy.ts"]);
  assert.equal(result.fullRun, null);
  assert.deepEqual(running(result), [
    "playwright-axe-doctor",
    "standalone-boot",
  ]);
  assert.equal(result.jobs["api-e2e"], false);
});

test("EARS-2: an apps/api change runs api-e2e and every job that boots the api", () => {
  assert.deepEqual(running(pr(["apps/api/src/events/events.service.ts"])), [
    "admin-e2e",
    "api-e2e",
  ]);
});

test("EARS-3: dependents are transitive and follow every dependency field", () => {
  // schemas → auth-flow (peer) → portal, doctor, login; schemas → api.
  assert.deepEqual(running(pr(["packages/schemas/src/index.ts"])), [
    "admin-e2e",
    "api-e2e",
    "playwright-axe-doctor",
    "playwright-axe-login",
    "playwright-axe-portal",
    "standalone-boot",
  ]);
  // e2e reaches login through a devDependency.
  assert.ok(pr(["packages/e2e/src/world.ts"]).jobs["playwright-axe-login"]);
});

test("EARS-4: docs-class and agent-tooling paths affect no heavy job", () => {
  const result = pr([
    "README.md",
    "apps/docs/content/specs/x.mdx",
    "apps/docs/content/specs/features/012-content-taxonomy/012-requirements.md",
    "design-source/canvas.dc.html",
    ".claude/settings.json",
    ".changeset/config.json",
    ".github/ui-evidence/2433/desktop-dark.png",
    "tools/lint/route-target-lint.ts",
    "tools/lint/guard-tests/src/x.spec.ts",
    "apps/mobile/src/app.tsx",
  ]);
  assert.equal(result.fullRun, null);
  assert.deepEqual(running(result), []);
});

test("EARS-5: shared build/CI inputs fail open to the full set", () => {
  for (const path of [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    "tsconfig.base.json",
    ".npmrc",
    ".nvmrc",
    ".github/workflows/ci.yml",
    ".github/actions/checkout-tree/action.yml",
    "tools/ci/affected-areas.mjs",
    "tools/ci/discipline-changes.mjs",
    "tools/ci/scenario-changes.mjs",
    "infra/dev-stand/sms-aero-adapter/package.json",
    "apps/portal/Dockerfile",
    ".dockerignore",
    "eslint.config.js",
  ]) {
    const result = pr(["packages/congress-submissions/src/copy.ts", path]);
    assert.ok(result.fullRun, `${path} must fail open`);
    assert.deepEqual(running(result), ALL, path);
  }
});

test("EARS-6: a non-PR event, an empty diff, or a path no package owns runs everything", () => {
  const push = classifyAffectedAreas({
    event: "push",
    paths: ["apps/api/src/x.ts"],
    workspace: WORKSPACE,
  });
  assert.match(push.fullRun, /not a pull_request/);
  assert.deepEqual(running(push), ALL);
  assert.match(pr([]).fullRun, /empty/);
  // A deleted package's files map to no package at head — unattributable.
  const orphan = pr(["packages/gone/src/index.ts"]);
  assert.match(orphan.fullRun, /no workspace package/);
  assert.deepEqual(running(orphan), ALL);
});

test("EARS-7: workspace patterns parse the pnpm form and refuse unsupported globs", () => {
  assert.deepEqual(
    parseWorkspacePatterns(
      "packages:\n  - \"apps/*\"\n  - packages/*\n  - 'tools/lint/guard-tests'\n",
    ),
    ["apps/*", "packages/*", "tools/lint/guard-tests"],
  );
  assert.throws(
    () => parseWorkspacePatterns("packages:\n  - apps/**\n"),
    /unsupported/,
  );
  assert.throws(
    () => parseWorkspacePatterns("packages:\n  - '!apps/x'\n"),
    /unsupported/,
  );
  assert.throws(
    () => parseWorkspacePatterns("catalog:\n  react: 19\n"),
    /no workspace patterns/,
  );
});

test("EARS-8: every heavy job maps to real workspace packages and real extra inputs, and is wired in ci.yml", () => {
  const ci = readFileSync(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  assert.match(ci, /run: node tools\/ci\/affected-areas\.mjs/);
  assert.match(ci, /GRAPH_SHA: \$\{\{ github\.sha \}\}/);
  const real = readWorkspaceAt("HEAD");
  const tracked = spawnSync("git", ["ls-files"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).stdout.split("\n");
  for (const [job, { packages, extraInputs }] of Object.entries(HEAVY_JOBS)) {
    for (const name of packages)
      assert.ok(real.byName.has(name), `${job}: ${name}`);
    for (const re of extraInputs)
      assert.ok(
        tracked.some((file) => re.test(file)),
        `${job}: extra input ${re} matches no tracked file`,
      );
    assert.match(
      ci,
      new RegExp(
        `run-${job}: \\$\\{\\{ steps\\.areas\\.outputs\\.run-${job} \\}\\}`,
      ),
      `${job} output`,
    );
    // The sign-in host tier also runs on a `.feature`-only diff (#3345): its
    // door-scenario leg generates from the 003 catalog, which `code` counts as docs.
    const codeGate =
      job === "playwright-axe-login"
        ? `\\(needs\\.changes\\.outputs\\.code == 'true' \\|\\| needs\\.changes\\.outputs\\.scenarios == 'true'\\)`
        : `needs\\.changes\\.outputs\\.code == 'true'`;
    assert.match(
      ci,
      new RegExp(
        `\\n  ${job}:\\n    needs: changes\\n    if: ${codeGate} && needs\\.changes\\.outputs\\.run-${job} == 'true'\\n`,
      ),
      `${job} gate`,
    );
  }
});

test("EARS-9: outputs carry one run-<job> line per heavy job", () => {
  const lines = outputLines(pr(["apps/api/src/x.ts"]));
  assert.deepEqual(
    lines,
    ALL.map((job) => `run-${job}=${job === "api-e2e" || job === "admin-e2e"}`),
  );
});

test("EARS-10: a docs-type file inside a package marks that package affected, also in a mixed PR", () => {
  // Legal documents are runtime content of portal, doctor and the api consent stamp.
  const legal = pr([
    "apps/admin/app/page.tsx",
    "packages/legal-content/documents/privacy-policy.md",
  ]);
  assert.equal(legal.fullRun, null);
  for (const job of [
    "api-e2e",
    "playwright-axe-portal",
    "playwright-axe-doctor",
  ])
    assert.ok(legal.jobs[job], job);
  // admin-authz-floor.e2e-spec.ts reads the matrix; it lives inside @ds/api.
  assert.ok(pr(["apps/api/docs/endpoint-authz-matrix.md"]).jobs["api-e2e"]);
});

test("EARS-11: a spec .feature runs admin-e2e (bddgen taxonomy project) and nothing else", () => {
  const result = pr([
    "apps/docs/content/specs/features/012-content-taxonomy/012-scenarios.feature",
  ]);
  assert.equal(result.fullRun, null);
  assert.deepEqual(running(result), ["admin-e2e"]);
});

test("EARS-12: files a job reads outside its dependency closure run that job", () => {
  // archived-speakers.e2e-spec.ts scans these; @ds/api depends on neither.
  assert.ok(
    pr(["apps/portal/app/webinars/[slug]/(event-page)/page.tsx"]).jobs[
      "api-e2e"
    ],
  );
  assert.ok(
    pr(["packages/design-system/src/blocks/event-page-view.ts"]).jobs[
      "api-e2e"
    ],
  );
  // hidden-rename.e2e-spec.ts reads the generated SDK snapshot.
  assert.deepEqual(running(pr(["packages/api-client/openapi.snapshot.json"])), [
    "api-e2e",
  ]);
  assert.equal(
    pr(["packages/design-system/src/button.tsx"]).jobs["api-e2e"],
    false,
  );
  // #3793 — the storefront header/footer canvas checks render ds-shell with
  // the vendored DC runtime.
  assert.deepEqual(running(pr(["design-source/support.js"])), [
    "playwright-axe-doctor",
    "playwright-axe-portal",
  ]);
  // #3798 — the runtime canvas loader check renders the DS-bundle canvases and
  // the siblings / helmet scripts they load.
  for (const file of [
    "design-source/academy-home.dc.html",
    "design-source/academy-material.dc.html",
    "design-source/events-feed.dc.html",
    "design-source/events-feed-kit.js",
    "design-source/unit-feed-card.dc.html",
    "design-source/unit-project-card.dc.html",
    "design-source/unit-content-card.dc.html",
  ])
    assert.deepEqual(running(pr([file])), ["playwright-axe-doctor"], file);
  // #3829 — the Academy page canvas checks read the documents-list, document
  // and refusal canvases (the doctor tier reads the latter two as well).
  assert.deepEqual(running(pr(["design-source/academy-docs.dc.html"])), [
    "playwright-axe-portal",
  ]);
  for (const file of [
    "design-source/document.dc.html",
    "design-source/sign-in-refusal.dc.html",
  ])
    assert.deepEqual(
      running(pr([file])),
      ["playwright-axe-doctor", "playwright-axe-portal"],
      file,
    );
});

test("EARS-13: a HEAVY_JOBS package missing from the workspace throws (the caller fails open)", () => {
  const partial = workspaceFromManifests(["apps/*"], {
    "apps/api/package.json": { name: "@ds/api" },
  });
  assert.throws(
    () =>
      classifyAffectedAreas({
        event: "pull_request",
        paths: ["apps/api/src/x.ts"],
        workspace: partial,
      }),
    /unknown package @ds\/admin/,
  );
});

test("EARS-14: an apps/login change runs the sign-in host's axe tier and the standalone boot only", () => {
  // #3170: the sign-in host's axe tier boots the app against an upstream
  // double, so an apps/api change does not reach it (EARS-2 above).
  assert.deepEqual(running(pr(["apps/login/app/login/page.tsx"])), [
    "playwright-axe-login",
    "standalone-boot",
  ]);
});

test("EARS-16: the 003 catalog, the shared steps and the binding lint run the sign-in host's PR-CI door tier", () => {
  // #3345 item 4: `door-scenarios` in apps/login/playwright.ci.config.ts.
  for (const file of [
    "apps/docs/content/specs/features/003-user-authentication/003-scenarios.feature",
    "packages/e2e/steps/password-hint.steps.ts",
    "tools/lint/scenario-coverage-lint.ts",
  ]) {
    const result = pr([file]);
    assert.equal(result.fullRun, null, file);
    assert.equal(result.jobs["playwright-axe-login"], true, file);
  }
  // Another feature's catalog is not this tier's input.
  assert.equal(
    pr([
      "apps/docs/content/specs/features/012-content-taxonomy/012-scenarios.feature",
    ]).jobs["playwright-axe-login"],
    false,
  );
});

test("EARS-15: operational BDD inputs run api-e2e without widening storefront-step selection", () => {
  for (const file of [
    "packages/e2e/api-probes.config.ts",
    "packages/e2e/api-probes/steps.ts",
    "packages/e2e/lib/api-probe-fixtures.ts",
    "apps/docs/content/specs/features/001-api-bootstrap-health/001-scenarios.feature",
    "apps/docs/content/specs/features/002-api-postgres-readiness/002-scenarios.feature",
  ]) {
    const result = pr([file]);
    assert.equal(result.fullRun, null, file);
    assert.equal(result.jobs["api-e2e"], true, file);
  }
  assert.equal(
    pr(["packages/e2e/steps/public-event-visibility.steps.ts"]).jobs["api-e2e"],
    false,
  );
});

// ─── #5182: only the files a heavy job reads or runs ─────────────────────────

test("EARS-17: a CI, tooling or infra file no heavy job uses starts none", () => {
  for (const path of [
    ".github/workflows/pnpm-audit.yml",
    ".github/workflows/stage.yml",
    ".github/CODEOWNERS",
    "tools/ci/pnpm-audit.mjs",
    "tools/ci/stage-workflow.test.mjs",
    "tools/scripts/image-readiness.mjs",
    "infra/deploy/README.md",
    "infra/deploy/terraform/api-prod.tf",
    "infra/deploy/compose/slot/compose.yml",
    "infra/deploy/compose/data-prod/postgres/Dockerfile",
    "infra/dev-stand/sms-aero-adapter/server.mjs",
  ]) {
    const result = pr([path]);
    assert.equal(result.fullRun, null, path);
    assert.deepEqual(running(result), [], path);
  }
  // It hides nothing that changed beside it.
  assert.deepEqual(
    running(pr([".github/workflows/stage.yml", "apps/api/src/x.ts"])),
    ["admin-e2e", "api-e2e"],
  );
  assert.deepEqual(
    running(pr([".github/workflows/stage.yml", ".github/workflows/ci.yml"])),
    ALL,
  );
});

test("EARS-18: a file only some heavy jobs use starts exactly those jobs", () => {
  const stand = ["admin-e2e", "api-e2e"];
  for (const [path, jobs] of [
    [
      ".github/actions/playwright-install/action.yml",
      ALL.filter((job) => job !== "api-e2e" && job !== "standalone-boot"),
    ],
    ["tools/ci/test-parts.mjs", stand],
    ["tools/ci/test-part-seconds.json", stand],
    ["infra/dev-stand/idp/provision.sh", stand],
    ["infra/dev-stand/idp/wait-ready.mjs", stand],
    ["infra/dev-stand/postgres/Dockerfile", stand],
    ["tools/ci/standalone-boot-check.mjs", ["standalone-boot"]],
    ["tools/ci/assert-no-skipped-e2e.ts", ["api-e2e"]],
    ["tools/scripts/api-e2e-diagnostics.mjs", ["api-e2e"]],
    ["infra/dev-stand/sms-sink/server.mjs", ["api-e2e"]],
    ["infra/deploy/bin/ds-deploy-entrypoint", ["api-e2e"]],
    ["infra/deploy/compose/api-prod/compose.yml", ["api-e2e"]],
  ]) {
    const result = pr([path]);
    assert.equal(result.fullRun, null, path);
    assert.deepEqual(running(result), jobs, path);
  }
});

test("EARS-19: a file nobody has classified starts the full set", () => {
  for (const path of [
    ".github/workflows/brand-new.yml",
    ".github/actions/brand-new/action.yml",
    ".github/brand-new.json",
    "tools/ci/brand-new.mjs",
    "tools/scripts/brand-new.mjs",
    "infra/brand-new/config.yml",
    "infra/dev-stand/brand-new.sh",
    "infra/deploy/bin/brand-new",
    "infra/deploy/compose/api-prod/brand-new.conf",
  ]) {
    const result = pr([path]);
    assert.match(result.fullRun ?? "", /nobody has classified/, path);
    assert.deepEqual(running(result), ALL, path);
  }
});

const repoFiles = () =>
  spawnSync("git", ["ls-files", "-z"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .stdout.split("\0")
    .filter(Boolean);
const REPO = fileURLToPath(new URL("../../", import.meta.url));
// Not a URL: a tracked name may hold a `%`.
const readRepo = (file) => readFileSync(REPO + file, "utf8");

test("EARS-20: every harmless entry gives a reason and names real files", () => {
  const files = repoFiles();
  for (const { why, paths } of HARMLESS) {
    assert.ok(why.length > 10, `reason of ${paths}`);
    for (const entry of paths)
      assert.ok(
        files.some((f) =>
          entry instanceof RegExp ? entry.test(f) : f === entry,
        ),
        `${entry} matches no tracked file`,
      );
  }
});

// The files a heavy job uses, derived from ci.yml and the call chain: the job's
// steps and the jobs it `needs` → local actions → pnpm scripts, turbo tasks and
// install hooks → scripts and what they import or name → the sources of every
// workspace package the job builds, boots or tests. Any path in that text which
// resolves to a tracked file or folder counts as a use, so a mere mention errs
// towards running the job.
//
// It cannot see: a path put together at run time from variables or read from a
// data file; a file only a third-party action or tool opens by its own convention;
// a pnpm script that package code starts; the paths inside a file a test reads as
// text (a compose file, a box script); a bare name that only a `cd` or a `cwd`
// ties to its folder in a shell script; a folder beside a script by its bare
// name, and a script's folder taken from `process.argv[1]`; a unit test that a
// source starts other than by its path in the package; tools/staging and
// tools/deploy named as whole folders outside a job's own step; and what
// packages/e2e opens through those two. It loads them only against the stage box, which no heavy job
// has — but its api-probes/ and their fixtures run in `api-e2e` without that box,
// and a use from there would not be seen either (today there is none). A file
// there that any other reader names is followed: api tests import
// tools/staging/live-tiers.mjs in `api-e2e`.
const GUARDED = /^(?:\.github|infra|tools)\//;
const TESTED = /^(?:\.github|infra|tools\/ci|tools\/scripts)\//;
const PROGRAM =
  /\.(?:[cm]?[jt]sx?|sh|py)$|(?:^|\/)Dockerfile[^/]*$|^\.github\/actions\//;
const NOT_FOLLOWED = /^\.github\/workflows\/|^tools\/ci\/affected-areas\.mjs$/;
const STAGE_TOOLS = /^tools\/(?:staging|deploy)\//;
const TEST_FILE = /\.(?:test|spec|e2e-spec)\.[cm]?[jt]sx?$/;
const STARTED_TEST = /["'`]([\w./-]+\.(?:test|spec)\.[cm]?tsx?)["'`]/;
const INSTALL_HOOKS = ["preinstall", "install", "postinstall", "prepare"];

/** In JavaScript a line that starts with `#` is a private field, not a comment. */
const withoutComments = (text, from = "") =>
  text.replace(
    /\.[cm]?[jt]sx?$/.test(from)
      ? /^\s*(?:\/\/|\*|\/\*).*$/gm
      : /^\s*(?:\/\/|\*|\/\*|#(?!!)).*$/gm,
    "",
  );
/** `"a", "b"` → `a<glue>b`: path segments of a join, or the words of an argv. */
const glued = (text, glue) => text.replace(/["'`]\s*,\s*["'`]/g, glue);
const strings = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(strings)
      : [];

/** @returns {Record<string, Map<string, string>>} job → used file → what uses it */
function deriveUses({ files, read, workspace, jobs = ALL }) {
  const ci = parse(read(".github/workflows/ci.yml"));
  // What the checkout leaves out, no job can read.
  const absent = [
    ...read(".github/actions/checkout-tree/action.yml").matchAll(
      /'!\/([^']+)'/g,
    ),
  ].map((m) => m[1]);
  const tree = files.filter((f) => !absent.some((dir) => f.startsWith(dir)));
  const tracked = new Set(tree);
  const folders = new Map();
  for (const file of tree)
    for (let d = posix.dirname(file); d !== "."; d = posix.dirname(d))
      folders.set(d, [...(folders.get(d) ?? []), file]);
  const rootScripts = JSON.parse(read("package.json")).scripts;

  function resolveToken(token, from) {
    const candidates = [];
    if (from && /^\.{0,2}\//.test(token))
      candidates.push(posix.join(posix.dirname(from), token));
    const at = token.search(/(?:^|\/)(?:\.github|infra|tools)(?:\/|$)/);
    if (at !== -1) candidates.push(token.slice(at).replace(/^\//, ""));
    return candidates.flatMap((candidate) => {
      const path = posix.normalize(candidate).replace(/\/$/, "");
      const stem = path.replace(/\.[cm]?jsx?$/, "");
      const file = [
        path,
        ...[".ts", ".tsx", ".mts"].map((ext) => stem + ext),
        ...[".mjs", ".js", "/index.ts", "/index.mjs"].map((ext) => path + ext),
      ].find((f) => tracked.has(f));
      if (file) return [file];
      // A folder stands for all its files, except one around the reader itself.
      // The box tooling does so only in a job's own step: in a source it is a
      // mention, such as a test title.
      return GUARDED.test(`${path}/`) &&
        (!from || !STAGE_TOOLS.test(`${path}/`)) &&
        !from?.startsWith(`${path}/`)
        ? (folders.get(path) ?? [])
        : [];
    });
  }
  function references(text, from) {
    let raw = withoutComments(text, from);
    // `$HERE/x`, `$(dirname "$0")/x` → `/x`, which resolves beside the script,
    // as `${HERE}/x` does.
    if (/\.sh$/.test(from ?? "")) raw = raw.replace(/(?:\$\w+|\))(?=\/)/g, " ");
    const joined = glued(raw, "/");
    const found = new Set();
    const scan = (source, pattern) => {
      for (const [token] of source.matchAll(pattern))
        for (const file of resolveToken(token, from)) found.add(file);
    };
    scan(raw, /[\w.@()[\]+-]*(?:\/[\w.@()[\]+-]*)+/g);
    scan(joined, /[\w.@()[\]+-]*(?:\/[\w.@()[\]+-]*)+/g);
    scan(joined, /(?<=["'`])(?:\.github|infra|tools)(?=["'`])/g);
    // `join(import.meta.dirname, "x.mjs")`: a whole string that is the exact name
    // of a file beside a script which asks for its own folder.
    if (GUARDED.test(from ?? "") && /import\.meta|__dirname|__file__/.test(raw))
      for (const source of [raw, joined])
        for (const [name] of source.matchAll(
          /(?<=["'`])\w[\w.@-]*(?:\/[\w.@-]+)*(?=["'`])/g,
        )) {
          const file = posix.join(posix.dirname(from), name);
          if (tracked.has(file)) found.add(file);
        }
    return found;
  }

  function usesOf(jobName) {
    const used = new Map();
    const packages = new Set();
    const vitest = new Set();
    const scriptsSeen = new Set();

    const addPackage = (name) => {
      const pkg = workspace.byName.get(name);
      if (!pkg || packages.has(name)) return;
      packages.add(name);
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ])
        Object.keys(pkg.manifest[field] ?? {}).forEach(addPackage);
    };
    const runScript = (owner, scripts, name) => {
      const id = `${owner.name} script ${name}`;
      if (!scripts?.[name] || scriptsSeen.has(id)) return;
      scriptsSeen.add(id);
      for (const hook of ["pre", "post"])
        runScript(owner, scripts, hook + name);
      follow(scripts[name], `${owner.dir}package.json`, id, { owner, scripts });
    };
    const ROOT = { name: "root", dir: "" };
    const runPackageScript = (name, script) => {
      const pkg = workspace.byName.get(name);
      if (pkg)
        runScript({ name, dir: `${pkg.dir}/` }, pkg.manifest.scripts, script);
    };
    const add = (file, via, command) => {
      if (STAGE_TOOLS.test(file) && via.startsWith("packages/e2e/")) return;
      if (used.has(file)) return;
      used.set(file, via);
      const program = PROGRAM.test(file) || (command && /\.ya?ml$/.test(file));
      if (
        program &&
        GUARDED.test(file) &&
        !TEST_FILE.test(file) &&
        !NOT_FOLLOWED.test(file)
      )
        follow(read(file), file, file);
    };
    function follow(text, from, via, own) {
      const command = !from || own !== undefined || /\.sh$/.test(from);
      for (const file of references(text, from)) add(file, via, command);
      const argv = glued(withoutComments(text, from), " ");
      if (command)
        for (const [dir] of argv.matchAll(
          /(?<=\s)(?:\.github|infra|tools)(?=\s|$)/g,
        ))
          for (const file of folders.get(dir)) add(file, via, true);
      // One script serves two tiers; the job names its own.
      const tier = argv.match(/tools\/ci\/test-parts\.mjs run ([\w-]+)/)?.[1];
      if (tier) {
        const body = read("tools/ci/test-parts.mjs")
          .split("\nconst RUNNERS = {")[1]
          ?.match(
            new RegExp(`\\n  "?${tier}"?: \\{\\n[\\s\\S]*?\\n  \\},`),
          )?.[0];
        assert.ok(body, `test-parts.mjs: no RUNNERS entry for tier ${tier}`);
        commands(glued(body, " "));
      }
      if (from !== "tools/ci/test-parts.mjs") commands(argv, own);
    }
    function commands(argv, own) {
      for (const [, name, word] of argv.matchAll(
        /--filter[=\s]+["']?(@ds\/[\w-]+)["']?(?:\s+(?:run\s+|exec\s+)?([\w:-]+))?/g,
      )) {
        addPackage(name);
        if (word === "vitest") vitest.add(name);
        runPackageScript(name, word);
      }
      for (const [, task] of argv.matchAll(/\bturbo run ([\w:-]+)/g))
        for (const name of packages) runPackageScript(name, task);
      for (const [, word] of argv.matchAll(
        /\bpnpm\s+(?:-w\s+)?(?:run\s+)?([\w:-]+)/g,
      )) {
        if (own) runScript(own.owner, own.scripts, word);
        runScript(ROOT, rootScripts, word);
        if (word !== "install") continue;
        // The install reads every workspace manifest and runs the hooks.
        for (const hook of INSTALL_HOOKS) runScript(ROOT, rootScripts, hook);
        for (const pkg of workspace.byName.values()) {
          if (GUARDED.test(pkg.dir))
            add(`${pkg.dir}/package.json`, "pnpm install");
          for (const hook of INSTALL_HOOKS) runPackageScript(pkg.name, hook);
        }
      }
    }
    const visitJob = (name) => {
      const { steps = [], needs = [], ...rest } = ci.jobs[name];
      for (const text of strings(rest)) follow(text, undefined, `job ${name}`);
      for (const { name: label, ...step } of steps) {
        // Its inputs say what to download, not what the job reads.
        if (/^actions\/checkout@/.test(step.uses ?? "")) continue;
        const via = `job ${name}, step "${label ?? step.uses ?? step.run}"`;
        for (const text of strings(step)) follow(text, undefined, via);
      }
      [needs].flat().forEach(visitJob);
    };

    used.set(".github/workflows/ci.yml", "the workflow itself");
    visitJob(jobName);
    const sources = [];
    const unitTests = [];
    for (const name of packages) {
      const { dir } = workspace.byName.get(name);
      for (const file of folders.get(dir) ?? []) {
        if (!/\.(?:[cm]?[jt]sx?|sh)$/.test(file)) continue;
        // Unit tests run only where the job starts the package's vitest.
        const unit =
          TEST_FILE.test(file) &&
          !vitest.has(name) &&
          !file.slice(dir.length).includes("/e2e/");
        if (unit) unitTests.push([file, file.slice(dir.length + 1)]);
        else sources.push(file);
      }
    }
    const scanSource = (file, text) => {
      if (!/infra|tools|\.github/.test(text)) return;
      for (const ref of references(text, file))
        if (GUARDED.test(ref)) add(ref, file);
    };
    // Or where a source starts one by its path in the package.
    const started = new Set();
    for (const file of sources) {
      const text = read(file);
      scanSource(file, text);
      if (STARTED_TEST.test(text))
        for (const [, path] of withoutComments(text, file).matchAll(
          new RegExp(STARTED_TEST, "g"),
        ))
          started.add(path);
    }
    for (const [file, path] of unitTests)
      if (started.has(path)) scanSource(file, read(file));
    return new Map([...used].filter(([file]) => TESTED.test(file)));
  }
  return Object.fromEntries(jobs.map((job) => [job, usesOf(job)]));
}

/** Uses the rule would not start the job for, one line each. */
function missedUses(uses, workspace) {
  const missed = [];
  for (const [job, files] of Object.entries(uses))
    for (const [file, via] of files) {
      const { jobs } = classifyAffectedAreas({
        event: "pull_request",
        paths: [file],
        workspace,
      });
      if (!jobs[job])
        missed.push(`${job} uses ${file} (${via}), but the rule skips it`);
    }
  return missed;
}

test("EARS-21: every file a heavy job uses starts that job", () => {
  const workspace = readWorkspaceAt("HEAD");
  const uses = deriveUses({ files: repoFiles(), read: readRepo, workspace });
  // The derivation is not blind: one use of each kind it has to find.
  for (const [job, file] of [
    ["admin-e2e", ".github/actions/playwright-install/action.yml"], // action
    ["admin-e2e", "infra/dev-stand/postgres/Dockerfile"], // image folder
    ["admin-e2e", "tools/ci/test-part-seconds.json"], // read by a script
    ["api-e2e", "infra/dev-stand/sms-sink/server.mjs"], // mounted file
    ["api-e2e", "tools/ci/assert-no-skipped-e2e.ts"], // package.json script
    ["api-e2e", "infra/deploy/compose/api-prod/compose.yml"], // read by a test
    ["standalone-boot", "tools/ci/standalone-boot-check.mjs"],
    ["playwright-axe", "tools/ci/scenario-changes.mjs"], // the job it needs
  ])
    assert.ok(uses[job].has(file), `${job}: ${file} not derived`);
  assert.deepEqual(missedUses(uses, workspace), []);
});

test("EARS-22: a new use of a harmless file is found, with its job and file", () => {
  const workspace = readWorkspaceAt("HEAD");
  const files = repoFiles();
  const texts = new Map();
  const original = (f) => {
    if (!texts.has(f)) texts.set(f, readRepo(f));
    return texts.get(f);
  };
  const CI = ".github/workflows/ci.yml";
  const inJob = (job, step) => (text) =>
    text.replace(
      new RegExp(`(\\n  ${job}:\\n[\\s\\S]*?\\n    steps:\\n)`),
      `$1      - ${step}\n`,
    );
  const append = (line) => (text) => `${text}\n${line}\n`;
  for (const [job, file, edited, edit, others = {}] of [
    [
      "playwright-axe",
      "tools/ci/pnpm-audit.mjs",
      CI,
      inJob("playwright-axe", "run: node tools/ci/pnpm-audit.mjs"),
    ],
    [
      "api-e2e",
      "infra/dev-stand/centrifugo/config.json",
      CI,
      inJob(
        "api-e2e",
        "run: docker compose -f infra/dev-stand/compose.core.yml up -d",
      ),
    ],
    [
      "standalone-boot",
      "infra/deploy/terraform/s3.tf",
      CI,
      inJob(
        "standalone-boot",
        "working-directory: infra/deploy\n        run: ls",
      ),
    ],
    [
      "playwright-axe-login",
      "tools/scripts/image-readiness.mjs",
      ".github/actions/playwright-install/action.yml",
      append("    - run: node tools/scripts/image-readiness.mjs"),
    ],
    [
      "admin-e2e",
      "tools/ci/public-note.mjs",
      "tools/ci/test-parts.mjs",
      append('import "./public-note.mjs";'),
    ],
    [
      "api-e2e",
      ".github/workflows/stage.yml",
      "apps/api/test/setup/migrate.ts",
      append('readFileSync(join(ROOT, ".github", "workflows", "stage.yml"));'),
    ],
    [
      "playwright-axe-doctor",
      "infra/deploy/compose/api-prod/Caddyfile",
      "apps/doctor/playwright.ci.config.ts",
      append('readFileSync("../../infra/deploy/compose/api-prod/Caddyfile");'),
    ],
    // The box tooling as a folder, in a job's own step.
    [
      "standalone-boot",
      "infra/deploy/compose/api-prod/Caddyfile",
      CI,
      inJob("standalone-boot", "run: cd tools/deploy && node prod.mjs"),
    ],
    // A stage module that an api test imports.
    [
      "api-e2e",
      "infra/deploy/stage.env.example",
      "tools/staging/live-tiers.mjs",
      append(
        'readFileSync(new URL("../../infra/deploy/stage.env.example", import.meta.url));',
      ),
    ],
    // A file beside the script, by its bare name.
    [
      "standalone-boot",
      "tools/ci/pnpm-audit.mjs",
      "tools/ci/standalone-boot-check.mjs",
      append('await import(join(import.meta.dirname, "pnpm-audit.mjs"));'),
    ],
    [
      "admin-e2e",
      "infra/dev-stand/idp/Caddyfile",
      "infra/dev-stand/idp/provision.sh",
      append('cat "$(dirname "$0")/Caddyfile"'),
    ],
    [
      "admin-e2e",
      "infra/dev-stand/idp/Caddyfile",
      "infra/dev-stand/idp/provision.sh",
      append('cat "$(cd "$(dirname "$0")" && pwd)/Caddyfile"'),
    ],
    [
      "api-e2e",
      "infra/deploy/bin/harden-ssh.sh",
      "infra/dev-stand/idp/provision.sh",
      append('bash "$HERE/../../deploy/bin/harden-ssh.sh"'),
    ],
    // The hooks of a package script.
    ...["pre", "post"].map((hook) => [
      "standalone-boot",
      "tools/ci/pnpm-audit.mjs",
      "package.json",
      (text) =>
        text.replace(
          '"scripts": {',
          `$& "${hook}ci:standalone-boot": "node tools/ci/pnpm-audit.mjs",`,
        ),
    ]),
    // A unit test that packages/e2e/lib/event-authoring-runtime.ts starts.
    [
      "admin-e2e",
      "infra/deploy/api.env.example",
      "packages/room/src/model/room-player.test.ts",
      append('readFileSync("../../../../infra/deploy/api.env.example");'),
    ],
    // The same for a test in the root of its package.
    [
      "playwright-axe-portal",
      "infra/deploy/api.env.example",
      "apps/portal/middleware.test.ts",
      append('readFileSync("../../infra/deploy/api.env.example");'),
      {
        "apps/portal/playwright.ci.config.ts": append(
          'execFileSync("node", [vitest, "run", "middleware.test.ts"]);',
        ),
      },
    ],
    // A private field is no comment.
    [
      "playwright-axe-doctor",
      "tools/ci/public-note.mjs",
      "apps/doctor/playwright.ci.config.ts",
      append('class X {\n  #note = "../../tools/ci/public-note.mjs";\n}'),
    ],
  ]) {
    const edits = { [edited]: edit, ...others };
    const read = (f) => edits[f]?.(original(f)) ?? original(f);
    assert.notEqual(read(edited), original(edited), `${edited} not edited`);
    const missed = missedUses(
      deriveUses({ files, read, workspace, jobs: [job] }),
      workspace,
    );
    assert.ok(
      missed.some((line) => line.startsWith(`${job} uses ${file} (`)),
      `${job} → ${file} via ${edited} was not reported:\n${missed.join("\n")}`,
    );
  }
});
