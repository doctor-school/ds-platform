import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DrizzleHandle } from "@ds/db";
import type { CentrifugoChatGateway } from "../room-channel/chat.gateway.js";
import { EventPollLiveResults } from "./event-poll-live-results.js";
import type {
  EventPollsRepository,
  PollWithResults,
} from "./event-polls.repository.js";

const BEAT_MS = 5_000;

describe("052 the beat of live results", () => {
  const openPolls = vi.fn<EventPollsRepository["openPolls"]>();
  const closedInHiddenEvents =
    vi.fn<EventPollsRepository["closedInHiddenEvents"]>();
  const publishPollResults =
    vi.fn<CentrifugoChatGateway["publishPollResults"]>();
  let live: EventPollLiveResults;

  const create = (enabled = true) =>
    new EventPollLiveResults(
      {
        transaction: (work: (tx: unknown) => Promise<unknown>) => work({}),
      } as unknown as DrizzleHandle["db"],
      {
        openPolls,
        closedInHiddenEvents,
        roomState: async () => ({
          version: 1,
          showVoters: false,
          asOf: new Date(),
        }),
        shown: async () =>
          ({ options: [], voters: 0 }) as unknown as PollWithResults,
      } as unknown as EventPollsRepository,
      { enabled, publishPollResults } as unknown as CentrifugoChatGateway,
    );
  const open = (id: string, closesAt: Date | null = null) => ({
    id,
    eventId: `event of ${id}`,
    closesAt,
    showVoters: false,
  });
  /** The polls whose results were sent, in order. */
  const sent = () => publishPollResults.mock.calls.map(([, m]) => m.pollId);

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-28T10:00:00Z") });
    openPolls.mockReset().mockResolvedValue([]);
    closedInHiddenEvents.mockReset().mockResolvedValue([]);
    publishPollResults.mockReset().mockResolvedValue(undefined);
    live = create();
  });

  afterEach(() => {
    live.onModuleDestroy();
    vi.useRealTimers();
  });

  it("052 EARS-9: a second start adds no second beat", async () => {
    openPolls.mockResolvedValue([open("a")]);
    live.start();
    live.start();
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS);
    expect(sent()).toEqual(["a", "a", "a"]);
  });

  it("052 EARS-9: a beat that outlasts the pause is never joined by another, and the rhythm goes on after it", async () => {
    openPolls.mockResolvedValue([open("a")]);
    let arrive!: () => void;
    publishPollResults.mockReturnValueOnce(
      new Promise((resolve) => (arrive = resolve)),
    );
    live.start();
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS + 1_000);
    expect(openPolls).toHaveBeenCalledTimes(1);
    arrive();
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    expect(sent()).toEqual(["a", "a"]);
  });

  it("052 EARS-9: a failed read and a failed publication stop neither the rhythm nor the other rooms", async () => {
    openPolls.mockResolvedValue([open("a"), open("b")]);
    openPolls.mockRejectedValueOnce(new Error("no connection"));
    publishPollResults.mockRejectedValueOnce(new Error("no channel"));
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual([]);
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    expect(sent()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    expect(sent()).toEqual(["a", "b", "a", "b"]);
  });

  it("052 EARS-9: a closing is followed by one message, sent again only if it failed", async () => {
    closedInHiddenEvents.mockResolvedValue([
      { id: "a", eventId: "event of a", transitions: 2 },
    ]);
    publishPollResults.mockRejectedValueOnce(new Error("no channel"));
    live.start();
    await vi.advanceTimersByTimeAsync(4 * BEAT_MS);
    expect(sent()).toEqual(["a", "a"]);
    // Opened and closed again since.
    closedInHiddenEvents.mockResolvedValue([
      { id: "a", eventId: "event of a", transitions: 4 },
    ]);
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS);
    expect(sent()).toEqual(["a", "a", "a"]);
  });

  it("052 EARS-9: a poll past its deadline gets nothing until its closing is settled", async () => {
    openPolls.mockResolvedValue([open("a", new Date(Date.now() + BEAT_MS))]);
    live.start();
    await vi.advanceTimersByTimeAsync(3 * BEAT_MS);
    expect(sent()).toEqual(["a"]);
  });

  it("052 EARS-9: closings are looked for only for a minute after a poll was open, opened or closed", async () => {
    live.start();
    await vi.advanceTimersByTimeAsync(60_000);
    closedInHiddenEvents.mockClear();
    openPolls.mockClear();
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS);
    expect(closedInHiddenEvents).not.toHaveBeenCalled();
    expect(openPolls).toHaveBeenCalledTimes(2);

    live.watchClosings();
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    expect(closedInHiddenEvents).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    closedInHiddenEvents.mockClear();

    openPolls.mockResolvedValueOnce([open("a")]);
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS);
    expect(closedInHiddenEvents).toHaveBeenCalledTimes(2);
  });

  it("052 EARS-9: a stopping server and one without a live channel have no beat", async () => {
    openPolls.mockResolvedValue([open("a")]);
    live.start();
    live.onModuleDestroy();
    live.start();
    const off = create(false);
    off.start();
    await vi.advanceTimersByTimeAsync(2 * BEAT_MS);
    // The stop came before the first message of the first beat.
    expect(sent()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
