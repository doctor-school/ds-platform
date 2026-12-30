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
  type JudgeOptions,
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
  /** Where the page settled, and what it shows there. */
  readonly url: string;
  readonly screen: Screen;
  /** False when the time limit, not silence, ended the wait for its links. */
  readonly quiet: boolean;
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
}): Promise<{ readonly links: readonly string[]; readonly quiet: boolean }> {
  const limit = now() + QUIET_LIMIT_MS;
  let links = await read();
  let since = now();
  while (now() < limit) {
    if (links.length > 0 && now() - since >= QUIET_MS)
      return { links, quiet: true };
    await wait(LOOK_EVERY_MS);
    const next = await read();
    if (busy() || next.join("\n") !== links.join("\n")) since = now();
    links = next;
  }
  return { links, quiet: false };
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
    const { links, quiet } = await settledLinks({
      read: () =>
        page
          .locator("a[href], area[href]")
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("href") ?? ""),
          ),
      busy: () => open.size > 0,
      now: Date.now,
      wait: (ms) => page.waitForTimeout(ms),
    });
    return {
      ...collectTargets(links, page.url(), origins),
      status: response.status(),
      url: page.url(),
      screen: await page.evaluate(renderedScreen),
      quiet,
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

/**
 * Why a page may not stand for its links, if it may not. The chrome shows links
 * on an error screen and on the sign-in form too, so having some proves nothing.
 */
export function sourceFailure(
  { status, url, screen, targets }: ReadPage,
  declaredStatus: number,
  options: JudgeOptions,
): string | undefined {
  if (status !== declaredStatus)
    return `HTTP ${status} instead of ${declaredStatus}`;
  if (targets.length === 0) return "it shows no internal link";
  if (declaredStatus !== 200) return undefined; // a not-found screen by design
  const judged = judgeScreen(screen, url, "the page itself", options);
  return judged.verdict === "broken" ? judged.answer : undefined;
}

export interface Asker {
  readonly page: Page;
  readonly origins: LinkOrigins;
  readonly headers: Readonly<Record<string, string>>;
  readonly signInFormAllowed: (target: LinkTarget) => boolean;
}

/** Asks one address: by HTTP, and in the browser only where HTTP cannot say. */
export async function askTarget(
  target: LinkTarget,
  { page, origins, headers, signInFormAllowed }: Asker,
): Promise<Judgement> {
  const options: JudgeOptions = {
    signInFormAllowed: signInFormAllowed(target),
    askedUrl: target.url,
    origins,
  };
  const request: APIRequestContext = page.context().request;
  let judgement: Judgement;
  try {
    const response = await request.get(target.url, {
      headers: { ...headers },
      timeout: ANSWER_TIMEOUT_MS,
      maxRetries: 2, // a reset connection only, never an answer
    });
    const contentType = response.headers()["content-type"] ?? "";
    judgement = judgeAnswer(
      {
        status: response.status(),
        contentType,
        finalUrl: response.url(),
        body: /^text\/html\b/i.test(contentType) ? await response.text() : "",
      },
      options,
    );
    await response.dispose();
  } catch (error) {
    return noAnswer(error);
  }
  return judgement.verdict === "open"
    ? openTarget(target, page, judgement.why, options)
    : judgement;
}

const noAnswer = (error: unknown): Judgement => ({
  verdict: "broken",
  answer: `no answer (${(error as Error).message.split("\n")[0]})`,
  gone: false,
  unanswered: true,
});

async function openTarget(
  target: LinkTarget,
  from: Page,
  why: string,
  options: JudgeOptions,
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
    return judgeScreen(screen, page.url(), why, options);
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

/**
 * Asks every address, several at a time, but not where one could get the answer
 * of another. A storefront's silent sign-in check (003 EARS-63) keeps its state in
 * one cookie, so the first address of each host goes alone and settles it; an
 * address that landed on another page is asked once more, alone, for its own answer.
 */
export async function askAll(
  targets: readonly LinkTarget[],
  ask: (target: LinkTarget) => Promise<Judgement>,
): Promise<Map<string, Judgement>> {
  const answers = new Map<string, Judgement>();
  const put = async (target: LinkTarget) =>
    void answers.set(target.key, await ask(target));

  const firsts = targets.filter(
    (target, at) => targets.findIndex((t) => t.host === target.host) === at,
  );
  for (const target of firsts) await put(target);

  const queue = targets.filter((target) => !firsts.includes(target));
  await Promise.all(
    Array.from({ length: PARALLEL_REQUESTS }, async () => {
      for (let t = queue.shift(); t; t = queue.shift()) await put(t);
    }),
  );

  for (const target of targets) {
    const answer = answers.get(target.key)!;
    if (answer.verdict === "ok" && answer.landed) await put(target);
  }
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

/** The second reading of the page; `failure` when it proves nothing. */
export interface SecondLook {
  readonly targets: readonly LinkTarget[];
  readonly failure?: string | undefined;
}

/**
 * Tells a broken link from one that vanished between reading and asking: the
 * other parts of the suite publish and take back events meanwhile. For every
 * address that is gone the page is read AGAIN, later than the failed answer. A
 * page that no longer shows the link was right both times. A page that still
 * shows it links to nothing: the address is asked once more, and that is red.
 * A page that failed on the second look proves nothing, so the link stays red.
 * Any other failure (a server error, a lost session) is red at once.
 */
export async function reportLinks(
  answers: ReadonlyMap<string, Judgement>,
  targets: readonly LinkTarget[],
  {
    readAgain,
    askAgain,
  }: {
    readonly readAgain: () => Promise<SecondLook>;
    readonly askAgain: (target: LinkTarget) => Promise<Judgement>;
  },
): Promise<LinkReport> {
  const broken: string[] = [];
  const vanished: string[] = [];
  const returned: string[] = [];
  const line = (target: LinkTarget, judgement: Judgement) =>
    `${target.label} → ${judgement.verdict === "broken" ? judgement.answer : judgement.verdict}`;

  let look: SecondLook | undefined;
  for (const target of targets) {
    const first = answers.get(target.key);
    if (!first) throw new Error(`${target.label} was never asked`);
    if (first.verdict !== "broken") continue;
    if (!isGone(first)) {
      broken.push(line(target, first));
      continue;
    }
    look ??= await readAgain();
    if (look.failure !== undefined) {
      broken.push(
        `${line(target, first)} (the page could not be read again: ${look.failure})`,
      );
      continue;
    }
    const shown = look.targets.find(({ key }) => key === target.key);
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
