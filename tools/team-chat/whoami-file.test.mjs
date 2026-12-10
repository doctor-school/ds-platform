// tools/team-chat/whoami-file.test.mjs — `team-chat:whoami` and
// `team-chat:file` against the in-process Telegram fake. Synthetic only.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeTelegram } from "./fakes.mjs";
import { fetchFile } from "./file.mjs";
import { formatWhoami, whoami } from "./whoami.mjs";

const root = mkdtempSync(join(tmpdir(), "team-chat-file-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("whoami lists the bot and each chat seen, without confirming any update", async () => {
  const telegram = new FakeTelegram();
  telegram.push(
    {
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: -1001, type: "supergroup", title: "Synthetic group" },
        text: "x",
      },
    },
    {
      update_id: 2,
      edited_message: {
        message_id: 1,
        date: 0,
        chat: { id: -1001, type: "supergroup", title: "Synthetic group" },
      },
    },
    {
      update_id: 3,
      channel_post: {
        message_id: 9,
        date: 0,
        chat: { id: -1002, type: "channel", title: "Synthetic channel" },
      },
    },
    {
      update_id: 4,
      my_chat_member: {
        chat: { id: -1003, type: "group", title: "Basic group" },
      },
    },
    {
      update_id: 5,
      message: {
        message_id: 2,
        date: 0,
        chat: {
          id: 4004,
          type: "private",
          username: "synthetic_member",
          first_name: "Synthetic",
        },
        text: "y",
      },
    },
  );
  const result = await whoami({ telegram });
  assert.equal(result.bot.username, "synthetic_test_bot");
  assert.deepEqual(result.chats, [
    { id: -1001, type: "supergroup" },
    { id: -1002, type: "channel" },
    { id: -1003, type: "group" },
    { id: 4004, type: "private" },
  ]);
  const call = telegram.calls.find((c) => c.method === "getUpdates");
  assert.equal(
    call.params.offset,
    undefined,
    "no offset: nothing is confirmed",
  );
  assert.equal(call.params.timeout, 0);
  assert.equal(telegram.pending.length, 5);
  const text = formatWhoami(result);
  assert.equal(
    text,
    [
      "bot 7000000001 @synthetic_test_bot",
      "chat -1001 supergroup",
      "chat -1002 channel",
      "chat -1003 group",
      "chat 4004 private",
    ].join("\n"),
  );
  for (const leak of [
    "Synthetic group",
    "Synthetic channel",
    "Basic group",
    "synthetic_member",
    "Synthetic",
  ]) {
    assert.ok(!text.includes(leak), `no chat title or username: ${leak}`);
  }
});

test("file downloads one attachment into the given folder", async () => {
  const telegram = new FakeTelegram();
  telegram.files.set("AgAD-synthetic", {
    file_id: "AgAD-synthetic",
    file_path: "photos/file_7.jpg",
    file_size: 3,
  });
  telegram.downloads.set("photos/file_7.jpg", Buffer.from([1, 2, 3]));
  const out = join(root, "out");
  const result = await fetchFile({
    telegram,
    fileId: "AgAD-synthetic",
    outDir: out,
  });
  assert.equal(result.path, join(out, "file_7.jpg"));
  assert.equal(result.bytes, 3);
  assert.deepEqual([...readFileSync(result.path)], [1, 2, 3]);
});

test("file refuses a folder inside a git working tree and writes nothing", async () => {
  const telegram = new FakeTelegram();
  const repo = join(root, "repo");
  spawnSync("git", ["init", "-q", repo]);
  await assert.rejects(
    fetchFile({ telegram, fileId: "AgAD-synthetic", outDir: join(repo, "x") }),
    /git working tree/u,
  );
  assert.equal(telegram.calls.length, 0);
});
