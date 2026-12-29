import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";

import {
  expectPlayerPageUrl,
  goBackToPlayerPage,
  isDocumentHydrated,
  landOnPlayerPage,
  openPlayerPage,
  reloadPlayerPage,
  settleClientTurn,
  waitForPlayerPageReady,
} from "./page-ready.js";

/** A React container the way `hydrateRoot` leaves it: a key on the container
 * pointing at the HostRoot fiber whose `stateNode` is the FiberRoot. */
function container(current: object): object {
  const hostRoot = { stateNode: { current } };
  return { __reactContainer$k3y: hostRoot };
}

function fiber(
  tag: number,
  memoizedState: unknown,
  child: object | null = null,
  sibling: object | null = null,
) {
  return { tag, memoizedState, child, sibling };
}

describe("isDocumentHydrated", () => {
  it("is false before React has taken the document (no container key)", () => {
    expect(isDocumentHydrated({ title: "x" })).toBe(false);
  });

  it("is false while the root shell is still dehydrated", () => {
    expect(
      isDocumentHydrated(container(fiber(3, { isDehydrated: true }))),
    ).toBe(false);
  });

  it("is false while a Suspense boundary deeper in the tree is still dehydrated", () => {
    const pending = fiber(13, { dehydrated: {} });
    const tree = fiber(
      3,
      { isDehydrated: false },
      fiber(5, null, fiber(0, null), pending),
    );
    expect(isDocumentHydrated(container(tree))).toBe(false);
  });

  it("is false while an Activity boundary is still dehydrated", () => {
    const tree = fiber(
      3,
      { isDehydrated: false },
      fiber(31, { dehydrated: {} }),
    );
    expect(isDocumentHydrated(container(tree))).toBe(false);
  });

  it("is true once the root and every boundary have hydrated", () => {
    const tree = fiber(
      3,
      { isDehydrated: false },
      fiber(5, null, fiber(13, { dehydrated: null }), fiber(13, null)),
    );
    expect(isDocumentHydrated(container(tree))).toBe(true);
  });
});

describe("settleClientTurn", () => {
  it("runs one page macrotask through the protocol before resolving", async () => {
    const calls: string[] = [];
    const page = {
      evaluate: async (fn: () => Promise<void>) => {
        calls.push(String(fn));
        await fn();
      },
    };
    await settleClientTurn(page as never);
    expect(calls).toHaveLength(1);
    // A message-channel turn, never a timer: a step may run under `page.clock`.
    expect(calls[0]).toContain("MessageChannel");
    expect(calls[0]).not.toContain("setTimeout");
  });
});

describe("the player page waits (#5116)", () => {
  /** A page whose `load` a player's hung script holds: a wait for it rejects. */
  function pageWithoutLoad(url: string) {
    const calls: string[] = [];
    const reach = (call: string, state: string | undefined) => {
      calls.push(call);
      return state === "domcontentloaded"
        ? Promise.resolve(null)
        : Promise.reject(new Error(`${call} waits for load`));
    };
    const page = {
      url: () => url,
      goto: (_: string, o?: { waitUntil?: string }) =>
        reach("goto", o?.waitUntil),
      reload: (o?: { waitUntil?: string }) => reach("reload", o?.waitUntil),
      goBack: (o?: { waitUntil?: string }) => reach("goBack", o?.waitUntil),
      waitForURL: (_: unknown, o?: { waitUntil?: string }) =>
        reach("waitForURL", o?.waitUntil),
      waitForLoadState: (state?: string) => reach("waitForLoadState", state),
      waitForFunction: (fn: unknown) => {
        calls.push(fn === isDocumentHydrated ? "hydrated" : "other");
        return Promise.resolve(null);
      },
    };
    return { page: page as unknown as Page, calls };
  }

  const at = (url: URL) => url.pathname === "/events/x";
  it.each<[string, (page: Page) => Promise<unknown>]>([
    ["waitForPlayerPageReady", (page) => waitForPlayerPageReady(page)],
    ["openPlayerPage", (page) => openPlayerPage(page, "/events/x")],
    ["reloadPlayerPage", (page) => reloadPlayerPage(page)],
    ["goBackToPlayerPage", (page) => goBackToPlayerPage(page)],
    ["landOnPlayerPage", (page) => landOnPlayerPage(page, at)],
    ["expectPlayerPageUrl", (page) => expectPlayerPageUrl(page, at)],
  ])("%s never waits for load and ends hydrated", async (_name, wait) => {
    const { page, calls } = pageWithoutLoad("https://site.test/events/x");
    await wait(page);
    expect(calls.at(-1)).toBe("hydrated");
  });
});
