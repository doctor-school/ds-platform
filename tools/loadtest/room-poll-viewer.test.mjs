import assert from "node:assert/strict";
import test from "node:test";
import { nextBeatDelay, RoomPollViewer } from "./room-poll-viewer.mjs";

const AT = "2026-12-28T10:00:00.000Z";
const pollView = (state = "open") => ({
  id: "poll-1",
  question: "?",
  kind: "single",
  state,
  options: [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ],
  openedAt: AT,
  closesAt: null,
  closedAt: state === "closed" ? AT : null,
  closedBy: state === "closed" ? "staff" : null,
});
const results = (asOf = AT) => ({
  asOf,
  percents: [
    { optionId: "a", percent: 60 },
    { optionId: "b", percent: 40 },
  ],
  voters: null,
});
const nothing = (version = 0) => ({
  version,
  serverNow: AT,
  poll: null,
  ownVote: null,
  results: null,
});
const opened = (version = 1) => ({ ...nothing(version), poll: pollView() });
const openMessage = {
  type: "poll-state",
  version: 1,
  serverNow: AT,
  poll: pollView(),
  openedBefore: false,
  results: null,
};

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

/** A viewer over a scripted server; `random` is 0.5 unless given. */
async function room(t, { channel = "up", random = () => 0.5 } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse(AT) });
  const world = {
    read: nothing(),
    reads: 0,
    beats: 0,
    beatVersion: 0,
    votes: [],
    answers: [],
    connects: 0,
    channel,
    live: null,
  };
  const viewer = new RoomPollViewer({
    random,
    now: () => Date.now(),
    transport: {
      readPoll: async () => {
        world.reads += 1;
        if (world.read === "fail") return { ok: false, status: 503, ms: 1 };
        return { ok: true, status: 200, ms: 1, json: world.read };
      },
      beat: async () => {
        world.beats += 1;
        return {
          ok: true,
          status: 200,
          ms: 1,
          json: { pollVersion: world.beatVersion },
        };
      },
      vote: async (vote) => {
        world.votes.push(vote);
        return (
          world.answers.shift() ?? {
            ok: true,
            status: 200,
            ms: 5,
            json: {
              ownVote: { optionIds: vote.optionIds },
              results: results(),
            },
          }
        );
      },
      connect: async (listener) => {
        world.connects += 1;
        if (world.channel !== "up") throw new Error("refused");
        world.live = listener;
        return { close: async () => listener.onClose() };
      },
    },
  });
  const pass = async (ms) => {
    // Step by step: a timer that sets the next one must be met on the way.
    for (let left = ms; left > 0; left -= 500) {
      t.mock.timers.tick(Math.min(500, left));
      await settle();
    }
  };
  t.after(() => viewer.leave());
  viewer.enter({ intervalSeconds: 60, firstBeatInMs: 20_000 });
  await settle();
  return { viewer, world, pass };
}

test("entry: one read, one beat, and a second read at the subscription", async (t) => {
  const { viewer, world, pass } = await room(t);
  assert.deepEqual([world.reads, world.beats, world.connects], [2, 1, 1]);
  assert.equal(viewer.ready, true);
  await pass(40_000);
  assert.equal(world.reads, 2, "a connected room does not poll");
  assert.equal(world.beats, 2, "the second beat is at the viewer's own phase");
  await pass(40_000);
  assert.equal(world.beats, 3);
});

test("a first opening by message is on the screen at once, without a read", async (t) => {
  const { viewer, world } = await room(t);
  world.live.onPublication(openMessage);
  assert.equal(viewer.openPollSeenAt("poll-1"), Date.parse(AT));
  assert.equal(viewer.heardByMessage, true);
  assert.equal(world.reads, 2);
});

test("a newer version in a heartbeat answer makes a read within 3 seconds", async (t) => {
  const { viewer, world, pass } = await room(t);
  world.beatVersion = 1;
  world.read = opened();
  await pass(20_000);
  assert.equal(viewer.openPollSeenAt("poll-1"), null);
  await pass(1_500);
  assert.equal(world.reads, 3);
  assert.notEqual(viewer.openPollSeenAt("poll-1"), null);
  assert.equal(viewer.heardByMessage, false);
});

test("with the channel down: a read at a random moment of 30 seconds, then every 30", async (t) => {
  const { viewer, world, pass } = await room(t, { channel: "down" });
  assert.equal(world.reads, 1);
  assert.equal(viewer.channelEverUp, false);
  world.read = opened();
  await pass(14_500);
  assert.equal(world.reads, 1);
  await pass(1_000);
  assert.equal(world.reads, 2);
  assert.notEqual(viewer.openPollSeenAt("poll-1"), null);
  await pass(30_000);
  assert.equal(world.reads, 3);
  assert.ok(world.connects > 3, "it goes on trying to connect");
});

test("a channel that comes back is one read within 3 seconds, not at once", async (t) => {
  const { viewer, world, pass } = await room(t);
  world.live.onClose();
  await settle();
  assert.equal(viewer.channelUp, false);
  await pass(1_000);
  assert.equal(viewer.channelUp, true);
  assert.equal(world.reads, 2);
  await pass(2_000);
  assert.equal(world.reads, 3);
});

test("a failed read is repeated and harms nothing", async (t) => {
  const { viewer, world, pass } = await room(t);
  world.live.onPublication({ ...openMessage, version: 3 });
  world.read = "fail";
  await pass(1_500);
  assert.equal(world.reads, 3);
  world.read = { ...opened(3) };
  await pass(4_000);
  assert.ok(world.reads >= 4);
  assert.notEqual(viewer.openPollSeenAt("poll-1"), null);
});

test("a vote: the answer is kept as accepted", async (t) => {
  const { viewer, world } = await room(t);
  world.live.onPublication(openMessage);
  const vote = await viewer.vote("poll-1", ["b"]);
  assert.deepEqual(vote.accepted, ["b"]);
  assert.deepEqual(vote.answersMs, [5]);
  assert.equal(world.votes.length, 1);
});

test("a lost first answer: the same choice again under the same key, both answers timed", async (t) => {
  const { viewer, world, pass } = await room(t);
  world.live.onPublication(openMessage);
  const voting = viewer.vote("poll-1", ["a"], { loseFirstAnswer: true });
  await settle();
  assert.equal(world.votes.length, 1);
  await pass(1_000);
  const vote = await voting;
  assert.equal(world.votes.length, 2);
  assert.deepEqual(world.votes[1], world.votes[0]);
  assert.equal(vote.repeatedSameKey, true);
  assert.deepEqual(vote.accepted, ["a"]);
  assert.deepEqual(vote.answersMs, [5, 5]);
});

test("a vote with no answer is repeated, timed as never answered, and given up in the end", async (t) => {
  const { viewer, world, pass } = await room(t);
  world.live.onPublication(openMessage);
  world.answers = Array.from({ length: 9 }, () => ({
    ok: false,
    status: 503,
    ms: 5,
  }));
  const voting = viewer.vote("poll-1", ["a"]);
  await pass(30_000);
  const vote = await voting;
  assert.equal(vote.accepted, null);
  assert.ok(vote.answersMs.length > 1);
  assert.ok(vote.answersMs.every((ms) => ms === Infinity));
  assert.equal(new Set(world.votes.map((v) => v.key)).size, 1);
});

test("the server's refusals are answers: another stored choice is not the one sent", async (t) => {
  const { viewer, world } = await room(t);
  world.live.onPublication(openMessage);
  world.answers = [
    {
      ok: false,
      status: 409,
      ms: 7,
      json: {
        code: "already-voted",
        ownVote: { optionIds: ["b"] },
        results: results(),
      },
    },
  ];
  assert.deepEqual((await viewer.vote("poll-1", ["a"])).accepted, ["b"]);
  world.answers = [
    { ok: false, status: 409, ms: 7, json: { code: "poll-closed" } },
  ];
  const { viewer: late, world: other } = { viewer, world };
  assert.equal((await late.vote("poll-2", ["a"])).accepted, null);
  assert.equal(other.votes.length, 2, "a closed poll is not tried again");
});

test("final percents: only of a closed poll, and the newest ones win", async (t) => {
  const { viewer, world } = await room(t);
  world.live.onPublication(openMessage);
  await viewer.vote("poll-1", ["a"]);
  assert.equal(viewer.finalPercents("poll-1"), null);
  const newer = results("2026-12-28T10:00:09.000Z");
  newer.percents[0].percent = 61;
  world.live.onPublication({
    ...openMessage,
    version: 2,
    poll: pollView("closed"),
    openedBefore: true,
    results: newer,
  });
  world.live.onPublication({
    type: "poll-results",
    pollId: "poll-1",
    results: results("2026-12-28T10:00:05.000Z"),
  });
  assert.deepEqual(viewer.finalPercents("poll-1"), { a: 61, b: 40 });
});

test("a viewer who left makes no request", async (t) => {
  const { viewer, world, pass } = await room(t);
  await viewer.leave();
  const before = [world.reads, world.beats, world.connects];
  await pass(120_000);
  assert.deepEqual([world.reads, world.beats, world.connects], before);
});

test("the beats of a full room are even over the interval, however long the entry takes", () => {
  // 1,000 viewers at 25 a second: 40 s of entry in an interval of 60 s.
  const beats = Array.from({ length: 1_000 }, (_, i) => {
    const enteredAt = i * 40;
    const delay = nextBeatDelay((i + 1) / 1_000, enteredAt, 60_000);
    assert.ok(delay > 0 && delay <= 60_000);
    return enteredAt + delay;
  });
  for (let from = 40_000; from < 100_000; from += 10_000) {
    const inWindow = beats.filter((first) => {
      const due =
        first + Math.max(0, Math.ceil((from - first) / 60_000)) * 60_000;
      return due < from + 10_000;
    }).length;
    assert.ok(Math.abs(inWindow - 167) <= 2, `${inWindow} beats from ${from}`);
  }
});
