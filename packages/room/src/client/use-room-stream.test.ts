import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig, RoomStream } from "@ds/schemas";

import { RoomApiError } from "./room-api";
import { forgetPageTokens, useRoomStream } from "./use-room-stream";

const HOUR = 3_600;
const TTL = 12 * HOUR;

const kinescope = (token: string, expiresInSec = TTL): RoomStream => ({
  provider: "kinescope",
  embedRef: "live-1",
  viewerToken: { value: token, expiresInSec },
});
const config = (stream: RoomStream | null, streamVersion = 1) =>
  ({ stream, streamVersion }) as unknown as RoomConfig;

function setup(stream: RoomStream | null = kinescope("T1")) {
  const readRoom = vi.fn<() => Promise<RoomConfig>>();
  const onRoomClosed = vi.fn();
  const onAccessRefused = vi.fn();
  const view = renderHook(() =>
    useRoomStream({
      stream,
      streamVersion: 1,
      readRoom,
      onRoomClosed,
      onAccessRefused,
    }),
  );
  return {
    ...view,
    readRoom,
    onRoomClosed,
    onAccessRefused,
    next: () => view.result.current.streamForNewPlayer(),
  };
}

describe("006 EARS-22 the token every new player of the room is created with", () => {
  beforeEach(() => {
    forgetPageTokens();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("006 EARS-22: a token with two minutes left is used without a read, with less the room is read first", async () => {
    const room = setup();
    expect(await room.next()).toEqual(kinescope("T1"));
    vi.advanceTimersByTime((TTL - 120) * 1000);
    expect(await room.next()).toEqual(kinescope("T1"));
    expect(room.readRoom).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    room.readRoom.mockResolvedValue(config(kinescope("T2")));
    expect(await room.next()).toEqual(kinescope("T2"));
    expect(await room.next()).toEqual(kinescope("T2"));
    expect(room.readRoom).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-22: a wrong or a changed clock of the viewer changes nothing", async () => {
    const room = setup();
    await room.next();
    vi.setSystemTime(new Date("2031-01-01T00:00:00Z"));
    expect(await room.next()).toEqual(kinescope("T1"));
    vi.setSystemTime(new Date("2001-01-01T00:00:00Z"));
    vi.advanceTimersByTime(TTL * 1000);
    room.readRoom.mockResolvedValue(config(kinescope("T2")));
    expect(await room.next()).toEqual(kinescope("T2"));
  });

  it("006 EARS-22: a token just read is used as it is, however short, and only once", async () => {
    const room = setup(kinescope("T1", 60));
    expect(await room.next()).toEqual(kinescope("T1", 60));
    room.readRoom.mockResolvedValueOnce(config(kinescope("T2", 60)));
    expect(await room.next()).toEqual(kinescope("T2", 60));
    room.readRoom.mockResolvedValueOnce(config(kinescope("T3", 60)));
    expect(await room.next()).toEqual(kinescope("T3", 60));
    expect(room.readRoom).toHaveBeenCalledTimes(2);
  });

  it("006 EARS-22: a stream without a token has nothing to renew", async () => {
    const stream: RoomStream = { ...kinescope("T1"), viewerToken: null };
    const room = setup(stream);
    await room.next();
    vi.advanceTimersByTime(TTL * 2000);
    expect(await room.next()).toEqual(stream);
    expect(room.readRoom).not.toHaveBeenCalled();
  });

  it("006 EARS-22: a new token alone changes no stream of the room", async () => {
    const room = setup(kinescope("T1", 60));
    await room.next();
    const before = room.result.current.stream;
    room.readRoom.mockResolvedValue(config(kinescope("T2")));
    await room.next();
    room.rerender();
    expect(room.result.current.stream).toBe(before);
  });

  it("006 EARS-22: a refusal that names the end of the event ends the room and gives no player", async () => {
    const room = setup(kinescope("T1", 60));
    await room.next();
    room.readRoom.mockRejectedValue(new RoomApiError(409, "room", "ended"));
    expect(await room.next()).toBe("none");
    expect(room.onRoomClosed).toHaveBeenCalledTimes(1);
    expect(room.onAccessRefused).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])(
    "006 EARS-22: a refusal %i leads to the access branch and gives no player",
    async (status) => {
      const room = setup(kinescope("T1", 60));
      await room.next();
      room.readRoom.mockRejectedValue(new RoomApiError(status, "room"));
      expect(await room.next()).toBe("none");
      expect(room.onAccessRefused).toHaveBeenCalledTimes(1);
      expect(room.onRoomClosed).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["the network", new TypeError("Failed to fetch")],
    ["the server", new RoomApiError(503, "room")],
    ["a conflict that names no end", new RoomApiError(409, "room")],
  ])(
    "006 EARS-22: a read that %s failed is only a failed attempt; the next one reads again",
    async (_, error) => {
      const room = setup(kinescope("T1", 60));
      await room.next();
      room.readRoom.mockRejectedValueOnce(error);
      expect(await room.next()).toBe("failed");
      expect(room.onRoomClosed).not.toHaveBeenCalled();
      expect(room.onAccessRefused).not.toHaveBeenCalled();
      room.readRoom.mockResolvedValueOnce(config(kinescope("T2")));
      expect(await room.next()).toEqual(kinescope("T2"));
    },
  );

  it("006 EARS-22: a read that names another stream gives the room that stream, never its token to the old player", async () => {
    const room = setup(kinescope("T1", 60));
    await room.next();
    const other: RoomStream = { ...kinescope("T2", 60), embedRef: "live-2" };
    room.readRoom.mockResolvedValue(config(other));
    await act(async () => {
      expect(await room.next()).toBe("none");
    });
    expect(room.result.current.stream).toBe(other);
    expect(await room.next()).toEqual(other);
    expect(room.readRoom).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-26: the question whether the room is open is a read of it, and its fresh token serves the next player", async () => {
    const room = setup();
    await room.next();
    const ask = () => room.result.current.askRoomStatus();
    room.readRoom.mockResolvedValueOnce(config(kinescope("T2")));
    expect(await ask()).toBe("not-closed");
    expect(await room.next()).toEqual(kinescope("T2"));
    expect(room.readRoom).toHaveBeenCalledTimes(1);

    room.readRoom.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await ask()).toBe("not-closed");
    room.readRoom.mockRejectedValueOnce(new RoomApiError(409, "room", "ended"));
    expect(await ask()).toBe("closed");
    expect(room.onRoomClosed).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-23: a question that the gate refuses leads to the access branch and leaves the status unknown", async () => {
    const room = setup();
    room.readRoom.mockRejectedValue(new RoomApiError(403, "room"));
    expect(await room.result.current.askRoomStatus()).toBe("unknown");
    expect(room.onAccessRefused).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-22: a room mounted again with the props of its first mount reads the room before its player", async () => {
    const stream = kinescope("T-of-the-page");
    const first = setup(stream);
    expect(await first.next()).toEqual(stream);
    first.unmount();
    const again = setup(structuredClone(stream));
    again.readRoom.mockResolvedValue(config(kinescope("T2")));
    expect(await again.next()).toEqual(kinescope("T2"));
    expect(again.readRoom).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-22: a player that must have a fresh token is not given the held one", async () => {
    const room = setup();
    await room.next();
    room.readRoom.mockResolvedValue(config(kinescope("T2")));
    expect(await room.result.current.streamForNewPlayer(true)).toEqual(
      kinescope("T2"),
    );
  });

  it("006 EARS-23: a hidden tab asks nothing", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const room = setup();
    expect(await room.result.current.askRoomStatus()).toBe("unknown");
    expect(room.readRoom).not.toHaveBeenCalled();
    hidden.mockRestore();
  });

  it("006 EARS-22: a room left while it was being read is sent nowhere", async () => {
    const room = setup(kinescope("T1", 60));
    await room.next();
    room.readRoom.mockRejectedValue(new RoomApiError(401, "room"));
    const asked = room.next();
    room.unmount();
    expect(await asked).toBe("none");
    expect(room.onAccessRefused).not.toHaveBeenCalled();
  });
});

describe("006 EARS-25 the room follows a change of its stream", () => {
  const youtube = (embedRef: string): RoomStream => ({
    provider: "youtube",
    embedRef,
    viewerToken: null,
  });
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const hear = (room: ReturnType<typeof setup>, version: number) =>
    act(() => room.result.current.versionHeard(version));

  beforeEach(() => {
    forgetPageTokens();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("006 EARS-25: a newer version is read once after the random delay, however often it is heard", async () => {
    const room = setup(youtube("one"));
    room.readRoom.mockResolvedValue(config(youtube("two"), 2));
    hear(room, 2);
    hear(room, 2);
    await pass(1_499);
    expect(room.readRoom).not.toHaveBeenCalled();
    await pass(1);
    expect(room.result.current.stream).toEqual(youtube("two"));
    hear(room, 2);
    hear(room, 1);
    await pass(60_000);
    expect(room.readRoom).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-25: the same stream under a newer version leaves the player alone", async () => {
    const room = setup(youtube("one"));
    const before = room.result.current.stream;
    room.readRoom.mockResolvedValue(config(youtube("one"), 2));
    hear(room, 2);
    await pass(3_000);
    expect(room.readRoom).toHaveBeenCalledTimes(1);
    expect(room.result.current.stream).toBe(before);
  });

  it("006 EARS-25: a room that had no stream and gets one plays a stream that replaced another", async () => {
    const room = setup(null);
    expect(room.result.current.replaced).toBe(false);
    room.readRoom.mockResolvedValue(config(youtube("one"), 2));
    hear(room, 2);
    await pass(3_000);
    expect(room.result.current.stream).toEqual(youtube("one"));
    expect(room.result.current.replaced).toBe(true);
  });

  it("006 EARS-25: a hidden tab reads nothing until it is visible", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const room = setup(youtube("one"));
    room.readRoom.mockResolvedValue(config(youtube("two"), 2));
    hear(room, 2);
    await pass(60_000);
    expect(room.readRoom).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(3_000);
    expect(room.result.current.stream).toEqual(youtube("two"));
  });

  it("006 EARS-25: a failed read is repeated, each time later, and a refusal ends the repeats", async () => {
    const room = setup(youtube("one"));
    room.readRoom.mockRejectedValue(new RoomApiError(503, "room"));
    hear(room, 2);
    await pass(1_500);
    expect(room.readRoom).toHaveBeenCalledTimes(1);
    await pass(4_499);
    expect(room.readRoom).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(room.readRoom).toHaveBeenCalledTimes(2);
    room.readRoom.mockRejectedValue(new RoomApiError(409, "room", "ended"));
    await pass(60_000);
    expect(room.onRoomClosed).toHaveBeenCalledTimes(1);
    expect(room.readRoom).toHaveBeenCalledTimes(3);
  });

  it("006 EARS-25: a change heard while the room is being read is read too", async () => {
    const room = setup(youtube("one"));
    let answer!: (c: RoomConfig) => void;
    room.readRoom.mockReturnValueOnce(new Promise((done) => (answer = done)));
    hear(room, 2);
    await pass(1_500);
    hear(room, 3);
    room.readRoom.mockResolvedValueOnce(config(youtube("three"), 3));
    answer(config(youtube("two"), 2));
    await pass(3_000);
    expect(room.readRoom).toHaveBeenCalledTimes(2);
    expect(room.result.current.stream).toEqual(youtube("three"));
  });

  it("006 EARS-25: an answer that was overtaken by a newer one does not bring the earlier stream back", async () => {
    const room = setup(youtube("one"));
    let late!: (c: RoomConfig) => void;
    room.readRoom.mockReturnValueOnce(new Promise((done) => (late = done)));
    const asked = room.result.current.askRoomStatus();
    room.readRoom.mockResolvedValueOnce(config(youtube("two"), 2));
    hear(room, 2);
    await pass(3_000);
    await act(async () => {
      late(config(youtube("one"), 1));
      await asked;
    });
    expect(room.result.current.stream).toEqual(youtube("two"));
    expect(await room.next()).toEqual(youtube("two"));
  });

  it("006 EARS-25: a room that was left reads nothing more", async () => {
    const room = setup(youtube("one"));
    hear(room, 2);
    room.unmount();
    await pass(60_000);
    expect(room.readRoom).not.toHaveBeenCalled();
  });
});
