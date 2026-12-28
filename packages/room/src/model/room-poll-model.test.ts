import type {
  CurrentEventPoll,
  EventPollResults,
  EventPollView,
  RoomPollStateMessage,
} from "@ds/schemas";
import { describe, expect, it } from "vitest";

import {
  EMPTY_ROOM_POLL,
  roomPollLateVote,
  roomPollOwnRepeats,
  roomPollDeadlineIn,
  roomPollReadCause,
  roomPollReadDelay,
  roomPollReducer,
  roomPollView,
  type RoomPollAction,
  type RoomPollModel,
} from "./room-poll-model";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = Date.parse("2026-12-25T10:00:00.000Z");

const poll = (
  state: "open" | "closed",
  over: Partial<EventPollView> = {},
): EventPollView => ({
  id: P1,
  question: "Какой метод вы выбираете?",
  kind: "single",
  state,
  options: [
    { id: A, label: "Открытая пластика" },
    { id: B, label: "Малоинвазивная пластика" },
  ],
  openedAt: "2026-12-25T09:58:00.000Z",
  closesAt: null,
  closedAt: state === "closed" ? "2026-12-25T10:00:00.000Z" : null,
  closedBy: state === "closed" ? "staff" : null,
  ...over,
});

/** The results counted `second` seconds after NOW, `percent` for the first option. */
const counted = (second: number, percent = 50): EventPollResults => ({
  asOf: new Date(NOW + second * 1000).toISOString(),
  percents: [
    { optionId: A, percent },
    { optionId: B, percent: 100 - percent },
  ],
  voters: 10,
});

const read = (
  version: number,
  over: Partial<CurrentEventPoll> = {},
): RoomPollAction => ({
  type: "read",
  receivedAt: NOW,
  read: {
    version,
    serverNow: new Date(NOW).toISOString(),
    poll: poll("open"),
    ownVote: null,
    results: null,
    ...over,
  },
});

const message = (
  version: number,
  state: "open" | "closed",
  over: Partial<RoomPollStateMessage> = {},
): RoomPollAction => ({
  type: "message",
  receivedAt: NOW,
  message: {
    type: "poll-state",
    version,
    serverNow: new Date(NOW).toISOString(),
    poll: poll(state),
    openedBefore: state === "closed",
    results: state === "closed" ? counted(version) : null,
    ...over,
  },
});

const select = (...selected: string[]): RoomPollAction => ({
  type: "select",
  pollId: P1,
  selected,
});
const send = (newKey = "key-1"): RoomPollAction => ({
  type: "send",
  pollId: P1,
  newKey,
});
const accepted = (id: string, second = 1): RoomPollAction => ({
  type: "outcome",
  pollId: P1,
  outcome: {
    kind: "accepted",
    ownVote: { optionIds: [id] },
    results: counted(second),
  },
});
const pollClosed: RoomPollAction = {
  type: "outcome",
  pollId: P1,
  outcome: { kind: "poll-closed" },
};
const unconfirmed: RoomPollAction = {
  type: "outcome",
  pollId: P1,
  outcome: { kind: "unconfirmed" },
};

const results = (
  second: number,
  percent = 50,
  pollId = P1,
): RoomPollAction => ({
  type: "results",
  pollId,
  results: counted(second, percent),
});
const beat = (version: number): RoomPollAction => ({ type: "beat", version });
const repeat = (): RoomPollAction => ({
  type: "send",
  pollId: P1,
  newKey: "key-of-the-room",
  byRoom: true,
});
const end: RoomPollAction = { type: "end" };

const after = (...actions: RoomPollAction[]): RoomPollModel =>
  actions.reduce(roomPollReducer, EMPTY_ROOM_POLL);
const state = (...actions: RoomPollAction[]) =>
  roomPollView(after(...actions))?.state;
const cause = (...actions: RoomPollAction[]) =>
  roomPollReadCause(after(...actions));

describe("052 room poll model — the state of the poll", () => {
  it("052 EARS-5: no poll before the first news, and none when the event has none", () => {
    expect(roomPollView(EMPTY_ROOM_POLL)).toBeNull();
    const none = after(read(0, { poll: null }));
    expect(roomPollView(none)).toBeNull();
    expect(roomPollReadCause(none)).toBeNull();
  });

  it("052 EARS-5: a first opening is shown from its message, with no read", () => {
    expect(state(message(1, "open"))).toEqual({ phase: "open", selected: [] });
    expect(cause(message(1, "open"))).toBeNull();
  });

  it("052 EARS-10: an older state never replaces a newer one, whichever way it comes", () => {
    const closed = after(message(2, "closed"));
    for (const late of [message(1, "open"), read(1)]) {
      const next = roomPollReducer(closed, late);
      expect(next.version).toBe(2);
      expect(roomPollView(next)?.state.phase).toBe("closed");
    }
  });

  it("052 EARS-4: past the deadline a read closes the poll before its row is settled, and no late read opens it", () => {
    const closed = read(1, { poll: poll("closed"), results: counted(1) });
    expect(state(message(1, "open"), closed)?.phase).toBe("closed");
    expect(state(message(1, "open"), closed, read(1))?.phase).toBe("closed");
  });

  it("052 EARS-5: the time is the server's — the offset comes with every answer and message", () => {
    const early = { receivedAt: NOW - 90_000 };
    expect(after({ ...read(1), ...early } as RoomPollAction)).toMatchObject({
      serverOffsetMs: 90_000,
    });
    expect(
      after({ ...message(1, "open"), ...early } as RoomPollAction),
    ).toMatchObject({ serverOffsetMs: 90_000 });
    const closesAt = "2026-12-25T10:03:00.000Z";
    expect(
      roomPollView(after(read(1, { poll: poll("open", { closesAt }) }))),
    ).toMatchObject({ closesAt: Date.parse(closesAt), multiple: false });
  });
});

describe("052 room poll model — the results", () => {
  const voted = read(1, { ownVote: { optionIds: [A] }, results: counted(5) });

  it("052 EARS-10: older results never replace newer ones, and an answer without results removes none", () => {
    const newer = { ownVote: { optionIds: [A] }, results: counted(9, 90) };
    const older = { ownVote: { optionIds: [A] }, results: counted(4, 40) };
    expect(state(voted, read(1, older))).toMatchObject({
      results: { percents: { [A]: 50 } },
    });
    expect(state(voted, read(1, newer))).toMatchObject({
      results: { percents: { [A]: 90 } },
    });
    expect(state(voted, read(1))).toMatchObject({
      phase: "voted",
      results: { percents: { [A]: 50 }, voters: 10 },
    });
  });

  it("052 EARS-10: the results of a state that comes too late still count by their own time", () => {
    const late = read(1, {
      ownVote: { optionIds: [A] },
      results: counted(9, 90),
    });
    expect(state(voted, message(2, "closed"), late)).toMatchObject({
      phase: "closed",
      results: { percents: { [A]: 90 } },
    });
  });

  it("052 EARS-8: an opening again hides the results from a viewer who has not voted, until the vote", () => {
    const closed = [
      read(2, { poll: poll("closed"), results: counted(2) }),
    ] as const;
    expect(state(...closed)).toMatchObject({
      vote: "none",
      results: { voters: 10 },
    });
    const again = [...closed, message(3, "open", { openedBefore: true })];
    expect(state(...again)).toEqual({ phase: "checking" });
    expect(state(...again, read(3))).toEqual({ phase: "open", selected: [] });
    expect(
      state(...again, read(3), select(A), send(), accepted(A, 4)),
    ).toMatchObject({ phase: "voted", results: { voters: 10 } });
  });

  it("052 EARS-8: a closed poll nobody answered has no results, unlike results not known yet", () => {
    const empty = { asOf: counted(2).asOf, percents: [], voters: 0 };
    expect(state(read(2, { poll: poll("closed"), results: empty }))).toEqual({
      phase: "closed",
      vote: "none",
      results: null,
    });
  });
});

describe("052 room poll model — the results of the live channel", () => {
  const own = { ownVote: { optionIds: [A] }, results: counted(5) };

  it("052 EARS-9: newer results replace those on the screen of a viewer who voted, older ones do not", () => {
    const voted = read(1, own);
    expect(state(voted, results(6, 60))).toMatchObject({
      phase: "voted",
      results: { percents: { [A]: 60, [B]: 40 } },
    });
    expect(state(voted, results(6, 60), results(4, 40))).toMatchObject({
      results: { percents: { [A]: 60 } },
    });
    expect(state(voted, results(6, 60), read(1))).toMatchObject({
      results: { percents: { [A]: 60 } },
    });
  });

  it("052 EARS-8: they show nothing to a viewer who has not voted, until the vote", () => {
    expect(state(read(1), results(6, 60))).toEqual({
      phase: "open",
      selected: [],
    });
    expect(
      state(read(1), results(6, 60), select(A), send(), accepted(A, 4)),
    ).toMatchObject({ results: { percents: { [A]: 60 } } });
  });

  it("052 EARS-9: they belong to their poll and set off no read", () => {
    const voted = [read(1, own), results(9, 90, P2)];
    expect(state(...voted)).toMatchObject({
      results: { percents: { [A]: 50 } },
    });
    expect(cause(...voted)).toBeNull();
  });

  it("052 EARS-9: a vote stored after the closing corrects the final results", () => {
    expect(
      state(read(1, own), message(2, "closed"), results(7, 70)),
    ).toMatchObject({ phase: "closed", results: { percents: { [A]: 70 } } });
  });
});

describe("052 room poll model — the own vote", () => {
  it("052 EARS-6: a read that started before the vote and answered after it clears nothing", () => {
    expect(
      state(read(1), select(A), send(), accepted(A), read(1)),
    ).toMatchObject({ phase: "voted", own: [A] });
  });

  it("052 EARS-6: no opening again, no closing and no read replaces or removes it", () => {
    const vote = [read(1), select(A), send(), accepted(A)];
    const later = [
      message(2, "closed"),
      message(3, "open", { openedBefore: true }),
      read(3),
      read(3, { ownVote: { optionIds: [B] }, results: counted(9) }),
    ];
    for (let n = 1; n <= later.length; n += 1) {
      const model = after(...vote, ...later.slice(0, n));
      expect(roomPollView(model)?.state).toMatchObject({ own: [A] });
      expect(roomPollReadCause(model)).toBeNull();
    }
    expect(state(...vote, later[0]!)).toMatchObject({
      phase: "closed",
      vote: "counted",
    });
  });

  it("052 EARS-6: a vote belongs to its poll — the next poll opens unanswered, a late answer reaches the first", () => {
    const next = message(3, "open", { poll: poll("open", { id: P2 }) });
    const model = after(read(1), select(A), send(), next, accepted(A));
    expect(roomPollView(model)).toMatchObject({
      id: P2,
      state: { phase: "open", selected: [] },
    });
    const back = roomPollReducer(
      model,
      message(5, "open", { openedBefore: true }),
    );
    expect(roomPollView(back)?.state).toMatchObject({
      phase: "voted",
      own: [A],
    });
  });

  it("052 EARS-6: opened again without a known own vote, the poll waits for the read", () => {
    const again = message(3, "open", { openedBefore: true });
    expect(state(again)).toEqual({ phase: "checking" });
    expect(cause(again)).toBe("reopened");
    // Older than the opening: it does not know what came in between.
    expect(state(again, read(2))).toEqual({ phase: "checking" });
    expect(state(again, read(3))).toEqual({ phase: "open", selected: [] });
    expect(cause(again, read(3))).toBeNull();
    const own = { ownVote: { optionIds: [B] }, results: counted(4) };
    expect(state(again, read(3, own))).toMatchObject({
      phase: "voted",
      own: [B],
    });
  });

  it("052 EARS-6: closed without a known own vote, the room does not say that the viewer has not voted", () => {
    const closing = [read(1), message(2, "closed")];
    expect(state(...closing)).toMatchObject({
      phase: "closed",
      vote: "unknown",
      results: { voters: 10 },
    });
    expect(cause(...closing)).toBe("closed");
    const answer = { poll: poll("closed"), results: counted(3) };
    expect(state(...closing, read(2, answer))).toMatchObject({ vote: "none" });
    expect(cause(...closing, read(2, answer))).toBeNull();
    expect(
      state(...closing, read(2, { ...answer, ownVote: { optionIds: [A] } })),
    ).toMatchObject({ vote: "counted", own: [A] });
  });
});

describe("052 room poll model — sending", () => {
  const sending = [read(1), select(B), send()];

  it("052 EARS-6: the choice is locked from the sending on, and an unconfirmed one is kept", () => {
    expect(state(...sending, select(A))).toEqual({
      phase: "sending",
      selected: [B],
    });
    expect(state(...sending, unconfirmed, select(A))).toEqual({
      phase: "unconfirmed",
      selected: [B],
    });
    expect(state(...sending, unconfirmed, read(1))).toEqual({
      phase: "unconfirmed",
      selected: [B],
    });
  });

  it("052 EARS-6: a repeat keeps the key of the attempt before it", () => {
    const model = after(...sending, unconfirmed, send("key-2"));
    expect(model.memory[P1]?.attempt).toMatchObject({
      key: "key-1",
      sending: true,
    });
  });

  it("052 EARS-6: another choice refused shows the stored one, from the refusal or from a read before it", () => {
    const stored = { ownVote: { optionIds: [A] }, results: counted(3) };
    const refusal: RoomPollAction = {
      type: "outcome",
      pollId: P1,
      outcome: { kind: "already-voted", ...stored },
    };
    const refused = { phase: "refused", own: [A] };
    expect(state(...sending, refusal)).toMatchObject(refused);
    expect(state(...sending, read(1, stored))).toMatchObject(refused);
    expect(state(...sending, read(1, stored), refusal)).toMatchObject(refused);
  });

  it("052 EARS-6: an unconfirmed vote found by a read is accepted", () => {
    expect(
      state(
        ...sending,
        unconfirmed,
        read(1, { ownVote: { optionIds: [B] }, results: counted(3) }),
      ),
    ).toMatchObject({ phase: "voted", own: [B] });
  });

  it.each(["sending", "unconfirmed"] as const)(
    "052 EARS-6: a closing leaves a vote that is %s on the screen, in a closed poll",
    (phase) => {
      const model = after(
        ...sending,
        ...(phase === "unconfirmed" ? [unconfirmed] : []),
        message(2, "closed"),
      );
      expect(roomPollView(model)?.state).toEqual({
        phase,
        selected: [B],
        closed: true,
      });
      expect(roomPollReadCause(model)).toBe("closed");
      const answered = roomPollReducer(
        model,
        read(2, { poll: poll("closed"), results: counted(3) }),
      );
      expect(roomPollView(answered)?.state.phase).toBe(phase);
      expect(roomPollReadCause(answered)).toBeNull();
    },
  );

  it("052 EARS-6: refused as too late, the poll is closed at once and its results are read", () => {
    const refused = [...sending, pollClosed];
    expect(state(...refused)).toEqual({
      phase: "closed",
      vote: "refused",
      results: undefined,
    });
    expect(cause(...refused)).toBe("refused");
    // The read had started before the closing.
    expect(state(...refused, read(1))).toMatchObject({ vote: "refused" });
    const closed = [
      ...refused,
      message(2, "closed"),
      read(2, { poll: poll("closed"), results: counted(3) }),
    ];
    for (const n of [4, 5, 6]) {
      const model = after(...closed.slice(0, n));
      expect(roomPollView(model)?.state).toMatchObject({ vote: "refused" });
    }
    expect(state(...closed)).toMatchObject({ results: { voters: 10 } });
    expect(cause(...closed)).toBeNull();
  });

  it("052 EARS-6: a poll opened again after the refusal takes a vote, with a new key", () => {
    const again = [
      ...sending,
      pollClosed,
      message(2, "closed"),
      message(3, "open", { openedBefore: true }),
      read(3),
    ];
    expect(state(...again)).toEqual({ phase: "open", selected: [B] });
    expect(
      after(...again, select(A), send("key-2")).memory[P1]?.attempt?.key,
    ).toBe("key-2");
  });

  it("052 EARS-6: a refusal that comes after an opening again does not close the open poll", () => {
    expect(
      state(
        ...sending,
        message(3, "open", { openedBefore: true }),
        pollClosed,
        read(3),
      ),
    ).toEqual({ phase: "open", selected: [B] });
  });
});

describe("052 room poll model — a vote not confirmed at the closing and at the end", () => {
  const lost = [read(1), select(B), send(), unconfirmed];
  const repeats = (...actions: RoomPollAction[]) =>
    roomPollOwnRepeats(after(...actions));
  const late = (...actions: RoomPollAction[]) =>
    roomPollLateVote(after(...actions));

  it("052 EARS-7: while the poll is open the room repeats nothing by itself", () => {
    expect(repeats(...lost)).toEqual([]);
    expect(repeats(...lost, read(1))).toEqual([]);
  });

  it("052 EARS-7: at the closing it repeats the vote once, with the same key, and leaves the next repeat to the viewer", () => {
    const closed = [...lost, message(2, "closed")];
    expect(repeats(...closed)).toEqual([P1]);
    const repeated = after(...closed, repeat());
    expect(repeated.memory[P1]?.attempt).toMatchObject({ key: "key-1" });
    expect(roomPollView(repeated)?.state).toEqual({
      phase: "sending",
      selected: [B],
      closed: true,
      byRoom: true,
    });
    expect(roomPollOwnRepeats(repeated)).toEqual([]);
    expect(repeats(...closed, repeat(), unconfirmed)).toEqual([]);
    const byHand = after(...closed, repeat(), unconfirmed, send("key-3"));
    expect(byHand.memory[P1]?.attempt).toMatchObject({ key: "key-1" });
    expect(roomPollView(byHand)?.state).not.toHaveProperty("byRoom");
    expect(roomPollOwnRepeats(roomPollReducer(byHand, unconfirmed))).toEqual(
      [],
    );
  });

  it("052 EARS-7: a vote still on its way at the closing is repeated once it is known to have no answer", () => {
    const closed = [read(1), select(B), send(), message(2, "closed")];
    expect(repeats(...closed)).toEqual([]);
    expect(repeats(...closed, unconfirmed)).toEqual([P1]);
  });

  it("052 EARS-7: each closing gets a repeat of its own", () => {
    expect(
      repeats(
        ...lost,
        message(2, "closed"),
        repeat(),
        unconfirmed,
        message(3, "open", { openedBefore: true }),
      ),
    ).toEqual([]);
    expect(
      repeats(
        ...lost,
        message(2, "closed"),
        repeat(),
        unconfirmed,
        message(3, "open", { openedBefore: true }),
        message(4, "closed"),
      ),
    ).toEqual([P1]);
  });

  it("052 EARS-7: the next poll on the screen means that the one before it has closed", () => {
    const next = message(3, "open", { poll: poll("open", { id: P2 }) });
    expect(repeats(...lost, next)).toEqual([P1]);
  });

  it.each<[string, RoomPollAction, object]>([
    ["stored", accepted(B), { phase: "closed", vote: "counted", own: [B] }],
    ["refused", pollClosed, { phase: "closed", vote: "refused" }],
    [
      "not answered",
      unconfirmed,
      { phase: "unconfirmed", selected: [B], closed: true },
    ],
  ])(
    "052 EARS-7: the repeat of a closing that is %s settles the state",
    (_, outcome, shown) => {
      expect(
        state(...lost, message(2, "closed"), repeat(), outcome),
      ).toMatchObject(shown);
    },
  );

  it("052 EARS-7: at the end of the broadcast the poll leaves and the line about the vote stays, with one repeat", () => {
    const ended = after(...lost, end);
    expect(roomPollView(ended)).toBeNull();
    expect(roomPollReadCause(ended)).toBeNull();
    expect(roomPollLateVote(ended)).toEqual({ phase: "unconfirmed" });
    expect(roomPollOwnRepeats(ended)).toEqual([P1]);
    expect(late(...lost, end, repeat())).toEqual({
      phase: "sending",
      byRoom: true,
    });
    expect(late(...lost, end, repeat(), accepted(B))).toEqual({
      phase: "accepted",
    });
    expect(late(...lost, end, repeat(), pollClosed)).toEqual({
      phase: "refused",
    });
    expect(late(...lost, end, repeat(), unconfirmed)).toEqual({
      phase: "unconfirmed",
    });
    expect(repeats(...lost, end, repeat(), unconfirmed)).toEqual([]);
    expect(late(...lost, end, repeat(), unconfirmed, send())).toEqual({
      phase: "sending",
    });
  });

  it("052 EARS-7: a vote without an answer at the closing and again at the end gets a repeat at each", () => {
    const closed = [...lost, message(2, "closed"), repeat(), unconfirmed];
    expect(repeats(...closed, end)).toEqual([P1]);
    expect(repeats(...closed, end, repeat(), unconfirmed)).toEqual([]);
  });

  it("052 EARS-7: a closing by the end of the event is that end, so the two get one repeat", () => {
    const byEnd = message(2, "closed", {
      poll: poll("closed", { closedBy: "event_end" }),
    });
    const closed = [...lost, byEnd];
    expect(repeats(...closed)).toEqual([P1]);
    expect(repeats(...closed, repeat(), unconfirmed, end)).toEqual([]);
    expect(late(...closed, repeat(), unconfirmed, end)).toEqual({
      phase: "unconfirmed",
    });
    // Learnt together, before the room could repeat.
    expect(repeats(...closed, end)).toEqual([P1]);
  });

  it("052 EARS-7: a vote on its way at the end has the line at once, and the refusal is final though the poll was opened again meanwhile", () => {
    const sending = [read(1), select(B), send()];
    expect(late(...sending, end)).toEqual({ phase: "sending" });
    expect(
      late(
        ...sending,
        message(3, "open", { openedBefore: true }),
        end,
        pollClosed,
      ),
    ).toEqual({ phase: "refused" });
  });

  it("052 EARS-7: the closing by the end of the event settles the vote before the room learns of the end, and the line still tells", () => {
    const byEnd = message(2, "closed", {
      poll: poll("closed", { closedBy: "event_end" }),
    });
    expect(late(...lost, byEnd, repeat(), pollClosed, end)).toEqual({
      phase: "refused",
    });
    expect(late(...lost, byEnd, repeat(), accepted(B), end)).toEqual({
      phase: "accepted",
    });
    // The refusal overtook the message.
    expect(late(read(1), select(B), send(), pollClosed, byEnd, end)).toEqual({
      phase: "refused",
    });
    // The message never came.
    expect(late(read(1), select(B), send(), pollClosed, end)).toEqual({
      phase: "refused",
    });
  });

  it("052 EARS-7: a stored vote for another option is told as such", () => {
    const refusal: RoomPollAction = {
      type: "outcome",
      pollId: P1,
      outcome: {
        kind: "already-voted",
        ownVote: { optionIds: [A] },
        results: counted(3),
      },
    };
    expect(late(...lost, end, repeat(), refusal)).toEqual({
      phase: "otherChoice",
    });
  });

  it("052 EARS-7: nobody else sees a line — no vote, a settled one, and one refused at a closing by staff", () => {
    const staffClosed = [...lost, message(2, "closed")];
    expect(late(read(1), end)).toBeNull();
    expect(late(read(1), select(B), end)).toBeNull();
    expect(late(read(1), select(B), send(), accepted(B), end)).toBeNull();
    expect(late(...staffClosed, repeat(), pollClosed, end)).toBeNull();
    expect(late(...staffClosed, repeat(), accepted(B), end)).toBeNull();
    expect(late(end)).toBeNull();
    expect(late(...lost)).toBeNull();
  });
});

describe("052 room poll model — news the screen has missed", () => {
  const none = read(0, { poll: null });
  const second = (version: number, st: "open" | "closed") =>
    message(version, st, { poll: poll(st, { id: P2 }) });

  it("052 EARS-10: the next version is complete in its message, one further ahead asks for a read", () => {
    expect(cause(none, message(1, "open"))).toBeNull();
    expect(cause(none, second(3, "open"))).toBe("behind");
    expect(cause(none, second(3, "open"), read(3))).toBeNull();
    // Answered between the two: the message is the next one again.
    expect(cause(none, second(3, "open"), read(2))).toBeNull();
    expect(cause(none, second(4, "open"), read(2))).toBe("behind");
  });

  it("052 EARS-10: a newer version in the heartbeat asks for a read, the same or an older one does not", () => {
    expect(cause(none, beat(0))).toBeNull();
    expect(cause(none, beat(1))).toBe("behind");
    expect(cause(none, beat(1), read(1))).toBeNull();
    // The message caught up before the read.
    expect(cause(none, beat(1), message(1, "open"))).toBeNull();
    expect(cause(none, message(1, "open"), beat(0))).toBeNull();
    expect(cause(none, message(1, "open"), beat(1))).toBeNull();
  });

  it("052 EARS-10: an open poll with a deadline is read when the time has run out, one without is not", () => {
    const limited = {
      poll: poll("open", { closesAt: "2026-12-25T10:03:00.000Z" }),
    };
    expect(cause(read(1))).toBeNull();
    expect(cause(read(1, limited))).toBe("deadline");
    expect(cause(read(1, limited), message(2, "closed"), read(2))).toBeNull();
    // The read past the deadline: closed before its row is settled.
    expect(
      cause(
        read(1, limited),
        read(1, {
          poll: poll("closed", { closesAt: limited.poll.closesAt }),
          results: counted(1),
        }),
      ),
    ).toBeNull();
    expect(roomPollDeadlineIn(after(read(1, limited)), NOW)).toBe(180_000);
    expect(roomPollDeadlineIn(after(read(1)), NOW)).toBe(0);
  });
});

describe("052 room poll model — when to read", () => {
  it("052 EARS-10: a common cause is spread, a repeat after a failure backs off up to 30 seconds", () => {
    expect(roomPollReadDelay("refused", 0, 1)).toBe(0);
    expect(roomPollReadDelay("reopened", 0, 0)).toBe(0);
    expect(roomPollReadDelay("reopened", 0, 1)).toBe(3_000);
    expect(roomPollReadDelay("closed", 0, 1)).toBe(10_000);
    expect(roomPollReadDelay("behind", 0, 0)).toBe(0);
    expect(roomPollReadDelay("behind", 0, 1)).toBe(3_000);
    expect(roomPollReadDelay("reconnected", 0, 0)).toBe(0);
    expect(roomPollReadDelay("reconnected", 0, 1)).toBe(3_000);
    expect(roomPollReadDelay("deadline", 0, 0)).toBe(2_000);
    expect(roomPollReadDelay("deadline", 0, 1)).toBe(5_000);
    expect(roomPollReadDelay("no channel", 0, 0)).toBe(0);
    expect(roomPollReadDelay("no channel", 0, 1)).toBe(30_000);
    expect(roomPollReadDelay("no channel", 1, 0)).toBe(30_000);
    expect(roomPollReadDelay("no channel", 9, 1)).toBe(30_000);
    for (const cause of ["refused", "reopened", "closed"] as const) {
      expect(roomPollReadDelay(cause, 1, 0)).toBeGreaterThan(0);
      expect(roomPollReadDelay(cause, 1, 1)).toBeGreaterThan(
        roomPollReadDelay(cause, 1, 0),
      );
      expect(roomPollReadDelay(cause, 50, 1)).toBe(30_000);
    }
  });
});
