// tools/team-chat/reply-react.test.mjs — `team-chat:reply` and
// `team-chat:react` (design §4.6) against the in-process Telegram and desk
// fakes. Synthetic values only; no network.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeDesk, FakeTelegram } from "./fakes.mjs";
import { TelegramError } from "./clients.mjs";
import { parseSentRecord } from "./desk-records.mjs";
import { REACTIONS, parseReactArgs, react } from "./react.mjs";
import { parseReplyArgs, readReplyInputs, reply } from "./reply.mjs";
import { UnrecordedSendError } from "./telegram-send.mjs";

const config = { chatId: "-1001", publicChannelId: "" };
const noSleep = async () => {};
const now = () => 1_765_353_600; // 2025-12-10T08:00:00Z
const root = mkdtempSync(join(tmpdir(), "team-chat-reply-"));
after(() => rmSync(root, { recursive: true, force: true }));

function deskWithRequest() {
  const desk = new FakeDesk();
  const number = desk.seed("request: synthetic need", ["triage"]);
  return { desk, number };
}

test("reply args: request, target, text file and repeated photos", () => {
  assert.deepEqual(
    parseReplyArgs([
      "--request",
      "7",
      "--to",
      "42",
      "--text-file",
      "/s/t.txt",
      "--photo",
      "/s/a.png",
      "--photo",
      "/s/b.png",
    ]),
    {
      request: 7,
      to: 42,
      textFile: "/s/t.txt",
      photos: ["/s/a.png", "/s/b.png"],
      dryRun: false,
    },
  );
  assert.throws(
    () => parseReplyArgs(["--to", "42", "--text-file", "x"]),
    /--request/u,
  );
  assert.throws(
    () => parseReplyArgs(["--request", "7", "--to", "x", "--text-file", "f"]),
    /--to/u,
  );
  assert.throws(
    () => parseReplyArgs(["--request", "7", "--to", "1"]),
    /--text-file/u,
  );
  assert.throws(
    () =>
      parseReplyArgs([
        "--request",
        "7",
        "--to",
        "1",
        "--text-file",
        "f",
        "--bogus",
      ]),
    /--bogus/u,
  );
});

test("reply inputs: the text file and photos outside a git tree, checked before any send", () => {
  const textFile = join(root, "t.txt");
  writeFileSync(textFile, "Привет! <ответ>\n");
  const png = join(root, "a.png");
  writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const outside = () => false;
  assert.deepEqual(
    readReplyInputs({ textFile, photos: [png] }, { isInsideGitTree: outside }),
    { text: "Привет! <ответ>", photos: [png] },
  );
  assert.throws(
    () =>
      readReplyInputs(
        { textFile, photos: [] },
        { isInsideGitTree: () => true },
      ),
    /git working tree/u,
  );
  assert.throws(
    () =>
      readReplyInputs(
        { textFile, photos: [join(root, "missing.png")] },
        { isInsideGitTree: outside },
      ),
    /photo 1/u,
  );
  const gif = join(root, "a.gif");
  writeFileSync(gif, "GIF89a");
  assert.throws(
    () =>
      readReplyInputs(
        { textFile, photos: [gif] },
        { isInsideGitTree: outside },
      ),
    /png or jpg/u,
  );
});

test("reply sends into the team chat as a reply, then records ids and text on the request", async () => {
  const telegram = new FakeTelegram();
  const { desk, number } = deskWithRequest();
  const result = await reply({
    telegram,
    desk,
    config,
    request: number,
    to: 42,
    text: "Шаги: a < b",
    photos: ["/s/a.png", "/s/b.png"],
    sleep: noSleep,
    now,
  });
  assert.deepEqual(
    telegram.calls.map((c) => c.method),
    ["sendMediaGroup"],
  );
  const [{ params }] = telegram.calls;
  assert.equal(params.chat_id, "-1001");
  assert.deepEqual(params.reply_parameters, { message_id: 42 });
  assert.equal(params.media[0].caption, "Шаги: a &lt; b");
  assert.equal(result.messageIds.length, 2);

  const comments = desk.issues[number - 1].comments;
  assert.equal(comments.length, 1);
  const record = parseSentRecord(comments[0].body);
  assert.deepEqual(record, {
    kind: "reply",
    chatId: "-1001",
    messageIds: result.messageIds,
    replyTo: 42,
    photos: 2,
    time: "2025-12-10T08:00:00Z",
    text: "Шаги: a < b",
  });
});

test("reply refuses a desk Issue that is not a request, before sending", async () => {
  const telegram = new FakeTelegram();
  const desk = new FakeDesk();
  const log = desk.seed("log: 2025-12-10", ["log"]);
  await assert.rejects(
    reply({
      telegram,
      desk,
      config,
      request: log,
      to: 1,
      text: "x",
      photos: [],
      sleep: noSleep,
      now,
    }),
    /not a request/u,
  );
  await assert.rejects(
    reply({
      telegram,
      desk,
      config,
      request: 99,
      to: 1,
      text: "x",
      photos: [],
      sleep: noSleep,
      now,
    }),
    /#99/u,
  );
  assert.equal(telegram.calls.length, 0);
});

test("reply refuses over-long text before sending anything", async () => {
  const telegram = new FakeTelegram();
  const { desk, number } = deskWithRequest();
  await assert.rejects(
    reply({
      telegram,
      desk,
      config,
      request: number,
      to: 1,
      text: "x".repeat(4097),
      photos: [],
      sleep: noSleep,
      now,
    }),
    /4096/u,
  );
  assert.equal(telegram.calls.length, 0);
  assert.equal(desk.issues[number - 1].comments.length, 0);
});

test("a send failing mid-plan still records what reached the chat", async () => {
  const telegram = new FakeTelegram();
  telegram.failAt.set(
    "sendPhoto",
    new TelegramError("sendPhoto", 400, "Bad Request"),
  );
  const { desk, number } = deskWithRequest();
  await assert.rejects(
    reply({
      telegram,
      desk,
      config,
      request: number,
      to: 5,
      text: "y".repeat(1100),
      photos: ["/s/a.png"],
      sleep: noSleep,
      now,
    }),
    /sendPhoto/u,
  );
  const record = parseSentRecord(desk.issues[number - 1].comments[0].body);
  assert.equal(record.messageIds.length, 1);
  assert.equal(record.kind, "reply");
  // The text went out, the photo did not: the record counts what was sent.
  assert.equal(record.photos, 0);
});

test("a sent reply whose record fails reports the sent ids instead of hiding them", async () => {
  const telegram = new FakeTelegram();
  const { desk, number } = deskWithRequest();
  desk.failCommentAt = 1;
  await assert.rejects(
    reply({
      telegram,
      desk,
      config,
      request: number,
      to: 5,
      text: "x",
      photos: ["/s/a.png", "/s/b.png"],
      sleep: noSleep,
      now,
    }),
    (err) => {
      assert.ok(err instanceof UnrecordedSendError);
      assert.deepEqual(err.sent, [1000, 1001]);
      assert.match(err.message, /1000,1001/u);
      assert.match(err.message, /do not send again/u);
      return true;
    },
  );
  assert.equal(desk.issues[number - 1].comments.length, 0);
});

test("dry run plans without sending or recording", async () => {
  const telegram = new FakeTelegram();
  const { desk, number } = deskWithRequest();
  const result = await reply({
    telegram,
    desk,
    config,
    request: number,
    to: 1,
    text: "x",
    photos: ["/s/a.png", "/s/b.png"],
    dryRun: true,
    sleep: noSleep,
    now,
  });
  assert.deepEqual(result.plan, ["sendMediaGroup(2)"]);
  assert.equal(telegram.calls.length, 0);
  assert.equal(desk.issues[number - 1].comments.length, 0);
});

test("react args and the emoji allowlist", () => {
  // Only the two marks the chat is set up to allow (design §4.1).
  assert.deepEqual([...REACTIONS], ["👀", "👌"]);
  assert.throws(
    () => parseReactArgs(["--to", "42", "--emoji", "👍"]),
    /allowed/u,
  );
  assert.deepEqual(parseReactArgs(["--to", "42", "--emoji", "👀"]), {
    to: 42,
    emoji: "👀",
  });
  assert.throws(
    () => parseReactArgs(["--to", "42", "--emoji", "✅"]),
    /allowed/u,
  );
  assert.throws(() => parseReactArgs(["--emoji", "👀"]), /--to/u);
});

test("react sets one standard-emoji reaction in the team chat", async () => {
  const telegram = new FakeTelegram();
  await react({ telegram, config, to: 42, emoji: "👌", sleep: noSleep });
  assert.deepEqual(telegram.calls, [
    {
      method: "setMessageReaction",
      params: {
        chat_id: "-1001",
        message_id: 42,
        reaction: [{ type: "emoji", emoji: "👌" }],
      },
    },
  ]);
  await assert.rejects(
    react({
      telegram,
      config: { chatId: "" },
      to: 42,
      emoji: "👌",
      sleep: noSleep,
    }),
    /not the team chat/u,
  );
  assert.equal(telegram.calls.length, 1);
});
