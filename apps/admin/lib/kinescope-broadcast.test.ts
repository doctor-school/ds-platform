import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  EventAdminDetail,
  KinescopeBroadcast,
  KinescopeBroadcastState,
} from "@ds/schemas";
import {
  KINESCOPE_REFRESH_MS,
  isStreamOfBroadcast,
  kinescopeBlock,
  kinescopeRefetchInterval,
  offeredProviders,
  readStreamIngest,
} from "./kinescope-broadcast";

const broadcast = (
  state: KinescopeBroadcastState,
  over: Partial<KinescopeBroadcast> = {},
): KinescopeBroadcast => ({
  state,
  outcomeUnknown: false,
  failureReason: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  readyAt: null,
  finishedAt: null,
  ...over,
});

describe("007 EARS-29, EARS-30 the Kinescope block of the stream card", () => {
  it("007 EARS-30: each state of the record is one state of the block", () => {
    const of = (b: KinescopeBroadcast | null, onAir = false) =>
      kinescopeBlock(b, onAir);
    expect(of(null)).toBe("none");
    expect(of(broadcast("creating"))).toBe("creating");
    expect(of(broadcast("creating", { outcomeUnknown: true }))).toBe("unknown");
    expect(of(broadcast("failed", { failureReason: "refused" }))).toBe(
      "failed",
    );
    expect(of(broadcast("ready"), true)).toBe("ready");
    expect(of(broadcast("ready"), false)).toBe("ready-other");
    expect(of(broadcast("finishing"), true)).toBe("finished");
    expect(of(broadcast("finished"), true)).toBe("finished");
  });

  it("007 EARS-30: the record is read again only while it is being created", () => {
    const of = (b: KinescopeBroadcast | null) =>
      kinescopeRefetchInterval({ available: true, broadcast: b });
    expect(of(broadcast("creating"))).toBe(KINESCOPE_REFRESH_MS);
    for (const b of [null, broadcast("ready"), broadcast("failed")])
      expect(of(b)).toBe(false);
    expect(kinescopeRefetchInterval(undefined)).toBe(false);
  });

  it("007 EARS-34: Kinescope is offered only where the environment has a live project, or when it already is the stream", () => {
    expect(offeredProviders(false, "cdnvideo")).not.toContain("kinescope");
    expect(offeredProviders(true, "cdnvideo")).toEqual([
      "rutube",
      "youtube",
      "vk",
      "cdnvideo",
      "kinescope",
    ]);
    expect(offeredProviders(false, "kinescope")).toContain("kinescope");
  });
});

describe("007 EARS-25 the write a broadcast makes when it is ready", () => {
  const event = (version: number, provider: string, state = "published") =>
    ({ version, state, streamConfig: { provider } }) as EventAdminDetail;

  it("007 EARS-25: is exactly one step, from another provider to Kinescope, before the room opens", () => {
    const before = event(4, "cdnvideo");
    expect(isStreamOfBroadcast(before, event(5, "kinescope"))).toBe(true);
    expect(
      isStreamOfBroadcast(
        { ...before, streamConfig: null },
        event(5, "kinescope"),
      ),
    ).toBe(true);
    // A longer step may hide somebody else's write.
    expect(isStreamOfBroadcast(before, event(6, "kinescope"))).toBe(false);
    expect(isStreamOfBroadcast(before, event(5, "rutube"))).toBe(false);
    expect(isStreamOfBroadcast(before, event(5, "kinescope", "live"))).toBe(
      false,
    );
    expect(
      isStreamOfBroadcast(event(4, "kinescope"), event(5, "kinescope")),
    ).toBe(false);
  });
});

describe("007 EARS-31 the read of the server and the key", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("007 EARS-31: asks for them outside every cache, and an error carries nothing of the answer", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ server: "rtmp://s", streamKey: "k" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", { cookie: "" });
    expect(await readStreamIngest("e1")).toEqual({
      kind: "shown",
      ingest: { server: "rtmp://s", streamKey: "k" },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/admin/events/e1/kinescope-broadcast/ingest",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );

    fetchMock.mockResolvedValueOnce(
      Response.json({ streamKey: "k" }, { status: 503 }),
    );
    expect(await readStreamIngest("e1")).toEqual({ kind: "unavailable" });
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    expect(await readStreamIngest("e1")).toEqual({ kind: "refused" });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await readStreamIngest("e1")).toEqual({ kind: "unavailable" });
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    expect(await readStreamIngest("e1")).toEqual({ kind: "unavailable" });
  });
});
