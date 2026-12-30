#!/usr/bin/env node
/**
 * One open Issue per unstable stage test (#5158; staging spec §6.5): a test that failed and
 * then passed on its second try does not hold the release, so its Issue is what is left.
 *
 *   UNSTABLE=<json of suite-verdict.mjs> SHA=<sha> node tools/staging/unstable-issues.mjs
 *
 * Run by the `unstable-issues` job of `.github/workflows/stage.yml`, for `main` commits
 * only. An Issue is found by the hidden marker of its test in the body. Open: one comment
 * per run. Closed: a new Issue that names it. The repository is public, so only an Issue
 * or a comment by a member or by this workflow's own bot counts. Everything written here
 * is public: test names and the run, no error text.
 *
 * The weekly repair (skill `repair-flaky-test`) finds these Issues by «flaky» in the title
 * and trusts the bot's for UNSTABLE_MARKER.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { isMain } from "../deploy/lib/is-main.mjs";
import { BOX_REPORTS_ROOT } from "./e2e-stage.mjs";
import { LIVE_TIERS } from "./live-tiers.mjs";
import { publicTestName } from "./second-try.mjs";

export const UNSTABLE_MARKER = "<!-- unstable-stage-test:";
export const ISSUE_LABELS = Object.freeze(["bug", "source:agent", "track:platform"]);
const MILESTONE = "Platform ops & hardening";
const TITLE_MAX = 200;
const PAGE = 100;

/** The identity of a test, wherever its part is; the part may change. */
export function testMarker({ leg, project, file, title }) {
  const identity = JSON.stringify([leg, project, file, title]);
  return `${UNSTABLE_MARKER}${createHash("sha256").update(identity).digest("hex").slice(0, 16)} -->`;
}

/** The run a body or a comment already records. */
export const runMarker = (runId) => `<!-- unstable-stage-run:${runId} -->`;

const BOT = "github-actions[bot]";
const trusted = ({ user, author_association: association }) =>
  ["OWNER", "MEMBER", "COLLABORATOR"].includes(association) ||
  (user?.login === BOT && user?.type === "Bot");

/** Inert in Markdown: no HTML, code span or mention. */
const plain = (text) => text.replaceAll("<url>", "(url)").replace(/[<`]/g, " ").replace(/@/g, "@\u200b").replace(/\s+/g, " ").trim();
const nameOf = (test) => plain(publicTestName(test));

export function issueTitle({ project, file, title }) {
  const last = plain(publicTestName({ project, file, title: title.slice(-1) }).replace(/^.*? > /, ""));
  const text = `flaky stage test: ${last} (${file})`;
  return text.length <= TITLE_MAX ? text : `${text.slice(0, TITLE_MAX - 1)}…`;
}

/** Where the code of a leg's tests lives. */
function packageOf(leg) {
  if (leg === "suite") return "packages/e2e";
  if (leg.startsWith("axe/")) return leg === "axe/doctor" ? "apps/doctor/e2e/a11y" : "apps/portal/e2e/a11y";
  return LIVE_TIERS.find((tier) => tier.name === leg)?.app ?? "packages/e2e";
}

const runUrl = ({ server, repo, runId }) => `${server}/${repo}/actions/runs/${runId}`;

function evidence(test, run) {
  return [
    `Run ${runUrl(run)}, commit ${run.sha}: failed once, then passed when it ran again alone in a fresh process.`,
    `Both reports are on the stage box, in \`${BOX_REPORTS_ROOT}/${run.sha}/attempt-*-run-${run.runId}-${test.part}/\`: the first attempt is the directory of the leg that ends in \`-attempt-1\` (or the highest number).`,
    runMarker(run.runId),
  ].join("\n");
}

function issueBody(test, run, closed) {
  return `**Source:** source:agent — the stage suite of \`main\` (${runUrl(run)})

## Context

A test of the stage suite failed and passed on its second try. It did not hold the release; an unstable test hides a real defect of the same kind, so its cause has to be found.

- Test: \`${nameOf(test)}\`
- Leg: \`${test.leg}\`
${closed ? `- An earlier Issue about the same test is closed: #${closed}\n` : ""}
${evidence(test, run)}

Every later run in which it needs the second try adds a comment.

## Scope

**In scope:** the cause, in the test or in the product.

**Out of scope:** a longer timeout, a retry, a skip or a weaker assertion.

## Spec reference

\`apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md\` §6.5

## Reuse

Reuse: canon: ${packageOf(test.leg)}

## Storefronts

Storefronts: none: a test of the stage suite

## Acceptance criteria

- [ ] The cause is proven by a reproduction and fixed.
- [ ] The test passes in repeated runs.

## Dependencies

**Blocked by:** none
**Blocks:** none

${testMarker(test)}
`;
}

/** Every row of a REST list. */
function listAll(api, route) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const got = api("GET", `${route}${route.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${page}`);
    rows.push(...got);
    if (got.length < PAGE) return rows;
  }
}

/**
 * Opens or updates the Issue of every test. `api(method, route, body)` calls GitHub's REST
 * API and throws on a refusal. Returns the exit code: 1 when any test was not recorded.
 */
export function reportUnstable({ tests, run, api, log }) {
  const base = `repos/${run.repo}`;
  // Not the search API: it lags behind, and the next run would open the Issue twice.
  const known = listAll(api, `${base}/issues?state=all&labels=bug,source:agent`).filter(
    (row) => !row.pull_request && trusted(row),
  );
  const milestone = listAll(api, `${base}/milestones?state=open`).find((m) => m.title === MILESTONE);
  let failed = 0;
  for (const test of tests) {
    try {
      const own = known.filter((row) => row.body?.includes(testMarker(test)));
      const open = own.filter((row) => row.state === "open").map((row) => row.number);
      if (open.length > 0) {
        const number = Math.min(...open);
        const texts = [
          own.find((row) => row.number === number),
          ...listAll(api, `${base}/issues/${number}/comments`).filter(trusted),
        ];
        if (texts.some((text) => text.body?.includes(runMarker(run.runId)))) {
          log(`#${number} has this run already: ${nameOf(test)}`);
          continue;
        }
        api("POST", `${base}/issues/${number}/comments`, { body: `${evidence(test, run)}\n` });
        log(`#${number} updated: ${nameOf(test)}`);
        continue;
      }
      const closed = own.length > 0 ? Math.max(...own.map((row) => row.number)) : undefined;
      const { number } = api("POST", `${base}/issues`, {
        title: issueTitle(test),
        body: issueBody(test, run, closed),
        labels: [...ISSUE_LABELS],
        type: "Bug",
        ...(milestone ? { milestone: milestone.number } : {}),
        ...(run.assignee ? { assignees: [run.assignee] } : {}),
      });
      log(`#${number} opened: ${nameOf(test)}`);
    } catch (err) {
      failed += 1;
      log(`not recorded: ${nameOf(test)} (${err.message})`);
    }
  }
  return failed > 0 ? 1 : 0;
}

function ghApi(method, route, body) {
  const r = spawnSync("gh", ["api", "--method", method, route, ...(body ? ["--input", "-"] : [])], {
    encoding: "utf8",
    input: body ? JSON.stringify(body) : undefined,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(String(r.stderr || r.error?.message).trim().split("\n").pop());
  return JSON.parse(r.stdout);
}

/** The one owner of the repository: what `@me` is for an Issue the lead opens by hand. */
function codeOwner() {
  const text = readFileSync(new URL("../../.github/CODEOWNERS", import.meta.url), "utf8");
  return /^\*\s+@([A-Za-z0-9-]+)\s*$/m.exec(text)?.[1];
}

function main() {
  const e = process.env;
  process.exitCode = reportUnstable({
    tests: JSON.parse(e.UNSTABLE),
    run: {
      repo: e.GITHUB_REPOSITORY,
      sha: e.SHA,
      runId: e.GITHUB_RUN_ID,
      server: e.GITHUB_SERVER_URL,
      assignee: codeOwner(),
    },
    api: ghApi,
    log: (line) => console.log(line),
  });
}

if (isMain(import.meta.url)) main();
