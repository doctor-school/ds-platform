// tools/ci/affected-areas.mjs — heavy-e2e area classifier for the `changes` job
// of .github/workflows/ci.yml (Issue #2592).
//
// The `code` output only separates docs-only diffs from code diffs, so every
// code PR paid every heavy e2e job — a copy edit in one package nothing boots
// still ran api-e2e + five browser suites. This module maps the PR's changed
// files to workspace packages, closes the set over DEPENDENTS (a change to a
// package affects everything that depends on it, transitively, through any
// dependency field), and emits `run-<job>=true|false` for each heavy job: a job
// runs when ANY package it builds or boots is affected.
//
// The graph is read from the committed package.json manifests at GRAPH_SHA
// (the merge ref CI tests; default: the head) via `git show` — the `changes`
// job has no `pnpm install`, and reading at a ref keeps a dry run over a
// historical range faithful to that range. A file inside a package marks that
// package changed whatever its extension; per-job `extraInputs` cover files a
// job's tests read outside its dependency closure.
//
// Under .github/, infra/, tools/ci/ and tools/scripts/ a file starts the jobs
// that read or run it (#5182): the jobs naming it in `extraInputs`, no job when
// HARMLESS lists it with its reason, every job otherwise — so a new file there
// runs the full set until somebody classifies it. affected-areas.test.mjs
// derives what each job uses from ci.yml and the call chain and fails when one
// starts to use a file this module would not start it for.
//
// Fail-open — every heavy job runs — on: a non-`pull_request` event (`main`
// always verifies the full set), an empty diff, a change to a shared build/CI
// input (FULL_RUN_PATHS), a non-docs path no workspace package owns, a
// HEAVY_JOBS package missing from the workspace, and any classifier error. A
// classifier that cannot prove a job is unaffected never skips it.
//
// Usage: in CI the env carries EVENT_NAME/BASE_SHA/HEAD_SHA/GRAPH_SHA and
// results go to $GITHUB_OUTPUT. Dry run:
// `node tools/ci/affected-areas.mjs --base <sha> --head <sha> [--graph <sha>]`
// (treated as a pull_request range; prints the outputs).

import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The stand `admin-e2e` and `api-e2e` boot, and the cutter of their test tiers. */
const API_STAND = [
  /^infra\/dev-stand\/postgres\//, // docker build context
  /^infra\/dev-stand\/idp\/(?:provision\.sh|wait-ready\.mjs)$/,
  /^tools\/ci\/(?:test-parts\.mjs|test-part-seconds\.json)$/,
];
const PLAYWRIGHT_INSTALL = /^\.github\/actions\/playwright-install\//;

/**
 * The ONE job → input mapping. `packages` is what the job's steps build or
 * boot (ci.yml): keep it in sync when a job starts booting another app.
 * `extraInputs` are repo files OUTSIDE those packages' dependency closure that
 * the job's tests read directly (a file read is not a package.json edge, so the
 * graph cannot see it); each entry names its reader.
 */
export const HEAVY_JOBS = {
  "admin-e2e": {
    packages: ["@ds/api", "@ds/admin"],
    extraInputs: [
      ...API_STAND,
      PLAYWRIGHT_INSTALL,
      // apps/admin/playwright.config.ts `taxonomyTestDir`: bddgen generates the
      // `taxonomy` project from the spec scenarios under featuresRoot.
      /^apps\/docs\/content\/specs\/features\/.*\.feature$/,
    ],
  },
  "api-e2e": {
    packages: ["@ds/api"],
    extraInputs: [
      ...API_STAND,
      // Started or mounted by the job's own steps.
      /^infra\/dev-stand\/sms-sink\/server\.mjs$/,
      /^infra\/deploy\/compose\/data-prod\/pg-boundary\/agent-ro-boundary\.sql$/,
      /^tools\/ci\/(?:assert-no-skipped-e2e\.ts|postgres-deadlocks\.mjs)$/,
      /^tools\/scripts\/(?:api-e2e-diagnostics|otp-delivery-diagnostic)\.mjs$/,
      // apps/api/test/db/agent-ro.e2e-spec.ts runs the box's READ_SQL_PY.
      /^infra\/deploy\/bin\/ds-deploy-entrypoint$/,
      // apps/api/src/config/runtime-env-contract.spec.ts reads the pinned variables.
      /^infra\/deploy\/compose\/api-prod\/compose\.yml$/,
      // apps/api/test/taxonomy/archived-speakers.e2e-spec.ts scans these sources.
      /^apps\/portal\/app\/webinars\/\[slug\]\/\(event-page\)\/page\.tsx$/,
      /^packages\/design-system\/src\/blocks\/event-page-view\.ts$/,
      // apps/api/test/events/hidden-rename.e2e-spec.ts reads the SDK snapshot.
      /^packages\/api-client\/openapi\.snapshot\.json$/,
      // packages/e2e/api-probes.config.ts owns the compiled-API BDD contour.
      /^packages\/e2e\/api-probes\.config\.ts$/,
      /^packages\/e2e\/api-probes\//,
      /^packages\/e2e\/lib\/api-probe-fixtures\.ts$/,
      /^apps\/docs\/content\/specs\/features\/001-api-bootstrap-health\/001-scenarios\.feature$/,
      /^apps\/docs\/content\/specs\/features\/002-api-postgres-readiness\/002-scenarios\.feature$/,
    ],
  },
  "playwright-axe": {
    packages: ["@ds/showcase"],
    extraInputs: [PLAYWRIGHT_INSTALL],
  },
  "playwright-axe-doctor": {
    packages: ["@ds/doctor"],
    // apps/doctor/e2e/header-canvas-structure.spec.ts (#3682) reads the canvas;
    // feed-canvas-structure.spec.ts (#3728) reads the feed page canvas and the
    // card canvas it imports; home- and documents-canvas-structure.spec.ts
    // (#3757) read the home, documents-list and document page canvases;
    // account-canvas-structure-live.spec.ts (#3758) reads the R1 account canvas
    // and (#3891) the congress section canvas; events- and
    // refusal-canvas-structure.spec.ts (#3889) read the events-feed and
    // sign-in-refusal canvases below (the event-page check is live-only).
    // The header/footer checks render ds-shell with the vendored DC runtime
    // design-source/support.js (#3793). The #3798 runtime canvas loader check
    // (feed-canvas-structure.spec.ts) renders the six DS-bundle canvases and
    // every sibling / helmet script they load.
    extraInputs: [
      PLAYWRIGHT_INSTALL,
      /^design-source\/ds-shell\.dc\.html$/,
      /^design-source\/support\.js$/,
      /^design-source\/doctor-feed\.dc\.html$/,
      /^design-source\/unit-content-card\.dc\.html$/,
      /^design-source\/unit-event-card\.dc\.html$/,
      /^design-source\/academy-home\.dc\.html$/,
      /^design-source\/academy-material\.dc\.html$/,
      /^design-source\/events-feed\.dc\.html$/,
      /^design-source\/events-feed-kit\.js$/,
      /^design-source\/sign-in-refusal\.dc\.html$/,
      /^design-source\/unit-feed-card\.dc\.html$/,
      /^design-source\/unit-project-card\.dc\.html$/,
      /^design-source\/doctor-home\.dc\.html$/,
      /^design-source\/doctor-docs\.dc\.html$/,
      /^design-source\/document\.dc\.html$/,
      /^design-source\/account-profile\.dc\.html$/,
      /^design-source\/doctor-lk-congress\.dc\.html$/,
    ],
  },
  "playwright-axe-login": {
    // @ds/e2e (the shared steps) is a devDependency, so its edits reach the job
    // through the graph. apps/login/playwright.ci.config.ts `door-scenarios`
    // (#3345 item 4) generates the 003 bindings tagged `@pr-ci:login`, and the
    // scenario-coverage lint decides which bindings carry that tag.
    packages: ["@ds/login"],
    extraInputs: [
      PLAYWRIGHT_INSTALL,
      /^apps\/docs\/content\/specs\/features\/003-user-authentication\/003-scenarios\.feature$/,
      /^tools\/lint\/scenario-coverage-lint\.ts$/,
    ],
  },
  "playwright-axe-portal": {
    packages: ["@ds/portal"],
    // apps/portal/e2e/header-canvas-structure.e2e.spec.ts (#3682) reads the
    // canvas, rendered by the vendored DC runtime design-source/support.js (#3793);
    // documents- and refusal-canvas-structure.e2e.spec.ts (#3829) read the
    // Academy documents-list, document page and refusal page canvases (each
    // dc-imports ds-shell; the refusal canvas loads the DS bundle).
    extraInputs: [
      PLAYWRIGHT_INSTALL,
      /^design-source\/ds-shell\.dc\.html$/,
      /^design-source\/support\.js$/,
      /^design-source\/academy-docs\.dc\.html$/,
      /^design-source\/document\.dc\.html$/,
      /^design-source\/sign-in-refusal\.dc\.html$/,
    ],
  },
  "standalone-boot": {
    packages: ["@ds/portal", "@ds/admin", "@ds/doctor", "@ds/login"],
    extraInputs: [/^tools\/ci\/standalone-boot-check\.mjs$/],
  },
};

/** Unit tests of the tooling, run by `core` (`pnpm test:tools`). */
export const TOOLING_UNIT_TESTS = [/^tools\/(?:ci|scripts)\/[^/]+\.test\.mjs$/];

/**
 * The part of the dev stand that runs on a workstation or a cloud VM only. The rest of
 * infra/dev-stand is mounted, built or run on the stage or production boxes too.
 */
export const LOCAL_DEV_STAND = [
  "infra/dev-stand/.gitignore",
  "infra/dev-stand/centrifugo/config.json",
  "infra/dev-stand/cloud/compose.yml",
  "infra/dev-stand/cloud/minio/Dockerfile",
  "infra/dev-stand/compose.core.yml",
  "infra/dev-stand/compose.override.example.yml",
  "infra/dev-stand/idp/Caddyfile",
];

/** Settings of the agents, the editor and the design sync. */
export const AGENT_AND_EDITOR = [
  /^\.claude\//,
  /^\.codex\//,
  /^\.agents\//,
  /^\.vscode\//,
  /^\.design-sync\//,
];

/** Where an unlisted file starts every heavy job. */
const CI_AND_INFRA = /^(?:\.github|infra|tools\/ci|tools\/scripts)\//;

/**
 * Files under CI_AND_INFRA that no heavy job reads or runs. Exact paths; a
 * pattern only for a kind of file no job can use by its nature. Never a folder:
 * it would swallow the next file put there.
 */
export const HARMLESS = [
  {
    why: "prose, templates and repository settings; GitHub or a person reads them",
    paths: [
      /^(?:\.github|infra|tools\/ci|tools\/scripts)\/(?:.+\/)?[^/]+\.md$/,
      ".github/CODEOWNERS",
      ".github/agents-config.json",
      ".github/release.yml",
    ],
  },
  {
    why: "another workflow: on a pull request only ci.yml starts a heavy job",
    paths: [
      ".github/workflows/auto-deploy.yml",
      ".github/workflows/data-secret.yml",
      ".github/workflows/deploy-prod.yml",
      ".github/workflows/link-sweep.yml",
      ".github/workflows/main-candidate.yml",
      ".github/workflows/material-pages.yml",
      ".github/workflows/pgbackrest-offsite-proof.yml",
      ".github/workflows/pnpm-audit.yml",
      ".github/workflows/postgres-artifact.yml",
      ".github/workflows/pr-body-guards.yml",
      ".github/workflows/pr-track-sync.yml",
      ".github/workflows/prod-observe.yml",
      ".github/workflows/product-note-mattermost.yml",
      ".github/workflows/public-feed-entry.yml",
      ".github/workflows/recovery-custody.yml",
      ".github/workflows/registry-retention.yml",
      ".github/workflows/release-digest.yml",
      ".github/workflows/release-public-post.yml",
      ".github/workflows/release.yml",
      ".github/workflows/runtime-images.yml",
      ".github/workflows/stage.yml",
      ".github/workflows/zitadel-restore.yml",
    ],
  },
  {
    why: "unit tests of the tooling, run by `core` (`pnpm test:tools`)",
    paths: TOOLING_UNIT_TESTS,
  },
  {
    why: "scripts of the other workflows, of `caddyfile-validate` or run by hand",
    paths: [
      "tools/ci/candidate-scope.mjs",
      "tools/ci/drive-edge-log-masking.mjs",
      "tools/ci/drive-release-switch.mjs",
      "tools/ci/pnpm-audit.mjs",
      "tools/ci/post-product-note.mjs",
      "tools/ci/post-release-digest.mjs",
      "tools/ci/public-note.mjs",
      "tools/ci/validate-caddyfiles.sh",
      "tools/scripts/image-readiness.mjs",
    ],
  },
  {
    why: "the local and cloud dev stand; the jobs start their services by `docker run`",
    paths: [
      ...LOCAL_DEV_STAND,
      "infra/dev-stand/cerbos/config.yaml",
      "infra/dev-stand/cerbos/policies/.gitkeep",
      // Not its package.json: every `pnpm install` reads that one.
      "infra/dev-stand/sms-aero-adapter/server.mjs",
      "infra/dev-stand/sms-aero-adapter/server.spec.mjs",
      "infra/dev-stand/sms-aero-adapter/vitest.config.ts",
    ],
  },
  {
    why: "production and staging boxes: scripts, services, keys and settings used there",
    paths: [
      "infra/deploy/.env.example",
      "infra/deploy/api.env.example",
      "infra/deploy/bin/ds-read-entrypoint",
      "infra/deploy/bin/ds-recovery",
      "infra/deploy/bin/ds-release",
      "infra/deploy/bin/harden-ssh.sh",
      "infra/deploy/bin/install-node.sh",
      "infra/deploy/bin/rehearse-cleanup",
      "infra/deploy/bin/rehearse-migration.py",
      "infra/deploy/bin/release-driver",
      "infra/deploy/bin/restore-zitadel.py",
      "infra/deploy/cloud-init/api-prod.yaml",
      "infra/deploy/cloud-init/data-prod.yaml",
      "infra/deploy/cloud-init/stage-1.yaml",
      "infra/deploy/compose/api-prod/Caddyfile",
      "infra/deploy/compose/api-prod/api-proxy/Caddyfile",
      "infra/deploy/compose/api-prod/centrifugo/config.json",
      "infra/deploy/compose/data-prod/compose.yml",
      "infra/deploy/compose/data-prod/glitchtip/compose.yml",
      "infra/deploy/compose/data-prod/pg-boundary/agent-ro-active",
      "infra/deploy/compose/data-prod/pg-boundary/log-without-values.sql",
      "infra/deploy/compose/data-prod/pg-boundary/pg_hba.conf",
      "infra/deploy/compose/data-prod/pgbackrest/.gitattributes",
      "infra/deploy/compose/data-prod/pgbackrest/Dockerfile",
      "infra/deploy/compose/data-prod/pgbackrest/backup.sh",
      "infra/deploy/compose/data-prod/pgbackrest/cron-log.sh",
      "infra/deploy/compose/data-prod/pgbackrest/crontab",
      "infra/deploy/compose/data-prod/pgbackrest/entrypoint.sh",
      "infra/deploy/compose/data-prod/pgbackrest/lock-extend.py",
      "infra/deploy/compose/data-prod/pgbackrest/pgbackrest-offsite.sh",
      "infra/deploy/compose/data-prod/pgbackrest/pgbackrest-repo.sh",
      "infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf",
      "infra/deploy/compose/data-prod/pgbackrest/repo-check.sh",
      "infra/deploy/compose/data-prod/pgbackrest/startup-wait.sh",
      "infra/deploy/compose/data-prod/pgbackrest/wal-offsite-push.sh",
      "infra/deploy/compose/data-prod/postgres/Dockerfile",
      "infra/deploy/compose/data-prod/postgres/init.sql",
      "infra/deploy/compose/data-prod/postgres/pgbackrest-archive.sh",
      "infra/deploy/compose/data-prod/postgres/postgresql.conf",
      "infra/deploy/compose/data-prod/repo2-tunnel/known_hosts",
      "infra/deploy/compose/data-prod/repo2-tunnel/tunnel.sh",
      "infra/deploy/compose/slot/centrifugo/config.json",
      "infra/deploy/compose/slot/compose.yml",
      "infra/deploy/compose/stg-infra/Caddyfile",
      "infra/deploy/compose/stg-infra/compose.yml",
      "infra/deploy/compose/stg-infra/postgres/postgresql.conf",
      "infra/deploy/data.env.example",
      "infra/deploy/glitchtip.env.example",
      "infra/deploy/keys/api-secret-recipient.pem",
      "infra/deploy/keys/data-secret-recipient.pem",
      "infra/deploy/keys/prod-case-box.pem",
      "infra/deploy/keys/prod-read-recipient.pem",
      "infra/deploy/keys/prod-read.pub",
      "infra/deploy/recovery/custodians.txt",
      "infra/deploy/stage.env.example",
      "infra/deploy/tmpfiles.d/ds-rehearsal.conf",
      "infra/deploy/zitadel.env.example",
    ],
  },
  {
    why: "terraform input, applied by hand",
    paths: [
      /^infra\/deploy\/terraform\/[^/]+\.tf$/,
      "infra/deploy/terraform/.gitignore",
      "infra/deploy/terraform/.terraform.lock.hcl",
    ],
  },
  {
    why: "the PostgreSQL 18 upgrade rehearsal, run by hand",
    paths: [
      "infra/rehearsal/pg18/evidence-2026-09-09.json",
      "infra/rehearsal/pg18/fixture.sql",
      "infra/rehearsal/pg18/integrity.sql",
    ],
  },
];
const isHarmless = (path) =>
  HARMLESS.some(({ paths }) =>
    paths.some((entry) =>
      entry instanceof RegExp ? entry.test(path) : entry === path,
    ),
  );

/**
 * Docs-class paths: the same set the `code` classifier ignores. Applied ONLY
 * to files no workspace package owns — inside a package any extension
 * (`.md` legal documents, an authz matrix) can be a runtime or test input.
 */
const DOCS_CLASS = [/\.md$/, /^apps\/docs\/content\//, /^design-source\//];

/**
 * Shared build/CI inputs every heavy job consumes (install, toolchain, the
 * workflow itself, the `changes` job that gates them, images).
 */
const FULL_RUN_PATHS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^turbo\.json$/,
  /^tsconfig[^/]*\.json$/,
  /^\.npmrc$/,
  /^\.nvmrc$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^\.github\/actions\/checkout-tree\//,
  /^tools\/ci\/(?:affected-areas|discipline-changes|scenario-changes)\.mjs$/,
  // Read by every `pnpm install`.
  /^infra\/dev-stand\/sms-aero-adapter\/package\.json$/,
  // Read by an api test and named by the code all browser tiers share (@ds/e2e).
  /^infra\/dev-stand\/\.env\.example$/,
  /(?:^|\/)Dockerfile[^/]*$/,
  /\.dockerfile$/,
  /(?:^|\/)\.dockerignore$/,
  /(?:^|\/)(?:docker-)?compose[^/]*\.ya?ml$/,
];

/**
 * Paths outside every workspace package that no heavy job reads: agent
 * configuration, changeset entries, editor settings, and repo tooling other
 * than tools/ci + tools/scripts (CI_AND_INFRA).
 * Any other unowned path fails open.
 */
const NO_HEAVY_IMPACT = [...AGENT_AND_EDITOR, /^\.changeset\//, /^tools\//];

/** `packages:` entries of pnpm-workspace.yaml; refuses globs it cannot expand exactly. */
export function parseWorkspacePatterns(yaml) {
  const patterns = [];
  let inPackages = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    const entry = inPackages && line.match(/^\s+-\s+(.+?)\s*$/);
    if (!entry) continue;
    const pattern = entry[1].replace(/^(["'])(.*)\1$/, "$2");
    if (
      pattern.startsWith("!") ||
      /\*\*|\*./.test(pattern) ||
      /[?[{]/.test(pattern)
    )
      throw new Error(`unsupported workspace pattern '${pattern}'`);
    patterns.push(pattern.replace(/\/$/, ""));
  }
  if (patterns.length === 0)
    throw new Error("no workspace patterns in pnpm-workspace.yaml");
  return patterns;
}

function patternMatchesDir(pattern, dir) {
  if (pattern.endsWith("/*")) {
    const parent = pattern.slice(0, -2);
    return (
      dir.startsWith(`${parent}/`) &&
      !dir.slice(parent.length + 1).includes("/")
    );
  }
  return dir === pattern;
}

/**
 * Builds the workspace graph from `{ "<dir>/package.json": manifest }`, keeping
 * only manifests whose dir a workspace pattern selects.
 */
export function workspaceFromManifests(patterns, manifests) {
  const packages = [];
  for (const [file, manifest] of Object.entries(manifests)) {
    const dir = file.replace(/\/package\.json$/, "");
    if (!patterns.some((pattern) => patternMatchesDir(pattern, dir))) continue;
    if (!manifest.name) throw new Error(`${file} has no name`);
    packages.push({ name: manifest.name, dir, manifest });
  }
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const dependents = new Map(packages.map((pkg) => [pkg.name, new Set()]));
  for (const pkg of packages) {
    for (const field of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ]) {
      for (const dep of Object.keys(pkg.manifest[field] ?? {})) {
        if (byName.has(dep)) dependents.get(dep).add(pkg.name);
      }
    }
  }
  // Longest dir first, so a nested package wins over an enclosing one.
  const byDir = [...packages].sort((a, b) => b.dir.length - a.dir.length);
  return { byName, byDir, dependents };
}

function allJobs(value) {
  return Object.fromEntries(Object.keys(HEAVY_JOBS).map((job) => [job, value]));
}

/**
 * @returns {{ fullRun: string | null, affected: string[], jobs: Record<string, boolean> }}
 */
export function classifyAffectedAreas({ event, paths, workspace }) {
  const full = (reason) => ({
    fullRun: reason,
    affected: [],
    jobs: allJobs(true),
  });
  if (event !== "pull_request")
    return full(`event '${event}' is not a pull_request`);
  if (paths.length === 0) return full("empty changed-file set");

  // A renamed/removed mapped package would otherwise skip its job on every PR
  // silently; throwing makes the caller fail open instead.
  for (const [job, { packages }] of Object.entries(HEAVY_JOBS)) {
    for (const name of packages) {
      if (!workspace.byName.has(name))
        throw new Error(`HEAVY_JOBS['${job}'] names unknown package ${name}`);
    }
  }

  const changed = new Set();
  const extraHits = new Set();
  for (const path of paths) {
    // PR screenshot evidence; no job has it in its tree (checkout-tree).
    if (path.startsWith(".github/ui-evidence/")) continue;
    const readers = Object.keys(HEAVY_JOBS).filter((job) =>
      HEAVY_JOBS[job].extraInputs.some((re) => re.test(path)),
    );
    for (const job of readers) extraHits.add(job);
    if (CI_AND_INFRA.test(path) && (readers.length > 0 || isHarmless(path)))
      continue;
    if (FULL_RUN_PATHS.some((re) => re.test(path)))
      return full(`shared build/CI input changed: ${path}`);
    if (CI_AND_INFRA.test(path))
      return full(`CI or infra file nobody has classified: ${path}`);
    // Owner first: inside a package every extension counts as that package.
    const owner = workspace.byDir.find((pkg) => path.startsWith(`${pkg.dir}/`));
    if (owner) {
      changed.add(owner.name);
      continue;
    }
    if (DOCS_CLASS.some((re) => re.test(path))) continue;
    if (NO_HEAVY_IMPACT.some((re) => re.test(path))) continue;
    return full(`no workspace package owns ${path}`);
  }

  const affected = new Set(changed);
  const queue = [...changed];
  while (queue.length > 0) {
    for (const dependent of workspace.dependents.get(queue.pop()) ?? []) {
      if (!affected.has(dependent)) {
        affected.add(dependent);
        queue.push(dependent);
      }
    }
  }

  const jobs = Object.fromEntries(
    Object.entries(HEAVY_JOBS).map(([job, { packages }]) => [
      job,
      extraHits.has(job) || packages.some((name) => affected.has(name)),
    ]),
  );
  return { fullRun: null, affected: [...affected].sort(), jobs };
}

export function outputLines(result) {
  return Object.keys(result.jobs)
    .sort()
    .map((job) => `run-${job}=${result.jobs[job]}`);
}

function git(args) {
  const run = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  return run.stdout;
}

/** Reads the workspace graph from the manifests committed at `ref`. */
export function readWorkspaceAt(ref) {
  const patterns = parseWorkspacePatterns(
    git(["show", `${ref}:pnpm-workspace.yaml`]),
  );
  const manifests = {};
  for (const file of git(["ls-tree", "-r", "--name-only", "-z", ref]).split(
    "\0",
  )) {
    if (!file.endsWith("/package.json")) continue;
    const dir = file.slice(0, -"/package.json".length);
    if (!patterns.some((pattern) => patternMatchesDir(pattern, dir))) continue;
    manifests[file] = JSON.parse(git(["show", `${ref}:${file}`]));
  }
  return workspaceFromManifests(patterns, manifests);
}

function changedPaths(base, head) {
  return git(["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`])
    .split("\0")
    .filter(Boolean);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const arg = (flag) => {
    const at = process.argv.indexOf(flag);
    return at === -1 ? undefined : process.argv[at + 1];
  };
  const dryRun = arg("--base") !== undefined;
  const event = dryRun ? "pull_request" : process.env.EVENT_NAME;
  const base = arg("--base") ?? process.env.BASE_SHA;
  const head = arg("--head") ?? process.env.HEAD_SHA ?? "HEAD";
  // CI tests the merge ref, so the graph is read there (GRAPH_SHA =
  // github.sha): a dependency edge main gained after the branch point counts.
  const graphRef = arg("--graph") ?? process.env.GRAPH_SHA ?? head;

  let result;
  try {
    result =
      event === "pull_request"
        ? classifyAffectedAreas({
            event,
            paths: changedPaths(base, head),
            workspace: readWorkspaceAt(graphRef),
          })
        : classifyAffectedAreas({ event, paths: [], workspace: null });
  } catch (error) {
    result = {
      fullRun: `classifier error: ${error.message}`,
      affected: [],
      jobs: allJobs(true),
    };
  }

  const lines = outputLines(result);
  const summary = [
    result.fullRun
      ? `Heavy e2e: FULL run — ${result.fullRun}`
      : `Heavy e2e: affected packages: ${result.affected.join(", ") || "(none)"}`,
    ...lines,
  ];
  console.log(summary.join("\n"));
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
}
