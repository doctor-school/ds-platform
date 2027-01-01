// tools/deploy/ci-gate.mjs — the green-CI pre-flight of a prod release (Issue
// #2077), shared by the workstation path (`prod.mjs`) and the release workflow's
// runner pre-flight (`release-runner.mjs`, #3158). The decision logic is pure;
// the one board query (`fetchDeployCiBoard`) takes its `gh` runner injected, so
// both seams are unit-testable without the network.
//
// WHY a provenance filter. A commit's check-run board carries rows from every
// check suite GitHub attached to the SHA — including workflows GitHub itself
// injects on the default branch ("Dependabot Updates", code scanning). Those
// are not repo-owned CI, cannot be re-run from the Checks UI, and a `failure`
// there is not a statement about the code. On main a0ddf421 exactly one such
// row (`Dependabot`, failure) reddened an otherwise fully green board and the
// deploy pre-flight refused to ship.
//
// The rule is STRUCTURAL, never a name allow-list (the merge-gate TOTAL rule,
// #1253 / retro 29f490ed F1: check NAMES must never influence a verdict). The
// discriminator is the workflow run's `path`: repo-owned workflows live under
// `.github/workflows/`, GitHub-injected dynamic ones under `dynamic/`. The
// join key check-run -> workflow run is `check_suite.id` <-> `check_suite_id`.
//
// Fail-closed everywhere: a suite whose provenance cannot be established (no
// matching workflow run) is KEPT and still blocks; only a positively-identified
// non-`.github/workflows/` path, ignored path or `workflow_run` event drops a suite.
//
// The images, the CI, the originals and the stage suite of a `main` commit are jobs of one
// `main-candidate.yml` run (#5127, #5178), attached to the commit they test: all of them
// gate here. Every caller also requires the `stage-suite` commit status, apart from this
// verdict (a break-glass hotfix: the PC stage check). A commit whose run was replaced
// while it waited has a `cancelled` run with no job: red (`runsWithoutVerdict`).
//
// WHY the event (#4761). A `workflow_run` run attaches its check-runs to the `main` head
// of its moment, not to the commit it tests: its red is another commit's and no re-run on
// this SHA could clear it. No gating workflow starts that way since #5127; the stage
// runs before it stay attached to the commits of that time.

import { spawnSync } from "node:child_process";

const REPO_WORKFLOW_PREFIX = ".github/workflows/";

/**
 * The release workflow itself (#3158). Its runs attach check-runs to the SHA they
 * release (the running pre-flight, an earlier failed attempt): they are not CI and
 * are dropped by workflow PATH, the same structural rule as the injected suites.
 */
export const DEPLOY_PROD_WORKFLOW_PATH = ".github/workflows/deploy-prod.yml";

/**
 * The changesets workflow (#3684). Its `release` job maintains the «Version
 * Packages» PR on every push to main; a red run there is a changesets / PR-bot
 * fault and says nothing about whether the SHA is fit for prod, so it is dropped
 * by workflow PATH as well. The images the release ships are deliberately NOT here:
 * they keep gating, in the Main candidate run or in a `runtime-images.yml` run.
 */
export const RELEASE_WORKFLOW_PATH = ".github/workflows/release.yml";

/**
 * Registry pruning after a Main candidate run (#3684). Bookkeeping on the image
 * registry: a red run says nothing about the SHA, so it is dropped by path too.
 */
export const REGISTRY_RETENTION_WORKFLOW_PATH =
  ".github/workflows/registry-retention.yml";

/**
 * Recovery custody (#3662). A scheduled read of the prod boxes' custody state,
 * not a test of the SHA: a scheduled run attaches its check-run to whatever
 * `main` head is current, so its red says nothing about that SHA — and counting
 * it would refuse the very release that fixes the boxes. Its own red is the
 * custody alarm, visible in Actions; it is dropped by path here.
 */
export const RECOVERY_CUSTODY_WORKFLOW_PATH =
  ".github/workflows/recovery-custody.yml";

/**
 * The continuous-deployment trigger (#4761). Each `workflow_run` run attaches its
 * check-runs to the `main` head — the SHA it may be about to release: counted as CI,
 * its own running job would refuse that release. It tests nothing about the SHA.
 */
export const AUTO_DEPLOY_WORKFLOW_PATH = ".github/workflows/auto-deploy.yml";

/**
 * Prod reads (#4761). An operator's dispatched read of the prod boxes, not a test of
 * the SHA: its run attaches to whatever `main` head is current, so its red says nothing
 * about that SHA, and its end would not tell the trigger that CI ended.
 */
export const PROD_OBSERVE_WORKFLOW_PATH = ".github/workflows/prod-observe.yml";

/**
 * Box secrets (#4761). An operator's dispatched change of a prod box's env, attached to
 * the current `main` head: its red is the operation's, not the SHA's. A release does not
 * need this gate to keep off a running one — the boxes refuse it themselves (the
 * `ds-release` lease, the data box's live-unit check).
 */
export const DATA_SECRET_WORKFLOW_PATH = ".github/workflows/data-secret.yml";

/** #4932: an operator's restore of the IdP database; as a box secret change, its red is its own. */
export const ZITADEL_RESTORE_WORKFLOW_PATH =
  ".github/workflows/zitadel-restore.yml";

/**
 * The release's announcements (#4761): the Mattermost digest and the public post. They
 * tell about a release already made; a red or running one says nothing about the SHA it
 * attaches to.
 */
export const RELEASE_DIGEST_WORKFLOW_PATH =
  ".github/workflows/release-digest.yml";
export const RELEASE_PUBLIC_POST_WORKFLOW_PATH =
  ".github/workflows/release-public-post.yml";

/** #3374: a registry outage during the scheduled audit is independent of release readiness. */
export const PNPM_AUDIT_WORKFLOW_PATH = ".github/workflows/pnpm-audit.yml";

/**
 * Repo workflows whose check-runs are not CI for the prod pre-flight — the set
 * every caller (`prod.mjs`, `release-runner.mjs`, `auto-deploy.mjs`) passes as
 * `ignoreWorkflowPaths`. A workflow that can attach to a `main` commit is either here or
 * wakes `auto-deploy.yml` when it ends (pinned by tools/ci/auto-deploy-workflow.test.mjs).
 */
export const NON_CI_WORKFLOW_PATHS = Object.freeze([
  DEPLOY_PROD_WORKFLOW_PATH,
  RELEASE_WORKFLOW_PATH,
  REGISTRY_RETENTION_WORKFLOW_PATH,
  RECOVERY_CUSTODY_WORKFLOW_PATH,
  AUTO_DEPLOY_WORKFLOW_PATH,
  PROD_OBSERVE_WORKFLOW_PATH,
  DATA_SECRET_WORKFLOW_PATH,
  ZITADEL_RESTORE_WORKFLOW_PATH,
  RELEASE_DIGEST_WORKFLOW_PATH,
  RELEASE_PUBLIC_POST_WORKFLOW_PATH,
  PNPM_AUDIT_WORKFLOW_PATH,
]);

/** Conclusions the deploy gate accepts as "not red". Unchanged from the
 *  pre-#2077 inline logic — deliberately neither tightened nor loosened. */
const GOOD_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

/** Whether a workflow run is CI of the commit it is attached to (see the header). */
function isCiRun(wr, ignored) {
  const path = String(wr?.path ?? "");
  return (
    path.startsWith(REPO_WORKFLOW_PREFIX) &&
    !ignored.has(path) &&
    wr.event !== "workflow_run"
  );
}

/**
 * Partition check-suite ids by workflow provenance: a run of a repo workflow that is
 * not ignored and was not started by `workflow_run` keeps its suite.
 *
 * @param {Array<{check_suite_id?: number|string, path?: string,
 *   event?: string}>} workflowRuns
 * @param {{ignoreWorkflowPaths?: string[]}} [options] repo workflow paths whose
 *   suites are dropped as well (exact path match).
 * @returns {{keep: Set<string>, dropped: Map<string, string>}} `dropped` maps a
 *   suite id to the workflow `path` that identified it.
 */
export function repoWorkflowSuiteFilter(
  workflowRuns,
  { ignoreWorkflowPaths = [] } = {},
) {
  const ignored = new Set(ignoreWorkflowPaths);
  const keep = new Set();
  const dropped = new Map();
  for (const wr of workflowRuns || []) {
    const suiteId = wr?.check_suite_id;
    if (suiteId === undefined || suiteId === null) continue;
    const path = typeof wr.path === "string" ? wr.path : "";
    if (isCiRun(wr, ignored)) {
      keep.add(suiteId);
      dropped.delete(suiteId);
    } else if (!keep.has(suiteId)) {
      dropped.set(suiteId, path);
    }
  }
  return { keep, dropped };
}

/**
 * Drop check-runs of a suite positively identified as no CI of this commit.
 *
 * @param {Array<object>} checkRuns rows of `commits/<sha>/check-runs`
 * @param {Array<object>} workflowRuns rows of `actions/runs?head_sha=<sha>`
 * @param {{ignoreWorkflowPaths?: string[]}} [options] see repoWorkflowSuiteFilter
 * @returns {{runs: Array<object>, dropped: string[]}} `dropped` is a list of
 *   `"<name> (<path>)"` strings for logging.
 */
export function filterCheckRunsToRepoWorkflows(
  checkRuns,
  workflowRuns,
  options,
) {
  const { dropped: droppedSuites } = repoWorkflowSuiteFilter(
    workflowRuns,
    options,
  );
  const runs = [];
  const dropped = [];
  for (const r of checkRuns || []) {
    const suiteId = suiteOf(r);
    if (
      suiteId !== undefined &&
      suiteId !== null &&
      droppedSuites.has(suiteId)
    ) {
      dropped.push(`${r.name} (${droppedSuites.get(suiteId)})`);
      continue;
    }
    runs.push(r);
  }
  return { runs, dropped };
}

const suiteOf = (checkRun) =>
  checkRun?.check_suite?.id ?? checkRun?.check_suite_id;

/**
 * What the check-runs alone do not show (#4761): a run that waits in its concurrency
 * group, or was cancelled there, has no check-run at all, and between two jobs every
 * listed check-run is complete. Without this a SHA whose CI never ran reads green.
 *
 * Nor do they show a re-run that ended before it started: its failed jobs leave the
 * listing and the first attempt's successes stay (#3264). `main-candidate` keeps one
 * waiting run, so a push replaces a waiting re-run as a matter of course (#5127). A
 * run's own conclusion is its last attempt's: it counts unless a run of the same
 * workflow passed, or a red check-run of the run (`redSuites`) already names the cause.
 *
 * @returns {{pending: string[], red: string[]}} workflow names; red as `name=conclusion`.
 */
function runsWithoutVerdict(
  checkRuns,
  workflowRuns,
  { ignoreWorkflowPaths, redSuites },
) {
  const ignored = new Set(ignoreWorkflowPaths);
  const reported = new Set((checkRuns || []).map(suiteOf));
  const byPath = new Map();
  for (const wr of workflowRuns || []) {
    if (!isCiRun(wr, ignored) || !wr.status) continue;
    byPath.set(wr.path, [...(byPath.get(wr.path) ?? []), wr]);
  }
  const pending = [];
  const red = [];
  for (const runs of byPath.values()) {
    const open = runs.find((r) => r.status !== "completed");
    if (open) {
      pending.push(open.name);
      continue;
    }
    const passed = (r) =>
      GOOD_CONCLUSIONS.has(r.conclusion) && reported.has(r.check_suite_id);
    if (runs.some((r) => passed(r) || redSuites.has(r.check_suite_id)))
      continue;
    const last = runs.reduce((a, b) => (b.id > a.id ? b : a));
    if (!GOOD_CONCLUSIONS.has(last.conclusion))
      red.push(`${last.name}=${last.conclusion}`);
  }
  return { pending, red };
}

/**
 * The deploy pre-flight verdict for one SHA.
 *
 * Groups the surviving rows by check name, takes the LATEST run per name (a
 * passing re-run wins over an older failure) and requires every latest run to
 * be `completed` with a good conclusion; a workflow run that has not ended, or whose
 * check-runs do not show how it ended, counts by its own state.
 *
 * @returns {{state: "empty"|"red"|"pending"|"green", red: string[],
 *   pending: string[], dropped: string[], count: number}}
 */
export function classifyDeployCheckRuns(checkRuns, workflowRuns, options) {
  const { runs, dropped } = filterCheckRunsToRepoWorkflows(
    checkRuns,
    workflowRuns,
    options,
  );

  const latest = new Map();
  for (const r of runs) {
    const key = r.name;
    const ts = Date.parse(r.completed_at || r.started_at || 0) || 0;
    const prev = latest.get(key);
    if (!prev || ts >= prev._ts) latest.set(key, { ...r, _ts: ts });
  }

  const isRed = (r) =>
    r.status === "completed" && !GOOD_CONCLUSIONS.has(r.conclusion);
  const { red, pending } = runsWithoutVerdict(checkRuns, workflowRuns, {
    ignoreWorkflowPaths: options?.ignoreWorkflowPaths ?? [],
    redSuites: new Set([...latest.values()].filter(isRed).map(suiteOf)),
  });
  for (const r of latest.values()) {
    if (r.status !== "completed") pending.push(r.name);
    else if (isRed(r)) red.push(`${r.name}=${r.conclusion}`);
  }

  const count = latest.size;
  let state;
  if (pending.length) state = "pending";
  else if (red.length) state = "red";
  else if (count === 0) state = "empty";
  else state = "green";

  return { state, red, pending, dropped, count };
}

function ghCapture(cmd, args) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(
      `\`${cmd} ${args.slice(0, 3).join(" ")}\` exited ${r.status}: ${(r.stderr || r.stdout || "").trim()}`,
    );
  }
  return (r.stdout || "").trim();
}

const jsonLines = (raw) =>
  String(raw ?? "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));

/**
 * The two GitHub boards the verdict judges: the commit's check-runs and the SHA's
 * workflow runs (their `path` is the provenance). Throws on either query failing —
 * without provenance, judging the unfiltered board would re-introduce #2077.
 *
 * @param {{sha: string, repo: string, run?: (cmd: string, args: string[]) => string}} opts
 * @returns {{checkRuns: object[], workflowRuns: object[]}}
 */
export function fetchDeployCiBoard({ sha, repo, run = ghCapture }) {
  let checkRuns;
  try {
    checkRuns = jsonLines(
      run("gh", [
        "api",
        "--paginate",
        `repos/${repo}/commits/${sha}/check-runs`,
        "-q",
        ".check_runs[] | {name,status,conclusion,started_at,completed_at,check_suite_id:.check_suite.id}",
      ]),
    );
  } catch (e) {
    throw new Error(`could not query CI check-runs via gh: ${e.message}`, {
      cause: e,
    });
  }
  let workflowRuns;
  try {
    workflowRuns = jsonLines(
      run("gh", [
        "api",
        "--paginate",
        `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`,
        "-q",
        ".workflow_runs[] | {id,name,path,event,status,conclusion,check_suite_id}",
      ]),
    );
  } catch (e) {
    throw new Error(
      `could not query workflow runs via gh (provenance unknown): ${e.message}`,
      { cause: e },
    );
  }
  return { checkRuns, workflowRuns };
}

/** The refusal line for a non-green verdict, or `null` when CI is green. */
export function ciVerdictProblem(verdict, sha) {
  const short = String(sha).slice(0, 12);
  switch (verdict.state) {
    case "green":
      return null;
    case "empty":
      return `no repo-owned CI check-runs reported for ${short} yet — wait for CI to run.`;
    case "pending":
      return `CI still running for ${short}: ${verdict.pending.join(", ")}`;
    case "red":
      return `CI is RED for ${short}: ${verdict.red.join(", ")}`;
    default:
      return `CI verdict for ${short} is unknown (${verdict.state})`;
  }
}
