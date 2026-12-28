import type {
  CurrentEventPoll,
  EventPollOwnVote,
  EventPollResults,
  EventPollView,
  RoomPollStateMessage,
} from "@ds/schemas";

import type {
  RoomPollLateVote,
  RoomPollResults,
  RoomPollState,
  RoomPollView,
} from "./room-poll";

/**
 * 052 EARS-5 / 6 / 7 / 8 / 9 / 10 — what the room knows of its polls, from reads, messages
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
  | { type: "results"; pollId: string; results: EventPollResults }
  /** The poll version of a heartbeat answer. */
  | { type: "beat"; version: number }
  /** The server has proven that the broadcast is over. */
  | { type: "end" }
  | { type: "select"; pollId: string; selected: readonly string[] }
  /** `newKey` is used unless the vote repeats an unconfirmed one. */
  | {
      type: "send";
      pollId: string;
      newKey: string;
      /** The room repeats the vote by itself (052 EARS-7). */
      byRoom?: boolean;
    }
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
    /** The last sending was the room's own. */
    readonly byRoom: boolean;
    /** The room has made its one repeat for the last closing, for the end. */
    readonly repeated: { readonly closing: boolean; readonly end: boolean };
  } | null;
  /** The version whose opening ended before this viewer's vote came. */
  readonly tooLateAt: number | null;
  /** The end of the event closed the poll with this viewer's vote not settled. */
  readonly cutOff: boolean;
}

export interface RoomPollModel {
  readonly version: number;
  readonly poll: EventPollView | null;
  /** The newest version the room has heard of, on whatever way. */
  readonly heard: number;
  /** The newest version up to which the room has missed no opening or closing. */
  readonly complete: number;
  /** Once true, no poll is shown any more, only {@link roomPollLateVote}. */
  readonly ended: boolean;
  /** The poll whose vote was not settled when the broadcast ended. */
  readonly lateId: string | null;
  /** The server's clock minus the device's, ms. */
  readonly serverOffsetMs: number;
  /** By poll id: a vote may be answered after the next poll has opened. */
  readonly memory: Readonly<Record<string, PollMemory>>;
}

const UNKNOWN = -1;

export const EMPTY_ROOM_POLL: RoomPollModel = {
  version: UNKNOWN,
  poll: null,
  heard: UNKNOWN,
  complete: UNKNOWN,
  ended: false,
  lateId: null,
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
  cutOff: false,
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
  const next = {
    ...model,
    version,
    poll,
    heard: Math.max(model.heard, version),
  };
  if (poll === null) return next;
  return remember(next, poll.id, (memory) => {
    if (poll.state === "open") return openedAgain(memory, version);
    return poll.closedBy === "event_end" &&
      (memory.attempt !== null || memory.tooLateAt !== null)
      ? { ...memory, cutOff: true }
      : memory;
  });
}

/** What was said of the closing before this opening is over. */
function openedAgain(memory: PollMemory, version: number): PollMemory {
  const { attempt, tooLateAt } = memory;
  const refusalOver = tooLateAt !== null && version > tooLateAt;
  if (!refusalOver && !attempt?.repeated.closing) return memory;
  return {
    ...memory,
    tooLateAt: refusalOver ? null : tooLateAt,
    attempt: attempt && {
      ...attempt,
      repeated: { ...attempt.repeated, closing: false },
    },
  };
}

function applyRead(
  model: RoomPollModel,
  read: CurrentEventPoll,
): RoomPollModel {
  const { version, poll, ownVote, results } = read;
  const known = {
    ...model,
    heard: Math.max(model.heard, version),
    // With the version before it answered, a message on the screen is the next one.
    complete:
      version >= model.version - 1
        ? Math.max(version, model.version)
        : Math.max(version, model.complete),
  };
  if (poll === null) return withPoll(known, version, null);
  return withPoll(
    remember(known, poll.id, (before) => {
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
  // Before the first read is answered nothing tells what came before.
  const next = model.complete === UNKNOWN || version === model.complete + 1;
  const known = next ? { ...model, complete: version } : model;
  return withPoll(
    remember(known, poll.id, (before) => {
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
      !model.ended &&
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

function applySend(
  model: RoomPollModel,
  pollId: string,
  newKey: string,
  byRoom: boolean,
): RoomPollModel {
  return remember(model, pollId, (memory) => {
    if (memory.own !== null) return memory;
    // The closing by the end of the event is that end, whenever the room learns it.
    const atEnd =
      model.ended ||
      (model.poll?.id === pollId && model.poll.closedBy === "event_end");
    const { key = newKey, repeated = { closing: false, end: false } } =
      memory.attempt ?? {};
    return {
      ...memory,
      attempt: {
        key,
        version: model.version,
        sending: true,
        byRoom,
        repeated: byRoom ? { closing: true, end: atEnd } : repeated,
      },
    };
  });
}

function applyEnd(model: RoomPollModel): RoomPollModel {
  if (model.ended) return model;
  const { poll } = model;
  const unsettled = (pollId: string) => {
    const { attempt, cutOff, tooLateAt } = memoryOf(model, pollId);
    return (
      attempt !== null ||
      cutOff ||
      // Refused, and no closing by staff has been heard of: it was the end.
      (tooLateAt !== null && poll?.id === pollId && poll.state === "open")
    );
  };
  // The poll on the screen first; then the one answered last.
  const candidates = [
    ...(poll ? [poll.id] : []),
    ...Object.keys(model.memory).reverse(),
  ];
  return {
    ...model,
    ended: true,
    lateId: candidates.find(unsettled) ?? null,
  };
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
    case "results":
      return remember(model, action.pollId, (memory) =>
        withResults(memory, action.results),
      );
    case "beat":
      return action.version > model.heard
        ? { ...model, heard: action.version }
        : model;
    case "end":
      return applyEnd(model);
    case "select":
      return remember(model, action.pollId, (memory) =>
        memory.attempt === null && memory.own === null
          ? { ...memory, selected: action.selected }
          : memory,
      );
    case "send":
      return applySend(
        model,
        action.pollId,
        action.newKey,
        action.byRoom ?? false,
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

const byRoomOnly = ({ byRoom }: { byRoom: boolean }) =>
  byRoom ? { byRoom } : {};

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
    const shared = { selected, ...(closed ? { closed } : {}) };
    return attempt.sending
      ? { phase: "sending", ...shared, ...byRoomOnly(attempt) }
      : { phase: "unconfirmed", ...shared };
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
  const { poll, ended } = model;
  if (poll === null || ended) return null;
  return {
    id: poll.id,
    question: poll.question,
    multiple: poll.kind === "multiple",
    options: poll.options.map(({ id, label }) => ({ id, text: label })),
    closesAt: poll.closesAt === null ? null : Date.parse(poll.closesAt),
    state: stateOf(model, poll, memoryOf(model, poll.id)),
  };
}

/**
 * EARS-7 — the line beside the end card: only for a viewer whose vote was not
 * confirmed or on its way when the broadcast ended.
 */
export function roomPollLateVote(
  model: RoomPollModel,
): RoomPollLateVote | null {
  if (!model.ended || model.lateId === null) return null;
  const { own, otherChoice, attempt } = memoryOf(model, model.lateId);
  if (own !== null) return { phase: otherChoice ? "otherChoice" : "accepted" };
  if (attempt === null) return { phase: "refused" };
  return attempt.sending
    ? { phase: "sending", ...byRoomOnly(attempt) }
    : { phase: "unconfirmed" };
}

/**
 * EARS-7 — the polls whose unconfirmed vote the room repeats now by itself: once
 * for each closing, and once at the end of the broadcast.
 */
export function roomPollOwnRepeats({
  poll,
  ended,
  memory,
}: RoomPollModel): string[] {
  return Object.entries(memory)
    .filter(([pollId, { attempt }]) => {
      if (attempt === null || attempt.sending) return false;
      if (ended) return !attempt.repeated.end;
      // One poll is open at a time, so the next one on the screen closed this one.
      const closed =
        poll !== null && (poll.id !== pollId || poll.state === "closed");
      return closed && !attempt.repeated.closing;
    })
    .map(([pollId]) => pollId);
}

export type RoomPollReadCause =
  | "refused"
  | "behind"
  | "reopened"
  | "closed"
  /** The time of the open poll runs out; {@link roomPollDeadlineIn} tells when. */
  | "deadline";

/** What the room cannot tell the viewer without a read; `null` when nothing. */
export function roomPollReadCause(
  model: RoomPollModel,
): RoomPollReadCause | null {
  const { poll } = model;
  if (model.ended) return null;
  const behind = model.heard > model.complete ? "behind" : null;
  if (poll === null) return behind;
  const open = poll.state === "open";
  const memory = memoryOf(model, poll.id);
  if (open && memory.tooLateAt !== null) return "refused";
  if (behind) return behind;
  const settled =
    (memory.own !== null && memory.results !== null) ||
    memory.tooLateAt !== null ||
    memory.noVoteAt >= model.version;
  if (!settled) return open ? "reopened" : "closed";
  return open && poll.closesAt !== null ? "deadline" : null;
}

/** Milliseconds until the deadline of the open poll, by the server's clock. */
export function roomPollDeadlineIn(
  { poll, serverOffsetMs }: RoomPollModel,
  deviceNow: number,
): number {
  if (poll?.state !== "open" || poll.closesAt === null) return 0;
  return Math.max(0, Date.parse(poll.closesAt) - deviceNow - serverOffsetMs);
}

/** The other reads of 052-design «When the room reads» that are not at once. */
export type RoomPollReadOccasion =
  | RoomPollReadCause
  | "reconnected"
  /** The live channel is down or absent, or the last read failed. */
  | "no channel";

/** `[wait, spread]` of the first read; a refusal is one viewer's news alone. */
const FIRST_READ_MS: Record<RoomPollReadOccasion, readonly [number, number]> = {
  refused: [0, 0],
  behind: [0, 3_000],
  reopened: [0, 3_000],
  reconnected: [0, 3_000],
  closed: [0, 10_000],
  // The closing message of an ordinary closing is here before it.
  deadline: [2_000, 3_000],
  "no channel": [0, 30_000],
};
const NO_CHANNEL_EVERY_MS = 30_000;
const RETRY_FIRST_MS = 3_000;
const RETRY_MAX_MS = 30_000;

/**
 * `random` is in [0, 1); `tries` counts the reads made for this occasion already.
 * For `deadline` it counts from the deadline.
 */
export function roomPollReadDelay(
  occasion: RoomPollReadOccasion,
  tries: number,
  random: number,
): number {
  if (tries === 0) {
    const [wait, spread] = FIRST_READ_MS[occasion];
    return wait + random * spread;
  }
  if (occasion === "no channel") return NO_CHANNEL_EVERY_MS;
  const longest = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (tries - 1));
  return longest * (0.5 + random / 2);
}
