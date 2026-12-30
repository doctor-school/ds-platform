import { describe, expect, it, vi } from "vitest";

import { reportLinks, settledLinks } from "./link-check.js";
import type { Judgement, LinkTarget } from "./page-links.js";

const target = (path: string): LinkTarget => ({
  key: `https://a.test${path}`,
  url: `https://a.test${path}`,
  host: "academy",
  label: `academy ${path}`,
});
const OK: Judgement = { verdict: "ok" };
const GONE: Judgement = { verdict: "broken", answer: "HTTP 404", gone: true };
const FAILED: Judgement = {
  verdict: "broken",
  answer: "HTTP 500",
  gone: false,
};

const report = (
  first: Judgement,
  {
    shownAgain = true,
    second = first,
  }: { shownAgain?: boolean; second?: Judgement } = {},
) => {
  const link = target("/webinars/x");
  const readAgain = vi.fn(async () => (shownAgain ? [link] : []));
  const askAgain = vi.fn(async () => second);
  return {
    readAgain,
    askAgain,
    result: reportLinks(new Map([[link.key, first]]), [link], {
      readAgain,
      askAgain,
    }),
  };
};
const NONE = { broken: [], vanished: [], returned: [] };

describe("reportLinks", () => {
  it("reads nothing again when every link is good", async () => {
    const { result, readAgain } = report(OK);
    expect(await result).toEqual(NONE);
    expect(readAgain).not.toHaveBeenCalled();
  });

  it("is red for a missing address the page still links to, with link and answer", async () => {
    expect(await report(GONE).result).toEqual({
      ...NONE,
      broken: ["academy /webinars/x → HTTP 404"],
    });
  });

  it("is not red for a link the page took down itself, and names it", async () => {
    const { result, askAgain } = report(GONE, { shownAgain: false });
    expect(await result).toEqual({
      ...NONE,
      vanished: ["academy /webinars/x → HTTP 404"],
    });
    expect(askAgain).not.toHaveBeenCalled();
  });

  it("is not red for an address that came back, and names it", async () => {
    expect(await report(GONE, { second: OK }).result).toEqual({
      ...NONE,
      returned: ["academy /webinars/x → HTTP 404"],
    });
  });

  it("is red at once for a server error: no second look can excuse it", async () => {
    const { result, readAgain } = report(FAILED, { shownAgain: false });
    expect((await result).broken).toEqual(["academy /webinars/x → HTTP 500"]);
    expect(readAgain).not.toHaveBeenCalled();
  });

  it("refuses a link that nobody asked", async () => {
    await expect(
      reportLinks(new Map(), [target("/x")], {
        readAgain: async () => [],
        askAgain: async () => OK,
      }),
    ).rejects.toThrow("academy /x was never asked");
  });
});

describe("settledLinks", () => {
  /** A page whose links are `steps[n]` at the n-th look, one look per 100 ms. */
  const watch = (steps: string[][], busyLooks = 0) => {
    let now = 0;
    let look = 0;
    return settledLinks({
      read: async () => steps[Math.min(look++, steps.length - 1)]!,
      busy: () => look < busyLooks,
      now: () => now,
      wait: async (ms) => void (now += ms),
    }).then((links) => ({ links, now }));
  };

  it("waits for the first link of a page the client draws after hydration", async () => {
    expect((await watch([[], [], [], [], [], [], ["/"]])).links).toEqual(["/"]);
  });

  it("waits until the links stop changing", async () => {
    expect((await watch([["/"], ["/"], ["/", "/a"]])).links).toEqual([
      "/",
      "/a",
    ]);
  });

  it("waits for the data requests of the page", async () => {
    const steps = [...Array<string[]>(9).fill(["/"]), ["/", "/late"]];
    expect((await watch(steps, 10)).links).toEqual(["/", "/late"]);
  });

  it("reads a page that is never silent once its time is up", async () => {
    const { links, now } = await watch([["/"]], Infinity);
    expect(links).toEqual(["/"]);
    expect(now).toBeLessThan(6_000);
  });
});
