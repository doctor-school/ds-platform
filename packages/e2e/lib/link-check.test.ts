import { describe, expect, it, vi } from "vitest";

import {
  askAll,
  followRedirects,
  reportLinks,
  settledLinks,
  sourceFailure,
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
