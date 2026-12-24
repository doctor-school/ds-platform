import type { EventPollRefusal, EventPollRefusalCode } from "@ds/schemas";

const MESSAGES: Record<EventPollRefusalCode, string> = {
  "poll-not-draft": "a poll cannot be changed or deleted once it was opened",
  "poll-not-open": "the poll has not been opened yet",
  "event-not-live": "polls open only during the broadcast",
  "event-not-editable":
    "polls are prepared only for a platform event in draft, published or live",
  "another-poll-open": "another poll of this event is open",
  "polls-disabled": "polls are switched off",
};

/** A poll command refused by the state it met; answered as `409`. */
export class EventPollRefusedError extends Error {
  readonly refusal: EventPollRefusal;

  constructor(
    code: EventPollRefusalCode,
    openPoll?: EventPollRefusal["openPoll"],
  ) {
    super(MESSAGES[code]);
    this.refusal = {
      code,
      message: MESSAGES[code],
      ...(openPoll ? { openPoll } : {}),
    };
  }
}

/** The event or the poll does not exist, or the poll was deleted. */
export class EventPollNotFoundError extends Error {
  constructor(readonly what: "event" | "poll") {
    super(`${what} not found`);
  }
}
