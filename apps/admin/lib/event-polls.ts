import {
  CreateEventPollRequestSchema,
  EVENT_POLL_DURATION_DEFAULT_MINUTES,
  EVENT_POLL_REFUSAL_CODES,
  OpenEventPollRequestSchema,
  type EventPollAdminList,
  type EventPollRefusal,
  type EventPollRefusalCode,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/** 052 EARS-12 — how often the card reads the results of an open poll. */
export const POLLS_REFRESH_MS = 3_000;

/**
 * Whether the polls are read again in {@link POLLS_REFRESH_MS}: while one is
 * open, and until one read is taken that long after the last closing, so a vote
 * stored a moment after the deadline is in the final numbers.
 */
export function pollsRefetchInterval(
  list: EventPollAdminList | undefined,
): number | false {
  if (!list) return false;
  const now = Date.parse(list.serverNow);
  const again = list.polls.some(
    ({ state, closedAt }) =>
      state === "open" ||
      (closedAt !== null && now - Date.parse(closedAt) < POLLS_REFRESH_MS),
  );
  return again ? POLLS_REFRESH_MS : false;
}

/** Whole seconds to the deadline at the server's time `serverNowMs`. */
export function secondsLeft(closesAt: string, serverNowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(closesAt) - serverNowMs) / 1000));
}

export function timeLeftText(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${two(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

export const POLL_DURATION_CHOICES = ["default", "custom", "none"] as const;
export type PollDurationChoice = (typeof POLL_DURATION_CHOICES)[number];

/** The minutes to send: `null` = no limit, `undefined` = not a valid entry. */
export function pollDurationMinutes(
  choice: PollDurationChoice,
  entered: string,
): number | null | undefined {
  if (choice === "none") return null;
  if (choice === "default") return EVENT_POLL_DURATION_DEFAULT_MINUTES;
  if (!/^\d+$/.test(entered.trim())) return undefined;
  const parsed = OpenEventPollRequestSchema.safeParse({
    durationMinutes: Number(entered),
  });
  return parsed.success ? parsed.data.durationMinutes : undefined;
}

export type PollFieldError = "required" | "tooLong" | "duplicate";
export interface PollDraftErrors {
  question?: PollFieldError;
  /** By the place of the option. */
  options: Record<number, PollFieldError>;
}

/** The reasons at the fields of a draft, by the contract the server applies. */
export function pollDraftErrors(draft: {
  question: string;
  options: readonly string[];
  kind: string;
}): PollDraftErrors | null {
  const parsed = CreateEventPollRequestSchema.safeParse(draft);
  if (parsed.success) return null;
  const errors: PollDraftErrors = { options: {} };
  for (const { code, path } of parsed.error.issues) {
    const reason =
      code === "too_small"
        ? "required"
        : code === "too_big"
          ? "tooLong"
          : "duplicate";
    if (path[0] === "question") errors.question ??= reason;
    else if (path[0] === "options" && typeof path[1] === "number")
      errors.options[path[1]] ??= reason;
  }
  return errors;
}

/** The list with one item moved one place; unchanged at the ends. */
export function moveOption<T>(
  items: readonly T[],
  index: number,
  direction: "up" | "down",
): T[] {
  const target = direction === "up" ? index - 1 : index + 1;
  const next = [...items];
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

export type PollRefusal =
  | { reason: "another-poll-open"; question: string }
  | {
      reason:
        | Exclude<EventPollRefusalCode, "another-poll-open">
        | "gone"
        | "invalid"
        | "failed";
    };

/** Why a poll command was not carried out. */
export function pollRefusal(error: unknown): PollRefusal {
  const { statusCode, errorCode, openPoll } = (error ??
    {}) as Partial<TaxonomyHttpError>;
  if (errorCode === "another-poll-open") {
    const question = (openPoll as EventPollRefusal["openPoll"])?.question;
    return question ? { reason: errorCode, question } : { reason: "failed" };
  }
  const code = EVENT_POLL_REFUSAL_CODES.find((known) => known === errorCode);
  if (code && code !== "another-poll-open") return { reason: code };
  if (statusCode === 404) return { reason: "gone" };
  if (statusCode === 400) return { reason: "invalid" };
  return { reason: "failed" };
}
