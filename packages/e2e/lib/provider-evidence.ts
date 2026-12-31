import {
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

/**
 * What an external video provider did while a live test waited for its video
 * (#4844). `tools/staging/e2e-stage.mjs` repeats the failed tests of a live leg only when every
 * one of them carries the annotation this recorder writes, so the rule here is
 * strict: no evidence from the provider itself, no annotation.
 *
 * The one evidence: a host that serves the provider's playback answered 5xx or did
 * not connect, the same resource never answered after that, and the video's clock
 * never moved after that. Green runs carry 502s the provider recovered from, and a
 * clock that never starts is also how a defect of our own player mount looks. The
 * player's error event is no evidence by itself; one that names the network or the
 * server ({@link isNetworkError}) is listed beside the failure it goes with.
 *
 * Nothing is evidence when a cause of ours is possible:
 * - in the same playback window: a 4xx of the provider (a wrong id, a refused
 *   token), a licence that was refused or did not answer (it follows our own
 *   `drm-auth`, so even its 5xx can be ours), or a player error that names any other
 *   cause (DRM, memory, decoding, an unknown code);
 * - anywhere from the test's start: a failed call of our own site ({@link watchOwnSite}).
 *
 * When in doubt there is no evidence and the failure stays red: a missed repeat costs
 * an hour, a hidden defect reaches production.
 */

/** Read by `providerOutage` in tools/staging/e2e-stage.mjs (its test runs this recorder). */
export const PROVIDER_FAILURE_ANNOTATION = "external-provider-failure";

export type VideoProvider = "Kinescope" | "RuTube";

/** What the page reports of the provider's player, through {@link PLAYER_SIGNAL_BINDING}. */
export type PlayerSignal =
  | { kind: "clock"; sec: number }
  | { kind: "ended" }
  | { kind: "error"; code?: string; category?: string; httpStatus?: number }
  | { kind: "note"; text: string };

/** The page function a test's player listener calls with a {@link PlayerSignal}. */
export const PLAYER_SIGNAL_BINDING = "__e2ePlayerSignal";

interface Resource {
  /** Host and file name, for the report. */
  at: string;
  /** The file name alone: a retry may come from another host with another signature. */
  resource: string;
  licence: boolean;
}

export type Observation =
  | PlayerSignal
  | ({ kind: "answer"; status: number } & Resource)
  | ({ kind: "unreachable"; error: string } & Resource)
  | { kind: "own-site"; text: string };

/** Fonts, pictures and subtitles do not decide whether a video plays. */
const DECORATION = /\.(woff2?|png|jpe?g|svg|webp|gif|ico|css|srt|vtt)$/;

/** Whether the URL is a part of the provider's playback path: page, player, playlist, segments, licence. */
export function servesPlayback(provider: VideoProvider, url: URL): boolean {
  const { hostname: host, pathname } = url;
  if (DECORATION.test(pathname)) return false;
  if (provider === "Kinescope")
    return (
      /^((player|preview|license)\.)?kinescope\.io$/.test(host) ||
      host.endsWith(".kinescopecdn.net")
    );
  if (host === "rutube.ru") return /^\/(api\/)?play\//.test(pathname);
  return (
    host === "bl.rutube.ru" ||
    host === "static.rutube.ru" ||
    host.endsWith(".rtbcdn.ru")
  );
}

/** The browser's «no connection» errors; an aborted or blocked request is not one. */
const NOT_CONNECTED =
  /ERR_(CONNECTION_\w+|NAME_NOT_RESOLVED|TIMED_OUT|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|HTTP2_\w+|QUIC_\w+|SSL_\w+|CERT_\w+)/;

/** Host and file name only: a provider's media path carries a signed token. */
function resourceOf(url: URL): Resource {
  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments.at(-1) ?? "";
  return {
    at: `${url.hostname}/${segments.length > 1 ? "…/" : ""}${last}`,
    resource: last || url.hostname,
    licence: url.hostname === "license.kinescope.io",
  };
}

/**
 * The codes of Kinescope's player for a failed network or server. RuTube's player
 * names no code in its error, so a RuTube error never counts.
 */
const isNetworkError = (code: string | undefined): boolean =>
  code !== undefined &&
  (code === "ERR-MANIFEST-LOAD" ||
    (code.startsWith("ERR-NET-") && code !== "ERR-NET-CORS"));

const is4xx = (status: number | undefined): boolean =>
  status !== undefined && status >= 400 && status < 500;

const isOurs = (o: Observation): boolean =>
  o.kind === "own-site" ||
  (o.kind === "answer" &&
    (is4xx(o.status) || (o.licence && o.status >= 400))) ||
  (o.kind === "unreachable" && o.licence) ||
  (o.kind === "error" &&
    (o.category === "drm" ||
      is4xx(o.httpStatus) ||
      ((o.code ?? o.category) !== undefined && !isNetworkError(o.code))));

function describe(o: Observation): string {
  switch (o.kind) {
    case "clock":
      return `clock ${o.sec.toFixed(1)} s`;
    case "ended":
      return "ended";
    case "error":
      return `player error ${[o.category, o.code, o.httpStatus].filter((v) => v !== undefined).join(" ") || "(no code)"}`;
    case "note":
      return o.text;
    case "answer":
      return `${o.status} ${o.at}`;
    case "unreachable":
      return `${o.error} ${o.at}`;
    case "own-site":
      return `our site: ${o.text}`;
  }
}

/** The provider's evidence in one playback window, in order; empty when there is none. */
export function providerEvidence(window: readonly Observation[]): string[] {
  if (window.some((o) => isOurs(o) || o.kind === "ended")) return [];
  const moved = window.map((o) => o.kind).lastIndexOf("clock");
  const after = window.slice(moved + 1);
  const isFailure = (o: Observation): o is Observation & Resource =>
    (o.kind === "answer" && o.status >= 500) || o.kind === "unreachable";
  const unrecovered = (o: Observation, i: number): boolean =>
    isFailure(o) &&
    !after
      .slice(i + 1)
      .some(
        (later) =>
          later.kind === "answer" &&
          later.status < 400 &&
          later.resource === o.resource,
      );
  if (!after.some(unrecovered)) return [];
  return after
    .filter(
      (o, i) =>
        unrecovered(o, i) || (o.kind === "error" && isNetworkError(o.code)),
    )
    .map(describe);
}

/** What of our own site decides a page: not its pictures, fonts and beacons. */
const OWN_TYPES = new Set(["document", "script", "xhr", "fetch"]);

/**
 * Whether `host` is ours: the storefront's own host or a sibling under its base
 * domain (the API, the admin, the sign-in host, the IdP).
 */
function ownHosts(siteUrl: string): (host: string) => boolean {
  const site = new URL(siteUrl).hostname;
  const base = site.slice(site.indexOf(".") + 1);
  const siblings = /[a-z]/.test(site) && base !== site && base.includes(".");
  return (host) => host === site || (siblings && host.endsWith(`.${base}`));
}

export interface OwnSiteWatch {
  /** Records every page of `source` from now on; a browser's later contexts too. */
  watch(source: Browser | BrowserContext): void;
  /** From here on a 401 is a failure as well: before it, it is a guest's answer. */
  signedIn(): void;
  failures(): Observation[];
}

/**
 * Records what our own site refused or failed to answer, for the whole test: start
 * it first. It holds the pages, the sign-in callback and the API calls the browser
 * makes: a 4xx or 5xx, or no connection. Two answers are left out: a guest's 401
 * before {@link OwnSiteWatch.signedIn}, and a 4xx the test asks for (`expected`).
 */
export function watchOwnSite(
  siteUrl: string,
  expected: (method: string, pathname: string) => boolean = () => false,
): OwnSiteWatch {
  const isOwn = ownHosts(siteUrl);
  const seen: Observation[] = [];
  let guest = true;
  const push = (text: string) => seen.push({ kind: "own-site", text });

  const watchContext = (context: BrowserContext) => {
    context.on("response", (r) => {
      const status = r.status();
      if (status < 400 || (guest && status === 401)) return;
      const { hostname, pathname } = new URL(r.url());
      if (!isOwn(hostname) || !OWN_TYPES.has(r.request().resourceType()))
        return;
      if (is4xx(status) && expected(r.request().method(), pathname)) return;
      push(`${status} ${pathname}`);
    });
    context.on("requestfailed", (r) => {
      const error = NOT_CONNECTED.exec(r.failure()?.errorText ?? "")?.[0];
      const { hostname, pathname } = new URL(r.url());
      if (error && isOwn(hostname) && OWN_TYPES.has(r.resourceType()))
        push(`${error} ${pathname}`);
    });
  };
  return {
    watch(source) {
      if ("newContext" in source) source.on("context", watchContext);
      else watchContext(source);
    },
    signedIn() {
      guest = false;
    },
    failures: () => [...seen],
  };
}

const TIMELINE_HEAD = 40;
const TIMELINE_TAIL = 20;

export interface ProviderWatch {
  /**
   * Starts a new playback window: what the provider did before belongs to another
   * video. The failures of our own site stay.
   */
  reset(): void;
  /**
   * Runs one wait for the provider's video. When it fails, the timeline of the
   * window is annotated, with {@link PROVIDER_FAILURE_ANNOTATION} beside it when the
   * provider gave evidence; the failure itself is always rethrown.
   */
  step<T>(name: string, wait: () => Promise<T>): Promise<T>;
}

/**
 * Records the provider's network and player of `page` from now on. `own` is the
 * record of our own site, started at the test's start.
 */
export async function watchProvider(
  page: Page,
  provider: VideoProvider,
  own: OwnSiteWatch,
): Promise<ProviderWatch> {
  let seen: { o: Observation; sec: number }[] = [];
  let began = Date.now();
  let clock = 0;
  const push = (o: Observation) =>
    seen.push({ o, sec: (Date.now() - began) / 1000 });

  await page.exposeFunction(PLAYER_SIGNAL_BINDING, (signal: PlayerSignal) => {
    if (signal.kind !== "clock") return void push(signal);
    // Only a clock that advances is playback; one entry stands for a run of ticks.
    if (signal.sec <= clock) return;
    clock = signal.sec;
    const last = seen.at(-1);
    if (last?.o.kind === "clock") last.o.sec = signal.sec;
    else push({ ...signal });
  });
  page.on("response", (r) => {
    const url = new URL(r.url());
    if (servesPlayback(provider, url))
      push({ kind: "answer", status: r.status(), ...resourceOf(url) });
  });
  page.on("requestfailed", (r) => {
    const error = NOT_CONNECTED.exec(r.failure()?.errorText ?? "")?.[0];
    if (!error) return;
    const url = new URL(r.url());
    if (servesPlayback(provider, url))
      push({ kind: "unreachable", error, ...resourceOf(url) });
  });

  return {
    reset() {
      seen = [];
      began = Date.now();
      clock = 0;
    },
    async step(name, wait) {
      try {
        return await wait();
      } catch (failure) {
        const ours = own.failures();
        const lines = [
          ...ours.map(describe),
          ...seen.map(({ o, sec }) => `+${sec.toFixed(1)} s ${describe(o)}`),
        ];
        const cut = lines.length - TIMELINE_HEAD - TIMELINE_TAIL;
        const evidence = providerEvidence([...ours, ...seen.map(({ o }) => o)]);
        const { annotations } = test.info();
        annotations.push({
          type: `${provider} timeline (${name})`,
          description:
            (cut > 0
              ? [
                  ...lines.slice(0, TIMELINE_HEAD),
                  `${cut} more`,
                  ...lines.slice(-TIMELINE_TAIL),
                ]
              : lines
            ).join(" | ") || "nothing seen",
        });
        if (evidence.length > 0)
          annotations.push({
            type: PROVIDER_FAILURE_ANNOTATION,
            description: JSON.stringify({
              provider,
              step: name,
              evidence: evidence.slice(0, 5),
            }),
          });
        throw failure;
      }
    },
  };
}
