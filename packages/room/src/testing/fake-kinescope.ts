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
  say(event: string, data?: unknown): void;
}

type Handler = Parameters<KinescopePlayer["on"]>[1];

export function installFakeKinescope() {
  const players: FakePlayer[] = [];
  /** What the next `create` does; `hang` never answers. */
  const next: { create: "answer" | "refuse" | "hang" } = { create: "answer" };
  const create = (_: string, options: KinescopeCreateOptions) => {
    const handlers = new Map<string, Handler>();
    const destroy = vi.fn(async () => undefined);
    players.push({
      options,
      destroyed: () => destroy.mock.calls.length > 0,
      say: (type, data) => handlers.get(type)?.({ type, data }),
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
    last: (): FakePlayer => players[players.length - 1]!,
  };
}

export const LIVE = { liveState: { live: true } };
export const RECORDING = { liveState: { live: false } };
