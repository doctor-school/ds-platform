// ADR-0016 design §2.22 (#4613) — the outgoing-message log at volume.
//
// No page shows the log; it is read through `agent_ro.message_log`. This half
// writes what the platform's own sends and the old platform's carried history
// leave there: every channel in use, `sent` through each provider, every
// failure class, the SMS codes that stay `queued`, and history rows older than
// the first monthly partition.
//
// No randomness: every value is a curated literal or a function of the row's
// ordinal, every instant a whole offset from the dataset's «now».

import type {
  MessageFailureClass,
  MessageProvider,
  NewMessageLogRow,
} from "../../schema/message-log.js";
import type { NewUser } from "../../schema/users.js";
import { goldenUuid, GOLDEN_GROUP } from "./ids.js";
import { shiftFromNow } from "./now.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";

/** How many messages the log holds; the last {@link GOLDEN_MESSAGES_CARRIED} are history. */
export const GOLDEN_MESSAGES = 200;
export const GOLDEN_MESSAGES_CARRIED = 40;

/** Codes of `apps/api/src/mailer/message-templates.ts`, which this package cannot import. */
const MAIL = [
  "verification-code.v1",
  "login-code.v1",
  "password-reset-code.v1",
  "event-rescheduled.v1",
  "application-receipt.v1",
] as const;
const PROVIDERS: readonly MessageProvider[] = [
  "postbox",
  "postbox",
  "postbox",
  "mail.ru",
  "resend",
];
const FAILURES: readonly [MessageFailureClass, MessageProvider | null][] = [
  ["recipient-permanent", "postbox"],
  ["ambiguous", "postbox"],
  ["budget", "mail.ru"],
  ["exhausted", "resend"],
  ["configuration", null],
];

/** `people` — the accounts the messages went to, taken in turn. */
export function buildGoldenMessageLogVolume(
  now: Date,
  people: readonly NewUser[],
): NewMessageLogRow[] {
  return Array.from({ length: GOLDEN_MESSAGES }, (_, i): NewMessageLogRow => {
    const carried = i >= GOLDEN_MESSAGES - GOLDEN_MESSAGES_CARRIED;
    const sentAt = shiftFromNow(now, {
      days: carried ? -(1500 + i * 3) : -(1 + Math.floor(i / 4)),
      hours: -(i % 12),
    });
    const row = {
      id: goldenUuid(GOLDEN_GROUP.messageLog, GOLDEN_VOLUME_ORDINAL_BASE + i),
      personId: people[i % people.length]!.id as string,
      sentAt,
      statusAt: sentAt,
      provider: null,
      failureClass: null,
      providerMessageId: null,
    };
    if (carried)
      return {
        ...row,
        channel: "email",
        template: "legacy:other",
        deliveryStatus: "sent",
        source: "migration",
      };
    if (i % 5 === 4)
      return {
        ...row,
        channel: "sms",
        template: "login-code-sms.v1",
        deliveryStatus: "queued",
        source: "ds",
      };
    const mail = {
      ...row,
      channel: "email" as const,
      template: MAIL[(i % 7) % MAIL.length]!,
      source: "ds" as const,
    };
    // A multiple of the SMS period: no failure class falls on an SMS row.
    if (i % 15 === 7) {
      const [failureClass, provider] =
        FAILURES[Math.floor(i / 15) % FAILURES.length]!;
      return { ...mail, deliveryStatus: "failed", failureClass, provider };
    }
    return {
      ...mail,
      deliveryStatus: "sent",
      provider: PROVIDERS[(i % 9) % PROVIDERS.length]!,
      providerMessageId: `golden-message-${i}`,
    };
  });
}
