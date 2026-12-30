/**
 * The browser and the network of the link walk (staging/regression-contour tech
 * spec §6.3): it opens a page, reads the links it shows and asks each address.
 * What a link and an answer mean is decided in `page-links.ts`.
 */
import {
  errors,
  request as playwrightRequest,
  type APIResponse,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";

import {
  collectTargets,
  isGone,
  judgeAnswer,
  judgeScreen,
  mayRunSilentCheck,
  settledElsewhere,
  type CollectedLinks,
  type JudgeOptions,
  type Judgement,
  type LinkOrigins,
  type LinkTarget,
  type Screen,
} from "./page-links.js";
import { waitForPlayerPageReady } from "./page-ready.js";
import { standHttpCredentials } from "./stand-http-credentials.js";

/** Links asked at the same time by one worker; the stand has other visitors. */
const PARALLEL_REQUESTS = 6;
const MAX_REDIRECTS = 20;
const ANSWER_TIMEOUT_MS = 30_000;
/** How long nothing may change before the links of a page are read. */
const QUIET_MS = 300;
/** A page that polls is never silent: its links are read after this long. */
const QUIET_LIMIT_MS = 5_000;
const LOOK_EVERY_MS = 50;
/** How long a page that answered well may take to hydrate. */
const HYDRATION_LIMIT_MS = 30_000;
/** How long the browser may take to show anything of a page it opened. */
const SCREEN_TIMEOUT_MS = 10_000;

export interface ReadPage extends CollectedLinks {
  readonly status: number;
  /** Where the page settled, and what it shows there. */
  readonly url: string;
  readonly screen: Screen;
  /** The place the page settled on, when it is not the address it was opened by. */
  readonly landed: string | undefined;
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

class OutOfTime extends Error {
  constructor() {
    super("out of time");
  }
}

/** The result of `work`, or an error once `ms` have passed. */
export async function within<T>(
  ms: number,
  work: () => Promise<T>,
): Promise<T> {
  if (ms <= 0) throw new OutOfTime();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new OutOfTime()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** A page to read links from, or why it is none. */
export type SourceReading =
  | { readonly page: ReadPage; readonly failure?: undefined }
  | { readonly page?: undefined; readonly failure: string };

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0]!;

const statusFailure = (
  status: number,
  declaredStatus: number,
): string | undefined =>
  status === declaredStatus
    ? undefined
    : `HTTP ${status} instead of ${declaredStatus}`;

/**
 * The links of the page as a visitor gets it: hydrated, and with the data the
 * page asks our hosts for after hydration, because some links appear only then.
 * The status is judged as soon as the page answers: an error page may never
 * hydrate, and waiting for it would only hide the status behind a time limit.
 */
export async function readSource(
  page: Page,
  url: string,
  declaredStatus: number,
  options: Omit<JudgeOptions, "askedUrl">,
): Promise<SourceReading> {
  const { origins } = options;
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
    let response: Response | null;
    try {
      response = await page.goto(url, {
        waitUntil: "commit",
        timeout: ANSWER_TIMEOUT_MS,
      });
    } catch (error) {
      return { failure: `no answer (${firstLine(error)})` };
    }
    if (!response) return { failure: "no answer" };
    const wrong = statusFailure(response.status(), declaredStatus);
    if (wrong !== undefined) return { failure: wrong };
    try {
      // Its two waits would each take the whole limit.
      await within(HYDRATION_LIMIT_MS, () =>
        waitForPlayerPageReady(page, { timeout: HYDRATION_LIMIT_MS }),
      );
    } catch (error) {
      if (!(error instanceof OutOfTime || error instanceof errors.TimeoutError))
        throw error;
      return {
        failure: `HTTP ${response.status()}, but it did not hydrate within ${HYDRATION_LIMIT_MS / 1000} s`,
      };
    }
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
    const seen: ReadPage = {
      ...collectTargets(links, page.url(), origins),
      status: response.status(),
      url: page.url(),
      screen: await page.evaluate(renderedScreen),
      landed: settledElsewhere(page.url(), { askedUrl: url, origins }),
      quiet,
      headers: navigationHeaders(await response.request().allHeaders()),
    };
    const failure = sourceFailure(seen, declaredStatus, {
      ...options,
      askedUrl: url,
    });
    return failure === undefined ? { page: seen } : { failure };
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
  { status, url, screen, targets }: Omit<ReadPage, "landed">,
  declaredStatus: number,
  options: JudgeOptions,
): string | undefined {
  const wrong = statusFailure(status, declaredStatus);
  if (wrong !== undefined) return wrong;
  if (targets.length === 0) return "it shows no internal link";
  if (declaredStatus !== 200) return undefined; // a not-found screen by design
  const judged = judgeScreen(screen, url, "the page itself", options);
  return judged.verdict === "broken" ? judged.answer : undefined;
}

export interface Asker {
  readonly page: Page;
  readonly origins: LinkOrigins;
  /** The only origins a request may go to: our hosts and their IdP. */
  readonly mayAsk: ReadonlySet<string>;
  readonly headers: Readonly<Record<string, string>>;
  readonly signInFormAllowed: (target: LinkTarget) => boolean;
}

/**
 * The end of a redirect chain. Followed by hand, so that no request, and no basic
 * auth or cookie with it, ever leaves `mayAsk`: a hop outside is named, not made.
 */
export async function followRedirects<T>(
  get: (url: string) => Promise<{
    readonly status: number;
    readonly location: string | undefined;
    readonly response: T;
  }>,
  start: string,
  mayAsk: ReadonlySet<string>,
): Promise<
  { readonly url: string; readonly response: T } | { readonly outside: string }
> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const { origin } = new URL(url);
    if (!mayAsk.has(origin)) return { outside: origin };
    const { status, location, response } = await get(url);
    if (status < 300 || status >= 400 || !location) return { url, response };
    url = new URL(location, url).href;
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

const leavesOurHosts = (origin: string): Judgement => ({
  verdict: "broken",
  answer: `a redirect to ${origin}, outside our hosts (not requested)`,
  gone: false,
});

/**
 * The origin of the IdP behind a storefront: where its sign-in door sends a
 * visitor with no cookies. Every sign-in chain passes through it, and no run is
 * told its address.
 */
export async function idpOriginOf(
  signInDoor: string,
  headers: Readonly<Record<string, string>>,
): Promise<string> {
  const httpCredentials = standHttpCredentials();
  const visitor = await playwrightRequest.newContext({
    extraHTTPHeaders: { ...headers },
    ...(httpCredentials ? { httpCredentials } : {}),
  });
  try {
    const response: APIResponse = await visitor.get(signInDoor, {
      maxRedirects: 0,
      timeout: ANSWER_TIMEOUT_MS,
    });
    const location = response.headers()["location"];
    if (!location)
      throw new Error(
        `the sign-in door answered HTTP ${response.status()} and named no IdP`,
      );
    return new URL(location, signInDoor).origin;
  } finally {
    await visitor.dispose();
  }
}

/** Asks one address: by HTTP, and in the browser only where HTTP cannot say. */
export async function askTarget(
  target: LinkTarget,
  { page, origins, mayAsk, headers, signInFormAllowed }: Asker,
): Promise<Judgement> {
  const options: JudgeOptions = {
    signInFormAllowed: signInFormAllowed(target),
    askedUrl: target.url,
    origins,
  };
  let judgement: Judgement;
  try {
    const end = await followRedirects(
      async (url) => {
        const response = await page.context().request.get(url, {
          headers: { ...headers },
          timeout: ANSWER_TIMEOUT_MS,
          maxRedirects: 0,
          maxRetries: 1, // a reset connection only, never an answer
        });
        return {
          status: response.status(),
          location: response.headers()["location"],
          response,
        };
      },
      target.url,
      mayAsk,
    );
    if ("outside" in end) return leavesOurHosts(end.outside);
    const { response, url: finalUrl } = end;
    const contentType = response.headers()["content-type"] ?? "";
    judgement = judgeAnswer(
      {
        status: response.status(),
        contentType,
        finalUrl,
        body: /^text\/html\b/i.test(contentType) ? await response.text() : "",
      },
      options,
    );
    await response.dispose();
  } catch (error) {
    return noAnswer(error);
  }
  return judgement.verdict === "open"
    ? openTarget(target, page, judgement.why, options, mayAsk)
    : judgement;
}

export const noAnswer = (error: unknown): Judgement => ({
  verdict: "broken",
  answer: `no answer (${firstLine(error)})`,
  gone: false,
  unanswered: true,
});

async function openTarget(
  target: LinkTarget,
  from: Page,
  why: string,
  options: JudgeOptions,
  mayAsk: ReadonlySet<string>,
): Promise<Judgement> {
  const page = await from.context().newPage();
  let outside: string | undefined;
  try {
    // A streamed redirect reaches only the browser: its own target is stopped here.
    // Playwright does not route the hops a server answers after that; `landedAt`
    // makes a page that ended outside red.
    await page.route(
      (url) => !mayAsk.has(url.origin),
      (route, request) => {
        if (
          !request.isNavigationRequest() ||
          request.frame() !== page.mainFrame()
        )
          return route.continue();
        outside = new URL(request.url()).origin;
        return route.abort();
      },
    );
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
    return outside
      ? leavesOurHosts(outside)
      : judgeScreen(screen, page.url(), why, options);
  } catch (error) {
    return outside ? leavesOurHosts(outside) : noAnswer(error);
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
 * one cookie, so one address of each host goes first, alone, and settles it: an
 * ordinary page where there is one, because the check skips the others. An address
 * that landed on another page is asked once more, alone, for its own answer.
 */
export async function askAll(
  targets: readonly LinkTarget[],
  ask: (target: LinkTarget) => Promise<Judgement>,
): Promise<Map<string, Judgement>> {
  const answers = new Map<string, Judgement>();
  const put = async (target: LinkTarget) =>
    void answers.set(target.key, await ask(target));

  const firsts = [...new Set(targets.map(({ host }) => host))].map((host) => {
    const own = targets.filter((target) => target.host === host);
    return own.find(mayRunSilentCheck) ?? own[0]!;
  });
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
 * What a second reading of a page is worth beside the first. One that settled on
 * another address shows the links of another page, so a link missing there proves
 * nothing.
 */
export function secondLook(
  first: Pick<ReadPage, "landed">,
  { page, failure }: SourceReading,
): SecondLook {
  if (failure !== undefined) return { targets: [], failure };
  if (page.landed === first.landed) return { targets: page.targets };
  const place = (landed: string | undefined) => landed ?? "the page itself";
  return {
    targets: [],
    failure: `it settled on ${place(page.landed)}, not on ${place(first.landed)} as before`,
  };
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
    look ??= await readAgain().catch((error: unknown) => ({
      targets: [],
      failure: firstLine(error),
    }));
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
