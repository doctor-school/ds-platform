// One viewer of the room for `room-polls`: what `RoomPollProvider`,
// `PresenceHeartbeat` and the connection of `RoomChat` in packages/room do, without
// React. The rules themselves — which news wins, what needs a read, after what
// delay — are not written again here: they are the room's own pure model, which Node
// loads as it is (type stripping, on by default in the Node versions of this repo).

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  EMPTY_ROOM_POLL,
  roomPollDeadlineIn,
  roomPollOwnRepeats,
  roomPollReadCause,
  roomPollReadDelay,
  roomPollReducer,
  roomPollView,
} from "../../packages/room/src/model/room-poll-model.ts";
import { sleep } from "./lib.mjs";

/** centrifuge-js: `minReconnectDelay`, `maxReconnectDelay` and its full jitter. */
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 20_000;
const reconnectDelay = (attempt, random) =>
  Math.min(
    RECONNECT_MAX_MS,
    RECONNECT_MIN_MS +
      random * Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt),
  );

/** A person presses «Повторить» a little later, and not for ever. */
const VOTE_TRIES = 5;
const REPEAT_WITHIN_MS = 1_000;

/**
 * How long a viewer who entered `elapsedMs` after the first one waits for the second
 * beat, so that it falls on the viewer's own `phase` (0 to 1) of the interval common
 * to the room. Without the entry time a long entry would stretch the beats.
 */
export function nextBeatDelay(phase, elapsedMs, intervalMs) {
  const left = (phase * intervalMs - elapsedMs) % intervalMs;
  return left > 0 ? left : left + intervalMs;
}

/** The answer to a vote as `readVoteAnswer` of packages/room reads it. */
function voteOutcome({ ok, status, json }) {
  if (ok && json?.ownVote) return { kind: "accepted", ...json };
  if (status === 409 && json?.code === "poll-closed")
    return { kind: json.code };
  if (status === 409 && json?.code === "already-voted" && json.ownVote)
    return { kind: json.code, ownVote: json.ownVote, results: json.results };
  return { kind: "unconfirmed" };
}

/**
 * `transport`: `readPoll()`, `beat()`, `vote({pollId, optionIds, key})`, each
 * resolving `{ok, status, ms, json}` and never rejecting; `connect({onPublication,
 * onClose})`, resolving once subscribed to the room channel, rejecting otherwise.
 */
export class RoomPollViewer {
  constructor({
    transport,
    random = Math.random,
    now = () => performance.now(),
  }) {
    this.transport = transport;
    this.random = random;
    this.now = now;
    this.model = EMPTY_ROOM_POLL;
    this.left = false;

    this.channelUp = false;
    this.channelEverUp = false;
    this.channelLosses = 0;
    this.connectRefused = false;
    this.connection = null;
    /** Told of a version by a message of the channel, not by a read. */
    this.heardByMessage = false;

    this.lastReadFailed = false;
    this.reads = { ok: 0, failed: 0 };
    /** `{sentAt, ok, status, ms, versionUnknown}` */
    this.beats = [];
    this.seenAt = new Map();
    this.seenWaiters = new Map();
    this.changeWaiters = new Set();

    this.beatTimer = null;
    this.blindTimer = null;
    this.reconnectionReadTimer = null;
    this.cause = { timer: null, key: null, need: null, tries: 0 };
    this.inFlight = new Set();
  }

  /** The entry has been read, the first beat accepted, the channel tried. */
  get ready() {
    return (
      this.reads.ok >= (this.channelEverUp ? 2 : 1) &&
      this.beats.some((b) => b.ok) &&
      (this.channelUp || this.connectRefused)
    );
  }

  /**
   * The first beat goes out at once and the next after `firstBeatInMs`: people came
   * at different times, so the beats of a real room are spread over the interval.
   */
  enter({ intervalSeconds, firstBeatInMs }) {
    this.#read();
    this.#beat();
    const next = (delay) => {
      this.beatTimer = setTimeout(() => {
        this.#beat();
        next(intervalSeconds * 1_000);
      }, delay);
    };
    next(firstBeatInMs);
    void this.#stayConnected();
    this.#plan();
  }

  /** Stops everything and waits for the requests on their way. */
  async leave() {
    this.left = true;
    for (const timer of [
      this.beatTimer,
      this.blindTimer,
      this.reconnectionReadTimer,
      this.cause.timer,
    ])
      clearTimeout(timer);
    await this.connection?.close().catch(() => {});
    await Promise.all(this.inFlight);
  }

  // --- what is on the screen ------------------------------------------------

  /** When the open poll came on the screen, by the generator's clock; else null. */
  openPollSeenAt(pollId) {
    return this.seenAt.get(pollId) ?? null;
  }

  /** Resolves with that time; stays pending while the poll is not seen. */
  seesOpenPoll(pollId) {
    const seenAt = this.openPollSeenAt(pollId);
    if (seenAt !== null) return Promise.resolve(seenAt);
    return new Promise((resolve) => this.seenWaiters.set(pollId, resolve));
  }

  /** The results of a closed poll by option id; null while there are none. */
  finalPercents(pollId) {
    const { poll, memory } = this.model;
    if (poll?.id !== pollId || poll.state !== "closed") return null;
    const results = memory[pollId]?.results;
    if (!results) return null;
    return Object.fromEntries(
      results.percents.map(({ optionId, percent }) => [optionId, percent]),
    );
  }

  /** Resolves when the final percents are on the screen. */
  async seesFinalPercents(pollId) {
    while (this.finalPercents(pollId) === null)
      await new Promise((resolve) => this.changeWaiters.add(resolve));
  }

  // --- the vote --------------------------------------------------------------

  /**
   * Votes, and repeats an unconfirmed vote with the same key and choice. With
   * `loseFirstAnswer` the first answer is timed and then thrown away, as if it had
   * never come.
   */
  async vote(pollId, optionIds, { loseFirstAnswer = false } = {}) {
    const key = randomUUID();
    const vote = {
      sentAt: this.now(),
      answersMs: [],
      statuses: [],
      keys: [],
      accepted: null,
      repeatedSameKey: false,
    };
    this.#apply({ type: "select", pollId, selected: optionIds });
    for (let tries = 0; tries < VOTE_TRIES && !this.left; tries += 1) {
      if (tries > 0) {
        await sleep(this.random() * REPEAT_WITHIN_MS);
        // The model would let go of the attempt if a read has found the vote
        // meanwhile; the repeat is sent all the same, for the server's sake.
        vote.repeatedSameKey = true;
      }
      this.#apply({ type: "send", pollId, newKey: key });
      const answer = await this.#track(
        this.transport.vote({ pollId, optionIds, key }),
      );
      const outcome = voteOutcome(answer);
      vote.statuses.push(answer.status);
      vote.answersMs.push(
        outcome.kind === "unconfirmed" ? Infinity : answer.ms,
      );
      if (loseFirstAnswer && tries === 0) {
        this.#apply({
          type: "outcome",
          pollId,
          outcome: { kind: "unconfirmed" },
        });
        continue;
      }
      this.#apply({ type: "outcome", pollId, outcome });
      if (outcome.kind === "unconfirmed") continue;
      vote.accepted = outcome.ownVote?.optionIds ?? null;
      break;
    }
    return vote;
  }

  // --- the room's own work ----------------------------------------------------

  #track(promise) {
    this.inFlight.add(promise);
    void promise.finally(() => this.inFlight.delete(promise));
    return promise;
  }

  #apply(action) {
    this.model = roomPollReducer(this.model, action);
    const view = roomPollView(this.model);
    if (view?.state.phase === "open" && !this.seenAt.has(view.id)) {
      const seenAt = this.now();
      this.seenAt.set(view.id, seenAt);
      this.seenWaiters.get(view.id)?.(seenAt);
      this.seenWaiters.delete(view.id);
    }
    for (const resolve of this.changeWaiters) resolve();
    this.changeWaiters.clear();
    this.#plan();
    for (const pollId of roomPollOwnRepeats(this.model)) this.#repeat(pollId);
  }

  /** EARS-7 — the room repeats a vote not confirmed at the closing, once. */
  #repeat(pollId) {
    this.#apply({ type: "send", pollId, newKey: randomUUID(), byRoom: true });
    const { attempt, selected } = this.model.memory[pollId];
    if (!attempt) return;
    void this.#track(
      this.transport.vote({ pollId, optionIds: selected, key: attempt.key }),
    ).then((answer) =>
      this.#apply({ type: "outcome", pollId, outcome: voteOutcome(answer) }),
    );
  }

  #read() {
    if (this.left) return;
    void this.#track(this.transport.readPoll()).then((answer) => {
      this.lastReadFailed = !answer.ok;
      this.reads[answer.ok ? "ok" : "failed"] += 1;
      // A finished read sets the next one for what it has not settled.
      this.cause.key = null;
      if (answer.ok)
        this.#apply({
          type: "read",
          read: answer.json,
          receivedAt: Date.now(),
        });
      else this.#plan();
    });
  }

  #beat() {
    if (this.left) return;
    const sentAt = this.now();
    void this.#track(this.transport.beat()).then(({ ok, status, ms, json }) => {
      const version = json?.pollVersion ?? null;
      this.beats.push({
        sentAt,
        ok,
        status,
        ms,
        versionUnknown: ok && version === null,
      });
      if (version !== null) this.#apply({ type: "beat", version });
    });
  }

  /** Sets and clears the timers of the reads that are due later. */
  #plan() {
    if (this.left) return;
    const blind = !this.channelUp || this.lastReadFailed;
    if (!blind) {
      clearTimeout(this.blindTimer);
      this.blindTimer = null;
    } else if (this.blindTimer === null) {
      const next = (tries) => {
        this.blindTimer = setTimeout(
          () => {
            // The next one first: the answer to this read may end the blindness.
            next(tries + 1);
            this.#read();
          },
          roomPollReadDelay("no channel", tries, this.random()),
        );
      };
      next(0);
    }

    const cause = roomPollReadCause(this.model);
    const need = cause && `${cause}:${this.model.heard}`;
    if (this.cause.key === (need ?? "none")) return;
    clearTimeout(this.cause.timer);
    this.cause.key = need ?? "none";
    if (cause === null) return;
    if (this.cause.need !== need) {
      this.cause.need = need;
      this.cause.tries = 0;
    }
    this.cause.timer = setTimeout(
      () => {
        this.cause.tries += 1;
        this.#read();
      },
      (cause === "deadline" ? roomPollDeadlineIn(this.model, Date.now()) : 0) +
        roomPollReadDelay(cause, this.cause.tries, this.random()),
    );
  }

  async #stayConnected() {
    for (let attempt = 0; !this.left;) {
      let closed;
      const untilClosed = new Promise((resolve) => (closed = resolve));
      try {
        const connection = await this.transport.connect({
          onPublication: (data) => this.#receive(data),
          onClose: closed,
        });
        this.connection = connection;
        if (this.left) return void connection.close().catch(() => {});
        attempt = 0;
        this.#subscribed();
        await untilClosed;
        this.channelUp = false;
        if (this.left) return;
        this.channelLosses += 1;
      } catch {
        this.connectRefused = true;
      }
      this.#plan();
      await sleep(reconnectDelay(attempt, this.random()));
      attempt += 1;
    }
  }

  /** The first subscription reads at once; a returned channel, after a spread. */
  #subscribed() {
    const first = !this.channelEverUp;
    this.channelUp = this.channelEverUp = true;
    this.#plan();
    if (first) return this.#read();
    this.reconnectionReadTimer ??= setTimeout(
      () => {
        this.reconnectionReadTimer = null;
        this.#read();
      },
      roomPollReadDelay("reconnected", 0, this.random()),
    );
  }

  #receive(data) {
    if (data?.type === "poll-state") {
      this.heardByMessage ||= data.version > this.model.heard;
      this.#apply({ type: "message", message: data, receivedAt: Date.now() });
    } else if (data?.type === "poll-results")
      this.#apply({
        type: "results",
        pollId: data.pollId,
        results: data.results,
      });
  }
}
