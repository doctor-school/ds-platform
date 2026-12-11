#!/usr/bin/env node
// tools/team-chat/import.mjs — the one-off history import of the team chat
// into the private desk (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.4). The Bot API cannot read history from before the bot joined, so it
// comes once from a Telegram Desktop group export (`result.json`).
//
// Refuses, with nothing read from or written to the desk:
//   - an unparsable file (not a single-chat export with dated messages);
//   - a channel export, or a chat that is not a group;
//   - a group whose id does not match TEAM_CHAT_ID;
//   - an export folder inside a git working tree (chat content one `git add`
//     away from this public repository).
// Writes `log: history`, oldest first: one comment per UTC day, each message
// headed in the §4.2 format; a day over GitHub's 65,536-character comment
// limit splits at message boundaries. Exported files are not uploaded: the
// header names them `media:export:<relative path>` for the lead to open from
// the local export folder. A message whose key is already logged (in the
// history or in a day log the collector wrote) is skipped, so a re-run writes
// nothing twice. A basic group (`private_group`) numbers its messages per
// account, so an exported id is not the id the bot saw: from such an export
// only the days before the earliest collected `log: YYYY-MM-DD` are imported,
// and later messages count as skipped-after-collection-start. Comments are
// posted about a second apart (GitHub's secondary rate limit on content
// creation). Prints counts only.
//
// Usage: pnpm team-chat:import --export <folder>/result.json
// Env:   TEAM_CHAT_ID, DESK_REPO, GH_TOKEN (see README.md).

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  createGitHubDesk,
  isInsideGitWorkTree,
  loadConfig,
  realSleep,
  runIfMain,
} from "./clients.mjs";
import {
  HISTORY_LOG_TITLE,
  LOG_LABEL,
  buildHeader,
  dayLogTitle,
  headerKeys,
  messageKey,
  utcDay,
} from "./desk-records.mjs";

/** GitHub's maximum comment body length. */
export const COMMENT_LIMIT = 65_536;

/** The pause between two comment posts. */
export const POST_PACE_MS = 1000;

const DAY_LOG_TITLE = /^log: (\d{4}-\d{2}-\d{2})$/u;

/** Exit 2: the export was refused and nothing was written. */
export class ImportRefusal extends Error {
  constructor(reason, detail) {
    super(`team-chat import: refused (${reason}): ${detail}`);
    this.name = "ImportRefusal";
    this.reason = reason;
    this.exitCode = 2;
  }
}

export function parseArgs(argv) {
  const i = argv.indexOf("--export");
  const value = i === -1 ? undefined : argv[i + 1];
  if (!value)
    throw new Error("team-chat import: usage: --export <folder>/result.json");
  return { exportPath: resolve(value) };
}

// The export facts mirror apps/api/src/materials/telegram/telegram-history-export.ts
// (048 EARS-30), which tools/** may not import: a Telegram Desktop export
// carries the bare chat id, while the Bot API id of a supergroup or channel is
// `-(10^12 + bare)` — the `-100…` form — and of a basic group `-bare`.
const BOT_API_CHANNEL_OFFSET = 1_000_000_000_000n;
const CHANNEL_TYPES = new Set(["public_channel", "private_channel"]);
const SUPERGROUP_TYPES = new Set(["public_supergroup", "private_supergroup"]);
const BASIC_GROUP_TYPE = "private_group";

/** The Bot API id of an exported group, or `null` for any other chat type. */
export function exportBotApiId(type, bareId) {
  if (SUPERGROUP_TYPES.has(type))
    return String(-(BOT_API_CHANNEL_OFFSET + BigInt(bareId)));
  if (type === BASIC_GROUP_TYPE) return String(-BigInt(bareId));
  return null;
}

function isTextPiece(p) {
  return (
    typeof p === "string" ||
    (p && typeof p === "object" && typeof p.text === "string")
  );
}

/** Whole-file validation: every field the import reads has its exported shape. */
function validExport(data) {
  if (!data || typeof data !== "object" || typeof data.type !== "string")
    return false;
  if (!Number.isSafeInteger(data.id) || !Array.isArray(data.messages))
    return false;
  return data.messages.every((m) => {
    if (!m || !Number.isSafeInteger(m.id)) return false;
    // A supergroup upgraded from a basic group exports the basic group's
    // service messages (`create_group`, `migrate_to_supergroup`) with
    // non-positive ids. They are skipped, never keyed; a message that reaches
    // the desk keeps a positive id.
    if (m.id <= 0 && m.type !== "service") return false;
    if (m.type === "unsupported") return true;
    if (m.type !== "message" && m.type !== "service") return false;
    if (typeof m.date_unixtime !== "string" || !/^\d+$/u.test(m.date_unixtime))
      return false;
    const t = m.text;
    return (
      t === undefined ||
      typeof t === "string" ||
      (Array.isArray(t) && t.every(isTextPiece))
    );
  });
}

function plainText(text) {
  if (text === undefined) return "";
  if (typeof text === "string") return text;
  return text.map((p) => (typeof p === "string" ? p : p.text)).join("");
}

function exportMedia(m) {
  const media = [];
  for (const field of ["photo", "file"]) {
    const value = m[field];
    if (typeof value !== "string" || value === "") continue;
    // «(File not included…)» marks a file the export settings left out.
    if (value.startsWith("("))
      media.push({ kind: "export-missing", ref: m.media_type ?? field });
    else media.push({ kind: "export", ref: value });
  }
  return media;
}

/** Reads and checks the export; throws {@link ImportRefusal}. */
export function readExport(
  exportPath,
  chatId,
  isInsideGitTree = isInsideGitWorkTree,
) {
  if (isInsideGitTree(dirname(exportPath))) {
    throw new ImportRefusal(
      "inside-git-tree",
      "move the export folder outside every git working tree",
    );
  }
  let data;
  try {
    data = JSON.parse(readFileSync(exportPath, "utf8"));
  } catch {
    throw new ImportRefusal("unparsable", "not a readable JSON file");
  }
  if (!validExport(data)) {
    throw new ImportRefusal(
      "unparsable",
      "not a single-chat Telegram Desktop export with dated messages",
    );
  }
  if (CHANNEL_TYPES.has(data.type))
    throw new ImportRefusal("channel-export", `chat type ${data.type}`);
  const botApiId = exportBotApiId(data.type, data.id);
  if (botApiId === null)
    throw new ImportRefusal("not-a-group", `chat type ${data.type}`);
  if (botApiId !== String(chatId)) {
    throw new ImportRefusal(
      "chat-id-mismatch",
      `export id ${botApiId} is not TEAM_CHAT_ID ${chatId}`,
    );
  }
  return data;
}

/**
 * Packs one day's message blocks into comments of at most
 * {@link COMMENT_LIMIT} characters, splitting only between messages.
 */
export function packDay(day, blocks) {
  // Room for the longest heading form, `## YYYY-MM-DD (nn/nn)\n\n`.
  const room = COMMENT_LIMIT - `## ${day} (99/99)\n\n`.length;
  const groups = [];
  let current = [];
  let size = 0;
  for (const block of blocks) {
    if (block.length > room) {
      throw new Error(
        `team-chat import: a message of ${day} is longer than one comment allows`,
      );
    }
    const add = (current.length ? 2 : 0) + block.length;
    if (current.length && size + add > room) {
      groups.push(current);
      current = [];
      size = 0;
    }
    size += current.length ? 2 + block.length : block.length;
    current.push(block);
  }
  if (current.length) groups.push(current);
  return groups.map((g, i) => {
    const heading =
      groups.length === 1
        ? `## ${day}`
        : `## ${day} (${i + 1}/${groups.length})`;
    return `${heading}\n\n${g.join("\n\n")}`;
  });
}

/** The earliest `log: YYYY-MM-DD` day among the log Issues, or `null`. */
function collectionStart(issues) {
  let start = null;
  for (const { title } of issues) {
    const day = DAY_LOG_TITLE.exec(title)?.[1];
    if (day && (start === null || day < start)) start = day;
  }
  return start;
}

async function loggedKeys(desk, issues, days) {
  const titles = new Set([HISTORY_LOG_TITLE, ...[...days].map(dayLogTitle)]);
  const keys = new Set();
  let historyNumber = null;
  for (const { number, title } of issues) {
    if (!titles.has(title)) continue;
    if (
      title === HISTORY_LOG_TITLE &&
      (historyNumber === null || number < historyNumber)
    )
      historyNumber = number;
    for (const { body } of await desk.listComments(number)) {
      for (const key of headerKeys(body)) keys.add(key);
    }
  }
  return { keys, historyNumber };
}

/** The import run; returns its counts. */
export async function importHistory({
  exportPath,
  chatId,
  desk,
  isInsideGitTree = isInsideGitWorkTree,
  sleep = realSleep,
  paceMs = POST_PACE_MS,
}) {
  const data = readExport(exportPath, chatId, isInsideGitTree);
  const counts = {
    messages: 0,
    days: 0,
    comments: 0,
    skippedAlreadyLogged: 0,
    skippedAfterCollectionStart: 0,
    skippedService: 0,
    skippedNoContent: 0,
  };

  const candidates = [];
  for (const m of data.messages) {
    if (m.type !== "message") {
      counts.skippedService += 1;
      continue;
    }
    const text = plainText(m.text);
    const media = exportMedia(m);
    if (text === "" && media.length === 0) {
      counts.skippedNoContent += 1;
      continue;
    }
    const date = Number(m.date_unixtime);
    candidates.push({
      id: m.id,
      date,
      day: utcDay(date),
      text,
      media,
      author: m.from ?? "",
      replyTo: m.reply_to_message_id ?? null,
    });
  }
  candidates.sort((a, b) => a.date - b.date || a.id - b.id);

  const issues = await desk.listIssues(LOG_LABEL);
  // A basic group's exported ids are not the bot's: the key cannot match a
  // collected message, so the collection's first day is the boundary instead.
  const start = data.type === BASIC_GROUP_TYPE ? collectionStart(issues) : null;
  const before =
    start === null ? candidates : candidates.filter((c) => c.day < start);
  counts.skippedAfterCollectionStart = candidates.length - before.length;

  const { keys, historyNumber } = await loggedKeys(
    desk,
    issues,
    new Set(before.map((c) => c.day)),
  );
  const byDay = new Map();
  for (const c of before) {
    if (keys.has(messageKey({ chatId, messageId: c.id }))) {
      counts.skippedAlreadyLogged += 1;
      continue;
    }
    if (!byDay.has(c.day)) byDay.set(c.day, []);
    byDay
      .get(c.day)
      .push(
        `${buildHeader({ chatId, messageId: c.id, date: c.date, author: c.author, replyTo: c.replyTo, media: c.media })}\n${c.text}`,
      );
    counts.messages += 1;
  }
  // Every comment is built (and every size checked) before the first write.
  const comments = [...byDay].flatMap(([day, blocks]) => packDay(day, blocks));
  if (comments.length === 0) return counts;

  let number = historyNumber;
  if (number === null) {
    await desk.ensureLabel(LOG_LABEL);
    number = await desk.createIssue({
      title: HISTORY_LOG_TITLE,
      body: "Team chat history before the bot joined, from a Telegram Desktop export. One comment per UTC day (header: design §4.2).",
      labels: [LOG_LABEL],
    });
  }
  for (const body of comments) {
    if (counts.comments > 0) await sleep(paceMs);
    await desk.createComment(number, body);
    counts.comments += 1;
  }
  counts.days = byDay.size;
  return counts;
}

export function formatCounts(c) {
  return `team-chat import: messages=${c.messages} days=${c.days} comments=${c.comments} skipped-already-logged=${c.skippedAlreadyLogged} skipped-after-collection-start=${c.skippedAfterCollectionStart} skipped-service=${c.skippedService} skipped-no-content=${c.skippedNoContent}`;
}

async function main(argv) {
  const { exportPath } = parseArgs(argv);
  const cfg = loadConfig({ need: ["chat", "desk"] });
  const counts = await importHistory({
    exportPath,
    chatId: cfg.chatId,
    desk: createGitHubDesk({ repo: cfg.deskRepo, token: cfg.ghToken }),
  });
  process.stdout.write(`${formatCounts(counts)}\n`);
  return 0;
}

runIfMain(import.meta.url, main);
