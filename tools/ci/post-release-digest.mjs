#!/usr/bin/env node
// tools/ci/post-release-digest.mjs — fire the aggregated PROD release digest from
// CI on a successful production Deployment (Issue #968), and resolve the range of a
// release for the digest and the public posts (Issue #5266).
//
// Why this exists: the aggregated digest (#868) is a DEPLOY event. `deploy:prod`
// ships from the operator's workstation over SSH, not from CI, where
// `secrets.MATTERMOST_WEBHOOK_URL` does not exist. But every release records a
// GitHub Deployment + status (#942/#954), and `.github/workflows/release-digest.yml`
// runs where the secret lives. This script is that workflow's thin resolver: it turns
// the released SHA into the `<prev-sha>..<new-sha>` range and delegates the
// render+POST to `tools/deploy/release-notes.mjs` — the ONE digest seam (#847).
//
// Inputs (from the workflow `env:`, sourced from the event payload / dispatch):
//   - STATE        `github.event.deployment_status.state`   (guard: only `success`)
//   - ENVIRONMENT  `github.event.deployment.environment`    (guard: only `production`)
//   - NEW_SHA      the just-deployed SHA (event) or the dispatch target SHA
//   - DELIVERY_ENV `prod` (mandatory footer marker, passed straight through)
//   - MATTERMOST_WEBHOOK_URL / GH_TOKEN / GH_REPO           (release-notes.mjs + gh)
//
// The prev-sha is the previous release that was announced (`previousAnnouncedSha`),
// read from the production Deployments and from nothing else. A `release-*` tag is
// no substitute: a release whose tag GitHub refused would be announced twice, and
// the posts of an automatically rolled-back release would be lost (#5266).
// The start may sit on a side branch (a `--ref` hotfix): `release-notes.mjs` ranges
// by PATCH ID (`git cherry`, #2241), so what the hotfix shipped is not repeated.
//
// NON-FATAL by contract: a release digest must never fail the workflow. When the
// range cannot be resolved nothing is posted, and a warning names the command that
// posts this digest later; every path exits 0.

import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  AUTO_ROLLBACK_PREFIX,
  REHEARSAL_PREFIX,
} from "../deploy/auto-rollback.mjs";
import {
  deploymentEverSucceeded,
  deploymentPayload,
} from "../deploy/deployment-record.mjs";
import { isMain } from "../deploy/lib/is-main.mjs";
import { withRetry } from "../team-chat/clients.mjs";

const HEX_RE = /^[0-9a-f]{7,40}$/i;
const SHORT = 12;
const PAGE = 100;

/** Reads of the Deployments: four attempts, 2 + 4 + 8 seconds apart. */
export const DEPLOYMENT_READ_RETRY = Object.freeze({
  attempts: 4,
  baseMs: 2000,
  retryable: () => true,
});

/**
 * The deployment_status guard, in JS (mirrors the workflow `if:`). Only a
 * `success` state on the `production` environment posts a digest — anything else
 * is a no-op. A manual `workflow_dispatch` run synthesises `success`/`production`
 * in the workflow env, so it flows through the same guard. PURE.
 *
 * @param {{ state?: string, environment?: string }} evt
 * @returns {boolean}
 */
export function shouldPost({ state, environment } = {}) {
  return state === "success" && environment === "production";
}

/** `gh api <path>` as JSON; throws with GitHub's one-line reason. */
function ghApi(path) {
  const r = spawnSync("gh", ["api", path], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  if (r.error || r.status !== 0)
    throw new Error(
      r.error?.message ||
        (r.stderr ?? "").trim().split(/\r?\n/)[0] ||
        `gh api exited ${r.status}`,
    );
  return JSON.parse(r.stdout);
}

/** The production Deployments, newest first, a page read only when it is needed. */
async function* productionDeployments(api) {
  for (let page = 1; ; page += 1) {
    const items = await api(
      `repos/{owner}/{repo}/deployments?environment=production&per_page=${PAGE}&page=${page}`,
    );
    yield* items;
    if (items.length < PAGE) return;
  }
}

/** Whether a rollback record was written by the bake (or its rehearsal), not by hand. */
const isAutomaticRollback = ({ reason }) =>
  [AUTO_ROLLBACK_PREFIX, REHEARSAL_PREFIX].some((prefix) =>
    String(reason ?? "").startsWith(prefix),
  );

/**
 * The previous release that was announced before the release of `newSha` (a full SHA):
 * the newest production release record older than this release's own record that ever
 * succeeded, with another SHA, and that no automatic rollback took off production.
 *
 * An automatic rollback, whatever its own status, takes off the newest earlier release
 * record of the SHA it left (`payload.from`): the bake of that release was red, so its
 * public posts never went out. A rollback by hand takes nothing off: the posts are out
 * by then, and a start before them would send them again.
 *
 * The own record is the newest release record of `newSha` that ever succeeded. Later
 * records may exist already: the public post runs after the bake, and a digest may be
 * re-run by hand. Without an own record (a dry run before the release) the same rule
 * holds from the newest record on. Null when there is no such release.
 *
 * @param {{ newSha: string, api: (path: string) => any }} args
 * @returns {Promise<string|null>}
 */
export async function previousAnnouncedSha({ newSha, api }) {
  const succeeded = async (d) =>
    deploymentEverSucceeded(
      await api(
        `repos/{owner}/{repo}/deployments/${d.id}/statuses?per_page=100`,
      ),
    );
  // A record written while the pages are read moves the list: one may come twice.
  const seen = new Set();
  const takenOff = new Set();
  let ownFound = false;
  let newest = null;
  for await (const d of productionDeployments(api)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const payload = deploymentPayload(d);
    if (payload.kind === "rollback" && isAutomaticRollback(payload))
      takenOff.add(payload.from);
    if (payload.kind) continue; // a rollback or a redeploy ships no new release
    const rolledBack = takenOff.delete(d.sha);
    if (d.sha === newSha) {
      ownFound ||= await succeeded(d);
      continue;
    }
    if (rolledBack || (!ownFound && newest !== null)) continue;
    if (!(await succeeded(d))) continue;
    if (ownFound) return d.sha;
    newest = d.sha;
  }
  return ownFound ? null : newest;
}

/** The full SHA of a commit of the local history; throws when it is not there. */
function commitInHistory(sha, cwd) {
  const r = spawnSync(
    "git",
    ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`],
    { encoding: "utf8", cwd },
  );
  const full = (r.stdout ?? "").trim();
  if (r.status !== 0 || !full)
    throw new Error(
      `the commit ${sha.slice(0, SHORT)} is not in the local history`,
    );
  return full;
}

/** The first commit of the history: the start when nothing was released before. */
function repositoryRoot(newSha, cwd) {
  const r = spawnSync("git", ["rev-list", "--max-parents=0", newSha], {
    encoding: "utf8",
    cwd,
  });
  // Several roots are possible (grafted histories); the last line is the earliest.
  const root = (r.stdout ?? "").trim().split(/\r?\n/).at(-1);
  if (r.status !== 0 || !root)
    throw new Error("the repository root could not be read");
  return root;
}

/**
 * The range of the release of `sha`, for the Mattermost digest and the public posts
 * alike: `prevSha` is the previous release that was announced, or the repository root
 * when there is none. Both SHAs are full and in the local history, as
 * `git cherry` needs them. Throws when the Deployments cannot be read after the
 * retries or a commit is missing: the caller then sends nothing and reports it.
 *
 * @returns {Promise<{ prevSha: string, newSha: string }>}
 */
export async function resolveReleaseRange({
  sha,
  cwd = process.cwd(),
  api = ghApi,
  sleep,
}) {
  const newSha = commitInHistory(sha, cwd);
  let prevSha;
  try {
    prevSha = await previousAnnouncedSha({
      newSha,
      api: (path) =>
        withRetry(async () => api(path), { ...DEPLOYMENT_READ_RETRY, sleep }),
    });
  } catch (err) {
    throw new Error(
      `the production Deployments could not be read: ${err?.message ?? err}`,
      { cause: err },
    );
  }
  return {
    prevSha: prevSha
      ? commitInHistory(prevSha, cwd)
      : repositoryRoot(newSha, cwd),
    newSha,
  };
}

/**
 * Build the argv for `release-notes.mjs` from a resolved range. PURE.
 *
 * @param {string} prevSha
 * @param {string} newSha
 * @returns {string[]}
 */
export function buildReleaseNotesArgs(prevSha, newSha) {
  return ["--prev-sha", prevSha, "--new-sha", newSha];
}

function log(msg) {
  process.stdout.write(`[release-digest] ${msg}\n`);
}

/** Spawn release-notes.mjs (the ONE render+POST seam) with the resolved range and
 *  the inherited env (DELIVERY_ENV=prod + MATTERMOST_WEBHOOK_URL from CI). Resolves
 *  the child exit code; the caller treats a non-zero as a warn, never a failure. */
function postDigest(args) {
  return new Promise((resolve) => {
    const script = fileURLToPath(
      new URL("../deploy/release-notes.mjs", import.meta.url),
    );
    const child = spawn(process.execPath, [script, ...args], {
      stdio: "inherit",
      env: process.env,
    });
    child.on("error", (e) => {
      log(`⚠ release-notes.mjs failed to spawn: ${e.message}`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
}

/**
 * Post the digest of the release of `newSha`. Without a range nothing is posted: a
 * guessed start would announce changes twice or lose them.
 */
export async function runDigest({
  newSha,
  resolveRange = resolveReleaseRange,
  post = postDigest,
  write = (line) => process.stdout.write(`${line}\n`),
}) {
  let range;
  try {
    range = await resolveRange({ sha: newSha });
  } catch (err) {
    write(
      `::warning::release digest of ${newSha.slice(0, SHORT)} not posted: ${err?.message ?? err}. Post it later: gh workflow run release-digest.yml -f sha=${newSha}`,
    );
    return;
  }
  write(
    `[release-digest] posting the aggregated release digest for ${range.prevSha.slice(0, SHORT)}..${range.newSha.slice(0, SHORT)} …`,
  );
  const code = await post(buildReleaseNotesArgs(range.prevSha, range.newSha));
  if (code !== 0) {
    // Non-fatal: a digest post must never fail the workflow (#968).
    write(
      `[release-digest] ⚠ release-notes.mjs exited ${code} — the digest did not post, but this notification job stays green.`,
    );
  }
}

async function main() {
  const state = process.env.STATE;
  const environment = process.env.ENVIRONMENT;
  const newSha = process.env.NEW_SHA;

  // Defensive guard (the workflow `if:` already gates, but keep the JS honest):
  // only a successful production deploy (or a workflow_dispatch synthesising the
  // same) posts a digest.
  if (!shouldPost({ state, environment })) {
    log(
      `not a successful production deploy (state=${JSON.stringify(
        state ?? null,
      )}, environment=${JSON.stringify(environment ?? null)}) — nothing to post.`,
    );
    return;
  }

  if (!newSha || !HEX_RE.test(newSha)) {
    log(
      `deployment sha is not a valid git SHA (${JSON.stringify(
        newSha ?? null,
      )}) — skipping the digest (green).`,
    );
    return;
  }

  await runDigest({ newSha });
}

// Run only as the entry point — keep the pure seams importable without any I/O,
// the same guard release-notes.mjs / deployment-record.mjs use.
if (isMain(import.meta.url)) {
  // NON-FATAL: catch everything and exit 0 — a notification job must never turn a
  // successful deploy's post-event red.
  main()
    .catch((e) => {
      process.stdout.write(
        `[release-digest] ⚠ unexpected error (staying green): ${
          e instanceof Error ? e.message : String(e)
        }\n`,
      );
    })
    .finally(() => process.exit(0));
}
