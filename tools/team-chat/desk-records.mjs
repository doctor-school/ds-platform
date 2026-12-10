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
