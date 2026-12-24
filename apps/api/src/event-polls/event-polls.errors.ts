import type {
  EventPollRefusal,
  EventPollRefusalCode,
  EventPollVoteAck,
  EventPollVoteRefusal,
  EventPollVoteRefusalCode,
} from "@ds/schemas";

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

const VOTE_MESSAGES: Record<EventPollVoteRefusalCode, string> = {
  "already-voted": "this account has another vote in the poll, and it is final",
  "poll-closed": "the poll is closed",
  "invalid-choice":
    "choose one option of the poll, or several where the poll allows it",
};

/** A refused vote (052 EARS-6); `already-voted` comes with the stored one. */
export class EventPollVoteRefusedError extends Error {
  readonly refusal: EventPollVoteRefusal;

  constructor(code: EventPollVoteRefusalCode, stored?: EventPollVoteAck) {
    super(VOTE_MESSAGES[code]);
    this.refusal = { code, message: VOTE_MESSAGES[code], ...stored };
  }
}

/** The event or the poll does not exist, or the poll was deleted. */
export class EventPollNotFoundError extends Error {
  constructor(readonly what: "event" | "poll") {
    super(`${what} not found`);
  }
}
