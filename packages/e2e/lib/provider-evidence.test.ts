import { describe, expect, it } from "vitest";

import {
  providerEvidence,
  servesPlayback,
  type Observation,
} from "./provider-evidence.js";

const answer = (status: number, licence = false): Observation => ({
  kind: "answer",
  status,
  at: "edge-mia-1.kinescopecdn.net/…/360p.mp4",
  licence,
});
const clock = (sec: number): Observation => ({ kind: "clock", sec });
const unreachable: Observation = {
  kind: "unreachable",
  error: "ERR_CONNECTION_REFUSED",
  at: "rutube.ru/…/options",
};

describe("providerEvidence (#4844)", () => {
  it.each<[string, Observation[]]>([
    ["a 5xx the video never played after", [answer(200), answer(502)]],
    ["a 5xx that stopped a playing video", [clock(3), answer(502)]],
    ["a host that did not connect", [unreachable]],
    ["the player's own error", [{ kind: "error", code: "X" }]],
  ])("finds evidence: %s", (_, window) => {
    expect(providerEvidence(window)).toHaveLength(1);
  });

  it.each<[string, Observation[]]>([
    ["nothing seen", []],
    ["a silent player", [answer(200), { kind: "note", text: "player:ready" }]],
    ["a 502 the player recovered from", [answer(502), clock(1)]],
    [
      "a 502 of a video that ended",
      [clock(25), { kind: "ended" }, answer(502)],
    ],
    ["a wrong id beside a 502", [answer(404), answer(502)]],
    ["a refused token beside a 502", [answer(403, true), answer(502)]],
    ["a licence 5xx, which our own callback can cause", [answer(502, true)]],
    ["a DRM player error", [{ kind: "error", category: "drm" }]],
    ["a player error over a 4xx", [{ kind: "error", httpStatus: 404 }]],
    [
      "our own API failing",
      [{ kind: "own-api", text: "500 /v1/me" }, unreachable],
    ],
  ])("finds none: %s", (_, window) => {
    expect(providerEvidence(window)).toEqual([]);
  });
});

describe("servesPlayback", () => {
  it.each([
    ["Kinescope", "https://edge-mia-1.kinescopecdn.net/a/360p.mp4", true],
    [
      "Kinescope",
      "https://license.kinescope.io/v1/vod/x/acquire/widevine",
      true,
    ],
    ["Kinescope", "https://player-metrics.kinescope.io/v1/batch/gzip", false],
    ["Kinescope", "https://sentry.kinescope.io/api/3/envelope/", false],
    ["Kinescope", "https://static.kinescopecdn.net/fonts/roboto.woff2", false],
    ["RuTube", "https://rutube.ru/api/play/options/1766/", true],
    ["RuTube", "https://river-4-483.rtbcdn.ru/hls-vod/t/segment-1.ts", true],
    ["RuTube", "https://rutube.ru/pangolin/api/web/serial/1766", false],
    ["RuTube", "https://goya.rutube.ru/v2/adonline/1766/", false],
    ["RuTube", "https://evil-rtbcdn.ru/x.ts", false],
  ] as const)("%s %s → %s", (provider, url, expected) => {
    expect(servesPlayback(provider, new URL(url))).toBe(expected);
  });
});
