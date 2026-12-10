#!/usr/bin/env node
// tools/team-chat/react.mjs — the bot's reaction on a team chat message
// (design `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §2 reactions, §4.6): `setMessageReaction` in TEAM_CHAT_ID. A non-premium bot
// sets one standard emoji per message, so a new mark replaces the old: 👀
// «taken into triage», then 👌 «done and live». Prints the message id only.
//
// Usage: pnpm team-chat:react --to <message_id> --emoji <e>
// Env:   TEAM_BOT_TOKEN, TEAM_CHAT_ID (see README.md).

import {
  createTelegramClient,
  loadConfig,
  realSleep,
  runIfMain,
  withRetry,
} from "./clients.mjs";
import { assertAllowedChat } from "./telegram-send.mjs";

/**
 * The two marks the chat is set up to allow (design §4.1), both in Telegram's
 * standard set: 👀 taken into triage · 👌 done and live. A non-premium bot
 * keeps one reaction per message, so any other mark would replace the triage
 * mark.
 */
export const REACTIONS = Object.freeze(["👀", "👌"]);

function usage(message) {
  const err = new Error(
    `team-chat react: ${message}\nusage: --to <message_id> --emoji <${REACTIONS.join("|")}>`,
  );
  err.exitCode = 2;
  return err;
}

export function parseReactArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--to") out.to = argv[++i];
    else if (flag === "--emoji") out.emoji = argv[++i];
    else throw usage(`unknown argument ${flag}`);
  }
  if (!/^\d+$/u.test(out.to ?? "") || Number(out.to) === 0) {
    throw usage("--to needs a message id");
  }
  if (!REACTIONS.includes(out.emoji)) {
    throw usage(`--emoji must be one of the allowed ${REACTIONS.join(" ")}`);
  }
  return { to: Number(out.to), emoji: out.emoji };
}

/**
 * Sets `emoji` on message `to` of the team chat. Setting the same reaction
 * twice changes nothing, so any transient failure is retried.
 */
export async function react({
  telegram,
  config,
  to,
  emoji,
  sleep = realSleep,
}) {
  assertAllowedChat(config.chatId, config);
  if (!REACTIONS.includes(emoji)) throw usage(`emoji not allowed`);
  const params = {
    chat_id: String(config.chatId),
    message_id: Number(to),
    reaction: [{ type: "emoji", emoji }],
  };
  await withRetry(() => telegram.setMessageReaction(params), { sleep });
}

async function main(argv) {
  const args = parseReactArgs(argv);
  const cfg = loadConfig({ need: ["telegram", "chat"] });
  await react({
    telegram: createTelegramClient({ token: cfg.botToken }),
    config: cfg,
    to: args.to,
    emoji: args.emoji,
  });
  process.stdout.write(`team-chat react: set on message ${args.to}\n`);
  return 0;
}

runIfMain(import.meta.url, main);
