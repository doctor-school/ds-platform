import { EventEmitter } from "node:events";

import type { BrowserContext } from "@playwright/test";
import { describe, expect, it } from "vitest";

import {
  providerEvidence,
  servesPlayback,
  watchOwnSite,
  type Observation,
} from "./provider-evidence.js";

const answer = (
  status: number,
  licence = false,
  resource = "360p.mp4",
): Observation => ({
  kind: "answer",
  status,
  at: `edge-mia-1.kinescopecdn.net/…/${resource}`,
  resource,
  licence,
});
const clock = (sec: number): Observation => ({ kind: "clock", sec });
const unreachable: Observation = {
  kind: "unreachable",
  error: "ERR_CONNECTION_REFUSED",
  at: "rutube.ru/…/1766",
  resource: "1766",
  licence: false,
};
const playerError = (code?: string, category?: string): Observation => ({
  kind: "error",
  ...(code ? { code } : {}),
  ...(category ? { category } : {}),
});

describe("providerEvidence (#4844)", () => {
  it.each<[string, Observation[]]>([
    ["a 5xx the video never played after", [answer(200), answer(502)]],
    ["a 5xx that stopped a playing video", [clock(3), answer(502)]],
    ["a host that did not connect", [unreachable]],
    [
      "a 5xx beside another resource that answered",
      [answer(502), answer(200, false, "master.m3u8")],
    ],
    [
      "a 5xx after the same resource had answered",
      [answer(200), answer(206), answer(503)],
    ],
    [
      "a 5xx beside a player error without a code",
      [answer(502), playerError()],
    ],
  ])("finds evidence: %s", (_, window) => {
    expect(providerEvidence(window)).toHaveLength(1);
  });

  it.each<[string, Observation[]]>([
    ["nothing seen", []],
    ["a silent player", [answer(200), { kind: "note", text: "player:ready" }]],
    ["a 502 the player recovered from", [answer(502), clock(1)]],
    [
      "a 502 the provider recovered from while the clock never started",
      [answer(502), answer(200), answer(206), answer(206)],
    ],
    [
      "a lost connection the provider recovered from",
      [unreachable, answer(200, false, "1766")],
    ],
    ["a player error without a code", [playerError()]],
    ["a network player error alone", [playerError("ERR-NET-TIMEOUT")]],
    ...["ERR-DEVICE-MEMORY", "ERR-MEDIA-DECODE", "ERR-NET-CORS", "X"].flatMap(
      (code): [string, Observation[]][] => [
        [`${code} alone`, [playerError(code)]],
        [`${code} beside a 502`, [answer(502), playerError(code)]],
      ],
    ),
    [
      "a licence host that did not connect",
      [{ ...unreachable, licence: true }],
    ],
    [
      "a 502 of a video that ended",
      [clock(25), { kind: "ended" }, answer(502)],
    ],
    ["a wrong id beside a 502", [answer(404), answer(502)]],
    ["a refused token beside a 502", [answer(403, true), answer(502)]],
    ["a licence 5xx, which our own callback can cause", [answer(502, true)]],
    ["a DRM player error beside a 502", [answer(502), playerError("", "drm")]],
    [
      "a player error over a 4xx beside a 502",
      [answer(502), { kind: "error", code: "ERR-NET-HTTP", httpStatus: 404 }],
    ],
    [
      "our own site failing",
      [{ kind: "own-site", text: "500 /v1/me" }, unreachable],
    ],
  ])("finds none: %s", (_, window) => {
    expect(providerEvidence(window)).toEqual([]);
  });

  it("names a network player error beside the failed host", () => {
    expect(
      providerEvidence([answer(502), playerError("ERR-NET-TIMEOUT")]),
    ).toEqual([
      "502 edge-mia-1.kinescopecdn.net/…/360p.mp4",
      "player error ERR-NET-TIMEOUT",
    ]);
  });
});

describe("watchOwnSite", () => {
  const SITE = "https://doctor-main.stage.doctor.school";
  function site(expected?: Parameters<typeof watchOwnSite>[1]) {
    const own = watchOwnSite(SITE, expected);
    const context = new EventEmitter();
    own.watch(context as unknown as BrowserContext);
    const request = (url: string, type: string, error?: string) => ({
      url: () => url,
      method: () => "POST",
      resourceType: () => type,
      failure: () => (error ? { errorText: error } : null),
    });
    return {
      own,
      answers: (status: number, url: string, type = "fetch") =>
        context.emit("response", {
          url: () => url,
          status: () => status,
          request: () => request(url, type),
        }),
      fails: (error: string, url: string) =>
        context.emit("requestfailed", request(url, "fetch", error)),
      count: () => own.failures().length,
    };
  }

  it.each([
    [500, `${SITE}/v1/me`, "fetch"],
    [502, "https://api-main.stage.doctor.school/v1/events", "xhr"],
    [500, "https://id.stage.doctor.school/oauth/v2/authorize", "document"],
    [403, `${SITE}/api/auth/callback`, "document"],
    [404, `${SITE}/_next/static/chunks/1.js`, "script"],
  ])("records our %i of %s, a guest included", (status, url, type) => {
    const s = site();
    s.answers(status, url, type);
    expect(s.count()).toBe(1);
  });

  it("records a lost connection to us, and not an aborted request", () => {
    const s = site();
    s.fails("net::ERR_ABORTED", `${SITE}/v1/me`);
    expect(s.count()).toBe(0);
    s.fails("net::ERR_CONNECTION_RESET", `${SITE}/v1/me`);
    expect(s.count()).toBe(1);
  });

  it("leaves out other sites, pictures, and a guest's 401 only until the sign-in", () => {
    const s = site();
    s.answers(502, "https://player-metrics.kinescope.io/v1/batch/gzip");
    s.answers(502, "https://evil-stage.doctor.school.example/v1/me");
    s.answers(404, `${SITE}/favicon.ico`, "image");
    s.answers(200, `${SITE}/v1/me`);
    s.answers(401, `${SITE}/v1/me`);
    expect(s.count()).toBe(0);
    s.own.signedIn();
    s.answers(401, `${SITE}/v1/me`);
    expect(s.count()).toBe(1);
  });

  it("leaves out only the refusal the test itself asks for, never a 5xx of it", () => {
    const s = site(
      (method, path) => method === "POST" && path === "/v1/publish",
    );
    s.answers(409, `${SITE}/v1/publish`);
    expect(s.count()).toBe(0);
    s.answers(500, `${SITE}/v1/publish`);
    expect(s.count()).toBe(1);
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
