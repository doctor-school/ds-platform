import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig, RoomStream } from "@ds/schemas";

import type { StreamForNewPlayer } from "../client/use-room-stream";
import { ROOM_COPY_RU, ROOM_FORMATTERS_RU } from "../copy/room-copy-ru";
import {
  KINESCOPE_RETRIES_BACK_MS,
  KINESCOPE_WAITING_AFTER_MS,
  ROOM_QUESTION_SPREAD_MS,
} from "../model/kinescope-player-state";
import {
  PLAYER_MAX_AUTO_RETRIES,
  PLAYER_RETRY_DELAY_MS,
  PLAYER_WATCHDOG_MS,
  ROOM_STATUS_PROBE_WAIT_MS,
  type RoomStatusProbeAnswer,
} from "../model/room-player-state";
import {
  installFakeKinescope,
  LIVE,
  RECORDING,
} from "../testing/fake-kinescope";
import { KINESCOPE_PLAYER_LOAD_TIMEOUT_MS } from "./kinescope-frame";
import { PlayerFrame } from "./room-view";

const copy = { ...ROOM_COPY_RU, ...ROOM_FORMATTERS_RU };
const stream: RoomStream = {
  provider: "kinescope",
  embedRef: "live-1",
  viewerToken: { value: "T1", expiresInSec: 43_200 },
};
const config = { stream } as unknown as RoomConfig;

let kinescope: ReturnType<typeof installFakeKinescope>;
let hidden = false;

type Props = Partial<Parameters<typeof PlayerFrame>[0]>;
const frame = (props: Props = {}) => (
  <PlayerFrame
    config={config}
    copy={copy}
    accountEventsHref="/account/events"
    {...props}
  />
);

/** Lets the promises of a creation settle and moves the clock. */
const pass = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Kinescope finished the stream; the room has read the playlist. */
const finish = () =>
  act(async () => {
    kinescope.last().finish();
    await vi.advanceTimersByTimeAsync(0);
  });
const say = (event: string, data?: object) =>
  act(async () => {
    kinescope.last().say(event, data);
    await vi.advanceTimersByTimeAsync(0);
  });
async function open(props: Props = {}) {
  const view = render(frame(props));
  await pass();
  return view;
}

const plate = () => screen.queryByTestId("room-player-waiting");
const overlay = () => screen.queryByTestId("room-player-failure");
function expectNoFailure() {
  expect(overlay()).toBeNull();
  expect(screen.queryByTestId("room-player-suspected")).toBeNull();
  expect(screen.queryByTestId("room-player-restart")).toBeNull();
}
/** The interval with the chance pinned to its middle. */
const INTERVAL = 35_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  kinescope = installFakeKinescope();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => kinescope.cdn.answer(url)),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("006 EARS-20 the room mounts the shared Kinescope player", () => {
  it("006 EARS-20: the player gets the event id and the token, asks for the automatic start, and the room shows no outside link", async () => {
    const { container } = await open();
    expect(screen.getByTestId("room-player-kinescope")).toBeInTheDocument();
    expect(kinescope.players).toHaveLength(1);
    expect(kinescope.last().options).toMatchObject({
      url: "https://kinescope.io/live-1",
      behavior: { autoPlay: true },
      playlist: [{ drm: { auth: { token: "T1" } } }],
    });
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("006 EARS-23 the room waits for the signal", () => {
  it("006 EARS-23: an answer with no picture shows waiting after 8 seconds, never a failure, past 20 and 45 seconds too", async () => {
    await open();
    await pass(KINESCOPE_WAITING_AFTER_MS - 1);
    expect(plate()).toBeNull();
    await pass(1);
    expect(plate()).toHaveTextContent(
      "Ждём сигнал из студииВидео появится само, обновлять страницу не нужно.",
    );
    expect(screen.queryByText(copy.liveBadge)).toBeNull();
    for (let i = 0; i < 12; i += 1) {
      await pass(10_000);
      expect(plate()).toBeInTheDocument();
      expectNoFailure();
    }
  });

  it("006 EARS-23: a healthy start never shows waiting", async () => {
    await open();
    await pass(6_000);
    await say("Loaded", LIVE);
    await pass(60_000);
    expect(plate()).toBeNull();
    expect(kinescope.players).toHaveLength(1);
  });

  it("006 EARS-23: before the scheduled start the text names it, and changes at the start in the same live region", async () => {
    const view = await open({ pendingStart: "19:00 МСК" });
    await pass(KINESCOPE_WAITING_AFTER_MS);
    expect(plate()).toHaveTextContent(
      "Эфир ещё не началсяНачало в 19:00 МСК. Видео появится само, обновлять страницу не нужно.",
    );
    const region = screen.getByRole("status");
    expect(region).toContainElement(plate());
    view.rerender(frame());
    expect(plate()).toHaveTextContent("Ждём сигнал из студии");
    expect(screen.getByRole("status")).toBe(region);
  });

  it("006 EARS-23: a new player is created at the interval from the answer, the plate stays until a live picture, with no reload", async () => {
    await open();
    await pass(INTERVAL - 1);
    expect(kinescope.players).toHaveLength(1);
    const shown = plate();
    await pass(1);
    expect(kinescope.players).toHaveLength(2);
    expect(kinescope.players[0]!.destroyed()).toBe(true);
    expect(plate()).toBe(shown);
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(3);
    expect(plate()).toBe(shown);
    await say("Loaded", LIVE);
    expect(plate()).toBeNull();
    expect(kinescope.last().destroyed()).toBe(false);
    await pass(INTERVAL * 2);
    expect(kinescope.players).toHaveLength(3);
  });

  it("006 EARS-23: an attempt that fails to create a player, at once or by its budget, keeps the room waiting and spends no retry", async () => {
    await open();
    await pass(KINESCOPE_WAITING_AFTER_MS);
    const shown = plate();
    kinescope.next.create = "refuse";
    await pass(INTERVAL - KINESCOPE_WAITING_AFTER_MS);
    expect(kinescope.players).toHaveLength(2);
    kinescope.next.create = "hang";
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(3);
    await pass(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS);
    kinescope.next.create = "answer";
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(4);
    expect(plate()).toBe(shown);
    expectNoFailure();
    await say("Loaded", LIVE);
    await say("Error");
    await pass(PLAYER_RETRY_DELAY_MS);
    await say("Error");
    // Both automatic retries were still there.
    expect(screen.queryByTestId("room-player-restart")).toBeNull();
  });

  it("006 EARS-23: a player under the plate takes no focus and no click", async () => {
    await open();
    await pass(KINESCOPE_WAITING_AFTER_MS);
    const covered = () =>
      screen.getByTestId("room-player-kinescope").closest("[inert]");
    expect(covered()).not.toBeNull();
    await say("Loaded", LIVE);
    expect(covered()).toBeNull();
  });

  it("006 EARS-23: a lost signal asks for the room's status first, then waits, and the picture comes back by itself", async () => {
    let answer!: (a: RoomStatusProbeAnswer) => void;
    const probeRoomClosed = vi.fn(
      () => new Promise<RoomStatusProbeAnswer>((r) => (answer = r)),
    );
    await open({ probeRoomClosed });
    await say("Loaded", LIVE);
    await say("Playing");
    expect(probeRoomClosed).not.toHaveBeenCalled();
    await finish();
    expect(probeRoomClosed).not.toHaveBeenCalled();
    await pass(ROOM_QUESTION_SPREAD_MS);
    expect(probeRoomClosed).toHaveBeenCalledTimes(1);
    expect(plate()).toBeNull();
    await act(async () => answer("not-closed"));
    expect(plate()).toBeInTheDocument();
    expectNoFailure();
    await pass(INTERVAL);
    await say("Loaded", LIVE);
    expect(plate()).toBeNull();
  });

  it("006 EARS-23: Ended in a closed room shows the end card, never the waiting state", async () => {
    const probeRoomClosed = vi.fn(async () => "closed" as const);
    const view = await open({ probeRoomClosed });
    await say("Loaded", LIVE);
    await say("Playing");
    await finish();
    expect(plate()).toBeNull();
    view.rerender(frame({ probeRoomClosed, ended: true }));
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
    expect(plate()).toBeNull();
  });

  it("006 EARS-24: a status that does not come holds a failure no longer than its bound", async () => {
    await open({ probeRoomClosed: () => new Promise(() => undefined) });
    await say("Loaded", LIVE);
    await say("Error");
    await pass(ROOM_STATUS_PROBE_WAIT_MS - 1);
    expect(overlay()).toBeNull();
    await pass(1);
    expect(overlay()).toBeInTheDocument();
  });

  it("006 EARS-23: a signal lost in a hidden tab is asked about on return; a plate already shown does not blink then", async () => {
    const probeRoomClosed = vi.fn(
      async (): Promise<RoomStatusProbeAnswer> => "not-closed",
    );
    await open({ probeRoomClosed });
    await say("Loaded", LIVE);
    hidden = true;
    await finish();
    await pass(5_000);
    expect(probeRoomClosed).not.toHaveBeenCalled();
    expect(plate()).toBeNull();
    hidden = false;
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(ROOM_QUESTION_SPREAD_MS);
    expect(probeRoomClosed).toHaveBeenCalledTimes(1);
    const shown = plate();
    expect(shown).toBeInTheDocument();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass();
    expect(plate()).toBe(shown);
    expect(probeRoomClosed).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-24: a last failure under the plate of a hidden tab is asked about on return, and offers the restart", async () => {
    const probeRoomClosed = vi.fn(
      async (): Promise<RoomStatusProbeAnswer> => "not-closed",
    );
    await open({ probeRoomClosed });
    for (let i = 0; i < PLAYER_MAX_AUTO_RETRIES; i += 1) {
      await say("Loaded", LIVE);
      await say("Error");
      await pass(PLAYER_RETRY_DELAY_MS);
    }
    await say("Loaded", LIVE);
    await finish();
    await pass(ROOM_QUESTION_SPREAD_MS);
    expect(plate()).toBeInTheDocument();
    hidden = true;
    await say("Error");
    expect(overlay()).toBeNull();
    hidden = false;
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass();
    expect(overlay()).toBeInTheDocument();
    expect(screen.getByTestId("room-player-restart")).toBeInTheDocument();
  });

  it("006 EARS-23: waiting that never had a picture asks nothing", async () => {
    const probeRoomClosed = vi.fn(async () => "not-closed" as const);
    await open({ probeRoomClosed });
    await pass(PLAYER_WATCHDOG_MS + INTERVAL * 2);
    expect(plate()).toBeInTheDocument();
    expect(probeRoomClosed).not.toHaveBeenCalled();
  });
});

describe("006 EARS-24 the end of a stream is read from its playlist", () => {
  const watching = async () => {
    await open();
    await say("Loaded", LIVE);
    await say("Playing");
  };

  it("006 EARS-24: a pause of a finished stream leads to waiting, and the next player brings the new stream", async () => {
    await watching();
    await finish();
    expect(plate()).toBeInTheDocument();
    expectNoFailure();
    expect(kinescope.cdn.reads).toEqual([
      "https://cdn.kinescope.test/0/master.m3u8",
      "https://cdn.kinescope.test/0/360p/media.m3u8",
    ]);
    await pass(INTERVAL);
    await say("Loaded", LIVE);
    await say("Playing");
    expect(plate()).toBeNull();
    // The address is of the player that named it.
    await say("Pause");
    expect(kinescope.cdn.reads.slice(2)).toEqual([
      "https://cdn.kinescope.test/1/master.m3u8",
      "https://cdn.kinescope.test/1/360p/media.m3u8",
    ]);
    expect(plate()).toBeNull();
  });

  it("006 EARS-24: `Ended` leads to waiting too", async () => {
    await watching();
    await say("Ended");
    expect(plate()).toBeInTheDocument();
  });

  it("006 EARS-24: a viewer's pause of a running stream stays a pause; the stream that ends meanwhile is noticed", async () => {
    await watching();
    await say("Pause");
    for (let i = 0; i < 5; i += 1) await pass(INTERVAL);
    expect(plate()).toBeNull();
    expectNoFailure();
    expect(kinescope.players).toHaveLength(1);
    expect(kinescope.cdn.reads).toHaveLength(12);
    kinescope.last().finish();
    await pass(INTERVAL);
    expect(plate()).toBeInTheDocument();
  });

  it("006 EARS-24: a stream that ends behind a blocked start is noticed too, with no read at a healthy start", async () => {
    await open();
    await say("Loaded", LIVE);
    await pass(INTERVAL - 1);
    expect(kinescope.cdn.reads).toEqual([]);
    kinescope.last().finish();
    await pass();
    expect(plate()).toBeInTheDocument();
  });

  it("006 EARS-24: a playlist that cannot be read changes nothing", async () => {
    await watching();
    kinescope.cdn.down = true;
    await finish();
    await pass(INTERVAL);
    expect(plate()).toBeNull();
    expectNoFailure();
    kinescope.cdn.down = false;
    await pass(INTERVAL);
    expect(plate()).toBeInTheDocument();
  });

  it("006 EARS-24: an answer that comes after the viewer plays again is not heard", async () => {
    await watching();
    let answer!: () => void;
    vi.mocked(fetch).mockImplementationOnce(async (url) => {
      await new Promise<void>((done) => (answer = done));
      return kinescope.cdn.answer(String(url))!;
    });
    // The stream is over, and the viewer plays its tail before the answer comes.
    await finish();
    await say("Playing");
    await act(async () => {
      answer();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(plate()).toBeNull();
  });

  it("006 EARS-24: the ended playlist of an earlier player says nothing of one that named no address", async () => {
    await watching();
    await finish();
    await pass(INTERVAL);
    await say("Loaded", { ...LIVE, masterSource: undefined });
    await say("Playing");
    const reads = kinescope.cdn.reads.length;
    await say("Pause");
    await pass(INTERVAL);
    expect(plate()).toBeNull();
    expect(kinescope.cdn.reads).toHaveLength(reads);
  });
});

describe("006 EARS-24 failures and recordings of a Kinescope player", () => {
  it("006 EARS-24: a player that never answers is a confirmed failure at its own 45 seconds, not at 20", async () => {
    kinescope.next.create = "hang";
    await open();
    await pass(KINESCOPE_PLAYER_LOAD_TIMEOUT_MS - 1);
    expectNoFailure();
    await pass(1);
    expect(overlay()).toHaveTextContent(copy.playerRetrying);
    expect(plate()).toBeNull();
  });

  it("006 EARS-24: an Error covers the player with the generic text, retries a bounded number of times, then offers the restart", async () => {
    await open();
    await say("Loaded", LIVE);
    for (let i = 0; i < PLAYER_MAX_AUTO_RETRIES; i += 1) {
      await say("Error");
      expect(overlay()).toHaveTextContent(copy.playerFailedTitle);
      expect(screen.queryByTestId("room-player-restart")).toBeNull();
      await pass(PLAYER_RETRY_DELAY_MS);
      expect(overlay()).toBeNull();
      expect(kinescope.players).toHaveLength(i + 2);
    }
    await say("Error");
    await pass(PLAYER_RETRY_DELAY_MS * 3);
    expect(kinescope.players).toHaveLength(PLAYER_MAX_AUTO_RETRIES + 1);
    fireEvent.click(screen.getByTestId("room-player-restart"));
    await pass();
    expect(overlay()).toBeNull();
    expect(kinescope.players).toHaveLength(PLAYER_MAX_AUTO_RETRIES + 2);
  });

  it("006 EARS-24: 60 seconds of uninterrupted Playing give the retries back, an interrupted minute does not", async () => {
    await open();
    const breakAndReturn = async (playFor: () => Promise<void>) => {
      await say("Loaded", LIVE);
      await say("Playing");
      await playFor();
      await say("Error");
    };
    for (let i = 0; i < PLAYER_MAX_AUTO_RETRIES + 2; i += 1) {
      await breakAndReturn(() => pass(KINESCOPE_RETRIES_BACK_MS));
      expect(screen.queryByTestId("room-player-restart")).toBeNull();
      await pass(PLAYER_RETRY_DELAY_MS);
    }
    const interrupted = async () => {
      await pass(KINESCOPE_RETRIES_BACK_MS - 1);
      await say("Pause");
      await say("Playing");
      await pass(KINESCOPE_RETRIES_BACK_MS - 1);
    };
    await breakAndReturn(interrupted);
    await pass(PLAYER_RETRY_DELAY_MS);
    await breakAndReturn(interrupted);
    expect(screen.getByTestId("room-player-restart")).toBeInTheDocument();
  });

  it("006 EARS-24: a loaded stream the browser did not start, or the viewer paused, stays uncovered", async () => {
    await open();
    await say("Loaded", LIVE);
    await pass(120_000);
    expect(plate()).toBeNull();
    expectNoFailure();
    await say("Playing");
    await say("Pause");
    await pass(120_000);
    expect(plate()).toBeNull();
    expectNoFailure();
    expect(kinescope.players).toHaveLength(1);
  });

  it("006 EARS-24: a recording is removed at once and never shown; the room waits and asks the link again", async () => {
    await open();
    await say("Ready", RECORDING);
    expect(kinescope.last().destroyed()).toBe(true);
    expect(screen.queryByTestId("room-player-kinescope")).toBeNull();
    expect(plate()).toBeInTheDocument();
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(2);
    await say("Loaded", LIVE);
    expect(plate()).toBeNull();
  });

  it("006 EARS-7: the closed room removes the player and creates no other one", async () => {
    const view = await open();
    await say("Loaded", LIVE);
    await say("Playing");
    view.rerender(frame({ ended: true }));
    expect(kinescope.last().destroyed()).toBe(true);
    await pass(INTERVAL * 3);
    expect(kinescope.players).toHaveLength(1);
  });

  it("006 EARS-7: a room closed while it waits stops trying", async () => {
    const view = await open();
    await pass(KINESCOPE_WAITING_AFTER_MS);
    view.rerender(frame({ ended: true }));
    expect(plate()).toBeNull();
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
    await pass(INTERVAL * 3);
    expect(kinescope.players).toHaveLength(1);
  });
});

describe("006 EARS-22 every new player asks for its stream", () => {
  it("006 EARS-22: the first retry after an Error is created with the token it is given, and nothing re-creates a player that plays", async () => {
    const answers: StreamForNewPlayer[] = [
      stream,
      { ...stream, viewerToken: { value: "T2", expiresInSec: 43_200 } },
    ];
    const streamForNewPlayer = vi.fn(async () => answers.shift() ?? "failed");
    await open({ streamForNewPlayer });
    await say("Loaded", LIVE);
    await say("Playing");
    await pass(13 * 3_600_000);
    expect(streamForNewPlayer).toHaveBeenCalledTimes(1);
    expect(kinescope.players).toHaveLength(1);
    await say("Error");
    await pass(PLAYER_RETRY_DELAY_MS);
    expect(kinescope.players).toHaveLength(2);
    expect(kinescope.last().options.playlist[0]!.drm!.auth.token).toBe("T2");
  });

  it("006 EARS-22: a read that failed while waiting is repeated at the next interval", async () => {
    const streamForNewPlayer = vi.fn(
      async (): Promise<StreamForNewPlayer> => stream,
    );
    await open({ streamForNewPlayer });
    streamForNewPlayer.mockResolvedValueOnce("failed");
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(1);
    expect(plate()).toBeInTheDocument();
    expectNoFailure();
    await pass(INTERVAL);
    expect(kinescope.players).toHaveLength(2);
  });

  it("006 EARS-22: a refused read creates no player and shows no failure", async () => {
    const streamForNewPlayer = vi.fn(
      async (): Promise<StreamForNewPlayer> => stream,
    );
    await open({ streamForNewPlayer });
    streamForNewPlayer.mockResolvedValue("none");
    await pass(INTERVAL * 4);
    expect(kinescope.players).toHaveLength(1);
    expect(streamForNewPlayer).toHaveBeenCalledTimes(2);
    expectNoFailure();
  });
});
