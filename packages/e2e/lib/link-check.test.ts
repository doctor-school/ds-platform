import { errors, type Page } from "@playwright/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  askAll,
  followRedirects,
  readSource,
  reportLinks,
  secondLook,
  settledLinks,
  sourceFailure,
  within,
} from "./link-check.js";
import type {
  Judgement,
  LinkOrigins,
  LinkTarget,
  Screen,
} from "./page-links.js";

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
    failure,
  }: { shownAgain?: boolean; second?: Judgement; failure?: string } = {},
) => {
  const link = target("/webinars/x");
  const readAgain = vi.fn(async () => ({
    targets: shownAgain ? [link] : [],
    ...(failure ? { failure } : {}),
  }));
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

  it("is red when the page itself failed on the second look: that proves nothing", async () => {
    const { result } = report(GONE, {
      shownAgain: false,
      failure: "HTTP 500",
    });
    expect(await result).toEqual({
      ...NONE,
      broken: [
        "academy /webinars/x → HTTP 404 (the page could not be read again: HTTP 500)",
      ],
    });
  });

  it("names the broken links when the second reading throws", async () => {
    const links = [target("/gone"), target("/failed")];
    const { broken } = await reportLinks(
      new Map([
        [links[0]!.key, GONE],
        [links[1]!.key, FAILED],
      ]),
      links,
      {
        readAgain: () =>
          Promise.reject(new Error("page.goto: Timeout\nCall log: x")),
        askAgain: async () => OK,
      },
    );
    expect(broken).toEqual([
      "academy /gone → HTTP 404 (the page could not be read again: page.goto: Timeout)",
      "academy /failed → HTTP 500",
    ]);
  });

  it("refuses a link that nobody asked", async () => {
    await expect(
      reportLinks(new Map(), [target("/x")], {
        readAgain: async () => ({ targets: [] }),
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
    }).then((settled) => ({ ...settled, now }));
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
    const { links, now, quiet } = await watch([["/"]], Infinity);
    expect(quiet).toBe(false);
    expect(links).toEqual(["/"]);
    expect(now).toBeLessThan(6_000);
  });
});

describe("askAll", () => {
  const on = (host: LinkTarget["host"], path: string): LinkTarget => ({
    ...target(path),
    key: `${host}${path}`,
    host,
  });

  it("asks the first address of each host alone: it settles the silent sign-in check", async () => {
    const open = new Set<string>();
    const alone: string[] = [];
    const targets = ["/a", "/b", "/c"].flatMap((p) => [
      on("academy", p),
      on("doctor", p),
    ]);
    const answers = await askAll(targets, async (t) => {
      if (open.size === 0) alone.push(t.key);
      else expect([...open]).not.toContain("doctor/a");
      open.add(t.key);
      await new Promise((r) => setTimeout(r, 5));
      open.delete(t.key);
      return OK;
    });
    expect(alone.slice(0, 2)).toEqual(["academy/a", "doctor/a"]);
    expect(answers.size).toBe(6);
  });

  it("takes an ordinary page for that first address: the check skips files and sign-in doors", async () => {
    const skipped = ["/login", "/reset", "/auth/x", "/a.pdf", "/v1/files/1"];
    const targets = [...skipped, "/b", "/c"].map((p) => on("academy", p));
    const asked: string[] = [];
    await askAll(targets, async (t) => {
      asked.push(t.key);
      return OK;
    });
    expect(asked[0]).toBe("academy/b");
    expect([...asked].sort()).toEqual(targets.map(({ key }) => key).sort());
  });

  it("starts with what there is when a host has no ordinary page", async () => {
    const asked: string[] = [];
    await askAll([on("doctor", "/login")], async (t) => {
      asked.push(t.key);
      return OK;
    });
    expect(asked).toEqual(["doctor/login"]);
  });

  it("asks an address that landed elsewhere once more, alone, and believes that answer", async () => {
    const asked: string[] = [];
    const targets = [on("academy", "/a"), on("doctor", "/dead")];
    const answers = await askAll(targets, async (t) => {
      const again = asked.includes(t.key);
      asked.push(t.key);
      if (t.key !== "doctor/dead") return OK;
      return again ? GONE : { verdict: "ok", landed: "doctor /" };
    });
    expect(answers.get("doctor/dead")).toEqual(GONE);
    expect(asked).toEqual(["academy/a", "doctor/dead", "doctor/dead"]);
  });
});

describe("sourceFailure", () => {
  const origins: LinkOrigins = {
    academy: "https://a.test",
    doctor: "https://d.test",
    login: "https://l.test",
  };
  const read = (
    screen: Partial<Screen> = {},
    over: { status?: number; url?: string; targets?: LinkTarget[] } = {},
    { declared = 200, signInFormAllowed = false } = {},
  ) =>
    sourceFailure(
      {
        status: 200,
        url: "https://a.test/page",
        targets: [target("/")],
        excluded: [],
        headers: {},
        quiet: true,
        screen: {
          caught: null,
          heading: "Страница",
          failed: false,
          text: true,
          ...screen,
        },
        ...over,
      },
      declared,
      { signInFormAllowed, askedUrl: "https://a.test/page", origins },
    );
  const FORM = "https://l.test/login?authRequest=V2_1";

  it("accepts a page that shows itself, and a not-found page the route declares", () => {
    expect(read()).toBeUndefined();
    expect(
      read({ caught: "not-found" }, { status: 404 }, { declared: 404 }),
    ).toBeUndefined();
  });

  it("refuses a wrong status, no links, and a 200 whose chrome frames a failure", () => {
    expect(read({}, { status: 500 })).toBe("HTTP 500 instead of 200");
    expect(read({}, { targets: [] })).toBeDefined();
    expect(read({ caught: "not-found" })).toContain("not-found screen");
    expect(read({ caught: "error" })).toContain("error screen");
  });

  it("refuses the sign-in form in place of a doctor's page, not of a guest's", () => {
    const form = [{ heading: "Вход" }, { url: FORM }] as const;
    expect(read(...form)).toContain("sign-in form");
    expect(read(...form, { signInFormAllowed: true })).toBeUndefined();
  });
});

describe("readSource (#5239)", () => {
  const origins: LinkOrigins = {
    academy: "https://a.test",
    doctor: "https://d.test",
    login: "https://l.test",
  };
  const URL_ = "https://a.test/page";
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A page that answered `status`; `hydrates: false` never becomes ready. */
  function fakePage({
    status = 200,
    hydrates = true,
    parsedAfter = 0,
    lands = URL_,
    goto,
  }: {
    status?: number;
    hydrates?: boolean;
    parsedAfter?: number;
    lands?: string;
    goto?: () => Promise<never>;
  }) {
    const calls: string[] = [];
    const page = {
      on: () => undefined,
      off: () => undefined,
      url: () => lands,
      goto: async (_: string, options: { waitUntil?: string }) => {
        calls.push(`goto ${options.waitUntil}`);
        if (goto) return goto();
        return {
          status: () => status,
          request: () => ({ allHeaders: async () => ({ accept: "x" }) }),
        };
      },
      waitForLoadState: async () => {
        calls.push("load state");
        if (parsedAfter) await new Promise((r) => setTimeout(r, parsedAfter));
      },
      waitForFunction: (
        _: unknown,
        __: unknown,
        { timeout }: { timeout?: number } = {},
      ) => {
        calls.push("hydration");
        if (hydrates) return Promise.resolve(null);
        return new Promise((_resolve, reject) => {
          if (timeout)
            setTimeout(
              () => reject(new errors.TimeoutError("Timeout")),
              timeout,
            );
        });
      },
      waitForTimeout: (ms: number) => new Promise((r) => setTimeout(r, ms)),
      locator: () => ({ evaluateAll: async () => ["/x"] }),
      evaluate: async (): Promise<Screen> => ({
        caught: null,
        heading: "Страница",
        failed: false,
        text: true,
      }),
    };
    return { page: page as unknown as Page, calls };
  }
  const read = (page: Page, declaredStatus = 200) =>
    readSource(page, URL_, declaredStatus, {
      origins,
      signInFormAllowed: false,
    });

  it("a page that answers 503 fails by its status, with no wait for hydration", async () => {
    const { page, calls } = fakePage({ status: 503, hydrates: false });
    // No timer runs here: a wait of any length would hang the test.
    expect(await read(page)).toEqual({ failure: "HTTP 503 instead of 200" });
    expect(calls).toEqual(["goto commit"]);
  });

  it("a page with the right status that never hydrates fails at the 30 s limit and says so", async () => {
    const { page } = fakePage({ hydrates: false });
    const settled = vi.fn();
    const reading = read(page).then((seen) => {
      settled();
      return seen;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalled();
    expect(await reading).toEqual({
      failure: "HTTP 200, but it did not hydrate within 30 s",
    });
  });

  it("the 30 s are one limit for the document and its hydration together", async () => {
    const { page } = fakePage({ parsedAfter: 20_000, hydrates: false });
    const settled = vi.fn();
    void read(page).then(settled);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith({
      failure: "HTTP 200, but it did not hydrate within 30 s",
    });
  });

  it("a page that gives no answer at all fails and says so", async () => {
    const { page } = fakePage({
      goto: () => Promise.reject(new Error("page.goto: Timeout\nCall log")),
    });
    expect(await read(page)).toEqual({
      failure: "no answer (page.goto: Timeout)",
    });
  });

  it.each([200, 404])(
    "a page that answers its declared %i is read",
    async (status) => {
      const reading = read(fakePage({ status }).page, status);
      await vi.advanceTimersByTimeAsync(1_000);
      const { page, failure } = await reading;
      expect(failure).toBeUndefined();
      expect(page?.targets.map(({ label }) => label)).toEqual(["academy /x"]);
      expect(page?.landed).toBeUndefined();
    },
  );

  it("names the page an address settled on, when it is another one", async () => {
    const reading = read(fakePage({ lands: "https://d.test/feed" }).page);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await reading).page?.landed).toBe("doctor /feed");
  });
});

describe("within (#5239)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const never = () => new Promise<never>(() => undefined);

  it("gives the result of work that ends in time, and its error", async () => {
    expect(await within(10, async () => "done")).toBe("done");
    await expect(
      within(10, () => Promise.reject(new Error("own"))),
    ).rejects.toThrow("own");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts nothing when no time is left", async () => {
    const work = vi.fn(never);
    await expect(within(0, work)).rejects.toThrow("out of time");
    expect(work).not.toHaveBeenCalled();
  });

  it("a second reading that never ends leaves the broken links named", async () => {
    const link = target("/gone");
    const report = reportLinks(new Map([[link.key, GONE]]), [link], {
      readAgain: () => within(5_000, never),
      askAgain: async () => OK,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await report).broken).toEqual([
      "academy /gone → HTTP 404 (the page could not be read again: out of time)",
    ]);
  });
});

describe("secondLook (#5239)", () => {
  const seen = (landed?: string) => ({
    targets: [target("/x")],
    excluded: [],
    status: 200,
    url: "https://a.test/page",
    screen: { caught: null, heading: "x", failed: false, text: true },
    quiet: true,
    headers: {},
    landed,
  });

  it("is the links of the page when it settled where it did before", () => {
    expect(secondLook(seen(), { page: seen() })).toEqual({
      targets: [target("/x")],
    });
    expect(
      secondLook(seen("doctor /"), { page: seen("doctor /") }).failure,
    ).toBeUndefined();
  });

  it("proves nothing when the page failed or settled on another address", () => {
    expect(secondLook(seen(), { failure: "HTTP 500" }).failure).toBe(
      "HTTP 500",
    );
    expect(secondLook(seen(), { page: seen("doctor /") }).failure).toBe(
      "it settled on doctor /, not on the page itself as before",
    );
    expect(secondLook(seen("doctor /"), { page: seen() }).failure).toBe(
      "it settled on the page itself, not on doctor / as before",
    );
  });
});

describe("followRedirects", () => {
  const OURS = new Set(["https://a.test", "https://idp.test"]);
  const follow = (hops: Record<string, string>, start: string) => {
    const requested: string[] = [];
    return followRedirects(
      async (url) => {
        requested.push(url);
        const location = hops[url];
        return { status: location ? 303 : 200, location, response: url };
      },
      start,
      OURS,
    ).then((end) => ({ end, requested }));
  };

  it("ends on the address that answered, relative hops and the IdP included", async () => {
    const { end } = await follow(
      {
        "https://a.test/x": "https://idp.test/authorize",
        "https://idp.test/authorize": "https://a.test/callback",
        "https://a.test/callback": "/y#",
      },
      "https://a.test/x",
    );
    expect(end).toEqual({
      url: "https://a.test/y#",
      response: "https://a.test/y#",
    });
  });

  it("stops before it requests another site, and names it", async () => {
    const { end, requested } = await follow(
      { "https://a.test/x": "https://else.test/y" },
      "https://a.test/x",
    );
    expect(end).toEqual({ outside: "https://else.test" });
    expect(requested).toEqual(["https://a.test/x"]);
  });

  it("does not follow a loop for ever", async () => {
    await expect(
      follow({ "https://a.test/x": "/x" }, "https://a.test/x"),
    ).rejects.toThrow("redirects");
  });
});
