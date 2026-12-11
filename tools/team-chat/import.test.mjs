// tools/team-chat/import.test.mjs — the one-off history import of design
// 2026-12-10 §4.4 against the in-process desk fake. Every export here is a
// synthetic Telegram Desktop JSON written to a temp folder (this repo is
// public: no real chat content).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildHeader,
  dayLogTitle,
  HISTORY_LOG_TITLE,
} from "./desk-records.mjs";
import { FakeDesk } from "./fakes.mjs";
import {
  COMMENT_LIMIT,
  ImportRefusal,
  exportBotApiId,
  importHistory,
  packDay,
  parseArgs,
} from "./import.mjs";

const BARE = 1234567890;
const SUPERGROUP = `-${10n ** 12n + BigInt(BARE)}`; // -1001234567890
const D1 = Date.UTC(2025, 0, 5, 10, 0) / 1000;
const D2 = Date.UTC(2025, 0, 6, 11, 0) / 1000;
const noSleep = async () => {};

const root = mkdtempSync(join(tmpdir(), "team-chat-import-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function writeExport(payload, { raw } = {}) {
  const dir = join(root, `export-${(n += 1)}`);
  mkdirSync(dir);
  const file = join(dir, "result.json");
  writeFileSync(file, raw ?? JSON.stringify(payload));
  return file;
}

function message(id, unix, text, extra = {}) {
  return {
    id,
    type: "message",
    date_unixtime: String(unix),
    from: "Test Person",
    text,
    ...extra,
  };
}

function groupExport(messages, extra = {}) {
  return {
    name: "Synthetic group",
    type: "private_supergroup",
    id: BARE,
    messages,
    ...extra,
  };
}

async function refused(file, reason, chatId = SUPERGROUP) {
  const desk = new FakeDesk();
  await assert.rejects(
    importHistory({ exportPath: file, chatId, desk }),
    (err) => {
      assert.ok(err instanceof ImportRefusal, String(err));
      assert.equal(err.reason, reason);
      assert.notEqual(err.exitCode, 0);
      return true;
    },
  );
  assert.equal(desk.calls.length, 0, "nothing is read or written on a refusal");
}

test("export ids map onto the Bot API form (mirrors telegram-history-export.ts)", () => {
  assert.equal(exportBotApiId("private_supergroup", BARE), SUPERGROUP);
  assert.equal(exportBotApiId("public_supergroup", BARE), SUPERGROUP);
  assert.equal(exportBotApiId("private_group", 4242), "-4242");
  assert.equal(exportBotApiId("personal_chat", 4242), null);
});

test("refuses an unparsable file", async () => {
  await refused(writeExport(null, { raw: "{ not json" }), "unparsable");
  await refused(writeExport({ chats: { list: [] } }), "unparsable");
  await refused(
    writeExport(groupExport([{ id: 1, type: "message", text: "no date" }])),
    "unparsable",
  );
});

test("a supergroup upgraded from a basic group: the pre-upgrade service messages carry non-positive ids and count as skipped-service", async () => {
  const desk = new FakeDesk();
  const service = (id, unix, action) => ({
    id,
    type: "service",
    date_unixtime: String(unix),
    action,
  });
  const file = writeExport(
    groupExport([
      service(-999_999_998, D1, "create_group"),
      service(-999_999_997, D1 + 10, "migrate_to_supergroup"),
      service(0, D1 + 15, "pin_message"),
      service(1, D1 + 20, "migrate_from_group"),
      message(2, D1 + 30, "after the upgrade"),
    ]),
  );
  const counts = await importHistory({
    exportPath: file,
    chatId: SUPERGROUP,
    desk,
    sleep: noSleep,
  });
  assert.equal(counts.messages, 1);
  assert.equal(counts.skippedService, 4);
  const log = desk.issue(HISTORY_LOG_TITLE);
  assert.equal(log.comments.length, 1);
  assert.match(log.comments[0].body, /\ntg:-1001234567890:2 · /u);
  assert.doesNotMatch(log.comments[0].body, /tg:-1001234567890:-/u);
});

test("refuses a message with a non-positive id, and a service message whose id is not a safe integer", async () => {
  const service = (id) => ({
    id,
    type: "service",
    date_unixtime: String(D1),
    action: "create_group",
  });
  for (const id of [0, -5]) {
    await refused(
      writeExport(groupExport([message(id, D1, "x"), message(1, D1, "y")])),
      "unparsable",
    );
  }
  for (const id of [-1.5, "-5", 2 ** 53]) {
    await refused(
      writeExport(groupExport([service(id), message(1, D1, "y")])),
      "unparsable",
    );
  }
});

test("refuses a channel export", async () => {
  await refused(
    writeExport(groupExport([], { type: "private_channel" })),
    "channel-export",
  );
});

test("refuses a chat that is not a group", async () => {
  await refused(
    writeExport(groupExport([], { type: "personal_chat" })),
    "not-a-group",
  );
});

test("refuses a group whose id does not match TEAM_CHAT_ID", async () => {
  await refused(
    writeExport(groupExport([])),
    "chat-id-mismatch",
    "-1009999999999",
  );
  // A basic group of the same bare id is a different Bot API id.
  await refused(
    writeExport(groupExport([], { type: "private_group" })),
    "chat-id-mismatch",
  );
});

test("refuses an export folder inside a git working tree", async () => {
  const repo = join(root, "inside-repo");
  spawnSync("git", ["init", "-q", repo]);
  const file = join(repo, "result.json");
  writeFileSync(file, JSON.stringify(groupExport([message(1, D1, "x")])));
  await refused(file, "inside-git-tree");
});

test("writes one comment per day into `log: history`, oldest first, in the header format", async () => {
  const desk = new FakeDesk();
  const file = writeExport(
    groupExport([
      message(3, D2, "second day"),
      message(1, D1, [{ type: "bold", text: "rich" }, " plain"], {
        photo: "photos/photo_1.jpg",
      }),
      message(2, D1 + 60, "reply", {
        reply_to_message_id: 1,
        file: "(File not included. Change data exporting settings to download.)",
        media_type: "voice_message",
      }),
      {
        id: 4,
        type: "service",
        date_unixtime: String(D2),
        action: "pin_message",
      },
      message(5, D2 + 5, ""),
    ]),
  );
  const waits = [];
  const counts = await importHistory({
    exportPath: file,
    chatId: SUPERGROUP,
    desk,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  assert.deepEqual(waits, [1000], "a pause between two comment posts");
  const log = desk.issue(HISTORY_LOG_TITLE);
  assert.ok(log);
  assert.deepEqual(log.labels, ["log"]);
  assert.equal(log.comments.length, 2);
  const h1 = buildHeader({
    chatId: SUPERGROUP,
    messageId: 1,
    date: D1,
    author: "Test Person",
    replyTo: null,
    media: [{ kind: "export", ref: "photos/photo_1.jpg" }],
  });
  const h2 = buildHeader({
    chatId: SUPERGROUP,
    messageId: 2,
    date: D1 + 60,
    author: "Test Person",
    replyTo: 1,
    media: [{ kind: "export-missing", ref: "voice_message" }],
  });
  assert.equal(
    log.comments[0].body,
    `## 2025-01-05\n\n${h1}\nrich plain\n\n${h2}\nreply`,
  );
  assert.match(
    log.comments[1].body,
    /^## 2025-01-06\n\ntg:-1001234567890:3 · /u,
  );
  assert.deepEqual(counts, {
    messages: 3,
    days: 2,
    comments: 2,
    skippedAlreadyLogged: 0,
    skippedAfterCollectionStart: 0,
    skippedService: 1,
    skippedNoContent: 1,
  });
});

test("skips messages already logged in the history or a day log; a re-run writes nothing", async () => {
  const desk = new FakeDesk();
  const header = buildHeader({
    chatId: SUPERGROUP,
    messageId: 2,
    date: D2,
    author: "Test Person",
    replyTo: null,
    media: [],
  });
  desk.seed(dayLogTitle("2025-01-06"), ["log"], [`${header}\nseen by the bot`]);
  const file = writeExport(
    groupExport([
      message(1, D1, "old"),
      message(2, D2, "seen by the bot"),
      // A supergroup is deduplicated by key, not by date: a message of a
      // collected day the bot did not log is still imported.
      message(3, D2 + 60, "missed by the bot"),
    ]),
  );
  const first = await importHistory({
    exportPath: file,
    chatId: SUPERGROUP,
    desk,
    sleep: noSleep,
  });
  assert.equal(first.messages, 2);
  assert.equal(first.skippedAlreadyLogged, 1);
  assert.equal(first.skippedAfterCollectionStart, 0);
  const again = await importHistory({
    exportPath: file,
    chatId: SUPERGROUP,
    desk,
    sleep: noSleep,
  });
  assert.equal(again.messages, 0);
  assert.equal(again.comments, 0);
  assert.equal(again.skippedAlreadyLogged, 3);
  assert.equal(desk.issue(HISTORY_LOG_TITLE).comments.length, 2);
});

test("a basic-group export imports only the days before the first collected day log", async () => {
  const BASIC = "-4242";
  const D3 = Date.UTC(2025, 0, 7, 12, 0) / 1000;
  const basicExport = (messages) =>
    groupExport(messages, { type: "private_group", id: 4242 });
  const messages = [
    message(1, D1, "before the bot"),
    // Ids are per account: id 2 here is not the bot's message 2.
    message(2, D2, "collection day"),
    message(3, D3, "later"),
  ];
  const desk = new FakeDesk();
  const botHeader = buildHeader({
    chatId: BASIC,
    messageId: 99,
    date: D2,
    author: "Test Person",
    replyTo: null,
    media: [],
  });
  desk.seed(dayLogTitle("2025-01-07"), ["log"]);
  desk.seed(dayLogTitle("2025-01-06"), ["log"], [`${botHeader}\nbot`]);
  const counts = await importHistory({
    exportPath: writeExport(basicExport(messages)),
    chatId: BASIC,
    desk,
    sleep: noSleep,
  });
  assert.equal(counts.messages, 1);
  assert.equal(counts.skippedAfterCollectionStart, 2);
  assert.equal(counts.skippedAlreadyLogged, 0);
  const history = desk.issue(HISTORY_LOG_TITLE).comments;
  assert.equal(history.length, 1);
  assert.match(history[0].body, /^## 2025-01-05\n\ntg:-4242:1 · /u);

  // With no day log yet, the whole export is history.
  const fresh = new FakeDesk();
  const all = await importHistory({
    exportPath: writeExport(basicExport(messages)),
    chatId: BASIC,
    desk: fresh,
    sleep: noSleep,
  });
  assert.equal(all.messages, 3);
  assert.equal(all.skippedAfterCollectionStart, 0);
});

test("a day over the comment limit splits at message boundaries", () => {
  const block = (i) =>
    `tg:-1:${i} · 2025-01-05T10:00:00Z · A · reply-to:— · media:—\n${"x".repeat(40_000)}`;
  const parts = packDay("2025-01-05", [block(1), block(2), block(3)]);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length <= COMMENT_LIMIT));
  assert.match(parts[0], /^## 2025-01-05 \(1\/3\)\n\n/u);
  assert.equal(parts.join("").match(/^tg:/gmu).length, 3, "no message is cut");
  assert.equal(packDay("2025-01-05", ["short"]).length, 1);
  assert.throws(
    () => packDay("2025-01-05", ["y".repeat(COMMENT_LIMIT)]),
    /longer than/u,
  );
});

test("args require --export", () => {
  assert.equal(
    parseArgs(["--export", "some/result.json"]).exportPath.endsWith(
      "result.json",
    ),
    true,
  );
  assert.throws(() => parseArgs([]), /--export/u);
});
