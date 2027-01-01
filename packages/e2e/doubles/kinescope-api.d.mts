export const FAKE_STREAM_KEY: string;
export const FAKE_SRT_PASSPHRASE: string;
export const FAKE_SERVER: string;

export type KinescopeCreateOutcome =
  "accept" | "refuse" | "lost" | "created" | "twice";

export class KinescopeDouble {
  events: {
    id: string;
    name: string;
    on_air: boolean;
    [field: string]: unknown;
  }[];
  calls: string[];
  plan: {
    silent: boolean;
    lookupSilent: boolean;
    drmRefused: boolean;
    creates: KinescopeCreateOutcome[];
  };
  fetch: (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => Promise<Response>;
}
