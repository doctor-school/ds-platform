import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DrizzleHandle } from "@ds/db";
import { EventPollDeadlines } from "./event-poll-deadlines.js";
import type { EventPollNews } from "./event-poll-news.js";
import type {
  EventPollsRepository,
  PollRef,
} from "./event-polls.repository.js";

const NOW = new Date("2026-12-24T10:00:00Z");
const DAY_MS = 86_400_000;
const inMs = (ms: number) => new Date(Date.now() + ms);

describe("052 poll deadlines", () => {
  /** The open polls with a deadline, as the database holds them. */
  let stored: Map<string, Date>;
  const settled: string[] = [];
  /** The polls whose closing the rooms were told about. */
  const told: string[] = [];
  const settleExpired = vi.fn<EventPollsRepository["settleExpired"]>();
  const openDeadlines = vi.fn<EventPollsRepository["openDeadlines"]>();
  let deadlines: EventPollDeadlines;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    stored = new Map();
    settled.length = 0;
    told.length = 0;
    settleExpired.mockReset().mockImplementation(async (_tx, target, now) => {
      const id = (target as { pollId: string }).pollId;
      const closesAt = stored.get(id);
      if (closesAt && closesAt <= now) {
        stored.delete(id);
        settled.push(id);
        return [{ id, eventId: `event of ${id}` }];
      }
      return [];
    });
    openDeadlines
      .mockReset()
      .mockImplementation(async (id) =>
        [...stored]
          .filter(([pollId]) => id === undefined || pollId === id)
          .map(([pollId, closesAt]) => ({ pollId, closesAt })),
      );
    const db = {
      transaction: (work: (tx: unknown) => Promise<unknown>) => work({}),
    };
    deadlines = new EventPollDeadlines(
      db as unknown as DrizzleHandle["db"],
      { settleExpired, openDeadlines } as unknown as EventPollsRepository,
      {
        describe: async (_tx: unknown, polls: unknown[]) => polls,
        publish: (news: PollRef[]) => told.push(...news.map((p) => p.id)),
      } as unknown as EventPollNews,
    );
  });

  afterEach(() => {
    deadlines.onModuleDestroy();
    vi.useRealTimers();
  });

  function openPoll(id: string, closesAt: Date): void {
    stored.set(id, closesAt);
    deadlines.arm(id, closesAt);
  }

  it("052 EARS-4: a poll is closed at its deadline and not before", async () => {
    openPoll("a", inMs(180_000));
    await vi.advanceTimersByTimeAsync(179_999);
    expect(settleExpired).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual(["a"]);
    expect(told).toEqual(["a"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("052 EARS-4: after a start every open poll is closed at its own deadline, a past one at once", async () => {
    stored.set("past", inMs(-60_000)).set("next", inMs(1_000));
    await deadlines.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(["past"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toEqual(["past", "next"]);
  });

  it("052 EARS-2: a poll opened again is closed at the new deadline, not at the old one", async () => {
    openPoll("a", inMs(60_000));
    // Another process, or an opening whose own timer was not armed.
    stored.set("a", inMs(90_000));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toEqual(["a"]);
  });

  it("052 EARS-4: a failed closing is tried again until it succeeds", async () => {
    openPoll("a", inMs(1_000));
    settleExpired.mockRejectedValueOnce(new Error("no connection"));
    openDeadlines.mockRejectedValueOnce(new Error("no connection"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(settled).toEqual(["a"]);
  });

  it("052 EARS-4: a start that cannot read the polls is tried again", async () => {
    stored.set("a", inMs(2_000));
    openDeadlines.mockRejectedValueOnce(new Error("no connection"));
    await expect(deadlines.start()).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(5_001);
    expect(settled).toEqual(["a"]);
  });

  it("052 EARS-4: a deadline beyond the longest timer does not fire at once", async () => {
    openPoll("a", inMs(30 * DAY_MS));
    await vi.advanceTimersByTimeAsync(29 * DAY_MS);
    expect(settled).toEqual([]);
    expect(settleExpired.mock.calls.length).toBeLessThan(3);
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(settled).toEqual(["a"]);
  });

  it("052 EARS-4: a stopping server keeps no timer and arms none", async () => {
    openPoll("a", inMs(1_000));
    deadlines.onModuleDestroy();
    openPoll("b", inMs(1_000));
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(settleExpired).not.toHaveBeenCalled();
  });
});
