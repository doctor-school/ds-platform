#!/usr/bin/env node
// tools/team-chat/reply.mjs — the lead's reply in the team chat (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.6): sends the text (and screenshots) into TEAM_CHAT_ID as a reply to one
// message, then records on the request Issue of the private desk one sent
// record (`desk-records.mjs` `buildSentRecord`) with the sent message ids and
// the text. Prints counts and ids only.
//
// Usage: pnpm team-chat:reply --request <N> --to <message_id> --text-file <f>
//          [--photo <png> …] [--dry-run]
// The text file and any photo must lie outside a git working tree (the
// session scratchpad): the reply is chat content and this repository is public.
// Env:   TEAM_BOT_TOKEN, TEAM_CHAT_ID, GH_TOKEN (see README.md).

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

import {
  createGitHubDesk,
  createTelegramClient,
  isInsideGitWorkTree,
  loadConfig,
  realSleep,
  runIfMain,
} from "./clients.mjs";
import { REQUEST_PREFIX, buildSentRecord } from "./desk-records.mjs";
import {
  SendError,
  assertAllowedChat,
  describePlan,
  planSend,
  sendPlan,
} from "./telegram-send.mjs";

/** Bot API: a photo sent by upload is at most 10 MB. */
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_EXTENSIONS = new Set([".png", ".jpg", ".jpeg"]);

function usage(message) {
  const err = new Error(
    `team-chat reply: ${message}\nusage: --request <N> --to <message_id> --text-file <f> [--photo <png> …] [--dry-run]`,
  );
  err.exitCode = 2;
  return err;
}

function positiveInt(flag, value) {
  if (!/^\d+$/u.test(value ?? "") || Number(value) === 0) {
    throw usage(`${flag} needs a positive number`);
  }
  return Number(value);
}

export function parseReplyArgs(argv) {
  const out = { photos: [], dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--dry-run") out.dryRun = true;
    else if (flag === "--request") out.request = positiveInt(flag, argv[++i]);
    else if (flag === "--to") out.to = positiveInt(flag, argv[++i]);
    else if (flag === "--text-file") out.textFile = argv[++i];
    else if (flag === "--photo") out.photos.push(argv[++i]);
    else throw usage(`unknown argument ${flag}`);
  }
  if (out.request === undefined) throw usage("--request is required");
  if (out.to === undefined) throw usage("--to is required");
  if (!out.textFile) throw usage("--text-file is required");
  if (out.photos.some((p) => !p)) throw usage("--photo needs a path");
  return {
    request: out.request,
    to: out.to,
    textFile: out.textFile,
    photos: out.photos,
    dryRun: out.dryRun,
  };
}

/**
 * Reads the reply text and checks the photos before anything is sent: the text
 * file must lie outside a git working tree; each photo must exist, be a png or
 * jpg, and fit the Bot API's 10 MB.
 */
export function readReplyInputs(
  { textFile, photos },
  { isInsideGitTree = isInsideGitWorkTree } = {},
) {
  const path = resolve(textFile);
  if (isInsideGitTree(dirname(path))) {
    throw usage(
      "refused: the text file is inside a git working tree; write it to the session scratchpad",
    );
  }
  const text = readFileSync(path, "utf8").replace(/\s+$/u, "");
  const checked = photos.map((photo, i) => {
    const p = resolve(photo);
    const n = i + 1;
    if (!existsSync(p)) throw usage(`photo ${n} does not exist`);
    if (!PHOTO_EXTENSIONS.has(extname(p).toLowerCase())) {
      throw usage(`photo ${n} is not a png or jpg`);
    }
    if (statSync(p).size > PHOTO_MAX_BYTES) {
      throw usage(`photo ${n} is over Telegram's 10 MB`);
    }
    return p;
  });
  return { text, photos: checked };
}

/**
 * Sends the reply and records it. The request is checked before the send (an
 * Issue titled `request: …`), so a wrong number never leaves an unrecorded
 * message in the chat. If the send fails part-way, what reached the chat is
 * still recorded, then the failure is rethrown.
 */
export async function reply({
  telegram,
  desk,
  config,
  request,
  to,
  text,
  photos,
  dryRun = false,
  sleep = realSleep,
  now = () => Math.floor(Date.now() / 1000),
}) {
  assertAllowedChat(config.chatId, config);
  let issue;
  try {
    issue = await desk.getIssue(request);
  } catch (err) {
    if (err?.status === 404) {
      throw usage(`desk Issue #${request} does not exist`);
    }
    throw err;
  }
  if (!issue.title.startsWith(REQUEST_PREFIX)) {
    throw usage(`desk Issue #${request} is not a request`);
  }
  const plan = planSend({ text, photos });
  if (dryRun) return { plan: describePlan(plan), messageIds: [] };

  let messageIds;
  let failure = null;
  try {
    messageIds = await sendPlan(telegram, plan, {
      chatId: config.chatId,
      replyTo: to,
      config,
      sleep,
    });
  } catch (err) {
    if (!(err instanceof SendError) || err.sent.length === 0) throw err;
    messageIds = err.sent;
    failure = err;
  }
  const body = buildSentRecord({
    kind: "reply",
    chatId: config.chatId,
    messageIds,
    replyTo: to,
    photos: photos.length,
    date: now(),
    text,
  });
  // The desk client retries a refused POST itself; a repeat after a server
  // error could record the reply twice.
  await desk.createComment(request, body);
  if (failure) throw failure;
  return { plan: describePlan(plan), messageIds };
}

async function main(argv) {
  const args = parseReplyArgs(argv);
  const { text, photos } = readReplyInputs(args);
  // A dry run sends nothing, so it needs no bot token.
  const cfg = loadConfig({
    need: args.dryRun ? ["chat", "desk"] : ["telegram", "chat", "desk"],
  });
  const result = await reply({
    telegram: createTelegramClient({ token: cfg.botToken }),
    desk: createGitHubDesk({ repo: cfg.deskRepo, token: cfg.ghToken }),
    config: cfg,
    request: args.request,
    to: args.to,
    text,
    photos,
    dryRun: args.dryRun,
  });
  process.stdout.write(
    args.dryRun
      ? `team-chat reply: dry run, would send ${result.plan.join(" + ")} to request #${args.request}\n`
      : `team-chat reply: sent ${result.messageIds.length} message(s) (ids ${result.messageIds.join(",")}), recorded on request #${args.request}\n`,
  );
  return 0;
}

runIfMain(import.meta.url, main);
