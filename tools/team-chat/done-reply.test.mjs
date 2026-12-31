// tools/team-chat/done-reply.test.mjs — the done-reply step (design §4.7)
// against injected Deployments, git and the in-process Telegram / desk fakes.
// One test builds a real throwaway git repo for the ancestry and patch-id
// rules. Synthetic values only; no network.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeDesk, FakeTelegram } from "./fakes.mjs";
import { TelegramError } from "./clients.mjs";
import { buildSentRecord, parseSentRecord } from "./desk-records.mjs";
import {
  BREAK_GLASS_SETTLE_MS,
  bakeVerdict,
  doneReply,
  formatDoneCounts,
  gitRunner,
  isLive,
  parseRequest,
  productionDeployment,
  threadMessage,
} from "./done-reply.mjs";

const CHAT = "-1001";
const config = { chatId: CHAT, publicChannelId: "" };
const noSleep = async () => {};
const T0 = Date.parse("2026-12-10T08:00:00Z");
const MIN = 60 * 1000;
const sha = (c) => c.repeat(40);

const roots = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** The ds-platform reads, from tables a test fills. */
class FakePlatform {
  constructor() {
    this.deployments = [];
    this.statuses = new Map();
    /** The SHA `/v1/health` reports: the last successful record's, unless a test sets it. */
    this.served = null;
    this.runs = [];
    this.jobs = new Map();
    this.closing = new Map();
    this.calls = [];
  }

  /**
   * A production record in state `state`. As GitHub does, a success turns every
   * earlier successful record `inactive`: its statuses read `inactive, success`.
   */
  deploy({
    id,
    c,
    at,
    kind = "release",
    viaActions = true,
    state = "success",
  }) {
    this.deployments.push({ id, sha: sha(c), createdAt: at, kind, viaActions });
    if (state === "success") {
      for (const list of this.statuses.values()) {
        if (list[0].state === "success") list.unshift({ state: "inactive" });
      }
      this.served = sha(c);
    }
    this.statuses.set(id, [{ state }]);
  }

  /**
   * A `deploy-prod.yml` run of release `c`; `shape` = `{ status, conclusion, jobs }`,
   * `auto` — dispatched by the continuous-deployment trigger.
   */
  run({ id, c, at, shape, auto = false }) {
    this.runs.push({
      id,
      title: `Deploy prod release${auto ? " auto" : ""} ${sha(c)}`,
      createdAt: at,
      status: shape.status,
      conclusion: shape.conclusion,
    });
    this.jobs.set(id, shape.jobs);
  }

  /** The same run, later: its status and jobs move on. */
  reshape(id, shape) {
    const run = this.runs.find((r) => r.id === id);
    run.status = shape.status;
    run.conclusion = shape.conclusion;
    this.jobs.set(id, shape.jobs);
  }

  async listDeployments() {
    this.calls.push("listDeployments");
    return [...this.deployments].sort((a, b) => b.createdAt - a.createdAt);
  }

  async deploymentStatuses(id) {
    return this.statuses.get(id) ?? [];
  }

  async listRuns(workflow, { from, to }) {
    assert.equal(workflow, "deploy-prod.yml");
    return this.runs.filter((r) => r.createdAt >= from && r.createdAt <= to);
  }

  async runJobs(id) {
    return this.jobs.get(id) ?? [];
  }

  async closingPullRequests(number) {
    this.calls.push(`closing:${number}`);
    return this.closing.get(number) ?? [];
  }
}

// Run shapes as the Actions API reports them for deploy-prod.yml (#4650): a red
// bake ends the `bake` job `success` with `outputs.verdict=red`, and then
// `auto-rollback` runs; on a green bake it is listed `skipped`. A job still
// waiting on `needs` is not listed while the run is in progress.
const job = (name, status, conclusion = null) => ({ name, status, conclusion });
const deployOk = job("deploy", "completed", "success");
const shape = (status, ...jobs) => ({
  status,
  conclusion: status === "completed" ? "success" : null,
  jobs,
});
/** The bake passed: `auto-rollback` skipped. */
const baked = shape(
  "completed",
  deployOk,
  job("bake", "completed", "success"),
  job("auto-rollback", "completed", "skipped"),
);
/** #5267: the first machine had no answer, the second one saw a healthy window. */
const bakedAgain = shape(
  "completed",
  deployOk,
  job("bake", "completed", "success"),
  job("bake-again", "completed", "success"),
  job("auto-rollback", "completed", "skipped"),
);
/** #5267: the second machine confirmed nothing, or did not finish: the owner is notified. */
const unconfirmed = (again) =>
  shape(
    "completed",
    deployOk,
    job("bake", "completed", "success"),
    job("bake-again", "completed", again),
    job("auto-rollback", "completed", "success"),
  );
/** A red bake that dispatched a rollback (its record comes later). */
const bakeRed = shape(
  "completed",
  deployOk,
  job("bake", "completed", "success"),
  job("auto-rollback", "completed", "success"),
);
/** A red bake held for the owner (a migration in range): notifies only, no record. */
const bakeRedHeld = shape(
  "completed",
  deployOk,
  job("bake", "completed", "success"),
  job("auto-rollback", "completed", "failure"),
);
/** The bake job itself failed. */
const bakeFailed = shape(
  "completed",
  deployOk,
  job("bake", "completed", "failure"),
  job("auto-rollback", "completed", "success"),
);
/** Baking: `auto-rollback` is not listed yet. */
const baking = shape("in_progress", deployOk, job("bake", "in_progress"));
/** Red bake, auto-rollback running. */
const rollingBack = shape(
  "in_progress",
  deployOk,
  job("bake", "completed", "success"),
  job("auto-rollback", "in_progress"),
);
/** The record is written inside `deploy`; `bake` is not listed yet. */
const deploying = shape("in_progress", job("deploy", "in_progress"));
/** A completed run from before the bake job existed (#4650). */
const preBake = shape("completed", deployOk);

/**
 * git over a synthetic history: `main` runs a → b → c …; `h` is a `--ref`
 * hotfix cut from `a`, so it is off `main`.
 */
const historyGit = (args) => {
  if (args[0] === "cat-file") return { status: 0, stdout: "", stderr: "" };
  assert.deepEqual(args.slice(0, 2), ["merge-base", "--is-ancestor"]);
  const [from, to] = [args[2][0], args[3][0]];
  const is = from === to || (from !== "h" && from <= (to === "h" ? "a" : to));
  return { status: is ? 0 : 1, stdout: "", stderr: "" };
};

const select = (p, now) =>
  productionDeployment({
    platform: p,
    git: historyGit,
    servedSha: p.served,
    now,
  });

// --- production SHA -----------------------------------------------------------

test("a release through deploy-prod.yml counts once its bake passed", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 5 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 15 * MIN, shape: baking });
  // The newest release is still baking: the one before it counts.
  assert.equal((await select(p, T0)).sha, sha("a"));
  p.reshape(12, baked);
  assert.equal((await select(p, T0)).sha, sha("b"));
});

test("a red bake never counts; the rollback it triggers counts at once", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 20 * MIN });
  // The bake went red: its job ends `success`, auto-rollback is running.
  p.run({ id: 12, c: "b", at: T0 - 30 * MIN, shape: rollingBack });
  assert.equal((await select(p, T0)).sha, sha("a"));
  // The auto-rollback finished, its rollback record not yet written.
  p.reshape(12, bakeRed);
  assert.equal((await select(p, T0)).sha, sha("a"));
  p.deploy({ id: 3, c: "a", at: T0 - 1 * MIN, kind: "rollback" });
  const live = await select(p, T0);
  assert.equal(live.id, 3);
  assert.equal(live.kind, "rollback");
});

test("a red bake held for the owner writes no record and still never counts", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 20 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 30 * MIN, shape: bakeRedHeld });
  // The red release stays the newest `success` record; the one before it is used.
  assert.equal((await select(p, T0 + 600 * MIN)).sha, sha("a"));
});

test("a release whose run is still in progress does not count before its bake is listed", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 1 * MIN });
  // The record is written inside `deploy`; `bake` (needs: deploy) is not listed yet.
  p.run({ id: 12, c: "b", at: T0 - 10 * MIN, shape: deploying });
  assert.equal((await select(p, T0)).sha, sha("a"));
  // Deploy done, bake still unlisted: still the release before it.
  p.reshape(12, shape("in_progress", deployOk));
  assert.equal((await select(p, T0)).sha, sha("a"));
});

test("a rollback and a redeploy count as soon as they succeed", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "c", at: T0 - 1 * MIN, kind: "rollback" });
  assert.equal((await select(p, T0)).id, 2);
  p.deploy({ id: 3, c: "c", at: T0, kind: "redeploy" });
  assert.equal((await select(p, T0)).id, 3);
});

test("a failed or unknown record is passed over for the newest success", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 10 * MIN, state: "failure" });
  p.deploy({
    id: 3,
    c: "c",
    at: T0 - 5 * MIN,
    kind: "rollback",
    state: "error",
  });
  assert.equal((await select(p, T0)).id, 1);
});

test("a break-glass release counts once 30 min old with no newer record in that window", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 310 * MIN, shape: baked });
  p.deploy({ id: 2, c: "h", at: T0 - 29 * MIN, viaActions: false });
  assert.equal((await select(p, T0)).id, 1);
  const later = T0 + 1 * MIN;
  assert.equal((await select(p, later)).sha, sha("h"));
  // A record written within its window (here a failed one) keeps it from counting.
  p.deploy({ id: 3, c: "x", at: T0 - 20 * MIN, state: "failure" });
  assert.equal((await select(p, later)).id, 1);
  assert.equal(BREAK_GLASS_SETTLE_MS, 30 * MIN);
});

test("bake verdict: the newest run of the SHA before the record, judged by run status, bake and auto-rollback", async () => {
  const p = new FakePlatform();
  const record = { sha: sha("a"), createdAt: T0 };
  assert.equal(await bakeVerdict(p, record), "no-run");
  p.run({ id: 1, c: "a", at: T0 - 60 * MIN, shape: bakeRed });
  p.run({ id: 2, c: "a", at: T0 - 20 * MIN, shape: baked });
  // A run started after the record is a later re-dispatch, not this record's.
  p.run({ id: 3, c: "a", at: T0 + 5 * MIN, shape: bakeRed });
  p.run({ id: 4, c: "b", at: T0 - 10 * MIN, shape: bakeRed });
  assert.equal(await bakeVerdict(p, record), "passed");
  for (const pending of [deploying, baking, rollingBack]) {
    p.reshape(2, pending);
    assert.equal(await bakeVerdict(p, record), "pending");
  }
  for (const red of [bakeRed, bakeRedHeld, bakeFailed]) {
    p.reshape(2, red);
    assert.equal(await bakeVerdict(p, record), "failed");
  }
  // A completed run with `bake` but no `auto-rollback` listed is not a shape
  // deploy-prod.yml produces (both came with #4650): it does not count.
  p.reshape(
    2,
    shape("completed", deployOk, job("bake", "completed", "success")),
  );
  assert.equal(await bakeVerdict(p, record), "failed");
  // No bake job in a completed run: a release from before the bake existed.
  p.reshape(2, preBake);
  assert.equal(await bakeVerdict(p, record), "passed");
  // Any other ending of a run without a bake job proves nothing: a run
  // cancelled while it waited in the queue lists no jobs at all.
  p.reshape(2, { status: "completed", conclusion: "cancelled", jobs: [] });
  assert.equal(await bakeVerdict(p, record), "failed");
  p.reshape(2, preBake);
  // A rollback or redeploy run of the same SHA is not the release's run.
  for (const [id, mode] of [
    [5, "rollback"],
    [6, "redeploy"],
  ]) {
    p.runs.push({
      id,
      title: `Deploy prod ${mode} ${sha("a")}`,
      createdAt: T0 - MIN,
      status: "in_progress",
      conclusion: null,
    });
  }
  assert.equal(await bakeVerdict(p, record), "passed");
});

test("5267: a bake handed to a second machine counts only after that one's green window", async () => {
  const p = new FakePlatform();
  const record = { sha: sha("a"), createdAt: T0 };
  p.run({ id: 1, c: "a", at: T0 - 20 * MIN, shape: bakedAgain });
  assert.equal(await bakeVerdict(p, record), "passed");
  p.reshape(
    1,
    shape(
      "in_progress",
      deployOk,
      job("bake", "completed", "success"),
      job("bake-again", "in_progress"),
    ),
  );
  assert.equal(await bakeVerdict(p, record), "pending");
  for (const again of ["success", "failure", "cancelled", "skipped"]) {
    p.reshape(1, unconfirmed(again));
    assert.equal(await bakeVerdict(p, record), "failed", again);
  }
});

test("an automatic release counts after its bake like a manual one", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, shape: baked, auto: true });
  p.deploy({ id: 2, c: "b", at: T0 - 5 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 15 * MIN, shape: baking, auto: true });
  const live = () => select(p, T0);
  assert.equal((await live()).sha, sha("a"));
  p.reshape(12, bakeRedHeld);
  assert.equal((await live()).sha, sha("a"));
  p.reshape(12, baked);
  assert.equal((await live()).sha, sha("b"));
});

test("while a release bakes, an inactive predecessor counts only if it passed and was not rolled off", async () => {
  const p = new FakePlatform();
  const live = () => select(p, T0);
  p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 310 * MIN, shape: baked });
  // Passed its bake, then rolled off by hand: only the rollback record tells.
  p.deploy({ id: 2, c: "b", at: T0 - 240 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 250 * MIN, shape: baked });
  p.deploy({ id: 3, c: "a", at: T0 - 200 * MIN, kind: "rollback" });
  assert.equal((await live()).id, 3);
  // The next release is baking: the rollback, now inactive, still stands
  // between it and the rolled-off one.
  p.deploy({ id: 4, c: "c", at: T0 - 100 * MIN });
  p.run({ id: 14, c: "c", at: T0 - 110 * MIN, shape: baking, auto: true });
  assert.equal((await live()).id, 3);
  // It passed; then a red bake held for the owner, a failed release and a
  // release in its bake: the passed one counts, the red and failed ones never.
  p.reshape(14, baked);
  p.deploy({ id: 5, c: "d", at: T0 - 60 * MIN });
  p.run({ id: 15, c: "d", at: T0 - 70 * MIN, shape: bakeRedHeld, auto: true });
  p.deploy({ id: 6, c: "e", at: T0 - 30 * MIN, state: "failure" });
  p.run({ id: 16, c: "e", at: T0 - 40 * MIN, shape: baked, auto: true });
  p.deploy({ id: 7, c: "f", at: T0 - 5 * MIN });
  p.run({ id: 17, c: "f", at: T0 - 15 * MIN, shape: baking, auto: true });
  assert.equal((await live()).id, 4);
});

for (const state of ["error", "failure"]) {
  test(`a rollback recorded as ${state} that moved production back: the rolled-off release never counts`, async () => {
    const p = new FakePlatform();
    p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
    p.run({ id: 11, c: "a", at: T0 - 310 * MIN, shape: baked });
    p.deploy({ id: 2, c: "b", at: T0 - 240 * MIN });
    p.run({ id: 12, c: "b", at: T0 - 250 * MIN, shape: baked });
    p.deploy({ id: 3, c: "a", at: T0 - 200 * MIN, kind: "rollback", state });
    // It changed nothing: production still serves the release, which counts.
    assert.equal((await select(p, T0)).id, 2);
    p.served = sha("a");
    assert.equal((await select(p, T0)).id, 1);
  });
}

test("a break-glass rollback writes no record: the release production no longer serves never counts", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 310 * MIN, shape: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 240 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 250 * MIN, shape: baked });
  p.served = sha("a");
  assert.equal((await select(p, T0)).id, 1);
  // A recorded rollback gives way too once production went back further.
  p.deploy({ id: 3, c: "b", at: T0 - 100 * MIN, kind: "rollback" });
  p.served = sha("a");
  assert.equal((await select(p, T0)).id, 1);
});

test("a --ref hotfix off main counts while production serves it, and not under the main release after it", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 310 * MIN, shape: baked });
  p.deploy({ id: 2, c: "h", at: T0 - 100 * MIN, viaActions: false });
  assert.equal((await select(p, T0)).id, 2);
  p.deploy({ id: 3, c: "c", at: T0 - 5 * MIN });
  p.run({ id: 13, c: "c", at: T0 - 15 * MIN, shape: baking });
  assert.equal((await select(p, T0)).id, 1);
});

test("a release record without a findable run does not count", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 5 * MIN });
  assert.equal(await select(p, T0), null);
});

// --- request parsing --------------------------------------------------------------

test("a request names its Issue and its done reply text and screenshots", () => {
  const body = [
    "Synthetic request body.",
    "ds-platform: #321",
    "",
    "## Done reply",
    "",
    "Synthetic reply line one.",
    "Line two.",
    "- `.github/ui-evidence/400/after.png`",
    ".github/ui-evidence/400/detail.jpg",
    "",
    "## Notes",
    "not part of the reply",
  ].join("\r\n");
  assert.deepEqual(parseRequest(body), {
    issue: 321,
    doneReply: {
      text: "Synthetic reply line one.\nLine two.",
      screenshots: [
        { pr: 400, path: ".github/ui-evidence/400/after.png" },
        { pr: 400, path: ".github/ui-evidence/400/detail.jpg" },
      ],
    },
  });
  assert.deepEqual(parseRequest("ds-platform: #5\n\n## Done reply\n\n"), {
    issue: 5,
    doneReply: null,
  });
  assert.deepEqual(parseRequest("no markers"), {
    issue: null,
    doneReply: null,
  });
});

test("the thread is the first sent reply's target, else the first quoted team-chat key", () => {
  const records = [
    { kind: "reply", chatId: "-1999", replyTo: 7 },
    { kind: "reply", chatId: CHAT, replyTo: 42 },
    { kind: "reply", chatId: CHAT, replyTo: 43 },
  ];
  assert.equal(threadMessage({ body: "", records, chatId: CHAT }), 42);
  assert.equal(
    threadMessage({
      body: "quote tg:-1999:5 · … then tg:-1001:77 · …",
      records: [],
      chatId: CHAT,
    }),
    77,
  );
  assert.equal(threadMessage({ body: "", records: [], chatId: CHAT }), null);
});

// --- liveness on a real git history ------------------------------------------------

function realRepo() {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-done-git-"));
  roots.push(dir);
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "synthetic@example.invalid");
  git("config", "user.name", "synthetic");
  git("config", "commit.gpgsign", "false");
  const commit = (file, text) => {
    writeFileSync(join(dir, file), text);
    git("add", file);
    git("commit", "-q", "-m", `change ${file}`);
    return git("rev-parse", "HEAD");
  };
  return { dir, git, commit };
}

test("live = an ancestor of the production SHA, or patch-equivalent to a commit in it", () => {
  const { dir, git, commit } = realRepo();
  const base = commit("base.txt", "base\n");
  const fix = commit("fix.txt", "fix\n");
  const later = commit("later.txt", "later\n");
  // A `--ref` hotfix: the fix cherry-picked onto the base.
  git("checkout", "-q", "-b", "hotfix", base);
  git("cherry-pick", fix);
  const hotfix = git("rev-parse", "HEAD");
  const run = gitRunner(dir);
  assert.equal(isLive(run, { commit: fix, prodSha: later }), true);
  assert.equal(isLive(run, { commit: later, prodSha: fix }), false);
  assert.equal(isLive(run, { commit: fix, prodSha: hotfix }), true);
  assert.equal(isLive(run, { commit: later, prodSha: hotfix }), false);
});

test("an unknown production SHA that cannot be fetched fails, never reads as live", () => {
  const { dir, commit } = realRepo();
  const c = commit("a.txt", "a\n");
  assert.throws(
    () => isLive(gitRunner(dir), { commit: c, prodSha: sha("e") }),
    /git fetch/u,
  );
});

// --- the step end to end --------------------------------------------------------------

const PROD = sha("e");
const MERGE = sha("m");

/** git for the step: MERGE is live when `live` says so; screenshots from `files`. */
function fakeGit({ live = true, files = {} } = {}) {
  const calls = [];
  const fn = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "cat-file") return { status: 0, stdout: "", stderr: "" };
    if (args[0] === "merge-base")
      return { status: live ? 0 : 1, stdout: "", stderr: "" };
    if (args[0] === "cherry")
      return { status: 0, stdout: `+ ${MERGE} synthetic\n`, stderr: "" };
    if (args[0] === "show") {
      const bytes = files[args[1]];
      return bytes
        ? { status: 0, stdout: Buffer.from(bytes), stderr: "" }
        : {
            status: 128,
            stdout: Buffer.alloc(0),
            stderr: "fatal: path not in tree",
          };
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
  fn.calls = calls;
  return fn;
}

function setup({ body, comments = [], closing } = {}) {
  const platform = new FakePlatform();
  platform.deploy({ id: 1, c: "e", at: T0 - 120 * MIN, kind: "redeploy" });
  platform.closing.set(
    321,
    closing ?? [
      { number: 400, merged: true, mergeCommit: MERGE },
      { number: 399, merged: false, mergeCommit: null },
    ],
  );
  const desk = new FakeDesk();
  const number = desk.seed(
    "request: synthetic need",
    ["awaiting-release"],
    comments,
  );
  desk.issues[number - 1].body =
    body ??
    [
      "ds-platform: #321",
      "## Done reply",
      "Synthetic: done.",
      "- .github/ui-evidence/400/after.png",
    ].join("\n");
  return { platform, desk, number, telegram: new FakeTelegram() };
}

const replyRecord = buildSentRecord({
  kind: "reply",
  chatId: CHAT,
  messageIds: [900],
  replyTo: 42,
  photos: 0,
  date: 1_765_353_600,
  text: "synthetic earlier reply",
});

const run = (ctx, git) =>
  doneReply({
    readServed: async () => ({ sha: ctx.platform.served }),
    ...ctx,
    git,
    config,
    sleep: noSleep,
    now: () => T0,
  });

test("a live request: reply in the thread with its screenshot, 👌, sent:done, closed", async () => {
  const ctx = setup({ comments: [replyRecord] });
  const git = fakeGit({
    files: { [`${MERGE}:.github/ui-evidence/400/after.png`]: "PNGDATA" },
  });
  const { production, counts, failures } = await run(ctx, git);
  assert.equal(production.sha, PROD);
  assert.deepEqual(failures, []);
  assert.equal(counts.checked, 1);
  assert.equal(counts.live, 1);
  assert.equal(counts.sent, 1);
  const [send, reaction] = ctx.telegram.calls;
  assert.equal(send.method, "sendPhoto");
  assert.equal(send.params.chat_id, CHAT);
  assert.deepEqual(send.params.reply_parameters, { message_id: 42 });
  assert.equal(send.params.caption, "Synthetic: done.");
  assert.match(send.params.photo.path, /after\.png$/u);
  assert.deepEqual(reaction, {
    method: "setMessageReaction",
    params: {
      chat_id: CHAT,
      message_id: 42,
      reaction: [{ type: "emoji", emoji: "👌" }],
    },
  });
  const issue = ctx.desk.issues[ctx.number - 1];
  const done = parseSentRecord(issue.comments.at(-1).body);
  assert.equal(done.kind, "done");
  assert.deepEqual(done.messageIds, [1000]);
  assert.equal(done.replyTo, 42);
  assert.equal(done.photos, 1);
  assert.equal(done.text, "Synthetic: done.");
  assert.equal(issue.state, "closed");
  // The merge commit of the merged PR was checked against production.
  assert.ok(git.calls.includes(`merge-base --is-ancestor ${MERGE} ${PROD}`));
});

test("not yet live: nothing sent, nothing closed", async () => {
  const ctx = setup({ comments: [replyRecord] });
  const { counts } = await run(ctx, fakeGit({ live: false }));
  assert.equal(counts.notYetLive, 1);
  assert.equal(counts.live, 0);
  assert.equal(ctx.telegram.calls.length, 0);
  assert.equal(ctx.desk.issues[ctx.number - 1].state ?? "open", "open");
});

test("an existing sent:done record is never sent again: the step only reacts and closes", async () => {
  const earlier = buildSentRecord({
    kind: "done",
    chatId: CHAT,
    messageIds: [950],
    replyTo: 42,
    photos: 1,
    date: 1_765_353_600,
    text: "Synthetic: done.",
  });
  const ctx = setup({ comments: [replyRecord, earlier] });
  const { counts } = await run(ctx, fakeGit());
  assert.equal(counts.finished, 1);
  assert.equal(counts.sent, 0);
  assert.deepEqual(
    ctx.telegram.calls.map((c) => c.method),
    ["setMessageReaction"],
  );
  assert.equal(ctx.desk.issues[ctx.number - 1].state, "closed");
  assert.equal(ctx.desk.issues[ctx.number - 1].comments.length, 2);
});

test("skips: no Issue line, no done reply, no merged PR, no thread, a missing screenshot", async () => {
  const cases = [
    [{ body: "## Done reply\nx" }, "no-issue"],
    [{ body: "ds-platform: #321\n" }, "no-done-reply"],
    [
      { closing: [{ number: 399, merged: false, mergeCommit: null }] },
      "no-merged-pr",
    ],
    [{ comments: [] }, "no-thread"],
    [{ comments: [replyRecord] }, "screenshot-missing"],
  ];
  for (const [opts, reason] of cases) {
    const ctx = setup(opts);
    const { counts } = await run(ctx, fakeGit());
    assert.equal(counts.skipped[reason], 1, reason);
    assert.equal(ctx.telegram.calls.length, 0, reason);
    assert.equal(ctx.desk.issues[ctx.number - 1].state ?? "open", "open");
  }
});

test("a send that fails part-way records what reached the chat and reports the request", async () => {
  const ctx = setup({
    comments: [replyRecord],
    body: [
      "ds-platform: #321",
      "## Done reply",
      "y".repeat(1100),
      ".github/ui-evidence/400/after.png",
    ].join("\n"),
  });
  ctx.telegram.failAt.set(
    "sendPhoto",
    new TelegramError("sendPhoto", 400, "Bad Request"),
  );
  const git = fakeGit({
    files: { [`${MERGE}:.github/ui-evidence/400/after.png`]: "PNGDATA" },
  });
  const { counts, failures } = await run(ctx, git);
  assert.equal(counts.failed, 1);
  assert.match(failures[0], /^request #1: .*sendPhoto/u);
  const issue = ctx.desk.issues[ctx.number - 1];
  const done = parseSentRecord(issue.comments.at(-1).body);
  assert.deepEqual(done.messageIds, [1000]);
  assert.equal(done.photos, 0);
  assert.equal(issue.state ?? "open", "open");
  // The next run sees the record and only finishes the request.
  const again = await run(ctx, git);
  assert.equal(again.counts.finished, 1);
  assert.equal(issue.state, "closed");
});

test("a done record that fails once is written again, never the reply re-sent", async () => {
  const ctx = setup({ comments: [replyRecord] });
  ctx.desk.failCommentAt = 1;
  const git = fakeGit({
    files: { [`${MERGE}:.github/ui-evidence/400/after.png`]: "PNGDATA" },
  });
  const { counts } = await run(ctx, git);
  assert.equal(counts.sent, 1);
  assert.equal(counts.failed, 0);
  const issue = ctx.desk.issues[ctx.number - 1];
  const done = issue.comments
    .map((c) => parseSentRecord(c.body))
    .filter((r) => r?.kind === "done");
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].messageIds, [1000]);
  assert.equal(issue.state, "closed");
});

test("a sent done reply whose record keeps failing names the sent ids and leaves the request open", async () => {
  const ctx = setup({ comments: [replyRecord] });
  ctx.desk.createComment = async () => {
    const err = new Error("github POST comments: 422 Unprocessable Entity");
    err.status = 422;
    throw err;
  };
  const git = fakeGit({
    files: { [`${MERGE}:.github/ui-evidence/400/after.png`]: "PNGDATA" },
  });
  const { counts, failures } = await run(ctx, git);
  assert.equal(counts.failed, 1);
  assert.match(failures[0], /sent message id\(s\) 1000 /u);
  assert.equal(ctx.desk.issues[ctx.number - 1].state ?? "open", "open");
});

test("no production record counts yet: no request is read", async () => {
  const platform = new FakePlatform();
  const desk = new FakeDesk();
  const result = await doneReply({
    desk,
    platform,
    telegram: new FakeTelegram(),
    git: fakeGit(),
    readServed: async () => ({ sha: PROD }),
    config,
    sleep: noSleep,
    now: () => T0,
  });
  assert.equal(result.production, null);
  assert.equal(result.reason, "no production Deployment counts yet");
  assert.equal(desk.calls.length, 0);
});

test("production health down or without a full SHA: nothing is read or sent, and the reason is named", async () => {
  for (const [served, reason] of [
    [{ sha: null, error: "health 503" }, /health 503/u],
    [{ sha: "eeeeeeeeeeee" }, /no full commit SHA/u],
    [{ sha: "dev" }, /no full commit SHA/u],
  ]) {
    const ctx = setup({ comments: [replyRecord] });
    ctx.readServed = async () => served;
    const result = await run(ctx, fakeGit());
    assert.equal(result.production, null);
    assert.match(result.reason, reason);
    assert.equal(ctx.telegram.calls.length, 0);
    assert.equal(ctx.desk.calls.length, 0);
    assert.equal(ctx.platform.calls.length, 0);
  }
});

test("only open awaiting-release requests are read; counts print without content", async () => {
  const ctx = setup({ comments: [replyRecord] });
  ctx.desk.issues[ctx.number - 1].state = "closed";
  const { counts } = await run(ctx, fakeGit());
  assert.equal(counts.checked, 0);
  assert.deepEqual(
    ctx.desk.calls.find((c) => c.method === "listIssues"),
    { method: "listIssues", label: "awaiting-release", state: "open" },
  );
  assert.equal(
    formatDoneCounts(counts),
    "checked 0 · live 0 · sent 0 · finished-after-earlier-send 0 · not-yet-live 0 · failed 0 · skipped: not-a-request 0, no-issue 0, no-done-reply 0, no-merged-pr 0, no-thread 0, screenshot-missing 0",
  );
});
