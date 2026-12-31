import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "@ds/schemas";

import { ROOM_COPY_RU, ROOM_FORMATTERS_RU } from "./copy/room-copy-ru";
import { forgetPageTokens } from "./client/use-room-stream";
import { RoomShell } from "./room-shell";
import {
  installFakeKinescope,
  LIVE,
  RECORDING,
} from "./testing/fake-kinescope";

/**
 * 006 EARS-20…EARS-26 — a room on Kinescope as the shell wires it: the player,
 * the heartbeat, the clock of the start and the reads of the room together.
 */

const START = Date.parse("2026-12-30T16:00:00.000Z");
const N = 60;
const copy = { ...ROOM_COPY_RU, ...ROOM_FORMATTERS_RU };

const grant = (token: string, expiresInSec = 43_200): RoomConfig => ({
  eventId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  heartbeatIntervalSeconds: N,
  liveAt: null,
  presenceCount: 1,
  stream: {
    provider: "kinescope",
    embedRef: "live-1",
    viewerToken: { value: token, expiresInSec },
  },
  streamVersion: 1,
  chat: null,
});

const reply = (status: number, body: unknown) =>
  ({
    ok: status < 300,
    status,
    json: async () => body,
  }) as unknown as Response;

let kinescope: ReturnType<typeof installFakeKinescope>;
let calls: { path: string; method: string; body: unknown; at: number }[] = [];
let closed = false;
/** The layout: a phone draws the eyebrow, a desktop does not mount twice. */
let desktop = false;
let roomAnswer: () => Response | Promise<Response>;

beforeEach(() => {
  forgetPageTokens();
  vi.useFakeTimers({ now: START });
  vi.spyOn(Math, "random").mockReturnValue(0);
  kinescope = installFakeKinescope();
  calls = [];
  closed = false;
  desktop = false;
  roomAnswer = () => reply(200, grant("T2"));
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: desktop,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const playlist = kinescope.cdn.answer(url);
      if (playlist) return playlist;
      const path = url.split("/").pop()!;
      calls.push({
        path,
        method: init.method ?? "GET",
        body: init.body,
        at: Date.now(),
      });
      if (closed) return reply(409, { state: "ended" });
      if (path === "heartbeat")
        return reply(200, {
          eventId: grant("").eventId,
          beatAt: new Date().toISOString(),
          presenceCount: 1,
          pollVersion: 0,
          streamVersion: 1,
        });
      if (path === "room") return roomAnswer();
      return reply(503, {});
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pass = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const finish = async () => {
  act(() => kinescope.last().finish());
  // The playlist first, then the question about the room.
  await pass();
  await pass();
};
const say = async (event: string, data?: object) => {
  act(() => kinescope.last().say(event, data));
  await pass();
};
async function enter(config = grant("T1"), startsAt = START) {
  const view = render(
    <RoomShell
      slug="hsn"
      config={config}
      context={{ school: "Школа", title: "Эфир", speakers: "" }}
      startsAt={new Date(startsAt).toISOString()}
      startTime="19:00 МСК"
      renderedAt={new Date(START).toISOString()}
      displayName="Иван Петров"
      copy={copy}
      routes={{ brandHome: "/", eventPage: "/e", accountEvents: "/account" }}
    />,
  );
  await pass();
  return view;
}
const plate = () => screen.queryByTestId("room-player-waiting");
const beats = () => calls.filter((c) => c.path === "heartbeat");

describe("006 EARS-23 the waiting room as a whole", () => {
  it("006 EARS-23: before the start no part of the room says it is on; at the start the plate changes with the rest", async () => {
    await enter(grant("T1"), START + 5 * 60_000);
    await pass(10_000);
    expect(plate()).toHaveTextContent("Начало в 19:00 МСК.");
    expect(screen.getByText(copy.notStarted)).toBeInTheDocument();
    expect(screen.queryByText(copy.liveBadge)).toBeNull();
    await pass(5 * 60_000 + 10_000);
    expect(plate()).toHaveTextContent(copy.waitingSignalTitle);
    expect(screen.getByText(copy.onAir)).toBeInTheDocument();
  });

  it("006 EARS-7: a broadcast that ends with its event goes from the picture to the end card, with no waiting between", async () => {
    await enter();
    await say("Loaded", LIVE);
    await say("Playing");
    closed = true;
    act(() => kinescope.last().finish());
    expect(plate()).toBeNull();
    await pass();
    expect(plate()).toBeNull();
    await pass();
    const card = screen.getByTestId("room-player-ended");
    expect(within(card).getByText(copy.endedTitle)).toBeInTheDocument();
    expect(plate()).toBeNull();
    expect(kinescope.last().destroyed()).toBe(true);
  });
});

describe("006 EARS-23 the question of every room after the picture", () => {
  it("006 EARS-23: the rooms do not ask at once, and nothing covers the player until the answer, however late", async () => {
    await enter();
    await say("Loaded", LIVE);
    await say("Playing");
    vi.mocked(Math.random).mockReturnValue(0.9);
    let answer!: () => void;
    roomAnswer = () =>
      new Promise((done) => {
        answer = () => done(reply(200, grant("T2")));
      });
    const questions = () => calls.filter((c) => c.path === "room").length;
    await finish();
    await pass(2_699);
    expect(questions()).toBe(0);
    await pass(1);
    expect(questions()).toBe(1);
    await pass(10_000);
    expect(plate()).toBeNull();
    answer();
    await pass();
    expect(plate()).toBeInTheDocument();
  });

  it("006 EARS-23: a question that fails leaves the room waiting", async () => {
    await enter();
    await say("Loaded", LIVE);
    roomAnswer = () => reply(503, {});
    await finish();
    await pass();
    expect(plate()).toBeInTheDocument();
    expect(screen.queryByTestId("room-player-failure")).toBeNull();
  });
});

describe("006 EARS-22 a broadcast longer than its token", () => {
  it("006 EARS-22: an Error after the expiry reads the room once and retries with the new token", async () => {
    await enter();
    await say("Loaded", LIVE);
    await say("Playing");
    await pass(12 * 3_600_000 + 1);
    expect(kinescope.players).toHaveLength(1);
    expect(calls.filter((c) => c.path === "room")).toHaveLength(0);
    await say("Error");
    await pass(4_000);
    expect(calls.filter((c) => c.path === "room")).toHaveLength(1);
    expect(kinescope.players).toHaveLength(2);
    expect(kinescope.last().options.playlist[0]!.drm!.auth.token).toBe("T2");
    await say("Loaded", LIVE);
    expect(screen.queryByTestId("room-player-failure")).toBeNull();
  });

  it("006 EARS-22: «Перезапустить плеер» reads the room before it creates a player", async () => {
    await enter();
    kinescope.next.create = "refuse";
    await say("Error");
    await pass(4_000);
    await pass(4_000);
    await pass();
    const reads = () => calls.filter((c) => c.path === "room").length;
    const before = reads();
    kinescope.next.create = "answer";
    act(() => screen.getByTestId("room-player-restart").click());
    await pass();
    expect(reads()).toBe(before + 1);
    expect(kinescope.last().options.playlist[0]!.drm!.auth.token).toBe("T2");
  });

  it("006 EARS-22: a repeated read refused because the event is over ends the room and creates no player", async () => {
    desktop = true;
    await enter(grant("T1", 60));
    roomAnswer = () => reply(409, { state: "ended" });
    await pass(31_000);
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
    expect(kinescope.players).toHaveLength(1);
  });
});

describe("006 EARS-26 attendance does not know of the player", () => {
  const scenarios: Record<string, () => Promise<void>> = {
    plays: async () => {
      await say("Loaded", LIVE);
      await say("Playing");
      await pass(10 * 60_000 - 1);
    },
    "waits without a signal": () => pass(10 * 60_000 - 1),
    "is paused": async () => {
      await say("Loaded", LIVE);
      await say("Playing");
      await say("Pause");
      await pass(10 * 60_000 - 1);
    },
    "fails until only the restart is left": async () => {
      kinescope.next.create = "refuse";
      await say("Error");
      await pass(10 * 60_000 - 1);
    },
    "loses its signal and comes back": async () => {
      await say("Loaded", LIVE);
      await say("Playing");
      await pass(130_000);
      await finish();
      await pass(100_000);
      await say("Loaded", LIVE);
      await pass(370_000 - 1);
    },
    "turns out to be a recording": async () => {
      await say("Ready", RECORDING);
      await pass(10 * 60_000 - 1);
    },
  };

  it.each(Object.entries(scenarios))(
    "006 EARS-26: a player that %s leaves the same ten minutes and tells the platform nothing",
    async (_, scenario) => {
      await enter();
      await scenario();
      // The grid itself: no beat stopped, added or started anew.
      expect(beats().map((b) => (b.at - START) / 1000)).toEqual(
        Array.from({ length: 10 }, (_, i) => i * N),
      );
      for (const call of calls) expect(call.body).toBeUndefined();
      expect(
        calls.filter((c) => !["heartbeat", "poll", "room"].includes(c.path)),
      ).toEqual([]);
    },
  );

  it.each([
    ["the end of the stream", finish],
    ["an Error", () => say("Error")],
  ])(
    "006 EARS-26: a viewer who came late in a minute and leaves right after %s gets no minute from the room's question",
    async (_, happens) => {
      await pass(50_000);
      const view = await enter();
      await say("Loaded", LIVE);
      await say("Playing");
      await pass(19 * 60_000 + 20_000);
      await happens();
      expect(calls.filter((c) => c.path === "room")).toHaveLength(1);
      await pass(20_000);
      view.unmount();
      const minutes = beats().map((b) => Math.floor(b.at / 60_000));
      expect(new Set(minutes).size).toBe(20);
      expect(minutes).toHaveLength(20);
    },
  );
});
