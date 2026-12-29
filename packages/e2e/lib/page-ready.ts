import { expect, type Page, type Response } from "@playwright/test";

/**
 * True once React has finished hydrating the document `doc` (the page's
 * `document` when omitted): `hydrateRoot` has taken the container, the root
 * shell is no longer dehydrated, and no Suspense / Activity boundary in the
 * committed tree is still waiting for its server HTML to hydrate. Reads React's
 * own committed fiber tree, so it is the signal a step needs before it clicks a
 * server-rendered control whose handler only exists after hydration (#2253,
 * #3229). Self-contained so Playwright can serialise it into
 * `page.waitForFunction`.
 */
export function isDocumentHydrated(doc?: object | null): boolean {
  type Fiber = {
    tag?: number;
    memoizedState?: { isDehydrated?: boolean; dehydrated?: unknown } | null;
    child?: Fiber | null;
    sibling?: Fiber | null;
  };
  const root =
    doc ?? (globalThis as unknown as { document?: object }).document ?? null;
  if (root === null) return false;
  const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
  if (key === undefined) return false;
  const hostRoot = (root as Record<string, unknown>)[key] as {
    stateNode?: { current?: Fiber };
  } | null;
  const current = hostRoot?.stateNode?.current;
  if (!current || current.memoizedState?.isDehydrated !== false) return false;
  // React 19: SuspenseComponent = 13, ActivityComponent = 31; both keep the
  // dehydrated server boundary in `memoizedState.dehydrated` until it hydrates.
  const stack: Fiber[] = current.child ? [current.child] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (
      (node.tag === 13 || node.tag === 31) &&
      node.memoizedState != null &&
      node.memoizedState.dehydrated != null
    )
      return false;
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  return true;
}

/**
 * The «page is ready for the step» wait of the shared e2e steps (#3465): the
 * document has loaded and React has hydrated it, so a server-rendered control's
 * client handler exists. It replaces `networkidle`, which never settles on a
 * page carrying the real SmartCaptcha widget (its Metrika beacon stays in
 * flight). Data a step reads next is awaited by that step's own auto-waiting
 * locator / `expect` or a `waitForResponse`, never by this helper.
 */
export async function waitForClientReady(page: Page): Promise<void> {
  await page.waitForLoadState("load");
  await page.waitForFunction(isDocumentHydrated, null);
}

/**
 * The same readiness on a page that may show a video provider's player: an event
 * page (a recording), a room (#5116). There the browser's `load` belongs to the
 * provider: it waits for every request of the player's frame, so one hung script
 * of a third party (`api.vigo.tech` inside RuTube's player) holds it for minutes
 * while our page works. The proof is the parsed document and React's hydration
 * of it. Every helper below ends in this wait; none of them waits for `load`,
 * which `goto`, `reload`, `goBack`, `waitForURL` and `toHaveURL` with a
 * predicate all do by default. A test of the playback itself waits for the
 * provider's own signals.
 */
export async function waitForPlayerPageReady(
  page: Page,
  options: { timeout?: number } = {},
): Promise<void> {
  await page.waitForLoadState("domcontentloaded", options);
  await page.waitForFunction(isDocumentHydrated, null, options);
}

/** `page.goto` of a page that may show a player ({@link waitForPlayerPageReady}). */
export async function openPlayerPage(
  page: Page,
  url: string,
): Promise<Response | null> {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForPlayerPageReady(page);
  return response;
}

/** `page.reload` of a page that may show a player ({@link waitForPlayerPageReady}). */
export async function reloadPlayerPage(page: Page): Promise<void> {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForPlayerPageReady(page);
}

/** `page.goBack` to a page that may show a player ({@link waitForPlayerPageReady}). */
export async function goBackToPlayerPage(page: Page): Promise<void> {
  await page.goBack({ waitUntil: "domcontentloaded" });
  await waitForPlayerPageReady(page);
}

/**
 * `page.waitForURL` for a landing on a page that may show a player
 * ({@link waitForPlayerPageReady}): a sign-in's return, a followed link.
 */
export async function landOnPlayerPage(
  page: Page,
  url: RegExp | ((url: URL) => boolean),
  options: { timeout?: number } = {},
): Promise<void> {
  await page.waitForURL(url, { ...options, waitUntil: "domcontentloaded" });
  await waitForPlayerPageReady(page, options);
}

/**
 * `expect(page).toHaveURL(predicate)` on a page that may show a player
 * ({@link waitForPlayerPageReady}), under the same `expect` timeout.
 */
export async function expectPlayerPageUrl(
  page: Page,
  matches: (url: URL) => boolean,
): Promise<void> {
  await expect
    .poll(() => (matches(new URL(page.url())) ? "expected page" : page.url()))
    .toBe("expected page");
  await waitForPlayerPageReady(page);
}

/**
 * An ordering barrier for a step that asserts what the page did NOT send (or
 * sent exactly once) after an action it has already observed settle: one page
 * macrotask runs and its result returns over the protocol, so every request the
 * page had started by then has been reported to the test's `request` listeners.
 * The turn is a `MessageChannel` message, not a timer, because a step may run
 * under `page.clock`, which holds every timer. It replaces a `networkidle`
 * settle, which the SmartCaptcha beacon never lets resolve (#3465).
 */
export async function settleClientTurn(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          resolve();
        };
        channel.port2.postMessage(null);
      }),
  );
}
