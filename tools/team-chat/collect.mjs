#!/usr/bin/env node
// tools/team-chat/collect.mjs — collects the team chat into the private desk
// (design `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.3). In order:
//   1. `getUpdates` — `timeout=0` from the hourly desk cron (drains what is
//      pending), a long poll of up to 25 s from a live session (`--long-poll`);
//   2. each new `message` / `edited_message` of TEAM_CHAT_ID becomes one comment
//      on the `log: YYYY-MM-DD` Issue of its UTC day in DESK_REPO (created when
//      absent), headed in the §4.2 format;
//   3. the offset is confirmed only past updates already handled, so an update
//      whose write failed is delivered again on the next run.
// Idempotent: right before each append the target day's log is read again
// (its comments; the Issue list too while no log of that day is known), and a
// key already present is skipped. So a key another consumer — the cron run or
// a live pull handling the same unconfirmed batch — logged before that read is
// never written a second time. Two consumers can both write one key only when
// both finish that read before either posts (one list call's window); the
// copy then carries the same header key. A group upgrade (`migrate_to_chat_id`) stops the run
// with a non-zero exit naming the new id, for the lead to update TEAM_CHAT_ID.
// Output is counts only: this repository is public and the desk workflow's
// logs must not carry chat content.
//
// Usage: node tools/team-chat/collect.mjs [--long-poll [seconds]]
//        pnpm team-chat:pull            (the live session: --long-poll)
// Env:   TEAM_BOT_TOKEN, TEAM_CHAT_ID, DESK_REPO, GH_TOKEN (see README.md).

import {
  createGitHubDesk,
  createTelegramClient,
  loadConfig,
  runIfMain,
  withRetry,
} from "./clients.mjs";
import {
  LOG_LABEL,
  buildHeader,
  dayLogTitle,
  formatMedia,
  messageKey,
  parseLogComment,
  utcDay,
} from "./desk-records.mjs";

/** The update types the collector asks for; any other reaching it is dropped. */
export const ALLOWED_UPDATES = Object.freeze(["message", "edited_message"]);

const MAX_LONG_POLL = 25;
const MAX_ROUNDS = 50;
const DROP_REASONS = ["other-chat", "not-message", "no-content"];

/** Exit 3: the chat was upgraded; nothing past the upgrade was written. */
export class ChatMigratedError extends Error {
  constructor(newChatId) {
    super(
      `team-chat collect: the chat was upgraded to a supergroup; set TEAM_CHAT_ID=${newChatId} and run again`,
    );
    this.name = "ChatMigratedError";
    this.newChatId = newChatId;
    this.exitCode = 3;
  }
}

export function parseArgs(argv) {
  let longPollSeconds = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--long-poll") {
      const next = argv[i + 1];
      if (next !== undefined && /^\d+$/u.test(next)) {
        longPollSeconds = Math.min(Number(next), MAX_LONG_POLL);
        i += 1;
      } else {
        longPollSeconds = MAX_LONG_POLL;
      }
    } else {
      throw new Error(`team-chat collect: unknown argument ${arg}`);
    }
  }
  return { longPollSeconds };
}

// Telegram sends an animation as both `animation` and `document`; the
// animation entry stands for it.
const MEDIA_FIELDS = [
  "photo",
  "video",
  "animation",
  "document",
  "audio",
  "voice",
  "video_note",
  "sticker",
];

/** The attachments of a message as `{ kind, ref: file_id }`, largest photo size. */
export function messageMedia(message) {
  const media = [];
  for (const kind of MEDIA_FIELDS) {
    const value = message[kind];
    if (!value) continue;
    if (kind === "document" && message.animation) continue;
    const ref = Array.isArray(value) ? value.at(-1)?.file_id : value.file_id;
    if (ref) media.push({ kind, ref });
  }
  return media;
}

function authorOf(message) {
  if (message.sender_chat?.title) return message.sender_chat.title;
  const from = message.from;
  if (!from) return "";
  return (
    [from.first_name, from.last_name].filter(Boolean).join(" ") ||
    from.username ||
    ""
  );
}

/** One update → what to do with it. Pure. */
export function classify(update, chatId) {
  const message = update.message ?? update.edited_message;
  if (!message) return { drop: "not-message" };
  if (String(message.chat?.id) !== String(chatId))
    return { drop: "other-chat" };
  if (message.migrate_to_chat_id)
    return { migrate: message.migrate_to_chat_id };
  const media = messageMedia(message);
  const text = message.text ?? message.caption ?? message.poll?.question ?? "";
  if (text === "" && media.length === 0) return { drop: "no-content" };
  const isEdit = Boolean(update.edited_message);
  const editDate = isEdit ? (message.edit_date ?? message.date) : 0;
  const at = isEdit ? editDate : message.date;
  const ids = {
    chatId: message.chat.id,
    messageId: message.message_id,
    editDate,
  };
  return {
    entry: {
      key: messageKey(ids),
      baseKey: messageKey({ ...ids, editDate: 0 }),
      editDate,
      day: utcDay(at),
      text,
      media: formatMedia(media),
      body: `${buildHeader({
        ...ids,
        date: at,
        author: authorOf(message),
        replyTo: message.reply_to_message?.message_id ?? null,
        media,
      })}\n${text}`,
    },
  };
}

function previousDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The day logs of one run: which keys each holds and the last logged version
 * (text + media) of each message, kept current as the run writes. Two logs of
 * one day (two consumers creating it at once) are read together; new comments
 * go to the lowest-numbered one. A day read before the current update is
 * stale: {@link DayLogs#refresh} reads it again before an append, so what a
 * parallel consumer wrote meanwhile is seen.
 */
class DayLogs {
  constructor(desk) {
    this.desk = desk;
    this.byTitle = null;
    this.days = new Map();
  }

  async numbersOf(day) {
    if (!this.byTitle) {
      this.byTitle = new Map();
      for (const { number, title } of await this.desk.listIssues(LOG_LABEL)) {
        if (!this.byTitle.has(title)) this.byTitle.set(title, []);
        this.byTitle.get(title).push(number);
      }
    }
    return [...(this.byTitle.get(dayLogTitle(day)) ?? [])].sort(
      (a, b) => a - b,
    );
  }

  async read(day, numbers) {
    const state = {
      numbers,
      keys: new Set(),
      versions: new Map(),
      stale: false,
    };
    for (const number of numbers) {
      for (const { body } of await this.desk.listComments(number)) {
        const parsed = parseLogComment(body);
        if (parsed)
          remember(
            state,
            parsed.header.key,
            parsed.header.baseKey,
            parsed.header.editDate,
            parsed.text,
            parsed.header.media,
          );
      }
    }
    this.days.set(day, state);
    return state;
  }

  async load(day) {
    if (this.days.has(day)) return this.days.get(day);
    return this.read(day, await this.numbersOf(day));
  }

  /** Marks every day read so far as stale: the next update re-reads before appending. */
  markStale() {
    for (const state of this.days.values()) state.stale = true;
  }

  /**
   * The day as it stands now: unchanged when read during the current update,
   * otherwise its comments read again — and, while no log of that day is
   * known, the Issue list too, so a log another consumer created is found.
   */
  async refresh(day) {
    const state = await this.load(day);
    if (!state.stale) return state;
    if (state.numbers.length === 0) this.byTitle = null;
    const numbers =
      state.numbers.length === 0 ? await this.numbersOf(day) : state.numbers;
    return this.read(day, numbers);
  }

  /** The last logged version of a message across its day and the day before. */
  async lastVersion(entry) {
    let best = null;
    for (const day of [previousDay(entry.day), entry.day]) {
      const v = (await this.load(day)).versions.get(entry.baseKey);
      if (v && (!best || v.editDate >= best.editDate)) best = v;
    }
    return best;
  }

  /**
   * Writes the entry into the day's oldest log; returns false when, after
   * creating the day's log, a parallel consumer's log turned out to hold the
   * key already.
   */
  async append(entry) {
    let state = await this.load(entry.day);
    if (state.numbers.length === 0) {
      await this.desk.ensureLabel(LOG_LABEL);
      const number = await this.desk.createIssue({
        title: dayLogTitle(entry.day),
        body: `Team chat message log, UTC day ${entry.day}. One comment per message or edit (header: design §4.2).`,
        labels: [LOG_LABEL],
      });
      // Two consumers creating the day's log at once each made one: list the
      // day's logs again (the new one included, even before the list shows
      // it) and read them, so both write into the oldest and see each other.
      this.byTitle = null;
      const numbers = [
        ...new Set([...(await this.numbersOf(entry.day)), number]),
      ].sort((a, b) => a - b);
      state = await this.read(entry.day, numbers);
      if (state.keys.has(entry.key)) return false;
    }
    await this.desk.createComment(state.numbers[0], entry.body);
    remember(
      state,
      entry.key,
      entry.baseKey,
      entry.editDate,
      entry.text,
      entry.media,
    );
    return true;
  }
}

function remember(state, key, baseKey, editDate, text, media) {
  state.keys.add(key);
  const prev = state.versions.get(baseKey);
  if (!prev || editDate >= prev.editDate)
    state.versions.set(baseKey, { editDate, text, media });
}

function emptyCounts() {
  return {
    read: 0,
    written: 0,
    skippedDuplicate: 0,
    skippedUnchangedEdit: 0,
    dropped: Object.fromEntries(DROP_REASONS.map((r) => [r, 0])),
  };
}

export function formatCounts(c) {
  const dropped = DROP_REASONS.map(
    (r) => `dropped-${r}=${c.dropped[r] ?? 0}`,
  ).join(" ");
  return `team-chat collect: read=${c.read} written=${c.written} skipped-duplicate=${c.skippedDuplicate} skipped-unchanged-edit=${c.skippedUnchangedEdit} ${dropped}`;
}

/**
 * One collection run. Returns the counts; throws {@link ChatMigratedError} on a
 * group upgrade, or the first failure that outlived its retries. Either way the
 * offset is first confirmed past every update already handled, and no further.
 */
export async function collect({
  telegram,
  desk,
  chatId,
  longPollSeconds = 0,
  sleep,
  maxRounds = MAX_ROUNDS,
  counts = emptyCounts(),
}) {
  const logs = new DayLogs(desk);
  const poll = (params) =>
    withRetry(
      () =>
        telegram.getUpdates({ ...params, allowed_updates: ALLOWED_UPDATES }),
      { sleep },
    );
  let offset;
  let confirmed;
  let failure = null;
  try {
    for (let round = 0; round < maxRounds; round += 1) {
      const updates = await poll({
        ...(offset === undefined ? {} : { offset }),
        timeout: round === 0 ? longPollSeconds : 0,
      });
      confirmed = offset;
      if (updates.length === 0) break;
      for (const update of [...updates].sort(
        (a, b) => a.update_id - b.update_id,
      )) {
        counts.read += 1;
        const verdict = classify(update, chatId);
        if (verdict.migrate) throw new ChatMigratedError(verdict.migrate);
        if (verdict.drop) {
          counts.dropped[verdict.drop] += 1;
        } else {
          await handle(verdict.entry, logs, counts);
        }
        offset = update.update_id + 1;
      }
    }
  } catch (err) {
    failure = err;
  }
  if (offset !== undefined && offset !== confirmed) {
    try {
      await poll({ offset, timeout: 0, limit: 1 });
    } catch (confirmErr) {
      // The run's own failure is the one to report; an unconfirmed batch is
      // re-delivered and skipped as duplicates next time.
      failure ??= confirmErr;
    }
  }
  if (failure) throw failure;
  return counts;
}

async function handle(entry, logs, counts) {
  logs.markStale();
  // A key once logged stays logged, so a stale read is enough to skip one.
  if ((await logs.load(entry.day)).keys.has(entry.key)) {
    counts.skippedDuplicate += 1;
    return;
  }
  if (entry.editDate) {
    const last = await logs.lastVersion(entry);
    if (last && last.text === entry.text && last.media === entry.media) {
      counts.skippedUnchangedEdit += 1;
      return;
    }
  }
  // Read again right before posting: a parallel consumer may have logged it.
  if ((await logs.refresh(entry.day)).keys.has(entry.key)) {
    counts.skippedDuplicate += 1;
    return;
  }
  if (await logs.append(entry)) counts.written += 1;
  else counts.skippedDuplicate += 1;
}

async function main(argv) {
  const { longPollSeconds } = parseArgs(argv);
  const cfg = loadConfig({ need: ["telegram", "chat", "desk"] });
  const counts = emptyCounts();
  try {
    await collect({
      telegram: createTelegramClient({ token: cfg.botToken }),
      desk: createGitHubDesk({ repo: cfg.deskRepo, token: cfg.ghToken }),
      chatId: cfg.chatId,
      longPollSeconds,
      counts,
    });
  } finally {
    process.stdout.write(`${formatCounts(counts)}\n`);
  }
  return 0;
}

runIfMain(import.meta.url, main);
