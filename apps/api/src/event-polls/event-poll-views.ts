import type { EventPoll } from "@ds/db";
import type { EventPollResults, EventPollView } from "@ds/schemas";
import type { PollWithResults, RoomState } from "./event-polls.repository.js";
import { percentOfVoters } from "./poll-results.js";

/** An open poll past its deadline: closed for everybody, settled or not. */
export const isExpired = (poll: EventPoll, now: Date): boolean =>
  poll.state === "open" && poll.closesAt !== null && poll.closesAt <= now;

/** The poll as a viewer gets it; the caller has made sure it is not a draft. */
export function toView(
  { poll, options }: PollWithResults,
  expired = false,
): EventPollView {
  if (poll.state === "draft" || !poll.openedAt)
    throw new Error(`poll ${poll.id} is a draft and has no viewers`);
  const closedAt = expired ? poll.closesAt : poll.closedAt;
  return {
    id: poll.id,
    question: poll.question,
    kind: poll.kind,
    state: expired ? "closed" : poll.state,
    options: options.map(({ id, label }) => ({ id, label })),
    openedAt: poll.openedAt.toISOString(),
    closesAt: poll.closesAt?.toISOString() ?? null,
    closedAt: closedAt?.toISOString() ?? null,
    closedBy: expired ? "deadline" : poll.closedBy,
  };
}

/**
 * 052 EARS-8 — the one place where the results for a viewer are built: never the
 * votes per option, and the number of voters only where the event shows its
 * number of participants. Staff in the room get the same.
 */
export function toResults(
  { options, voters }: PollWithResults,
  { asOf, showVoters }: RoomState,
): EventPollResults {
  return {
    asOf: asOf.toISOString(),
    percents:
      voters === 0
        ? []
        : options.map((o) => ({
            optionId: o.id,
            percent: percentOfVoters(o.votes, voters),
          })),
    voters: showVoters ? voters : null,
  };
}
