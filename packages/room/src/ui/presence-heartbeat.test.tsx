import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { createBrowserRoomApi } from "../client/room-api";
import { PresenceHeartbeat } from "./presence-heartbeat";
import { PresenceCount, RoomPresenceProvider } from "./room-presence";

/**
 * 006 EARS-5 (#1122) — the live «N врачей в комнате» count must refresh from
 * EVERY accepted heartbeat ack, with NO page reload, and a FAILED beat must leave
 * a diagnostic breadcrumb instead of vanishing silently.
 *
 * This wires the three real modules exactly as {@link RoomShell} does
 * ({@link RoomPresenceProvider} + {@link PresenceCount} + {@link PresenceHeartbeat})
 * and drives the N-second beat grid with fake timers. The server aggregate itself
 * (distinct-doctor count, tab-coalescing, freshness-window age-out) is proven by
 * `apps/api/test/room/presence-count.e2e-spec.ts`; here we lock the CLIENT push
 * heartbeat-ack fallback path — the loop pushing each ack's count into the header
 * when the realtime Centrifugo publication is unavailable — and the cadence
 * mechanism that made #1122 read as "frozen without a reload" before #1141.
 */
/** The host-injected ICU callback (`RoomCopy.presenceCount`) — no catalogue here. */
const presenceLabel = (n: number) => `presenceCount:${n}`;

const slug = "hsn-therapy";
const eventId = "6f9b2f1e-8f1a-4b7e-9c3d-2a1b3c4d5e6f";

function ack(presenceCount: number | null): Response {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        eventId,
        beatAt: new Date().toISOString(),
        presenceCount,
        pollVersion: 0,
        streamVersion: 0,
      }),
  } as unknown as Response;
}

/** A refused beat (server-side gate / closed room) — `sendHeartbeat` rejects. */
function nonOk(status: number, body: unknown = {}): Response {
  return {
    ok: false,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** A refusal whose body is not JSON at all (proxy/HTML error page). */
function nonOkUnparsable(status: number): Response {
  return {
    ok: false,
    status,
    json: () => Promise.reject(new SyntaxError("Unexpected token < in JSON")),
  } as unknown as Response;
}

/** An ok response whose body no longer matches the ack contract (schema drift). */
function badShape(): Response {
  return {
    ok: true,
    json: () => Promise.resolve({ unexpected: true }),
  } as unknown as Response;
}

function renderRoom(intervalSeconds = 60, onRoomClosed?: () => void): void {
  render(
    <RoomPresenceProvider initialCount={1}>
      <PresenceCount format={presenceLabel} />
      <PresenceHeartbeat
        api={createBrowserRoomApi({ slug })}
        intervalSeconds={intervalSeconds}
        onRoomClosed={onRoomClosed}
      />
    </RoomPresenceProvider>,
  );
}

/** Flip `document.hidden` and fire the event the loop listens on. */
function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** Drain the beat's microtask chain (fetch → await json → setState) under fake timers. */
async function flushBeat(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

function count(): string | null {
  return screen.queryByTestId("room-presence-count")?.textContent ?? null;
}

describe("006 EARS-5 heartbeat-ack fallback for the live presence count (#1122/#1141)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("EARS-5: the header count increments from a later beat's ack without a reload", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ack(1))
      .mockResolvedValueOnce(ack(2));
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    expect(count()).toBe("presenceCount:1");

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(count()).toBe("presenceCount:2");
  });

  it("EARS-4: returning from hidden to visible posts an immediate beat before the next N-second tick", async () => {
    let hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ack(1))
      .mockResolvedValueOnce(ack(1));
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    hidden = true;
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    hidden = false;
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await flushBeat();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("EARS-5: the ack fallback applies a lower aggregate after age-out without a reload", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ack(2))
      .mockResolvedValueOnce(ack(1));
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    expect(count()).toBe("presenceCount:2");

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(count()).toBe("presenceCount:1");
  });

  it("EARS-5: with the realtime channel unavailable, the ack fallback holds between observer beats and refreshes on the next one", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ack(1))
      .mockResolvedValueOnce(ack(2));
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    expect(count()).toBe("presenceCount:1");

    // Fallback-only: the second doctor has joined server-side, but no Centrifugo
    // publication reaches this component test. Until the observer's next beat,
    // its last heartbeat ack remains the only count source (#1136 degradation).
    await act(async () => {
      vi.advanceTimersByTime(59_000);
    });
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(count()).toBe("presenceCount:1");

    // Crossing the cadence sends the next beat, and only then does the count move.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(count()).toBe("presenceCount:2");
  });

  it("EARS-5: a failed beat surfaces a diagnostic instead of vanishing silently, and the loop recovers on the next good beat", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("network down")) // mount beat — .catch path
      .mockResolvedValueOnce(nonOk(503)) // refused beat — RoomApiError rejection
      .mockResolvedValueOnce(badShape()) // schema drift — safeParse failure path
      .mockResolvedValueOnce(ack(4)); // a good beat still lands
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    // The count holds its seeded value (best-effort: a failed beat never clears it),
    // but the failure is no longer swallowed with zero signal.
    expect(count()).toBe("presenceCount:1");
    expect(debug).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(debug).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(debug).toHaveBeenCalledTimes(3);

    // A subsequent good beat recovers the live count — the diagnostic never breaks
    // the best-effort loop.
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(count()).toBe("presenceCount:4");
    expect(debug).toHaveBeenCalledTimes(3);
  });
});

/**
 * 006 EARS-7 (#1238) — an ALREADY-OPEN room learns the event ended only when its
 * next gated request is refused (design §6: never guess closure from the clock).
 * The heartbeat is that gated request: once the event leaves `live` the server
 * answers 409 `{ message, state }`. Only such a refusal promotes the room to the
 * ended phase; every other failure (401 / 403 / network / an unparsable 409 body)
 * stays a diagnostics-only breadcrumb, because a transient or an auth blip must
 * never fabricate «Эфир завершён» over a running broadcast.
 */
describe("006 EARS-19 a withheld count on the ack drops the shown count (#2911)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("006 EARS-19: an ack carrying presenceCount null removes the count element; a later number brings it back", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ack(null))
      .mockResolvedValueOnce(ack(2));
    vi.stubGlobal("fetch", fetchMock);

    renderRoom(60);
    await flushBeat();
    expect(screen.queryByTestId("room-presence-count")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();
    expect(count()).toBe("presenceCount:2");
  });
});

describe("006 EARS-7 the heartbeat 409 ended refusal closes an open room", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("EARS-7.5: a 409 {state:'ended'} beat reports the close exactly once and stops the loop", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(nonOk(409, { message: "event is not live", state: "ended" }));
    vi.stubGlobal("fetch", fetchMock);
    const onRoomClosed = vi.fn();

    renderRoom(60, onRoomClosed);
    await flushBeat();

    expect(onRoomClosed).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // No further beat on the N-second grid — the room is closed, not degraded.
    await act(async () => {
      vi.advanceTimersByTime(180_000);
    });
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onRoomClosed).toHaveBeenCalledTimes(1);
  });

  it("EARS-7.5: a closed room emits no beat when the tab is backgrounded and returns", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(nonOk(409, { message: "event is not live", state: "ended" }));
    vi.stubGlobal("fetch", fetchMock);
    const onRoomClosed = vi.fn();

    renderRoom(60, onRoomClosed);
    await flushBeat();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      setHidden(true);
    });
    await act(async () => {
      setHidden(false);
    });
    await flushBeat();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onRoomClosed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["401 unknown subject", () => nonOk(401, { message: "unauthorized" })],
    ["403 not registered", () => nonOk(403, { message: "forbidden" })],
    ["409 with an unparsable body", () => nonOkUnparsable(409)],
    [
      "409 whose state is still live",
      () => nonOk(409, { message: "conflict", state: "live" }),
    ],
  ])(
    "EARS-7.6: %s never closes the room and the loop keeps beating",
    async (_label, make) => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(make());
      vi.stubGlobal("fetch", fetchMock);
      const onRoomClosed = vi.fn();

      renderRoom(60, onRoomClosed);
      await flushBeat();

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await flushBeat();

      expect(onRoomClosed).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("EARS-7.6: a network rejection never closes the room", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    const onRoomClosed = vi.fn();

    renderRoom(60, onRoomClosed);
    await flushBeat();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flushBeat();

    expect(onRoomClosed).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
