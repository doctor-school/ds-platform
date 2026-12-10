// tools/team-chat/telegram-send.test.mjs — the shared Telegram send path
// (design §2 limits, §4.6 chat allowlist, §5.4 photo rules) against the
// in-process Telegram fake. Synthetic values only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { FakeTelegram } from "./fakes.mjs";
import { TelegramError } from "./clients.mjs";
import {
  CAPTION_LIMIT,
  MEDIA_GROUP_MAX,
  SendError,
  TEXT_LIMIT,
  assertAllowedChat,
  escapeHtml,
  forwardSent,
  planSend,
  sendPlan,
  sentPhotoCount,
} from "./telegram-send.mjs";

const config = { chatId: "-1001", publicChannelId: "-1002" };
const photos = (n) =>
  Array.from({ length: n }, (_, i) => `/shots/p${i + 1}.png`);
const noSleep = async () => {};

test("limits are the Bot API's", () => {
  assert.equal(TEXT_LIMIT, 4096);
  assert.equal(CAPTION_LIMIT, 1024);
  assert.equal(MEDIA_GROUP_MAX, 10);
});

test("only the team chat and the public channel are allowed", () => {
  assert.doesNotThrow(() => assertAllowedChat("-1001", config));
  assert.doesNotThrow(() => assertAllowedChat(-1002, config));
  for (const other of ["-1003", "", null, undefined, "1001"]) {
    assert.throws(
      () => assertAllowedChat(other, config),
      (err) =>
        err instanceof SendError && /not the team chat/u.test(err.message),
    );
  }
  // An unset public channel never matches an empty id.
  assert.throws(
    () => assertAllowedChat("", { chatId: "-1001", publicChannelId: "" }),
    SendError,
  );
  assert.throws(() => assertAllowedChat("-1001", undefined), SendError);
});

test("escapeHtml escapes the characters HTML parse mode reads", () => {
  assert.equal(
    escapeHtml(`a < b & c > "d"`),
    "a &lt; b &amp; c &gt; &quot;d&quot;",
  );
  assert.equal(escapeHtml("plain"), "plain");
});

test("no photo → one sendMessage with the escaped text", () => {
  assert.deepEqual(planSend({ text: "x < y" }), [
    { method: "sendMessage", text: "x &lt; y" },
  ]);
});

test("one photo → sendPhoto with the text as caption when it fits", () => {
  assert.deepEqual(planSend({ text: "hi", photos: photos(1) }), [
    { method: "sendPhoto", photo: "/shots/p1.png", caption: "hi" },
  ]);
  const long = "a".repeat(CAPTION_LIMIT + 1);
  assert.deepEqual(planSend({ text: long, photos: photos(1) }), [
    { method: "sendMessage", text: long },
    { method: "sendPhoto", photo: "/shots/p1.png" },
  ]);
});

test("2–10 photos → one media group, caption on the first item when it fits", () => {
  assert.deepEqual(planSend({ text: "hi", photos: photos(3) }), [
    { method: "sendMediaGroup", photos: photos(3), caption: "hi" },
  ]);
  const long = "b".repeat(CAPTION_LIMIT + 1);
  assert.deepEqual(planSend({ text: long, photos: photos(10) }), [
    { method: "sendMessage", text: long },
    { method: "sendMediaGroup", photos: photos(10) },
  ]);
});

test("more than 10 photos → several groups, a leftover single by sendPhoto; none dropped", () => {
  const plan = planSend({ text: "hi", photos: photos(21) });
  assert.deepEqual(
    plan.map((s) => s.method),
    ["sendMediaGroup", "sendMediaGroup", "sendPhoto"],
  );
  assert.equal(plan[0].caption, "hi");
  assert.equal(plan[1].caption, undefined);
  const sent = plan.flatMap((s) => s.photos ?? [s.photo]);
  assert.deepEqual(sent, photos(21));
  assert.deepEqual(
    planSend({ text: "", photos: photos(12) }).map((s) => s.method),
    ["sendMediaGroup", "sendMediaGroup"],
  );
});

test("photos without text carry no caption and send no message", () => {
  assert.deepEqual(planSend({ text: "", photos: photos(1) }), [
    { method: "sendPhoto", photo: "/shots/p1.png" },
  ]);
});

test("the caption limit counts the visible text, not the escaping", () => {
  const visible = "&".repeat(CAPTION_LIMIT);
  const [step] = planSend({ text: visible, photos: photos(1) });
  assert.equal(step.method, "sendPhoto");
  assert.equal(step.caption, "&amp;".repeat(CAPTION_LIMIT));
});

test("pre-built HTML is measured by its visible text and passed as is", () => {
  const html = `<b>Обновление</b> a &amp; b`;
  assert.deepEqual(planSend({ html }), [{ method: "sendMessage", text: html }]);
  assert.throws(
    () => planSend({ html: `<b>${"x".repeat(TEXT_LIMIT + 1)}</b>` }),
    /4096/u,
  );
  assert.throws(() => planSend({ text: "a", html: "b" }), SendError);
});

test("text over 4096 is refused, never truncated; an empty send is refused", () => {
  assert.throws(
    () => planSend({ text: "x".repeat(TEXT_LIMIT + 1) }),
    (err) => err instanceof SendError && /4096/u.test(err.message),
  );
  assert.doesNotThrow(() => planSend({ text: "x".repeat(TEXT_LIMIT) }));
  assert.throws(() => planSend({ text: "  " }), SendError);
  assert.throws(() => planSend({}), SendError);
});

test("sendPlan replies on the first call only, uses HTML mode and returns every id", async () => {
  const telegram = new FakeTelegram();
  const plan = planSend({
    text: "b".repeat(CAPTION_LIMIT + 1),
    photos: photos(3),
  });
  const ids = await sendPlan(telegram, plan, {
    chatId: "-1001",
    replyTo: 42,
    config,
    sleep: noSleep,
  });
  assert.equal(ids.length, 4);
  assert.deepEqual(
    telegram.calls.map((c) => c.method),
    ["sendMessage", "sendMediaGroup"],
  );
  const [msg, group] = telegram.calls.map((c) => c.params);
  assert.equal(msg.chat_id, "-1001");
  assert.equal(msg.parse_mode, "HTML");
  assert.deepEqual(msg.reply_parameters, { message_id: 42 });
  assert.equal(group.reply_parameters, undefined);
  assert.deepEqual(
    group.media.map((m) => m.media),
    photos(3).map((path) => ({ path })),
  );
  assert.equal(group.media[0].caption, undefined);
});

test("sendPlan puts a media-group caption on the first item in HTML mode", async () => {
  const telegram = new FakeTelegram();
  await sendPlan(telegram, planSend({ text: "hi", photos: photos(2) }), {
    chatId: "-1002",
    config,
    sleep: noSleep,
  });
  const [{ params }] = telegram.calls;
  assert.equal(params.media[0].caption, "hi");
  assert.equal(params.media[0].parse_mode, "HTML");
  assert.equal(params.media[1].caption, undefined);
  assert.equal(params.reply_parameters, undefined);
});

test("sendPlan refuses a chat outside the allowlist before any call", async () => {
  const telegram = new FakeTelegram();
  await assert.rejects(
    sendPlan(telegram, planSend({ text: "x" }), {
      chatId: "-1999",
      config,
      sleep: noSleep,
    }),
    SendError,
  );
  assert.equal(telegram.calls.length, 0);
});

test("a failure mid-plan reports the ids already sent", async () => {
  const telegram = new FakeTelegram();
  telegram.failAt.set(
    "sendMediaGroup",
    new TelegramError("sendMediaGroup", 400, "Bad Request"),
  );
  const plan = planSend({
    text: "b".repeat(CAPTION_LIMIT + 1),
    photos: photos(2),
  });
  await assert.rejects(
    sendPlan(telegram, plan, { chatId: "-1001", config, sleep: noSleep }),
    (err) => {
      assert.ok(err instanceof SendError);
      assert.equal(err.sent.length, 1);
      assert.match(err.message, /sendMediaGroup/u);
      return true;
    },
  );
});

test("a send is retried only when Telegram refused it outright (429)", async () => {
  const telegram = new FakeTelegram();
  telegram.failures.push(
    new TelegramError("sendMessage", 429, "Too Many Requests", 1),
  );
  const ids = await sendPlan(telegram, planSend({ text: "x" }), {
    chatId: "-1001",
    config,
    sleep: noSleep,
  });
  assert.equal(ids.length, 1);

  const flaky = new FakeTelegram();
  flaky.failures.push(new TelegramError("sendMessage", 502, "Bad Gateway"));
  await assert.rejects(
    sendPlan(flaky, planSend({ text: "x" }), {
      chatId: "-1001",
      config,
      sleep: noSleep,
    }),
    SendError,
  );
  assert.equal(flaky.calls.length, 1);
});

test("pre-built HTML made only of tags is no text", () => {
  assert.throws(() => planSend({ html: "<b></b>" }), /nothing to send/u);
  // With a photo it is a bare photo: no empty caption, no empty message.
  assert.deepEqual(planSend({ html: "<i> </i>".trim(), photos: ["/p.png"] }), [
    { method: "sendPhoto", photo: "/p.png" },
  ]);
});

test("sentPhotoCount counts the photos among the ids that reached the chat", () => {
  const plan = planSend({
    text: "y".repeat(1100),
    photos: Array.from({ length: 13 }, (_, i) => `/p${i}.png`),
  });
  // sendMessage, sendMediaGroup(10), sendMediaGroup(3)
  assert.equal(sentPhotoCount(plan, 0), 0);
  assert.equal(sentPhotoCount(plan, 1), 0);
  assert.equal(sentPhotoCount(plan, 11), 10);
  assert.equal(sentPhotoCount(plan, 14), 13);
  assert.equal(sentPhotoCount(planSend({ text: "t" }), 1), 0);
});

test("forwardSent forwards the ids in order between allowed chats only", async () => {
  const telegram = new FakeTelegram();
  const ids = await forwardSent(telegram, {
    fromChatId: "-1002",
    toChatId: "-1001",
    messageIds: [12, 10, 11],
    config,
    sleep: noSleep,
  });
  assert.equal(ids.length, 3);
  assert.deepEqual(telegram.calls, [
    {
      method: "forwardMessages",
      params: {
        chat_id: "-1001",
        from_chat_id: "-1002",
        message_ids: [10, 11, 12],
      },
    },
  ]);
  for (const [from, to] of [
    ["-1003", "-1001"],
    ["-1002", "-1003"],
  ]) {
    await assert.rejects(
      forwardSent(telegram, {
        fromChatId: from,
        toChatId: to,
        messageIds: [1],
        config,
      }),
      /refused/,
    );
  }
  assert.equal(telegram.calls.length, 1);
});

test("forwardSent retries an outright refusal (429) only", async () => {
  const telegram = new FakeTelegram();
  telegram.failures.push(
    new TelegramError("forwardMessages", 429, "Too Many Requests", 1),
  );
  const ids = await forwardSent(telegram, {
    fromChatId: "-1002",
    toChatId: "-1001",
    messageIds: [5],
    config,
    sleep: noSleep,
  });
  assert.equal(ids.length, 1);
  telegram.failAt.set(
    "forwardMessages",
    new TelegramError("forwardMessages", 500, "boom"),
  );
  await assert.rejects(
    forwardSent(telegram, {
      fromChatId: "-1002",
      toChatId: "-1001",
      messageIds: [5],
      config,
      sleep: noSleep,
    }),
    (err) => err instanceof SendError && err.sent.length === 0,
  );
});
