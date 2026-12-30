#!/usr/bin/env node
// tools/ci/candidate-scope.mjs — does this commit of `main` need images and a stage run
// (#5178; release-cycle spec §10.12 item 3)? The job `plan` of runtime-images.yml asks it
// in a Main candidate run.
//
// The base is the newest first-parent ancestor with a green `stage-suite`, found by the
// walk of `pnpm release:lane`. The files are those that differ between the two trees, both
// sides of a rename included. A change whose own candidate was red, cancelled or replaced
// is therefore still in the range. The CI of the base has to be green as well, by the
// verdict of the release pre-flight: otherwise the base cannot be released, and a commit
// that repairs its CI must become the candidate itself.
//
// `needed=false` only when INERT holds every file of the range. INERT lists paths proven
// to reach neither production nor the stage suite; candidate-scope.test.mjs repeats that
// proof over the tree. Every other path, and every doubt, is `needed=true`: no base, a
// base whose CI is not green, a failed or late read, an empty list, any error. A run started again as a whole (attempt 2
// and later) is also full: that is how a person gets images and a verdict for a commit
// that was skipped.
//
//   node tools/ci/candidate-scope.mjs
//     In Actions: env SHA, GITHUB_REPOSITORY, GITHUB_RUN_ATTEMPT, GH_TOKEN. Writes
//     `needed=` to $GITHUB_OUTPUT and one line to $GITHUB_STEP_SUMMARY.
//   node tools/ci/candidate-scope.mjs --sha <40-hex sha>
//     The same decision for any commit of `main`, on a full clone with `gh`.
//   node tools/ci/candidate-scope.mjs --replay <UTC time, 2026-12-14T00:00:00Z>
//     Every commit of origin/main since then that has a verdict: which would be skipped.

import { execFile, execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { promisify } from "node:util";

import {
  NON_CI_WORKFLOW_PATHS,
  classifyDeployCheckRuns,
  fetchDeployCiBoard,
} from "../deploy/ci-gate.mjs";
import {
  execSpawn,
  ghVia,
  mainHistoryFromApi,
  stageSuiteState,
} from "../deploy/lib/github-release-facts.mjs";
import { isMain } from "../deploy/lib/is-main.mjs";
import {
  STAGE_SUITE_WALK_DEPTH,
  newestGreenStageSuite,
} from "../deploy/lib/registry-retention.mjs";
import {
  AGENT_AND_EDITOR,
  LOCAL_DEV_STAND,
  TOOLING_UNIT_TESTS,
} from "./affected-areas.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/;
/** The whole decision; the job's own limit is longer. */
const TIMEOUT_MS = 4 * 60_000;

/** `except` takes single files out of the patterns beside it. */
export const INERT = [
  {
    why: "documentation: `.dockerignore` keeps `*.md` out of every image, and no app that ships reads apps/docs. The suite reads its .feature and .json files, and the one design document below",
    paths: [/^apps\/docs\/content\/.+\.mdx?$/],
    // apps/admin/e2e/recording-attachment/steps.ts asserts its text.
    except: [
      "apps/docs/content/specs/features/014-event-recordings/014-design.md",
    ],
  },
  {
    why: "instructions and records for people and agents",
    paths: ["AGENTS.md", "CLAUDE.md", "DEBT.md", "README.md"],
  },
  { why: "agent, editor and design-sync settings", paths: AGENT_AND_EDITOR },
  {
    why: "changeset entries: only release.yml reads them, for the Version Packages PR, whose merge changes package.json",
    paths: [/^\.changeset\/[^/]+\.md$/],
  },
  {
    why: "GitHub templates and PR screenshots",
    paths: [/^\.github\/(?:.+\/)?[^/]+\.md$/, /^\.github\/ui-evidence\//],
  },
  {
    why: "workflows that check pull requests, links and dependencies",
    paths: [
      ".github/workflows/link-sweep.yml",
      ".github/workflows/pnpm-audit.yml",
      ".github/workflows/pr-body-guards.yml",
      ".github/workflows/pr-track-sync.yml",
    ],
  },
  { why: "unit tests that only the CI runs", paths: TOOLING_UNIT_TESTS },
  {
    why: "the dev stand on a workstation or a cloud VM",
    paths: [...LOCAL_DEV_STAND, /^infra\/dev-stand\/.+\.md$/],
  },
  {
    why: "developer tooling: session start, tracker, hooks, local stand, team chat",
    paths: [
      "tools/agent-bootstrap.ts",
      "tools/backlog-triage.ts",
      "tools/context-freshness.ts",
      "tools/main-sync.ts",
      "tools/project-reality.ts",
      "tools/setup-project-board.ts",
      "tools/track-queues.ts",
      /^tools\/agent\//,
      /^tools\/dev\//,
      /^tools\/gh\//,
      /^tools\/hooks\//,
      /^tools\/team-chat\//,
    ],
    // tools/public-notes/release-post.mjs posts a release with them.
    except: [
      "tools/gh/mode-a-verdict.mjs",
      "tools/gh/review-body.mjs",
      "tools/team-chat/clients.mjs",
      "tools/team-chat/telegram-send.mjs",
    ],
  },
  {
    why: "queries a person runs by hand over the old platform's data",
    paths: [/^tools\/old-platform\/audit\//],
  },
  {
    why: "lint guards of the CI, their tests and approvals",
    paths: [
      "tools/lint/ui-approved-sources.json",
      /^tools\/lint\/[^/]+-lint\.ts$/,
      /^tools\/lint\/guard-tests\/[^/]+\.spec\.ts$/,
    ],
    // apps/admin/e2e/steps/edit-audit-contracts.steps.ts runs it.
    except: ["tools/lint/audit-coverage-lint.ts"],
  },
];

const matches = (entries, path) =>
  entries.some((entry) =>
    entry instanceof RegExp ? entry.test(path) : entry === path,
  );

export function isInert(path) {
  // Every `pnpm install` reads the manifests, that of an image build too.
  if (/(?:^|\/)package\.json$/.test(path)) return false;
  return INERT.some(
    ({ paths, except = [] }) => matches(paths, path) && !matches(except, path),
  );
}

/** @returns {{needed: boolean, forcing: string[]}} `forcing`: the files outside INERT */
export function scopeOfFiles(files) {
  const forcing = files.filter((file) => !isInert(file));
  return { needed: files.length === 0 || forcing.length > 0, forcing };
}

/** The files that differ between two commits; the two trees only, never the merge base. */
export async function changedFiles(base, commit, { cwd } = {}) {
  const { stdout } = await promisify(execFile)(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", base, commit, "--"],
    { cwd, maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout.split("\0").filter(Boolean);
}

/** On a runner's shallow clone: the base's trees come first, without file contents. */
async function fetchAndDiff(base, commit) {
  await promisify(execFile)("git", [
    "fetch",
    "--quiet",
    "--no-tags",
    "--depth=1",
    "--filter=blob:none",
    "origin",
    base,
    commit,
  ]);
  return changedFiles(base, commit);
}

/** The CI verdict of a commit, the one its release would get. */
export function ciOf(repo, sha, fetchBoard = fetchDeployCiBoard) {
  const { checkRuns, workflowRuns } = fetchBoard({
    repo,
    sha,
    // A synchronous call: the time limit of the whole decision cannot stop it.
    run: (cmd, args) =>
      execFileSync(cmd, args, {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 60_000,
      }),
  });
  return classifyDeployCheckRuns(checkRuns, workflowRuns, {
    ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
  });
}

const short = (sha) => sha.slice(0, 9);
/** A file name inside one line of Markdown. */
const quoted = (file) =>
  `\`${file.replace(/[\p{Cc}`]/gu, "?").slice(0, 200)}\``;

async function judge({ repo, sha, gh, diff, readCi, attempt }) {
  const full = (why) => ({ needed: true, line: `Full run: ${why}` });
  if (!FULL_SHA.test(String(sha ?? ""))) return full("no full commit SHA");
  if (Number(attempt) > 1) return full("the run was started again by hand");
  const history = await mainHistoryFromApi(repo, {
    from: sha,
    minimum: STAGE_SUITE_WALK_DEPTH + 1,
    gh,
  });
  if (history[0] !== sha)
    return full("GitHub's history does not start at this commit");
  const walk = await newestGreenStageSuite(history.slice(1), (commit) =>
    stageSuiteState(repo, commit, gh),
  );
  if (walk.unreadable)
    return full(`the stage-suite of ${short(walk.unreadable.sha)} is unread`);
  if (!walk.greenSha)
    return full(
      `no green stage-suite in ${walk.walked} commits before this one`,
    );
  const base = short(walk.greenSha);
  const files = await diff(walk.greenSha, sha);
  const { needed, forcing } = scopeOfFiles(files);
  if (files.length === 0) return full(`no changed file since ${base}`);
  if (needed) {
    const rest = forcing.length > 5 ? ` and ${forcing.length - 5} more` : "";
    return full(
      `since the green candidate ${base} these files can reach production or the stage suite: ${forcing.slice(0, 5).map(quoted).join(", ")}${rest}`,
    );
  }
  const ci = await readCi(walk.greenSha);
  if (ci.state !== "green")
    return full(
      `the CI of the candidate ${base} is ${ci.state ?? "unread"}, so it cannot be released`,
    );
  return {
    needed: false,
    line: `No images, no stage suite: none of the ${files.length} files changed since the green candidate ${base} reaches production or the stage suite. This commit is no release candidate.`,
  };
}

/** @returns {Promise<{needed: boolean, line: string}>} never rejects */
export async function decideScope({ timeoutMs = TIMEOUT_MS, ...facts }) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), timeoutMs);
  });
  try {
    return await Promise.race([judge(facts), late]);
  } catch (error) {
    const why = String(error?.message ?? error).split("\n")[0];
    return { needed: true, line: `Full run: the range is unread (${why})` };
  } finally {
    clearTimeout(timer);
  }
}

/** The rule over the past: the range of each commit with a verdict. */
async function replay(repo, since, gh) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(since))
    // git reads a bare date as that day at the present time of day.
    throw new Error("--replay needs a UTC time, as 2026-12-14T00:00:00Z");
  const log = async (...args) => {
    const { stdout } = await promisify(execFile)(
      "git",
      ["log", "--first-parent", ...args, "origin/main"],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout.split("\n").filter(Boolean);
  };
  const inWindow = (await log(`--since=${since}`, "--format=%H")).length;
  // The commits before the window hold the bases of its first ranges.
  const list = (await log(`-${inWindow + 60}`, "--format=%H %s")).map(
    (line) => ({ sha: line.slice(0, 40), title: line.slice(41) }),
  );
  const each = async (items, work) => {
    const queue = [...items];
    const worker = async () => {
      while (queue.length > 0) await work(queue.shift());
    };
    await Promise.all(Array.from({ length: 12 }, worker));
  };
  await each(list, async (c) => {
    c.state = await stageSuiteState(repo, c.sha, gh);
  });
  const judged = list
    .slice(0, inWindow)
    .filter((c) => ["success", "failure"].includes(c.state));
  await each(judged, async (c) => {
    c.base = list
      .slice(list.indexOf(c) + 1)
      .find((b) => b.state === "success")?.sha;
    if (c.base) c.scope = scopeOfFiles(await changedFiles(c.base, c.sha));
  });
  const inert = judged.filter((c) => c.scope?.needed === false);
  for (const c of inert) c.ci = ciOf(repo, c.base).state;
  const skipped = inert.filter((c) => c.ci === "green");
  console.log(
    `${inWindow} commits since ${since}, ${judged.length} with a verdict, ${judged.filter((c) => !c.base).length} of them without a base; skipped: ${skipped.length}`,
  );
  for (const c of skipped)
    console.log(`${short(c.sha)} (since ${short(c.base)}) ${c.title}`);
  for (const c of inert.filter((c) => c.ci !== "green"))
    console.log(
      `full run, the CI of ${short(c.base)} is ${c.ci}: ${short(c.sha)} ${c.title}`,
    );
}

async function main() {
  const argument = (flag) => {
    const at = process.argv.indexOf(flag);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  const repo = process.env.GITHUB_REPOSITORY || "doctor-school/ds-platform";
  const gh = ghVia(execSpawn);
  const since = argument("--replay");
  if (since) return replay(repo, since, gh);

  const byHand = argument("--sha");
  const { needed, line } = await decideScope({
    repo,
    sha: byHand ?? process.env.SHA,
    attempt: byHand ? 1 : process.env.GITHUB_RUN_ATTEMPT,
    gh,
    readCi: async (base) => ciOf(repo, base),
    // Only in Actions: a shallow fetch would cut the history of a person's clone.
    diff: process.env.GITHUB_ACTIONS === "true" ? fetchAndDiff : changedFiles,
  });
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  // Last: whatever broke before it leaves no output, and that is the full run.
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `needed=${needed}\n`);
}

if (isMain(import.meta.url)) {
  // A read that outlived the time limit must not keep the job open.
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
