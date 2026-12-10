// tools/team-chat/collect.test.mjs — the collector of design 2026-12-10 §4.3
// against the in-process fakes. Synthetic chat only (this repo is public).
import { test } from "node:test";
import assert from "node:assert/strict";

import { TelegramError } from "./clients.mjs";
import {
  ALLOWED_UPDATES,
  ChatMigratedError,
  collect,
  formatCounts,
  messageMedia,
  parseArgs,
} from "./collect.mjs";
import { buildHeader, dayLogTitle } from "./desk-records.mjs";
import { FakeDesk, FakeTelegram } from "./fakes.mjs";

const CHAT = -1001234567890;
const DAY1 = Date.UTC(2026, 11, 9, 10, 0) / 1000;
const DAY2 = Date.UTC(2026, 11, 10, 9, 0) / 1000;
const noSleep = async () => {};

function msg(updateId, messageId, date, text, extra = {}) {
  return {
    update_id: updateId,
    message: {
      message_id: messageId,
      date,
      chat: { id: CHAT, type: "supergroup", title: "Synthetic chat" },
      from: { id: 1, first_name: "Test", last_name: "Person" },
      text,
      ...extra,
    },
  };
}

function edit(updateId, messageId, date, editDate, text, extra = {}) {
  const u = msg(updateId, messageId, date, text, {
    edit_date: editDate,
    ...extra,
  });
  return { update_id: updateId, edited_message: u.message };
}

function setup() {
  return { telegram: new FakeTelegram(), desk: new FakeDesk() };
}

const run = (telegram, desk, opts = {}) =>
  collect({ telegram, desk, chatId: String(CHAT), sleep: noSleep, ...opts });

test("a new message is appended to its UTC day log, created with the log label", async () => {
  const { telegram, desk } = setup();
  telegram.push(
    msg(10, 2, DAY2, "synthetic hello", {
      reply_to_message: { message_id: 1 },
    }),
  );
  const counts = await run(telegram, desk);
  const log = desk.issue(dayLogTitle("2026-12-10"));
  assert.ok(log, "day log created");
  assert.deepEqual(log.labels, ["log"]);
  assert.equal(log.comments.length, 1);
  assert.equal(
    log.comments[0].body,
    `tg:${CHAT}:2 · 2026-12-10T09:00:00Z · Test Person · reply-to:1 · media:—\nsynthetic hello`,
  );
  assert.equal(counts.read, 1);
  assert.equal(counts.written, 1);
  // The offset is confirmed past the written update.
  assert.equal(telegram.pending.length, 0);
  assert.deepEqual(telegram.calls[0].params.allowed_updates, ALLOWED_UPDATES);
  assert.deepEqual(ALLOWED_UPDATES, ["message", "edited_message"]);
});

test("updates from other chats and non-message updates are dropped, counted and confirmed", async () => {
  const { telegram, desk } = setup();
  const other = msg(11, 2, DAY2, "elsewhere");
  other.message.chat = { id: -100999, type: "supergroup" };
  telegram.push(other, {
    update_id: 12,
    channel_post: { message_id: 3, date: DAY2, chat: { id: CHAT } },
  });
  telegram.push(msg(13, 4, DAY2, "", { new_chat_members: [] }));
  const counts = await run(telegram, desk);
  assert.equal(counts.written, 0);
  assert.equal(counts.dropped["other-chat"], 1);
  assert.equal(counts.dropped["not-message"], 1);
  assert.equal(counts.dropped["no-content"], 1);
  assert.equal(telegram.pending.length, 0);
  assert.equal(desk.issues.length, 0, "no log Issue for nothing to write");
});

test("a poll is logged with its question as the text", async () => {
  const { telegram, desk } = setup();
  const poll = msg(14, 5, DAY2, undefined, {
    poll: { question: "Synthetic question?" },
  });
  delete poll.message.text;
  telegram.push(poll);
  const counts = await run(telegram, desk);
  assert.equal(counts.written, 1);
  assert.match(
    desk.issue(dayLogTitle("2026-12-10")).comments[0].body,
    /\nSynthetic question\?$/u,
  );
});

test("an edit is logged under its @edit_date key; an unchanged edit is skipped", async () => {
  const { telegram, desk } = setup();
  telegram.push(msg(20, 5, DAY2, "first text"));
  telegram.push(edit(21, 5, DAY2, DAY2 + 60, "first text")); // e.g. a link preview change
  telegram.push(edit(22, 5, DAY2, DAY2 + 120, "corrected text"));
  const counts = await run(telegram, desk);
  const bodies = desk
    .issue(dayLogTitle("2026-12-10"))
    .comments.map((c) => c.body.split("\n")[0].split(" · ")[0]);
  assert.deepEqual(bodies, [`tg:${CHAT}:5`, `tg:${CHAT}:5@${DAY2 + 120}`]);
  assert.equal(counts.written, 2);
  assert.equal(counts.skippedUnchangedEdit, 1);
});

test("an edit is compared with a version logged on the previous day", async () => {
  const { telegram, desk } = setup();
  const header = buildHeader({
    chatId: CHAT,
    messageId: 6,
    date: DAY1,
    author: "Test Person",
    replyTo: null,
    media: [],
  });
  desk.seed(dayLogTitle("2026-12-09"), ["log"], [`${header}\nsame text`]);
  telegram.push(edit(30, 6, DAY1, DAY2, "same text"));
  const counts = await run(telegram, desk);
  assert.equal(counts.skippedUnchangedEdit, 1);
  assert.equal(counts.written, 0);
});

test("a key already in the day log is skipped (a racing consumer wrote it)", async () => {
  const { telegram, desk } = setup();
  const header = buildHeader({
    chatId: CHAT,
    messageId: 7,
    date: DAY2,
    author: "Test Person",
    replyTo: null,
    media: [],
  });
  desk.seed(dayLogTitle("2026-12-10"), ["log"], [`${header}\nsynthetic`]);
  telegram.push(msg(40, 7, DAY2, "synthetic"), msg(41, 8, DAY2, "next"));
  const counts = await run(telegram, desk);
  assert.equal(counts.skippedDuplicate, 1);
  assert.equal(counts.written, 1);
  assert.equal(desk.issues.length, 1, "the existing day log is reused");
  assert.equal(desk.issue(dayLogTitle("2026-12-10")).comments.length, 2);
});

test("two consumers interleaved on one unconfirmed batch log each message once", async () => {
  const desk = new FakeDesk();
  desk.seed(dayLogTitle("2026-12-10"), ["log"]);
  const batch = () => [
    msg(100, 30, DAY2, "one"),
    msg(101, 31, DAY2, "two"),
    msg(102, 32, DAY2, "three"),
  ];
  // The cron run (A) and a live pull (B) both received the same batch.
  const cron = new FakeTelegram();
  const live = new FakeTelegram();
  cron.push(...batch());
  live.push(...batch());
  let liveCounts;
  // A wrote "one"; B runs whole just before A re-reads the log for "two".
  desk.before("listComments", 2, async () => {
    liveCounts = await run(live, desk);
  });
  const cronCounts = await run(cron, desk);
  const keys = desk
    .issue(dayLogTitle("2026-12-10"))
    .comments.map((c) => c.body.split(" · ")[0]);
  assert.deepEqual(keys, [`tg:${CHAT}:30`, `tg:${CHAT}:31`, `tg:${CHAT}:32`]);
  assert.equal(cronCounts.written, 1);
  assert.equal(cronCounts.skippedDuplicate, 2);
  assert.equal(liveCounts.written, 2);
  assert.equal(liveCounts.skippedDuplicate, 1);
});

test("a consumer that starts after another finished writes nothing again", async () => {
  const desk = new FakeDesk();
  const cron = new FakeTelegram();
  const live = new FakeTelegram();
  cron.push(msg(110, 40, DAY2, "only"));
  live.push(msg(110, 40, DAY2, "only"));
  // B creates the day log and writes before A first lists the logs.
  desk.before("listIssues", 1, async () => {
    await run(live, desk);
  });
  const counts = await run(cron, desk);
  assert.equal(counts.written, 0);
  assert.equal(counts.skippedDuplicate, 1);
  assert.equal(desk.issues.length, 1);
  assert.equal(desk.issue(dayLogTitle("2026-12-10")).comments.length, 1);
});

test("two consumers creating the same day log at once both write into the oldest", async () => {
  const desk = new FakeDesk();
  const cron = new FakeTelegram();
  const live = new FakeTelegram();
  cron.push(msg(120, 50, DAY2, "from cron"));
  live.push(msg(121, 51, DAY2, "from live"));
  // B creates its own log of the day and writes, just before A creates one.
  desk.before("createIssue", 1, async () => {
    await run(live, desk);
  });
  const counts = await run(cron, desk);
  assert.equal(counts.written, 1);
  const logs = desk.issues.filter((i) => i.title === dayLogTitle("2026-12-10"));
  assert.equal(logs.length, 2);
  const [oldest, newer] = logs.sort((a, b) => a.number - b.number);
  assert.deepEqual(
    oldest.comments.map((c) => c.body.split(" · ")[0]),
    [`tg:${CHAT}:51`, `tg:${CHAT}:50`],
  );
  assert.equal(newer.comments.length, 0);
});

test("a key the other consumer logged in its own new day log is not written again", async () => {
  const desk = new FakeDesk();
  const cron = new FakeTelegram();
  const live = new FakeTelegram();
  cron.push(msg(130, 60, DAY2, "same"));
  live.push(msg(130, 60, DAY2, "same"));
  desk.before("createIssue", 1, async () => {
    await run(live, desk);
  });
  const counts = await run(cron, desk);
  assert.equal(counts.written, 0);
  assert.equal(counts.skippedDuplicate, 1);
  const total = desk.issues
    .filter((i) => i.title === dayLogTitle("2026-12-10"))
    .reduce((n, i) => n + i.comments.length, 0);
  assert.equal(total, 1);
});

test("messages of two UTC days go to two day logs", async () => {
  const { telegram, desk } = setup();
  telegram.push(msg(50, 9, DAY1, "day one"), msg(51, 10, DAY2, "day two"));
  await run(telegram, desk);
  assert.equal(desk.issue(dayLogTitle("2026-12-09")).comments.length, 1);
  assert.equal(desk.issue(dayLogTitle("2026-12-10")).comments.length, 1);
});

test("media is logged as kind:file_id, the largest photo size", () => {
  assert.deepEqual(
    messageMedia({
      photo: [{ file_id: "small" }, { file_id: "large" }],
      animation: { file_id: "anim" },
      document: { file_id: "anim-doc" },
      voice: { file_id: "voice" },
    }),
    [
      { kind: "photo", ref: "large" },
      { kind: "animation", ref: "anim" },
      { kind: "voice", ref: "voice" },
    ],
  );
});

test("a group upgrade stops writing, confirms only what was written, and names the new id", async () => {
  const { telegram, desk } = setup();
  telegram.push(msg(60, 11, DAY2, "before"));
  telegram.push(msg(61, 12, DAY2, "", { migrate_to_chat_id: -1009876543210 }));
  telegram.push(msg(62, 13, DAY2, "after"));
  await assert.rejects(run(telegram, desk), (err) => {
    assert.ok(err instanceof ChatMigratedError);
    assert.notEqual(err.exitCode, 0);
    assert.match(err.message, /-1009876543210/u);
    return true;
  });
  assert.equal(desk.issue(dayLogTitle("2026-12-10")).comments.length, 1);
  assert.deepEqual(
    telegram.pending.map((u) => u.update_id),
    [61, 62],
    "the upgrade update stays unconfirmed",
  );
});

test("a failed write leaves its update unconfirmed for the next run", async () => {
  const { telegram, desk } = setup();
  telegram.push(
    msg(70, 14, DAY2, "one"),
    msg(71, 15, DAY2, "two"),
    msg(72, 16, DAY2, "three"),
  );
  desk.failCommentAt = 2;
  await assert.rejects(run(telegram, desk), /502/u);
  assert.deepEqual(
    telegram.pending.map((u) => u.update_id),
    [71, 72],
  );
  // The next run writes the rest once.
  const counts = await run(telegram, desk);
  assert.equal(counts.written, 2);
  assert.equal(desk.issue(dayLogTitle("2026-12-10")).comments.length, 3);
});

test("a getUpdates conflict and a rate limit are retried", async () => {
  const { telegram, desk } = setup();
  telegram.failures.push(
    new TelegramError(
      "getUpdates",
      409,
      "Conflict: terminated by other getUpdates request",
    ),
    new TelegramError("getUpdates", 429, "Too Many Requests", 1),
  );
  telegram.push(msg(80, 17, DAY2, "after retry"));
  const counts = await run(telegram, desk);
  assert.equal(counts.written, 1);
});

test("the live pull long-polls once, then drains without waiting", async () => {
  const { telegram, desk } = setup();
  telegram.push(msg(90, 18, DAY2, "live"));
  await run(telegram, desk, { longPollSeconds: 25 });
  const timeouts = telegram.calls
    .filter((c) => c.method === "getUpdates")
    .map((c) => c.params.timeout);
  assert.equal(timeouts[0], 25);
  assert.ok(timeouts.slice(1).every((t) => t === 0));
});

test("args: cron default drains, --long-poll caps at 25 s", () => {
  assert.deepEqual(parseArgs([]), { longPollSeconds: 0 });
  assert.deepEqual(parseArgs(["--long-poll"]), { longPollSeconds: 25 });
  assert.deepEqual(parseArgs(["--long-poll", "10"]), { longPollSeconds: 10 });
  assert.deepEqual(parseArgs(["--long-poll", "90"]), { longPollSeconds: 25 });
  assert.throws(() => parseArgs(["--bogus"]), /unknown argument/u);
});

test("output is counts only", () => {
  const line = formatCounts({
    read: 3,
    written: 1,
    skippedDuplicate: 1,
    skippedUnchangedEdit: 0,
    dropped: { "other-chat": 1, "not-message": 0, "no-content": 0 },
  });
  assert.equal(
    line,
    "team-chat collect: read=3 written=1 skipped-duplicate=1 skipped-unchanged-edit=0 dropped-other-chat=1 dropped-not-message=0 dropped-no-content=0",
  );
});
