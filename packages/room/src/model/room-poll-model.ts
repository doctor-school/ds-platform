import type {
  CurrentEventPoll,
  EventPollOwnVote,
  EventPollResults,
  EventPollView,
  RoomPollStateMessage,
} from "@ds/schemas";

import type { RoomPollResults, RoomPollState, RoomPollView } from "./room-poll";

/**
 * 052 EARS-5 / 6 / 8 / 10 — what the room knows of its polls, from reads, messages
 * and the answers to votes in whatever order they come (052-design «Which news
 * wins»). Pure: the time and the keys come in with the actions.
 */

/** What a sent vote came to. */
export type RoomPollVoteOutcome =
  | {
      kind: "accepted" | "already-voted";
      ownVote: EventPollOwnVote;
      results: EventPollResults;
    }
  | { kind: "poll-closed" }
  /** Nobody said whether the vote is stored. */
  | { kind: "unconfirmed" };

export type RoomPollAction =
  | { type: "read"; read: CurrentEventPoll; receivedAt: number }
  | { type: "message"; message: RoomPollStateMessage; receivedAt: number }
  | { type: "select"; pollId: string; selected: readonly string[] }
  /** `newKey` is used unless the vote repeats an unconfirmed one. */
  | { type: "send"; pollId: string; newKey: string }
  | { type: "outcome"; pollId: string; outcome: RoomPollVoteOutcome };

interface PollMemory {
  /** Written once. */
  readonly own: readonly string[] | null;
  /** The stored vote is not the choice this room had sent. */
  readonly otherChoice: boolean;
  /** The newest version at which this viewer is known to have no vote. */
  readonly noVoteAt: number;
  readonly results: EventPollResults | null;
  readonly selected: readonly string[];
  /** A vote on its way or not confirmed; it locks the choice. */
  readonly attempt: {
    readonly key: string;
    /** The version on the screen at the sending. */
    readonly version: number;
    readonly sending: boolean;
  } | null;
  /** The version whose opening ended before this viewer's vote came. */
  readonly tooLateAt: number | null;
}

export interface RoomPollModel {
  readonly version: number;
  readonly poll: EventPollView | null;
  /** The server's clock minus the device's, ms. */
  readonly serverOffsetMs: number;
  /** By poll id: a vote may be answered after the next poll has opened. */
  readonly memory: Readonly<Record<string, PollMemory>>;
}

const UNKNOWN = -1;

export const EMPTY_ROOM_POLL: RoomPollModel = {
  version: UNKNOWN,
  poll: null,
  serverOffsetMs: 0,
  memory: {},
};

const NEW_POLL: PollMemory = {
  own: null,
  otherChoice: false,
  noVoteAt: UNKNOWN,
  results: null,
  selected: [],
  attempt: null,
  tooLateAt: null,
};

const memoryOf = (model: RoomPollModel, pollId: string): PollMemory =>
  model.memory[pollId] ?? NEW_POLL;

function remember(
  model: RoomPollModel,
  pollId: string,
  change: (memory: PollMemory) => PollMemory,
): RoomPollModel {
  const before = memoryOf(model, pollId);
  const next = change(before);
  return next === before
    ? model
    : { ...model, memory: { ...model.memory, [pollId]: next } };
}

function withResults(
  memory: PollMemory,
  results: EventPollResults | null,
): PollMemory {
  if (results === null) return memory;
  const known = memory.results;
  return known !== null && Date.parse(results.asOf) < Date.parse(known.asOf)
    ? memory
    : { ...memory, results };
}

const sameChoice = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

function withOwn(memory: PollMemory, own: readonly string[]): PollMemory {
  if (memory.own !== null) return memory;
  return {
    ...memory,
    own,
    otherChoice: memory.attempt !== null && !sameChoice(memory.selected, own),
    attempt: null,
  };
}

function withPoll(
  model: RoomPollModel,
  version: number,
  poll: EventPollView | null,
): RoomPollModel {
  const newer =
    version > model.version ||
    // Past the deadline a read shows the poll closed before its row is settled.
    (version === model.version &&
      poll?.state === "closed" &&
      model.poll?.state === "open");
  if (!newer) return model;
  const next = { ...model, version, poll };
  if (poll?.state !== "open") return next;
  return remember(next, poll.id, (memory) =>
    memory.tooLateAt !== null && version > memory.tooLateAt
      ? { ...memory, tooLateAt: null }
      : memory,
  );
}

function applyRead(
  model: RoomPollModel,
  read: CurrentEventPoll,
): RoomPollModel {
  const { version, poll, ownVote, results } = read;
  if (poll === null) return withPoll(model, version, null);
  return withPoll(
    remember(model, poll.id, (before) => {
      const memory = withResults(before, results);
      return ownVote !== null
        ? withOwn(memory, ownVote.optionIds)
        : { ...memory, noVoteAt: Math.max(memory.noVoteAt, version) };
    }),
    version,
    poll,
  );
}

function applyMessage(
  model: RoomPollModel,
  { version, poll, openedBefore, results }: RoomPollStateMessage,
): RoomPollModel {
  return withPoll(
    remember(model, poll.id, (before) => {
      const memory = withResults(before, results);
      return poll.state === "open" && !openedBefore
        ? { ...memory, noVoteAt: Math.max(memory.noVoteAt, version) }
        : memory;
    }),
    version,
    poll,
  );
}

function applyOutcome(
  model: RoomPollModel,
  pollId: string,
  outcome: RoomPollVoteOutcome,
): RoomPollModel {
  return remember(model, pollId, (memory) => {
    if (outcome.kind === "accepted" || outcome.kind === "already-voted") {
      return withOwn(
        withResults(memory, outcome.results),
        outcome.ownVote.optionIds,
      );
    }
    const { attempt } = memory;
    // A read has found the stored vote meanwhile.
    if (attempt === null) return memory;
    if (outcome.kind === "unconfirmed") {
      return { ...memory, attempt: { ...attempt, sending: false } };
    }
    const openedSince =
      model.poll?.id === pollId &&
      model.poll.state === "open" &&
      model.version > attempt.version;
    return {
      ...memory,
      attempt: null,
      tooLateAt: openedSince ? null : attempt.version,
    };
  });
}

export function roomPollReducer(
  model: RoomPollModel,
  action: RoomPollAction,
): RoomPollModel {
  switch (action.type) {
    case "read":
      return {
        ...applyRead(model, action.read),
        serverOffsetMs: Date.parse(action.read.serverNow) - action.receivedAt,
      };
    case "message":
      return {
        ...applyMessage(model, action.message),
        serverOffsetMs:
          Date.parse(action.message.serverNow) - action.receivedAt,
      };
    case "select":
      return remember(model, action.pollId, (memory) =>
        memory.attempt === null && memory.own === null
          ? { ...memory, selected: action.selected }
          : memory,
      );
    case "send":
      return remember(model, action.pollId, (memory) =>
        memory.own === null
          ? {
              ...memory,
              attempt: {
                key: memory.attempt?.key ?? action.newKey,
                version: model.version,
                sending: true,
              },
            }
          : memory,
      );
    case "outcome":
      return applyOutcome(model, action.pollId, action.outcome);
  }
}

const shownResults = ({
  percents,
  voters,
}: EventPollResults): RoomPollResults => ({
  percents: Object.fromEntries(
    percents.map(({ optionId, percent }) => [optionId, percent]),
  ),
  voters,
});

function stateOf(
  model: RoomPollModel,
  poll: EventPollView,
  memory: PollMemory,
): RoomPollState {
  const { own, attempt, selected } = memory;
  const closed = poll.state === "closed";
  if (own !== null && memory.results !== null) {
    const results = shownResults(memory.results);
    if (closed) return { phase: "closed", vote: "counted", own, results };
    return { phase: memory.otherChoice ? "refused" : "voted", own, results };
  }
  if (attempt !== null) {
    return {
      phase: attempt.sending ? "sending" : "unconfirmed",
      selected,
      ...(closed ? { closed } : {}),
    };
  }
  const noVote = memory.noVoteAt >= model.version;
  if (closed || memory.tooLateAt !== null) {
    let results: RoomPollResults | null | undefined;
    // Refused as too late before the closing is known: the numbers at hand, if
    // any, are those of an earlier closing.
    if (closed && memory.results !== null) {
      results =
        memory.results.percents.length === 0
          ? null
          : shownResults(memory.results);
    }
    return {
      phase: "closed",
      vote: memory.tooLateAt !== null ? "refused" : noVote ? "none" : "unknown",
      results,
    };
  }
  return noVote ? { phase: "open", selected } : { phase: "checking" };
}

export function roomPollView(model: RoomPollModel): RoomPollView | null {
  const { poll } = model;
  if (poll === null) return null;
  return {
    id: poll.id,
    question: poll.question,
    multiple: poll.kind === "multiple",
    options: poll.options.map(({ id, label }) => ({ id, text: label })),
    closesAt: poll.closesAt === null ? null : Date.parse(poll.closesAt),
    state: stateOf(model, poll, memoryOf(model, poll.id)),
  };
}

export type RoomPollReadCause = "refused" | "reopened" | "closed";

/** What the room cannot tell the viewer without a read; `null` when nothing. */
export function roomPollReadCause(
  model: RoomPollModel,
): RoomPollReadCause | null {
  const { poll } = model;
  if (poll === null) return null;
  const open = poll.state === "open";
  const memory = memoryOf(model, poll.id);
  if (memory.own !== null && memory.results !== null) return null;
  if (memory.tooLateAt !== null) return open ? "refused" : null;
  if (memory.noVoteAt >= model.version) return null;
  return open ? "reopened" : "closed";
}

/** A refusal is one viewer's news; the others reach every room at once. */
const READ_SPREAD_MS: Record<RoomPollReadCause, number> = {
  refused: 0,
  reopened: 3_000,
  closed: 10_000,
};
const RETRY_FIRST_MS = 3_000;
const RETRY_MAX_MS = 30_000;

/** `random` is in [0, 1); `tries` counts the reads made for this cause already. */
export function roomPollReadDelay(
  cause: RoomPollReadCause,
  tries: number,
  random: number,
): number {
  if (tries === 0) return random * READ_SPREAD_MS[cause];
  const longest = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (tries - 1));
  return longest * (0.5 + random / 2);
}
