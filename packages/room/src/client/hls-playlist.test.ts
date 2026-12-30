import { afterEach, describe, expect, it, vi } from "vitest";

import { streamIsOver } from "./hls-playlist";

const MASTER = "https://cdn.example/a/b/master.m3u8?sign=1";
const files = (all: Record<string, string>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: url in all,
      text: async () => all[url],
    })),
  );
const over = () => streamIsOver(MASTER, new AbortController().signal);

afterEach(() => vi.unstubAllGlobals());

describe("006 EARS-24 the end mark of a broadcast's playlist", () => {
  it("006 EARS-24: the first variant is read, relative to the master, and only its end mark counts", async () => {
    const master =
      "#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=1\r\n\r\nv0/media.m3u8?t=2\r\n";
    const media = "https://cdn.example/a/b/v0/media.m3u8?t=2";
    files({ [MASTER]: master, [media]: "#EXTM3U\r\n#EXT-X-ENDLIST\r\n" });
    expect(await over()).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0]![1]).toMatchObject({
      cache: "no-store",
      credentials: "omit",
    });
    files({ [MASTER]: master, [media]: "#EXTM3U\r\n#EXTINF:4,\r\n1.ts\r\n" });
    expect(await over()).toBe(false);
  });

  it("006 EARS-24: an address that is a media playlist itself is read once", async () => {
    files({ [MASTER]: "#EXTM3U\n1.ts\n#EXT-X-ENDLIST" });
    expect(await over()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-24: a refusal, a lost network and an address that is none say nothing", async () => {
    files({});
    expect(await over()).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("x")));
    expect(await over()).toBe(false);
    files({ [MASTER]: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n" });
    expect(await over()).toBe(false);
  });
});
