#!/usr/bin/env node
// tools/team-chat/done-reply.mjs — the done reply once live (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.7): the stateless step the desk job runs after collection. It reads which
// SHA production runs, then for every open `awaiting-release` request of the
// private desk checks whether the request's ds-platform change is live there,
// and if so sends the `## Done reply` into the original thread, sets 👌,
// records `sent:done` on the request and closes it.
//
// Usage: node tools/team-chat/done-reply.mjs   (from a ds-platform checkout
//        with the history: the ancestry and `git cherry` checks read it)
// Env:   TEAM_BOT_TOKEN, TEAM_CHAT_ID, GH_TOKEN, DESK_REPO; PLATFORM_REPO
//        (default doctor-school/ds-platform). Prints counts and ids only.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { parseDeployRunTitle } from "../deploy/auto-deploy.mjs";
import { deploymentEverSucceeded } from "../deploy/deployment-record.mjs";
import { PROD_HEALTH_URL } from "../deploy/lib/remote.mjs";
import { probeHealthSha } from "../deploy/release-gate.mjs";
import { parseCherryVerbose } from "../deploy/release-notes.mjs";
import {
  createGitHubDesk,
  createGitHubPlatform,
  createTelegramClient,
  loadConfig,
  realSleep,
  runIfMain,
  withRetry,
} from "./clients.mjs";
import {
  REQUEST_PREFIX,
  buildSentRecord,
  parseSentRecord,
} from "./desk-records.mjs";
import { react } from "./react.mjs";
import {
  SendError,
  planSend,
  recordSent,
  sendPlan,
  sentPhotoCount,
} from "./telegram-send.mjs";

export const DEFAULT_PLATFORM_REPO = "doctor-school/ds-platform";

/** The request state this step reads (desk-records.mjs `REQUEST_STATES`). */
export const AWAITING_RELEASE = "awaiting-release";

/**
 * The release workflow, its bake job and the job that runs only when a release
 * failed or its health watch did not end green (`.github/workflows/deploy-prod.yml`).
 */
export const DEPLOY_WORKFLOW = "deploy-prod.yml";
export const BAKE_JOB = "bake";
export const AUTO_ROLLBACK_JOB = "auto-rollback";

/**
 * Attempts at writing the `sent:done` record after a send, on any failure: a
 * duplicate record is harmless (any one `done` record marks the request),
 * while a missing one makes the next hourly run send the reply again.
 */
export const DONE_RECORD_ATTEMPTS = 4;

/** A break-glass release (no bake job) counts once this old with no newer record. */
export const BREAK_GLASS_SETTLE_MS = 30 * 60 * 1000;

/**
 * How far before its record a release run may have started: the run polls the
 * box for at most 30 min after its pre-flight, so a few hours cover any run.
 */
export const RUN_LOOKBACK_MS = 6 * 60 * 60 * 1000;

/** The reaction that marks a request done and live (design §4.6). */
export const DONE_REACTION = "👌";

export const SKIP_REASONS = Object.freeze([
  "not-a-request",
  "no-issue",
  "no-done-reply",
  "no-merged-pr",
  "no-thread",
  "screenshot-missing",
]);

// --- production SHA -------------------------------------------------------------

/**
 * The verdict of a release record's bake, read from its `deploy-prod.yml`
 * run: the newest release run of its SHA, automatic or manual, by the run's
 * title (`parseDeployRunTitle`), created before the record. A red bake ends the `bake` job
 * `success` with `verdict=red` (`tools/deploy/auto-rollback.mjs` `bake`), and
 * `auto-rollback` runs when the bake went red or failed, when the deploy failed, and
 * when `bake` got no answer and the second machine (`bake-again`, #5267) did not end
 * green — and may only notify, writing no newer Deployment. So:
 * `pending` — the run has not completed (a job waiting on `needs`, such as
 * `bake` while the record's `deploy` job runs, is not listed yet); `passed` —
 * the run completed, `bake` concluded `success` and `auto-rollback` was
 * `skipped`, or the run concluded `success` with no `bake` job at all (a
 * release from before the bake existed, #4650); `failed` — any other completed run;
 * `no-run` — no such run was found.
 */
export async function bakeVerdict(platform, record) {
  const runs = await platform.listRuns(DEPLOY_WORKFLOW, {
    from: record.createdAt - RUN_LOOKBACK_MS,
    to: record.createdAt,
  });
  const run = runs
    .filter((r) => {
      const t = parseDeployRunTitle(r.title);
      return (
        t?.mode === "release" &&
        t.sha === record.sha &&
        r.createdAt <= record.createdAt
      );
    })
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!run) return "no-run";
  if (run.status !== "completed") return "pending";
  const jobs = await platform.runJobs(run.id);
  const bake = jobs.find((j) => j.name === BAKE_JOB);
  if (!bake) return run.conclusion === "success" ? "passed" : "failed";
  const rollback = jobs.find((j) => j.name === AUTO_ROLLBACK_JOB);
  return bake.conclusion === "success" && rollback?.conclusion === "skipped"
    ? "passed"
    : "failed";
}

/**
 * The Deployment whose SHA production runs, per §4.7, or `null`: the newest
 * `production` record that ever reached `success` and that counts — a rollback or
 * redeploy at once; a release through `deploy-prod.yml` once its bake passed; a
 * break-glass release (written by a person, not by Actions) once it is
 * {@link BREAK_GLASS_SETTLE_MS} old with no other record written within that
 * window. Until the newest release counts, an older record is used, which
 * GitHub has made `inactive` by then.
 *
 * Whatever its kind, a record counts only when its SHA is `servedSha` — what
 * production reports at `/v1/health` — or an ancestor of it. The records alone
 * do not tell what was rolled off: a rollback recorded as `error` or `failure`
 * may have moved production back, and a break-glass one writes no record.
 */
export async function productionDeployment({
  platform,
  git,
  servedSha,
  now = Date.now(),
}) {
  const records = await platform.listDeployments();
  for (const [i, record] of records.entries()) {
    const statuses = await platform.deploymentStatuses(record.id);
    if (!deploymentEverSucceeded(statuses)) continue;
    if (!isAncestor(git, record.sha, servedSha)) continue;
    if (record.kind !== "release") return record;
    if (record.viaActions) {
      if ((await bakeVerdict(platform, record)) === "passed") return record;
      continue;
    }
    const settled = now - record.createdAt >= BREAK_GLASS_SETTLE_MS;
    const superseded = records
      .slice(0, i)
      .some((n) => n.createdAt - record.createdAt < BREAK_GLASS_SETTLE_MS);
    if (settled && !superseded) return record;
  }
  return null;
}

// --- the request ------------------------------------------------------------------

const ISSUE_LINE_RE = /^ds-platform:\s*#(\d+)\s*$/mu;
const SCREENSHOT_RE =
  /^\.github\/ui-evidence\/(\d+)\/[^\s`]+\.(?:png|jpe?g)$/iu;

/**
 * The parts of a request body the step reads (the triage skill's records):
 * the ds-platform Issue of the body line `ds-platform: #N`, and the `## Done
 * reply` section — its screenshot lines (a line that is just a
 * `.github/ui-evidence/<PR>/<file>.png|jpg` path, optionally as a list item or
 * in backticks) and the rest as the reply text.
 */
export function parseRequest(body) {
  const text = String(body ?? "").replace(/\r\n/gu, "\n");
  const issueMatch = ISSUE_LINE_RE.exec(text);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^##\s+Done reply\s*$/iu.test(l));
  let doneReply = null;
  if (start !== -1) {
    const section = [];
    for (const line of lines.slice(start + 1)) {
      if (/^#{1,2}\s/u.test(line)) break;
      section.push(line);
    }
    const screenshots = [];
    const textLines = [];
    for (const line of section) {
      const bare = line
        .trim()
        .replace(/^[-*]\s+/u, "")
        .replace(/^`(.*)`$/u, "$1");
      const m = SCREENSHOT_RE.exec(bare);
      if (m) screenshots.push({ pr: Number(m[1]), path: bare });
      else textLines.push(line);
    }
    const replyText = textLines.join("\n").trim();
    if (replyText !== "" || screenshots.length > 0) {
      doneReply = { text: replyText, screenshots };
    }
  }
  return {
    issue: issueMatch ? Number(issueMatch[1]) : null,
    doneReply,
  };
}

/**
 * The message the done reply answers: the `reply-to` of the request's first
 * `sent:reply` record in the team chat (the thread the lead already answered
 * in), else the first message key `tg:<chat>:<id>` of the team chat quoted in
 * the request body; `null` when neither exists.
 */
export function threadMessage({ body, records, chatId }) {
  const chat = String(chatId);
  const first = records.find(
    (r) => r.kind === "reply" && r.chatId === chat && r.replyTo != null,
  );
  if (first) return first.replyTo;
  for (const m of String(body ?? "").matchAll(/tg:(-?\d+):(\d+)/gu)) {
    if (m[1] === chat) return Number(m[2]);
  }
  return null;
}

// --- git --------------------------------------------------------------------------

/** `git <args>` in `cwd`: `{ status, stdout, stderr }`; `binary` keeps stdout a Buffer. */
export function gitRunner(cwd = process.cwd()) {
  return (args, { binary = false } = {}) => {
    const r = spawnSync("git", args, {
      cwd,
      encoding: binary ? "buffer" : "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return {
      status: r.status,
      stdout: r.stdout ?? (binary ? Buffer.alloc(0) : ""),
      stderr: String(r.stderr ?? ""),
    };
  };
}

class GitError extends Error {
  constructor(what, r) {
    super(
      `git ${what} exited ${r.status}: ${String(r.stderr).trim().split("\n")[0] ?? ""}`,
    );
    this.name = "GitError";
  }
}

/**
 * Makes sure a commit is in the local clone, fetching it by id when not. The
 * desk checkout is a partial clone, so the fetch keeps its filter; no filter
 * is passed here, which would turn a full clone into a partial one.
 */
function ensureCommit(git, sha) {
  if (git(["cat-file", "-e", `${sha}^{commit}`]).status === 0) return;
  const r = git(["fetch", "--quiet", "--no-tags", "origin", sha]);
  if (r.status !== 0) throw new GitError(`fetch ${sha.slice(0, 12)}`, r);
}

/** Whether `commit` is `of` or an ancestor of it. */
function isAncestor(git, commit, of) {
  if (commit === of) return true;
  ensureCommit(git, of);
  ensureCommit(git, commit);
  const r = git(["merge-base", "--is-ancestor", commit, of]);
  if (r.status !== 0 && r.status !== 1)
    throw new GitError("merge-base --is-ancestor", r);
  return r.status === 0;
}

/**
 * Whether `commit` runs in production at `prodSha`: it is an ancestor of
 * `prodSha`, or a patch-equivalent commit is (a `--ref` hotfix shipped as a
 * cherry-pick) — `git cherry`, read by `tools/deploy/release-notes.mjs`
 * `parseCherryVerbose`, marks `commit` with `-` then.
 */
export function isLive(git, { commit, prodSha }) {
  if (isAncestor(git, commit, prodSha)) return true;
  const cherry = git(["cherry", "-v", prodSha, commit, `${commit}^`]);
  if (cherry.status !== 0) throw new GitError("cherry", cherry);
  const { matched } = parseCherryVerbose(cherry.stdout);
  return matched.some((m) => commit.toLowerCase().startsWith(m.sha));
}

/**
 * Writes the request's screenshots, read at their PR's merge commit, into
 * `dir`; `null` when one is missing (the reply is not sent without it).
 */
function materializeScreenshots(git, { screenshots, prs, dir }) {
  const out = [];
  for (const [i, shot] of screenshots.entries()) {
    const pr = prs.find((p) => p.number === shot.pr);
    if (!pr) return null;
    const r = git(["show", `${pr.mergeCommit}:${shot.path}`], {
      binary: true,
    });
    if (r.status !== 0 || r.stdout.length === 0) return null;
    const file = join(dir, `${i + 1}-${basename(shot.path)}`);
    writeFileSync(file, r.stdout);
    out.push(file);
  }
  return out;
}

// --- the step -----------------------------------------------------------------------

export function emptyDoneCounts() {
  return {
    checked: 0,
    live: 0,
    sent: 0,
    finished: 0,
    notYetLive: 0,
    failed: 0,
    skipped: Object.fromEntries(SKIP_REASONS.map((r) => [r, 0])),
  };
}

export function formatDoneCounts(c) {
  const skipped = SKIP_REASONS.map((r) => `${r} ${c.skipped[r]}`).join(", ");
  return `checked ${c.checked} · live ${c.live} · sent ${c.sent} · finished-after-earlier-send ${c.finished} · not-yet-live ${c.notYetLive} · failed ${c.failed} · skipped: ${skipped}`;
}

/**
 * One request: `skip(reason)` / `not-yet-live` / `sent` / `finished` (a
 * `sent:done` record already existed — a run that crashed between the send
 * and the close — so nothing is sent again).
 */
async function handleRequest(request, ctx) {
  const { desk, platform, telegram, git, config, prodSha, sleep, now } = ctx;
  if (!request.title.startsWith(REQUEST_PREFIX)) return "not-a-request";
  const parsed = parseRequest(request.body);
  if (parsed.issue == null) return "no-issue";
  if (!parsed.doneReply) return "no-done-reply";
  const prs = (await platform.closingPullRequests(parsed.issue)).filter(
    (p) => p.merged && p.mergeCommit,
  );
  if (prs.length === 0) return "no-merged-pr";
  for (const pr of prs) {
    if (!isLive(git, { commit: pr.mergeCommit, prodSha }))
      return "not-yet-live";
  }
  ctx.counts.live += 1;

  const records = (await desk.listComments(request.number))
    .map((c) => parseSentRecord(c.body))
    .filter(Boolean);
  const target = threadMessage({
    body: request.body,
    records,
    chatId: config.chatId,
  });
  if (target == null) return "no-thread";

  let outcome = "finished";
  if (!records.some((r) => r.kind === "done")) {
    const dir = mkdtempSync(join(tmpdir(), "team-chat-done-"));
    try {
      const photos = materializeScreenshots(git, {
        screenshots: parsed.doneReply.screenshots,
        prs,
        dir,
      });
      if (photos == null) return "screenshot-missing";
      const plan = planSend({ text: parsed.doneReply.text, photos });
      let messageIds;
      let failure = null;
      try {
        messageIds = await sendPlan(telegram, plan, {
          chatId: config.chatId,
          replyTo: target,
          config,
          sleep,
        });
      } catch (err) {
        if (!(err instanceof SendError) || err.sent.length === 0) throw err;
        // What reached the chat is recorded, so no later run sends it again.
        messageIds = err.sent;
        failure = err;
      }
      const body = buildSentRecord({
        kind: "done",
        chatId: config.chatId,
        messageIds,
        replyTo: target,
        photos: sentPhotoCount(plan, messageIds.length),
        date: Math.floor(now() / 1000),
        text: parsed.doneReply.text,
      });
      await withRetry(
        () => recordSent(desk, request.number, body, messageIds),
        { sleep, attempts: DONE_RECORD_ATTEMPTS, retryable: () => true },
      );
      if (failure) throw failure;
      outcome = "sent";
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  await react({ telegram, config, to: target, emoji: DONE_REACTION, sleep });
  await desk.closeIssue(request.number);
  return outcome;
}

const FULL_SHA = /^[0-9a-f]{40}$/u;

/**
 * Runs the step once. Returns `{ production, reason, counts, failures }`;
 * without a production SHA to judge by, `production` is `null`, `reason` says
 * why and no request is read. A failure of one request (its message names ids
 * and statuses only) does not stop the others. `readServed` reads the SHA
 * production serves as `{ sha, error }` (`probeHealthSha`).
 */
export async function doneReply({
  desk,
  platform,
  telegram,
  git,
  config,
  readServed = () => probeHealthSha(PROD_HEALTH_URL),
  sleep = realSleep,
  now = () => Date.now(),
}) {
  const counts = emptyDoneCounts();
  const failures = [];
  const nothing = (reason) => ({ production: null, reason, counts, failures });
  const served = await readServed();
  if (!FULL_SHA.test(served.sha ?? "")) {
    return nothing(
      `production SHA unknown (/v1/health: ${served.error ?? "no full commit SHA in version"})`,
    );
  }
  const production = await productionDeployment({
    platform,
    git,
    servedSha: served.sha,
    now: now(),
  });
  if (!production) return nothing("no production Deployment counts yet");
  const requests = await desk.listIssues(AWAITING_RELEASE, { state: "open" });
  const ctx = {
    desk,
    platform,
    telegram,
    git,
    config,
    prodSha: production.sha,
    sleep,
    now,
    counts,
  };
  for (const request of requests) {
    counts.checked += 1;
    try {
      const outcome = await handleRequest(request, ctx);
      if (outcome === "sent") counts.sent += 1;
      else if (outcome === "finished") counts.finished += 1;
      else if (outcome === "not-yet-live") counts.notYetLive += 1;
      else counts.skipped[outcome] += 1;
    } catch (err) {
      counts.failed += 1;
      failures.push(`request #${request.number}: ${err?.message ?? err}`);
    }
  }
  return { production, reason: null, counts, failures };
}

async function main(argv) {
  if (argv.length > 0) {
    const err = new Error(
      `team-chat done-reply: unknown argument ${argv[0]} (it takes none)`,
    );
    err.exitCode = 2;
    throw err;
  }
  const cfg = loadConfig({ need: ["telegram", "chat", "desk"] });
  const platformRepo =
    (process.env.PLATFORM_REPO ?? "").trim() || DEFAULT_PLATFORM_REPO;
  const { production, reason, counts, failures } = await doneReply({
    desk: createGitHubDesk({ repo: cfg.deskRepo, token: cfg.ghToken }),
    platform: createGitHubPlatform({ repo: platformRepo, token: cfg.ghToken }),
    telegram: createTelegramClient({ token: cfg.botToken }),
    git: gitRunner(),
    config: cfg,
  });
  if (!production) {
    process.stdout.write(`team-chat done-reply: ${reason}; nothing checked\n`);
    return 0;
  }
  process.stdout.write(
    `team-chat done-reply: production ${production.sha.slice(0, 12)} (${production.kind}) · ${formatDoneCounts(counts)}\n`,
  );
  for (const line of failures) process.stderr.write(`${line}\n`);
  return failures.length > 0 ? 1 : 0;
}

runIfMain(import.meta.url, main);
