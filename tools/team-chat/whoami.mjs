#!/usr/bin/env node
// tools/team-chat/whoami.mjs — the bot's own id and the ids of the chats and
// channels it has pending updates from (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.1 setup: how the lead learns TEAM_CHAT_ID). `getUpdates` is called with
// no offset, so nothing is confirmed and the collector still receives every
// update. Prints ids, types and titles only — never message content.
//
// Usage: pnpm team-chat:whoami
// Env:   TEAM_BOT_TOKEN (see README.md).

import {
  createTelegramClient,
  loadConfig,
  runIfMain,
  withRetry,
} from "./clients.mjs";

// Wider than the collector's list so a channel the bot was added to shows up;
// the collector passes its own list on every call, so this setting does not
// outlive the next collection.
const WHOAMI_UPDATES = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "my_chat_member",
];

export async function whoami({ telegram, sleep }) {
  const me = await withRetry(() => telegram.getMe(), { sleep });
  const updates = await withRetry(
    () => telegram.getUpdates({ timeout: 0, allowed_updates: WHOAMI_UPDATES }),
    { sleep },
  );
  const chats = new Map();
  for (const update of updates) {
    for (const value of Object.values(update)) {
      const chat = value && typeof value === "object" ? value.chat : undefined;
      if (chat && !chats.has(chat.id)) {
        chats.set(chat.id, {
          id: chat.id,
          type: chat.type,
          title: chat.title ?? chat.username ?? "",
        });
      }
    }
  }
  return {
    bot: { id: me.id, username: me.username },
    chats: [...chats.values()],
  };
}

export function formatWhoami({ bot, chats }) {
  const lines = [`bot ${bot.id} @${bot.username}`];
  for (const c of chats)
    lines.push(`chat ${c.id} ${c.type} ${c.title}`.trimEnd());
  if (chats.length === 0)
    lines.push(
      "no pending updates: write a message in the chat, then run again",
    );
  return lines.join("\n");
}

async function main() {
  const cfg = loadConfig({ need: ["telegram"] });
  const result = await whoami({
    telegram: createTelegramClient({ token: cfg.botToken }),
  });
  process.stdout.write(`${formatWhoami(result)}\n`);
  return 0;
}

runIfMain(import.meta.url, main);
