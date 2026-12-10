// tools/team-chat/desk-records.mjs — the record formats of the private
// team-chat desk `ds-team-desk` (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.2). The one shared module the collector, the history import and the later
// triage / done-reply tools read and write the desk through, so the header
// format has a single definition. Pure: no I/O.

/** The label every message log Issue carries; the collector finds logs by it. */
export const LOG_LABEL = "log";

/** The one Issue the history import (§4.4) writes into. */
export const HISTORY_LOG_TITLE = "log: history";

/**
 * The state labels of a request Issue (§4.2); a request carries exactly one:
 * triage → answered (closed); triage → proposal → declined (closed);
 * proposal → accepted → in-work → awaiting-release → closed by the done-reply.
 */
export const REQUEST_STATES = Object.freeze([
  "triage",
  "answered",
  "proposal",
  "declined",
  "accepted",
  "in-work",
  "awaiting-release",
]);

/** The title prefix of a request Issue: `request: <the need in our words>`. */
export const REQUEST_PREFIX = "request: ";

const DASH = "—";
const SEP = " · ";

/** `YYYY-MM-DD` of the UTC day a unix time (seconds) falls on. */
export function utcDay(unixSeconds) {
  return isoSeconds(unixSeconds).slice(0, 10);
}

/** ISO time without milliseconds: `2026-12-10T08:00:00Z`. */
export function isoSeconds(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString().replace(/\.\d{3}Z$/u, "Z");
}

/** The title of the message log Issue of one UTC day. */
export function dayLogTitle(day) {
  return `log: ${day}`;
}

/**
 * `tg:<chat_id>:<message_id>[@<edit_date>]` — the edit date makes an edit its
 * own key, so a corrected text is never mistaken for the original.
 */
export function messageKey({ chatId, messageId, editDate }) {
  const base = `tg:${chatId}:${messageId}`;
  return editDate ? `${base}@${editDate}` : base;
}

/** `kind:ref,…` or the dash. */
export function formatMedia(media) {
  if (!media || media.length === 0) return DASH;
  return media.map(({ kind, ref }) => `${kind}:${ref}`).join(",");
}

/** A display name kept on one line and free of the header separator. */
function cleanAuthor(author) {
  const one = String(author ?? "")
    .replace(/[\r\n]+/gu, " ")
    .replace(/·/gu, "-")
    .replace(/\s+/gu, " ")
    .trim();
  return one === "" ? DASH : one;
}

/**
 * The machine header line of one logged message or edit:
 * `tg:<chat_id>:<message_id>[@<edit_date>] · <ISO time> · <author> ·
 * reply-to:<message_id|—> · media:<kind:ref,…|—>`. `date` is the time the
 * message (or, for an edit, the edit) happened.
 */
export function buildHeader({
  chatId,
  messageId,
  editDate,
  date,
  author,
  replyTo,
  media,
}) {
  return [
    messageKey({ chatId, messageId, editDate }),
    isoSeconds(date),
    cleanAuthor(author),
    `reply-to:${replyTo ?? DASH}`,
    `media:${formatMedia(media)}`,
  ].join(SEP);
}

const HEADER_RE =
  /^(tg:(-?\d+):(\d+)(?:@(\d+))?) · (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z) · ([^·\n]+?) · reply-to:(\d+|—) · media:(.+)$/u;

/** A header line parsed back, or `null` for any other line. */
export function parseHeader(line) {
  const m = HEADER_RE.exec(line);
  if (!m) return null;
  const [, key, chatId, messageId, editDate, time, author, replyTo, media] = m;
  return {
    key,
    baseKey: `tg:${chatId}:${messageId}`,
    chatId,
    messageId: Number(messageId),
    editDate: editDate ? Number(editDate) : 0,
    time,
    author,
    replyTo: replyTo === DASH ? null : Number(replyTo),
    media,
  };
}

/** One day-log comment: its header (first line) and its text, or `null`. */
export function parseLogComment(body) {
  const nl = body.indexOf("\n");
  const first = nl === -1 ? body : body.slice(0, nl);
  const header = parseHeader(first.replace(/\r$/u, ""));
  if (!header) return null;
  return { header, text: nl === -1 ? "" : body.slice(nl + 1) };
}

/** Every header key found on any line of a body (a history comment holds many). */
export function headerKeys(body) {
  const keys = [];
  for (const line of body.split(/\r?\n/u)) {
    const header = parseHeader(line);
    if (header) keys.push(header.key);
  }
  return keys;
}

// --- sent records -------------------------------------------------------------

/**
 * What a sent record reports: `reply` — the lead's reply (`team-chat:reply`,
 * §4.6); `done` — the done reply once live (§4.7).
 */
export const SENT_KINDS = Object.freeze(["reply", "done"]);

/**
 * One comment on a request Issue recording what the bot sent into a chat: a
 * header line, then the text as sent (before HTML escaping):
 * `sent:<kind> · chat:<chat_id> · ids:<message_id,…> · reply-to:<message_id|—>
 * · photos:<n> · <ISO time>`. `ids` lists every message that reached the chat,
 * in send order (a media group is one id per photo).
 */
export function buildSentRecord({
  kind,
  chatId,
  messageIds,
  replyTo,
  photos = 0,
  date,
  text,
}) {
  if (!SENT_KINDS.includes(kind)) {
    throw new Error(`sent record: unknown kind ${JSON.stringify(kind)}`);
  }
  if (!Array.isArray(messageIds) || messageIds.length === 0) {
    throw new Error("sent record: needs at least one message id");
  }
  const header = [
    `sent:${kind}`,
    `chat:${chatId}`,
    `ids:${messageIds.join(",")}`,
    `reply-to:${replyTo ?? DASH}`,
    `photos:${photos}`,
    isoSeconds(date),
  ].join(SEP);
  return `${header}\n${text ?? ""}`;
}

const SENT_RE =
  /^sent:([a-z]+) · chat:(-?\d+) · ids:(\d+(?:,\d+)*) · reply-to:(\d+|—) · photos:(\d+) · (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/u;

/** A sent record parsed back, or `null` for any other comment. */
export function parseSentRecord(body) {
  const nl = body.indexOf("\n");
  const first = (nl === -1 ? body : body.slice(0, nl)).replace(/\r$/u, "");
  const m = SENT_RE.exec(first);
  if (!m || !SENT_KINDS.includes(m[1])) return null;
  const [, kind, chatId, ids, replyTo, photos, time] = m;
  return {
    kind,
    chatId,
    messageIds: ids.split(",").map(Number),
    replyTo: replyTo === DASH ? null : Number(replyTo),
    photos: Number(photos),
    time,
    text: nl === -1 ? "" : body.slice(nl + 1),
  };
}
