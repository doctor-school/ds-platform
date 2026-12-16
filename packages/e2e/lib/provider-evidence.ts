import { test, type Page } from "@playwright/test";

/**
 * What an external video provider did while a live test waited for its video
 * (#4844). `tools/staging/e2e-stage.mjs` repeats a live leg only when every failed
 * test in it carries the annotation this recorder writes, so the rule here is
 * strict: no evidence from the provider itself, no annotation.
 *
 * Evidence, all of it from the provider and after the video's clock last moved:
 * - a host that serves its playback answered 5xx or did not connect;
 * - its player raised its own error event.
 * A failure the player recovered from (the clock moved afterwards, or the video
 * ended) is no evidence: green runs carry such 502s too.
 *
 * Nothing is recorded as evidence when the same window shows a cause of ours: a 4xx
 * of the provider (a wrong id, a refused token), any refused licence (the licence
 * follows our own `drm-auth` answer, so even its 5xx can be ours), a DRM player
 * error, or a refused or failed call of our own API during the step. A player that
 * stays silent leaves no evidence either: that failure stays red.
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

export type Observation =
  | PlayerSignal
  | { kind: "answer"; status: number; at: string; licence: boolean }
  | { kind: "unreachable"; error: string; at: string }
  | { kind: "own-api"; text: string };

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
function where(url: URL): string {
  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments.at(-1) ?? "";
  return `${url.hostname}/${segments.length > 1 ? "…/" : ""}${last}`;
}

const isOurs = (o: Observation): boolean =>
  o.kind === "own-api" ||
  (o.kind === "answer" &&
    ((o.status >= 400 && o.status < 500) || (o.licence && o.status >= 400))) ||
  (o.kind === "error" &&
    (o.category === "drm" ||
      (o.httpStatus !== undefined &&
        o.httpStatus >= 400 &&
        o.httpStatus < 500)));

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
    case "own-api":
      return `our API: ${o.text}`;
  }
}

/** The provider's evidence in one playback window, in order; empty when there is none. */
export function providerEvidence(window: readonly Observation[]): string[] {
  if (window.some((o) => isOurs(o) || o.kind === "ended")) return [];
  const moved = window.map((o) => o.kind).lastIndexOf("clock");
  return window
    .slice(moved + 1)
    .filter(
      (o) =>
        (o.kind === "answer" && o.status >= 500) ||
        o.kind === "unreachable" ||
        o.kind === "error",
    )
    .map(describe);
}

const TIMELINE_HEAD = 40;
const TIMELINE_TAIL = 20;

export interface ProviderWatch {
  /** Starts a new playback window: what was seen before belongs to another video. */
  reset(): void;
  /**
   * Runs one wait for the provider's video. When it fails, the timeline of the
   * window is annotated, with {@link PROVIDER_FAILURE_ANNOTATION} beside it when the
   * provider gave evidence; the failure itself is always rethrown.
   */
  step<T>(name: string, wait: () => Promise<T>): Promise<T>;
}

/** Records the provider's network and player of `page` from now on. */
export async function watchProvider(
  page: Page,
  provider: VideoProvider,
): Promise<ProviderWatch> {
  let seen: { o: Observation; sec: number }[] = [];
  let began = Date.now();
  let inStep = false;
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
      push({
        kind: "answer",
        status: r.status(),
        at: where(url),
        licence: url.hostname === "license.kinescope.io",
      });
    else if (inStep && url.pathname.startsWith("/v1/") && r.status() >= 400)
      push({ kind: "own-api", text: `${r.status()} ${url.pathname}` });
  });
  page.on("requestfailed", (r) => {
    const error = NOT_CONNECTED.exec(r.failure()?.errorText ?? "")?.[0];
    if (!error) return;
    const url = new URL(r.url());
    if (servesPlayback(provider, url))
      push({ kind: "unreachable", error, at: where(url) });
    else if (inStep && url.pathname.startsWith("/v1/"))
      push({ kind: "own-api", text: `${error} ${url.pathname}` });
  });

  return {
    reset() {
      seen = [];
      began = Date.now();
      clock = 0;
    },
    async step(name, wait) {
      inStep = true;
      try {
        return await wait();
      } catch (failure) {
        const lines = seen.map(
          ({ o, sec }) => `+${sec.toFixed(1)} s ${describe(o)}`,
        );
        const cut = lines.length - TIMELINE_HEAD - TIMELINE_TAIL;
        const evidence = providerEvidence(seen.map(({ o }) => o));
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
      } finally {
        inStep = false;
      }
    },
  };
}
