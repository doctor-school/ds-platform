import { vi } from "vitest";

import type {
  KinescopeCreateOptions,
  KinescopePlayer,
} from "../client/kinescope-iframe-api";

/**
 * The Kinescope IFrame API as the room's tests need it: every `create` is kept
 * with its options, and each player says only what the test makes it say.
 */
export interface FakePlayer {
  readonly options: KinescopeCreateOptions;
  readonly destroyed: () => boolean;
  say(event: string, data?: object): void;
  /**
   * Kinescope finished the stream, as the real player tells it (measured
   * 2026-12-30, #4987): a pause like any other, never `Ended`. Only the playlist
   * tells.
   */
  finish(): void;
}

const CDN = "https://cdn.kinescope.test";

type Handler = Parameters<KinescopePlayer["on"]>[1];

export function installFakeKinescope() {
  const players: FakePlayer[] = [];
  /** What the next `create` does; `hang` never answers. */
  const next: { create: "answer" | "refuse" | "hang" } = { create: "answer" };
  /** Players whose stream is over, by number. */
  const finished = new Set<number>();
  /** The CDN of the provider; `down` — it cannot be read. */
  const cdn = {
    down: false,
    reads: [] as string[],
    answer(url: string): Response | null {
      if (!url.startsWith(CDN)) return null;
      cdn.reads.push(url);
      if (cdn.down) throw new TypeError("Failed to fetch");
      const player = Number(url.split("/")[3]);
      const text = url.endsWith("master.m3u8")
        ? "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n360p/media.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2800000\n720p/media.m3u8\n"
        : `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n1.ts\n${finished.has(player) ? "#EXT-X-ENDLIST\n" : ""}`;
      return { ok: true, status: 200, text: async () => text } as Response;
    },
  };
  const create = (_: string, options: KinescopeCreateOptions) => {
    const handlers = new Map<string, Handler>();
    const destroy = vi.fn(async () => undefined);
    const number = players.length;
    const say = (type: string, data?: object) =>
      handlers.get(type)?.({
        type,
        data:
          type === "Ready" || type === "Loaded"
            ? { masterSource: `${CDN}/${number}/master.m3u8`, ...data }
            : data,
      });
    players.push({
      options,
      destroyed: () => destroy.mock.calls.length > 0,
      say,
      finish: () => {
        finished.add(number);
        for (const type of ["Seeking", "Waiting", "Seeked", "Playing"])
          say(type);
        say("Pause", { suspended: false, ended: false });
      },
    });
    if (next.create === "refuse") return Promise.reject(new Error("refused"));
    if (next.create === "hang") return new Promise<never>(() => undefined);
    return Promise.resolve({
      Events: {
        Ready: "Ready",
        Loaded: "Loaded",
        Playing: "Playing",
        Pause: "Pause",
        TimeUpdate: "TimeUpdate",
        DurationChange: "DurationChange",
        Ended: "Ended",
        Error: "Error",
      },
      on: (type: string, handler: Handler) => handlers.set(type, handler),
      seekTo: async () => undefined,
      pause: async () => undefined,
      destroy,
    } satisfies KinescopePlayer);
  };
  vi.stubGlobal("Kinescope", { IframePlayer: { create } });
  return {
    players,
    next,
    cdn,
    last: (): FakePlayer => players[players.length - 1]!,
  };
}

export const LIVE = { liveState: { live: true } };
export const RECORDING = { liveState: { live: false } };
