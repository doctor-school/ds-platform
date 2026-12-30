/**
 * The browser and the network of the link walk (staging/regression-contour tech
 * spec §6.3): it opens a page, reads the links it shows and asks each address.
 * What a link and an answer mean is decided in `page-links.ts`.
 */
import type { APIRequestContext, Page, Request } from "@playwright/test";

import {
  collectTargets,
  isGone,
  judgeAnswer,
  judgeScreen,
  type CollectedLinks,
  type Judgement,
  type LinkOrigins,
  type LinkTarget,
  type Screen,
} from "./page-links.js";
import { waitForPlayerPageReady } from "./page-ready.js";

/** Links asked at the same time by one worker; the stand has other visitors. */
const PARALLEL_REQUESTS = 6;
const ANSWER_TIMEOUT_MS = 30_000;
/** How long nothing may change before the links of a page are read. */
const QUIET_MS = 300;
/** A page that polls is never silent: its links are read after this long. */
const QUIET_LIMIT_MS = 5_000;
const LOOK_EVERY_MS = 50;
/** How long the browser may take to show anything of a page it opened. */
const SCREEN_TIMEOUT_MS = 10_000;

export interface ReadPage extends CollectedLinks {
  readonly status: number;
  /** The headers the browser itself opened the page with. */
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * The links of a page once they have settled: at least one, the same ones for
 * {@link QUIET_MS}, and no data request of ours open. Hydration alone is not
 * that signal: a 404 document has nothing to hydrate and is drawn afterwards.
 */
export async function settledLinks({
  read,
  busy,
  now,
  wait,
}: {
  readonly read: () => Promise<readonly string[]>;
  readonly busy: () => boolean;
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
}): Promise<readonly string[]> {
  const limit = now() + QUIET_LIMIT_MS;
  let links = await read();
  let since = now();
  while (now() < limit) {
    if (links.length > 0 && now() - since >= QUIET_MS) break;
    await wait(LOOK_EVERY_MS);
    const next = await read();
    if (busy() || next.join("\n") !== links.join("\n")) since = now();
    links = next;
  }
  return links;
}

/**
 * The links of the page as a visitor gets it: hydrated, and with the data the
 * page asks our hosts for after hydration, because some links appear only then.
 */
export async function readLinks(
  page: Page,
  url: string,
  origins: LinkOrigins,
): Promise<ReadPage> {
  const ours = new Set(Object.values(origins).map((o) => new URL(o).origin));
  const open = new Set<Request>();
  const started = (request: Request) => {
    if (!["fetch", "xhr"].includes(request.resourceType())) return;
    if (ours.has(new URL(request.url()).origin)) open.add(request);
  };
  const ended = (request: Request) => void open.delete(request);
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!response) throw new Error(`no response for ${url}`);
    await waitForPlayerPageReady(page);
    const hrefs = await settledLinks({
      read: () =>
        page
          .locator("a[href], area[href]")
          .evaluateAll((links) =>
            links.map((link) => link.getAttribute("href") ?? ""),
          ),
      busy: () => open.size > 0,
      now: Date.now,
      wait: (ms) => page.waitForTimeout(ms),
    });
    return {
      ...collectTargets(hrefs, page.url(), origins),
      status: response.status(),
      headers: navigationHeaders(await response.request().allHeaders()),
    };
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
    page.off("requestfailed", ended);
  }
}

/**
 * What makes a plain request the same visitor's click: the session is bound to
 * the user agent and the language, and the sign-in doors answer only a top-level
 * navigation. Cookies and basic auth are the request context's own.
 */
function navigationHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) =>
      /^(?:accept|accept-language|user-agent|upgrade-insecure-requests|sec-fetch-(?:mode|dest|user))$/.test(
        name,
      ),
    ),
  );
}

export interface Asker {
  readonly page: Page;
  readonly headers: Readonly<Record<string, string>>;
  readonly signInFormAllowed: (target: LinkTarget) => boolean;
}

/** Asks one address: by HTTP, and in the browser only where HTTP cannot say. */
export async function askTarget(
  target: LinkTarget,
  { page, headers, signInFormAllowed }: Asker,
): Promise<Judgement> {
  const request: APIRequestContext = page.context().request;
  let judgement: Judgement;
  try {
    const response = await request.get(target.url, {
      headers: { ...headers },
      timeout: ANSWER_TIMEOUT_MS,
    });
    const contentType = response.headers()["content-type"] ?? "";
    judgement = judgeAnswer(
      {
        status: response.status(),
        contentType,
        finalUrl: response.url(),
        body: /^text\/html\b/i.test(contentType) ? await response.text() : "",
      },
      { signInFormAllowed: signInFormAllowed(target) },
    );
    await response.dispose();
  } catch (error) {
    return noAnswer(error);
  }
  return judgement.verdict === "open"
    ? openTarget(target, page, judgement.why, signInFormAllowed(target))
    : judgement;
}

const noAnswer = (error: unknown): Judgement => ({
  verdict: "broken",
  answer: `no answer (${(error as Error).message.split("\n")[0]})`,
  gone: false,
});

async function openTarget(
  target: LinkTarget,
  from: Page,
  why: string,
  signInFormAllowed: boolean,
): Promise<Judgement> {
  const page = await from.context().newPage();
  try {
    await page.goto(target.url, {
      waitUntil: "domcontentloaded",
      timeout: ANSWER_TIMEOUT_MS,
    });
    await waitForPlayerPageReady(page, { timeout: ANSWER_TIMEOUT_MS });
    const limit = Date.now() + SCREEN_TIMEOUT_MS;
    let screen = await page.evaluate(renderedScreen);
    while (!screen.caught && !screen.text && Date.now() < limit) {
      await page.waitForTimeout(100);
      screen = await page.evaluate(renderedScreen);
    }
    return judgeScreen(screen, page.url(), why, { signInFormAllowed });
  } catch (error) {
    return noAnswer(error);
  } finally {
    await page.close();
  }
}

/**
 * What the hydrated page shows. A failure is known by Next's own boundary that
 * caught it, not by the words of a screen, so a new screen needs no edit here.
 * Self-contained so Playwright can serialise it.
 */
export function renderedScreen(): Screen {
  type Fiber = {
    memoizedState?: unknown;
    child?: Fiber | null;
    sibling?: Fiber | null;
  };
  const visible = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].filter((node) =>
      node.checkVisibility(),
    );
  const texts = (selector: string) =>
    visible(selector)
      .map((node) => node.innerText.trim())
      .filter((text) => text !== "");

  let caught: Screen["caught"] = null;
  const key = Object.keys(document).find((k) =>
    k.startsWith("__reactContainer$"),
  );
  const root = key
    ? (
        document as unknown as Record<
          string,
          { stateNode?: { current?: Fiber } }
        >
      )[key]?.stateNode?.current
    : undefined;
  const stack: Fiber[] = root ? [root] : [];
  while (stack.length > 0 && !caught) {
    const { memoizedState: state, sibling, child } = stack.pop()!;
    // Both boundaries of Next's app router remember the address they caught at.
    if (state && typeof state === "object" && "previousPathname" in state) {
      const { error, triggeredStatus } = state as {
        error?: unknown;
        triggeredStatus?: number;
      };
      if (triggeredStatus !== undefined) caught = "not-found";
      else if (error) caught = "error";
    }
    if (sibling) stack.push(sibling);
    if (child) stack.push(child);
  }
  return {
    caught,
    heading: texts("h1")[0] ?? "",
    failed: visible('[data-variant="error"]').length > 0,
    text: texts("main, body").length > 0,
  };
}

export async function askAll(
  targets: readonly LinkTarget[],
  ask: (target: LinkTarget) => Promise<Judgement>,
): Promise<Map<string, Judgement>> {
  const answers = new Map<string, Judgement>();
  const queue = [...targets];
  await Promise.all(
    Array.from({ length: PARALLEL_REQUESTS }, async () => {
      for (let t = queue.shift(); t; t = queue.shift())
        answers.set(t.key, await ask(t));
    }),
  );
  return answers;
}

/** The links of one page, sorted by what their answers prove. */
export interface LinkReport {
  readonly broken: readonly string[];
  /** Not there when asked, and no longer shown by the page either. */
  readonly vanished: readonly string[];
  /** Not there when first asked, there when asked again. */
  readonly returned: readonly string[];
}

/**
 * Tells a broken link from one that vanished between reading and asking: the
 * other parts of the suite publish and take back events meanwhile. For every
 * address that is gone the page is read AGAIN, later than the failed answer. A
 * page that no longer shows the link was right both times. A page that still
 * shows it links to nothing: the address is asked once more, and that is red.
 * Any other failure (a server error, a lost session) is red at once.
 */
export async function reportLinks(
  answers: ReadonlyMap<string, Judgement>,
  targets: readonly LinkTarget[],
  {
    readAgain,
    askAgain,
  }: {
    readonly readAgain: () => Promise<readonly LinkTarget[]>;
    readonly askAgain: (target: LinkTarget) => Promise<Judgement>;
  },
): Promise<LinkReport> {
  const broken: string[] = [];
  const vanished: string[] = [];
  const returned: string[] = [];
  const line = (target: LinkTarget, judgement: Judgement) =>
    `${target.label} → ${judgement.verdict === "broken" ? judgement.answer : judgement.verdict}`;

  let shownNow: Map<string, LinkTarget> | undefined;
  for (const target of targets) {
    const first = answers.get(target.key);
    if (!first) throw new Error(`${target.label} was never asked`);
    if (first.verdict !== "broken") continue;
    if (!isGone(first)) {
      broken.push(line(target, first));
      continue;
    }
    shownNow ??= new Map((await readAgain()).map((t) => [t.key, t]));
    const shown = shownNow.get(target.key);
    if (!shown) {
      vanished.push(line(target, first));
      continue;
    }
    const second = await askAgain(shown);
    if (second.verdict === "broken") broken.push(line(target, second));
    else returned.push(line(target, first));
  }
  return { broken, vanished, returned };
}
