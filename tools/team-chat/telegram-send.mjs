// tools/team-chat/telegram-send.mjs — the one send path of the team bot
// (design `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §2 message limits, §4.6 chat allowlist, §5.4 photo rules). The lead's
// replies (`reply.mjs`), the done reply once live (§4.7) and the public
// release post (§5.4) all plan and send through this module, so the limits
// and the allowlist have one definition.
//
//   const plan = planSend({ text, photos });            // pure: refuses, never truncates
//   const ids = await sendPlan(telegram, plan, { chatId, replyTo, config });
//
// Pure apart from `sendPlan`, which calls the Telegram client it is given.

import { withRetry } from "./clients.mjs";

/** Bot API: a message text after entity parsing. */
export const TEXT_LIMIT = 4096;
/** Bot API: a media caption after entity parsing. */
export const CAPTION_LIMIT = 1024;
/** Bot API: a media group holds 2–10 items. */
export const MEDIA_GROUP_MAX = 10;

/** A refusal or failure of the send path; `sent` holds the ids that did reach the chat. */
export class SendError extends Error {
  constructor(message, { sent = [], cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "SendError";
    this.sent = sent;
    this.exitCode = 2;
  }
}

/**
 * Messages that reached the chat but whose sent record could not be written
 * to the desk. The message names the ids, so the lead records them by hand
 * instead of sending again (which would post twice).
 */
export class UnrecordedSendError extends SendError {
  constructor(messageIds, cause) {
    super(
      `team-chat send: sent message id(s) ${messageIds.join(",")} but the sent record failed (${cause?.message ?? cause}); record them by hand, do not send again`,
      { sent: messageIds, cause },
    );
    this.name = "UnrecordedSendError";
  }
}

/**
 * Writes one sent record on a desk request; a failure becomes an
 * {@link UnrecordedSendError} carrying the ids. The desk client retries only a
 * refused POST itself: a repeat after a server error could record twice.
 */
export async function recordSent(desk, request, body, messageIds) {
  try {
    return await desk.createComment(request, body);
  } catch (err) {
    throw new UnrecordedSendError(messageIds, err);
  }
}

/**
 * Refuses any chat but the team chat (`config.chatId`, TEAM_CHAT_ID) and the
 * public channel (`config.publicChannelId`, PUBLIC_CHANNEL_ID) — §4.6. Every
 * send, reaction and forward passes through it. An unset id matches nothing.
 */
export function assertAllowedChat(chatId, config) {
  const id = chatId == null ? "" : String(chatId).trim();
  const allowed = [config?.chatId, config?.publicChannelId]
    .map((v) => (v == null ? "" : String(v).trim()))
    .filter((v) => v !== "");
  if (id === "" || !allowed.includes(id)) {
    throw new SendError(
      `team-chat send: refused: chat ${id || "(none)"} is not the team chat or the public channel`,
    );
  }
}

/** Escapes text for `parse_mode: HTML`. */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");
}

/** The text Telegram counts against its limits: tags removed, entities as one character. */
function visibleText(html) {
  return html
    .replace(/<[^>]*>/gu, "")
    .replace(/&(?:lt|gt|amp|quot|#\d+|#x[\da-f]+);/giu, "_");
}

/** How many characters Telegram counts for `html` against its limits. */
export function visibleLength(html) {
  return visibleText(html).length;
}

/**
 * The ordered Bot API calls for one send (§5.4), as steps
 * `{ method: "sendMessage", text }`, `{ method: "sendPhoto", photo, caption? }`
 * or `{ method: "sendMediaGroup", photos, caption? }` — `text` / `caption`
 * already HTML. Give either `text` (plain, escaped here) or `html` (already
 * safe HTML; the composer's formatting), and `photos` as local file paths.
 *
 * - no photo → `sendMessage`;
 * - one photo → `sendPhoto`; 2–10 → `sendMediaGroup`; more → groups of 10, a
 *   leftover single photo by `sendPhoto`;
 * - the text rides as the first photo call's caption when it fits 1024,
 *   otherwise it goes first as `sendMessage`.
 *
 * Text over 4096 and an empty send are refused; nothing is truncated or dropped.
 */
export function planSend({ text, html, photos = [] } = {}) {
  if (text != null && html != null) {
    throw new SendError("team-chat send: give text or html, not both");
  }
  const body = html != null ? String(html) : escapeHtml(text ?? "");
  const shown = html != null ? visibleText(body) : String(text ?? "");
  const visible = shown.length;
  // Tags alone (`<b></b>`) are no text: Telegram would refuse an empty message.
  const hasText = shown.trim() !== "";
  if (visible > TEXT_LIMIT) {
    throw new SendError(
      `team-chat send: refused: the text is ${visible} characters, over Telegram's ${TEXT_LIMIT}; shorten it`,
    );
  }
  if (!hasText && photos.length === 0) {
    throw new SendError("team-chat send: refused: nothing to send");
  }

  const chunks = [];
  for (let i = 0; i < photos.length; i += MEDIA_GROUP_MAX) {
    chunks.push(photos.slice(i, i + MEDIA_GROUP_MAX));
  }
  const captioned = hasText && chunks.length > 0 && visible <= CAPTION_LIMIT;
  const plan = [];
  if (hasText && !captioned) plan.push({ method: "sendMessage", text: body });
  chunks.forEach((chunk, i) => {
    const caption = captioned && i === 0 ? { caption: body } : {};
    plan.push(
      chunk.length === 1
        ? { method: "sendPhoto", photo: chunk[0], ...caption }
        : { method: "sendMediaGroup", photos: chunk, ...caption },
    );
  });
  return plan;
}

/**
 * How many photos reached the chat when the first `sentCount` message ids of
 * `plan` were sent: a text message is one id and no photo, a media group one id
 * per photo (Telegram delivers a group whole or not at all).
 */
export function sentPhotoCount(plan, sentCount) {
  let ids = 0;
  let photos = 0;
  for (const step of plan) {
    const n = step.method === "sendMediaGroup" ? step.photos.length : 1;
    if (ids + n > sentCount) break;
    ids += n;
    if (step.method !== "sendMessage") photos += n;
  }
  return photos;
}

/** `sendMessage`, `sendPhoto(n)`… — a plan for a dry run or a log line. */
export function describePlan(plan) {
  return plan.map((s) =>
    s.method === "sendMediaGroup"
      ? `${s.method}(${s.photos.length})`
      : s.method,
  );
}

/**
 * Runs a plan into `chatId` (refused unless allowed by `config`), replying to
 * `replyTo` on the first call. Returns the ids of every message sent, in order.
 * A send is retried only when Telegram refused it outright (429): a call that
 * met another failure may have been delivered, and a repeat would post twice.
 * A failure mid-plan throws a {@link SendError} whose `sent` lists the ids
 * already in the chat, so the caller can still record them.
 */
export async function sendPlan(
  telegram,
  plan,
  { chatId, replyTo = null, config, sleep } = {},
) {
  assertAllowedChat(chatId, config);
  const sent = [];
  for (const [i, step] of plan.entries()) {
    const params = { chat_id: String(chatId) };
    if (i === 0 && replyTo != null) {
      params.reply_parameters = { message_id: Number(replyTo) };
    }
    const html = { parse_mode: "HTML" };
    let call;
    if (step.method === "sendMessage") {
      Object.assign(params, { text: step.text, ...html });
      call = () => telegram.sendMessage(params);
    } else if (step.method === "sendPhoto") {
      Object.assign(params, { photo: { path: step.photo } });
      if (step.caption)
        Object.assign(params, { caption: step.caption, ...html });
      call = () => telegram.sendPhoto(params);
    } else if (step.method === "sendMediaGroup") {
      params.media = step.photos.map((path, n) => ({
        type: "photo",
        media: { path },
        ...(n === 0 && step.caption ? { caption: step.caption, ...html } : {}),
      }));
      call = () => telegram.sendMediaGroup(params);
    } else {
      throw new SendError(`team-chat send: unknown step ${step.method}`, {
        sent,
      });
    }
    let result;
    try {
      result = await withRetry(call, {
        sleep,
        retryable: (err) => err?.status === 429,
      });
    } catch (err) {
      throw new SendError(
        `team-chat send: ${step.method} failed after ${sent.length} message(s) sent: ${err?.message ?? err}`,
        { sent, cause: err },
      );
    }
    for (const m of Array.isArray(result) ? result : [result]) {
      sent.push(m.message_id);
    }
  }
  return sent;
}

/** Bot API: `forwardMessages` takes 1–100 message ids per call. */
export const FORWARD_MAX = 100;

/**
 * Forwards messages `messageIds` of `fromChatId` into `toChatId` with
 * `forwardMessages` (design §5.5: the public post shown in the team chat with
 * its channel attribution). Both chats must pass the allowlist. Returns the
 * ids of the forwarded copies. Retried only on an outright refusal (429), as
 * in {@link sendPlan}; a failure throws a {@link SendError} whose `sent` holds
 * the copies already forwarded.
 */
export async function forwardSent(
  telegram,
  { fromChatId, toChatId, messageIds, config, sleep } = {},
) {
  assertAllowedChat(fromChatId, config);
  assertAllowedChat(toChatId, config);
  const ids = [...(messageIds ?? [])].map(Number).sort((a, b) => a - b);
  const sent = [];
  for (let i = 0; i < ids.length; i += FORWARD_MAX) {
    const params = {
      chat_id: String(toChatId),
      from_chat_id: String(fromChatId),
      message_ids: ids.slice(i, i + FORWARD_MAX),
    };
    let result;
    try {
      result = await withRetry(() => telegram.forwardMessages(params), {
        sleep,
        retryable: (err) => err?.status === 429,
      });
    } catch (err) {
      throw new SendError(
        `team-chat send: forwardMessages failed after ${sent.length} message(s) forwarded: ${err?.message ?? err}`,
        { sent, cause: err },
      );
    }
    for (const m of result ?? []) sent.push(m.message_id);
  }
  return sent;
}
