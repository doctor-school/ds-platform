import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOSTS } from "../hosts.js";
import {
  LOST_REQUEST_PAUSES_MS,
  LOST_REQUEST_TIMEOUT_MS,
} from "./lost-request.js";
import { routesFor } from "./slot-routes.js";

const BASE = "https://academy-x.stage-secret.test";
const PASSWORD = "s3cret-pass";
const LIST = JSON.stringify({
  "/(storefront)/events/page": "a.js",
  "/v1/x/route": "b.js",
});
const ROUTES = { kind: "routes", base: BASE, routes: ["/events"] };

type Step = () => Response | Promise<Response>;
const answer =
  (status: number, body: string | null = null): Step =>
  () =>
    new Response(body, { status });
const list = answer(200, LIST);
const lost =
  (code: string): Step =>
  () =>
    Promise.reject(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error(`getaddrinfo ${code} ${BASE}`), {
          code,
        }),
      }),
    );
/** The headers and the first bytes arrive, then the connection is gone. */
const brokenBody: Step = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"/(store'));
      },
      pull(controller) {
        controller.error(
          Object.assign(new TypeError("terminated"), {
            cause: { code: "UND_ERR_SOCKET" },
          }),
        );
      },
    }),
    { status: 200 },
  );

/** The steps in order, the last one repeats. */
async function ask(steps: Step[], env: NodeJS.ProcessEnv = {}) {
  const waits: number[] = [];
  const lines: string[] = [];
  let requests = 0;
  const served = await routesFor(HOSTS.academy, {
    fetch: async () => steps[Math.min(requests++, steps.length - 1)]!(),
    sleep: async (ms) => void waits.push(ms),
    log: (line) => void lines.push(line),
    env,
  });
  return { served, waits, lines, requests, log: lines.join("\n") };
}

beforeEach(() => {
  vi.stubEnv("E2E_PORTAL_URL", BASE);
  vi.stubEnv("E2E_HTTP_USER", "stage-user");
  vi.stubEnv("E2E_HTTP_PASS", PASSWORD);
});
afterEach(() => vi.unstubAllEnvs());

describe("routesFor (#5239)", () => {
  it.each<[string, Step, string]>([
    ["a dropped connection", lost("ECONNRESET"), "ECONNRESET"],
    ["a body that breaks off", brokenBody, "UND_ERR_SOCKET"],
    ["502", answer(502), "HTTP 502"],
    ["503", answer(503), "HTTP 503"],
    ["504", answer(504), "HTTP 504"],
  ])("%s and then a list gives the routes", async (_name, first, named) => {
    const r = await ask([first, list]);
    expect(r.served).toEqual(ROUTES);
    expect(r.requests).toBe(2);
    expect(r.waits).toEqual(LOST_REQUEST_PAUSES_MS.slice(0, 1));
    expect(r.lines).toEqual([
      expect.stringContaining(`${named}, attempt 1 of 4; again in 2 s`),
    ]);
  });

  it("a request that hangs is given up at its limit and asked again", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const hung: Step = () =>
      Promise.reject(new DOMException("aborted", "TimeoutError"));
    const r = await ask([hung, list]);
    expect(timeout).toHaveBeenCalledWith(LOST_REQUEST_TIMEOUT_MS);
    expect(r.served).toEqual(ROUTES);
    expect(r.log).toContain("no answer in 30 s, attempt 1 of 4");
    timeout.mockRestore();
  });

  it.each<[string, Step, string]>([
    ["401", answer(401), "HTTP 401"],
    ["404", answer(404), "HTTP 404"],
    ["429", answer(429), "HTTP 429"],
    ["500", answer(500), "HTTP 500"],
    ["a complete body that is no JSON", answer(200, "<html>"), "HTTP 200"],
    ["a complete JSON that is no manifest", answer(200, '["/x"]'), "HTTP 200"],
    ["JSON null", answer(200, "null"), "HTTP 200"],
    ["an empty list", answer(200, "{}"), "HTTP 200"],
    ["an object with no page", answer(200, '{"error":"x"}'), "HTTP 200"],
    ["a list of handlers only", answer(200, '{"/a/route":"x"}'), "HTTP 200"],
  ])("%s decides at once, with one request", async (_name, only, named) => {
    const r = await ask([only, list]);
    expect(r.served).toMatchObject({
      kind: "unavailable",
      reason: expect.stringContaining(named),
    });
    expect(r.requests).toBe(1);
    expect(r.waits).toEqual([]);
    expect(r.log).toContain(named);
  });

  it.each<[string, Step, string]>([
    ["no connection", lost("ENOTFOUND"), "ENOTFOUND"],
    ["503", answer(503), "HTTP 503"],
    [
      "an error without a code",
      () => Promise.reject(new TypeError(`bad ${BASE} ${PASSWORD}`)),
      "a network error without a code",
    ],
  ])(
    "every attempt lost (%s) is unavailable, named without address or credential",
    async (_name, always, named) => {
      const r = await ask([always]);
      expect(r.requests).toBe(4);
      expect(r.waits).toEqual(LOST_REQUEST_PAUSES_MS);
      expect(r.served.kind).toBe("unavailable");
      const said = `${JSON.stringify(r.served)}\n${r.log}`;
      expect(r.lines.at(-1)).toContain(named);
      expect(r.lines.at(-1)).toContain("4 attempts");
      expect(said).not.toMatch(/:\/\/|stage-secret|stage-user|s3cret/);
    },
  );

  it("names an unset base URL and asks nothing", async () => {
    vi.stubEnv("E2E_PORTAL_URL", "");
    const r = await ask([list]);
    expect(r.requests).toBe(0);
    expect(r.served).toMatchObject({ kind: "unavailable" });
    expect(r.log).toContain("E2E_PORTAL_URL is unset");
  });

  it("asks once per run: the next load of a test file gets the same answer", async () => {
    for (const [first, kind] of [
      [list, "routes"],
      [answer(503), "unavailable"],
    ] as const) {
      const env: NodeJS.ProcessEnv = {};
      const one = await ask([first], env);
      const two = await ask([answer(404)], { ...env });
      expect(one.served.kind).toBe(kind);
      expect(two.served).toEqual(one.served);
      expect(two.requests).toBe(0);
      expect(two.lines).toEqual([]);
    }
  });

  it("does not believe the answer of another address", async () => {
    const env: NodeJS.ProcessEnv = {};
    await ask([list], env);
    vi.stubEnv("E2E_PORTAL_URL", "https://other.test");
    expect((await ask([answer(404)], env)).requests).toBe(1);
  });
});
