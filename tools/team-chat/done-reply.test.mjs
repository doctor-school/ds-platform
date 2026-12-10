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
    this.states = new Map();
    this.runs = [];
    this.jobs = new Map();
    this.closing = new Map();
    this.calls = [];
  }

  deploy({
    id,
    c,
    at,
    kind = "release",
    viaActions = true,
    state = "success",
  }) {
    this.deployments.push({ id, sha: sha(c), createdAt: at, kind, viaActions });
    this.states.set(id, state);
  }

  run({ id, c, at, bake }) {
    this.runs.push({
      id,
      title: `Deploy prod release ${sha(c)}`,
      createdAt: at,
    });
    this.jobs.set(
      id,
      bake === undefined
        ? [{ name: "deploy", status: "completed", conclusion: "success" }]
        : [
            { name: "deploy", status: "completed", conclusion: "success" },
            bake,
          ],
    );
  }

  async listDeployments() {
    this.calls.push("listDeployments");
    return [...this.deployments].sort((a, b) => b.createdAt - a.createdAt);
  }

  async deploymentState(id) {
    return this.states.get(id) ?? null;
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

const baked = { name: "bake", status: "completed", conclusion: "success" };
const bakeRed = { name: "bake", status: "completed", conclusion: "failure" };
const baking = { name: "bake", status: "in_progress", conclusion: null };

// --- production SHA -----------------------------------------------------------

test("a release through deploy-prod.yml counts once its bake passed", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, bake: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 5 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 15 * MIN, bake: baking });
  // The newest release is still baking: the one before it counts.
  assert.equal(
    (await productionDeployment({ platform: p, now: T0 })).sha,
    sha("a"),
  );
  p.jobs.set(12, [baked]);
  assert.equal(
    (await productionDeployment({ platform: p, now: T0 })).sha,
    sha("b"),
  );
});

test("a red bake never counts; the rollback it triggers counts at once", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, bake: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 20 * MIN });
  p.run({ id: 12, c: "b", at: T0 - 30 * MIN, bake: bakeRed });
  assert.equal(
    (await productionDeployment({ platform: p, now: T0 })).sha,
    sha("a"),
  );
  p.deploy({ id: 3, c: "a", at: T0 - 1 * MIN, kind: "rollback" });
  const live = await productionDeployment({ platform: p, now: T0 });
  assert.equal(live.id, 3);
  assert.equal(live.kind, "rollback");
});

test("a redeploy and a break-glass rollback count as soon as they succeed", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, bake: baked });
  p.deploy({
    id: 2,
    c: "c",
    at: T0 - 1 * MIN,
    kind: "rollback",
    viaActions: false,
  });
  assert.equal((await productionDeployment({ platform: p, now: T0 })).id, 2);
  p.deploy({ id: 3, c: "c", at: T0, kind: "redeploy" });
  assert.equal((await productionDeployment({ platform: p, now: T0 })).id, 3);
});

test("a failed or unknown record is passed over for the newest success", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 120 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 130 * MIN, bake: baked });
  p.deploy({ id: 2, c: "b", at: T0 - 10 * MIN, state: "failure" });
  p.deploy({
    id: 3,
    c: "c",
    at: T0 - 5 * MIN,
    kind: "rollback",
    state: "error",
  });
  assert.equal((await productionDeployment({ platform: p, now: T0 })).id, 1);
});

test("a break-glass release counts once 30 min old with no newer record in that window", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 300 * MIN });
  p.run({ id: 11, c: "a", at: T0 - 310 * MIN, bake: baked });
  p.deploy({ id: 2, c: "h", at: T0 - 29 * MIN, viaActions: false });
  assert.equal((await productionDeployment({ platform: p, now: T0 })).id, 1);
  const later = T0 + 1 * MIN;
  assert.equal(
    (await productionDeployment({ platform: p, now: later })).sha,
    sha("h"),
  );
  // A record written within its window (here a failed one) keeps it from counting.
  p.deploy({ id: 3, c: "x", at: T0 - 20 * MIN, state: "failure" });
  assert.equal((await productionDeployment({ platform: p, now: later })).id, 1);
  assert.equal(BREAK_GLASS_SETTLE_MS, 30 * MIN);
});

test("bake verdict: the newest run of the SHA before the record; no bake job = from before the bake", async () => {
  const p = new FakePlatform();
  const record = { sha: sha("a"), createdAt: T0 };
  assert.equal(await bakeVerdict(p, record), "no-run");
  p.run({ id: 1, c: "a", at: T0 - 60 * MIN, bake: bakeRed });
  p.run({ id: 2, c: "a", at: T0 - 20 * MIN, bake: baked });
  // A run started after the record is a later re-dispatch, not this record's.
  p.run({ id: 3, c: "a", at: T0 + 5 * MIN, bake: bakeRed });
  p.run({ id: 4, c: "b", at: T0 - 10 * MIN, bake: bakeRed });
  assert.equal(await bakeVerdict(p, record), "passed");
  p.jobs.set(2, [baking]);
  assert.equal(await bakeVerdict(p, record), "pending");
  p.jobs.set(2, [
    { name: "deploy", status: "completed", conclusion: "success" },
  ]);
  assert.equal(await bakeVerdict(p, record), "passed");
  // A run titled by a short SHA prefix matches too.
  const q = new FakePlatform();
  q.runs.push({
    id: 9,
    title: `Deploy prod release ${"a".repeat(10)}`,
    createdAt: T0 - MIN,
  });
  q.jobs.set(9, [bakeRed]);
  assert.equal(await bakeVerdict(q, record), "failed");
});

test("a release record without a findable run does not count", async () => {
  const p = new FakePlatform();
  p.deploy({ id: 1, c: "a", at: T0 - 5 * MIN });
  assert.equal(await productionDeployment({ platform: p, now: T0 }), null);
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

const PROD = sha("p");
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
  platform.deploy({ id: 1, c: "p", at: T0 - 120 * MIN, kind: "redeploy" });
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
  doneReply({ ...ctx, git, config, sleep: noSleep, now: () => T0 });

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

test("a sent done reply whose record fails names the sent ids and leaves the request open", async () => {
  const ctx = setup({ comments: [replyRecord] });
  ctx.desk.failCommentAt = 1;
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
    config,
    sleep: noSleep,
    now: () => T0,
  });
  assert.equal(result.production, null);
  assert.equal(desk.calls.length, 0);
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
