/**
 * THE LINKS OF A PAGE, as the link walk reads and judges them — staging/regression-
 * contour tech spec §6.3, third bullet (Issue #5216).
 *
 * Pure on purpose: which links are internal, which are never requested, and what
 * an answer proves are string questions, so they are a Vitest unit
 * (`page-links.test.ts`). The browser and the network live in `link-check.ts`.
 */
import { NOT_FOUND_COPY } from "@ds/storefront-shell/not-found-copy";

import { HOSTS, type HostId } from "../hosts.js";
import { AUTH_REQUEST_PARAM, isSignInHostForm } from "./sign-in-host-api.js";

/** The hosts a link may lead to and still be ours. */
export type LinkHostId = HostId | "login";
export type LinkOrigins = Readonly<Record<LinkHostId, string>>;

/**
 * The production host names a stored text names (an editor pastes the address from
 * the browser). On a slot such a link is the same page of the slot: production
 * is never requested, and the link is not lost as «another site».
 */
const PRODUCTION_HOSTS: Readonly<Record<string, LinkHostId>> = Object.freeze({
  "academy.doctor.school": "academy",
  "doctor.school": "doctor",
  "login.doctor.school": "login",
});

/**
 * Addresses the walk never requests, because asking for one CHANGES something.
 * A fixed pattern with its reason; every link it leaves out is named in the run
 * output. Nothing else is ever excluded: a broken link is repaired, not listed.
 */
export const EXCLUDED_ADDRESSES: readonly {
  readonly pattern: RegExp;
  readonly reason: string;
}[] = Object.freeze([
  {
    pattern: /^\/(?:.*\/)?(?:sign-?out|log-?out)\/?$/i,
    reason: "ends the session the walk reads the pages with",
  },
  {
    pattern: /^\/auth\/callback\/?$/i,
    reason: "redeems a sign-in transaction",
  },
  {
    pattern: /^\/(?:.*\/)?unsubscribe(?:\/|$)/i,
    reason: "changes what the doctor receives",
  },
]);

/** One address to ask. `key` is its identity, `label` what a person reads. */
export interface LinkTarget {
  readonly key: string;
  readonly url: string;
  readonly host: LinkHostId;
  readonly label: string;
}

export interface CollectedLinks {
  readonly targets: readonly LinkTarget[];
  readonly excluded: readonly {
    readonly label: string;
    readonly reason: string;
  }[];
}

function resolveHref(href: string, sourceUrl: string): URL | undefined {
  try {
    return new URL(href, sourceUrl);
  } catch {
    return undefined;
  }
}

const hostsByOrigin = (origins: LinkOrigins): Map<string, LinkHostId> =>
  new Map(
    (Object.keys(origins) as LinkHostId[]).map((id) => [
      new URL(origins[id]).origin,
      id,
    ]),
  );

/** An address without what does not belong to it: fragment and transaction. */
function identityOf(
  url: string,
  host: LinkHostId,
): { readonly key: string; readonly label: string } {
  const identity = new URL(url);
  identity.hash = "";
  identity.searchParams.delete(AUTH_REQUEST_PARAM);
  return {
    key: identity.href,
    label: `${host} ${identity.pathname}${identity.search}`,
  };
}

/**
 * The internal links among `hrefs`, as the page at `sourceUrl` means them, one
 * per address. The fragment is no part of an address, and neither is the
 * sign-in transaction the host's form puts into its own links.
 */
export function collectTargets(
  hrefs: readonly string[],
  sourceUrl: string,
  origins: LinkOrigins,
): CollectedLinks {
  const hostOf = hostsByOrigin(origins);
  const targets = new Map<string, LinkTarget>();
  const excluded = new Map<string, { label: string; reason: string }>();

  for (const href of hrefs) {
    const resolved = resolveHref(href, sourceUrl);
    if (!resolved) continue;
    const host =
      hostOf.get(resolved.origin) ??
      (/^https?:$/.test(resolved.protocol)
        ? PRODUCTION_HOSTS[resolved.hostname.replace(/^www\./, "")]
        : undefined);
    if (host === undefined) continue; // another site, `mailto:`, `tel:`

    const path = `${resolved.pathname}${resolved.search}`;
    const url = `${new URL(origins[host]).origin}${path}`;
    const { key, label } = identityOf(url, host);

    const rule = EXCLUDED_ADDRESSES.find(({ pattern }) =>
      pattern.test(resolved.pathname),
    );
    if (rule) excluded.set(key, { label, reason: rule.reason });
    else if (!targets.has(key)) targets.set(key, { key, url, host, label });
  }
  return { targets: [...targets.values()], excluded: [...excluded.values()] };
}

/**
 * True for an address on which a storefront may run its silent sign-in check: an
 * ordinary page, no file, no auth route (003 EARS-63 (d)).
 */
export const mayRunSilentCheck = ({ url }: LinkTarget): boolean => {
  const { pathname } = new URL(url);
  return !(
    /^\/(?:v1|_next|\.well-known|auth|healthz)(?:\/|$)/.test(pathname) ||
    /^\/(?:login|register|verify|reset)$/.test(pathname) ||
    /\.[^/]*$/.test(pathname)
  );
};

/** What a plain HTTP request brought back, redirects followed. */
export interface Answer {
  readonly status: number;
  readonly contentType: string;
  readonly finalUrl: string;
  readonly body: string;
}

/**
 * `ok` — the link lands on a page or a file. `broken` — it does not; `gone` when
 * the address is not there, which is the only failure a link that vanished
 * between reading and asking can produce. `open` — the answer alone cannot say:
 * only a browser that renders it can. `landed` names the page a good link was
 * redirected to: lawful, but the run prints it. `unanswered` is a request that
 * brought nothing back, so it says nothing to the next page with this link.
 */
export type Judgement =
  | { readonly verdict: "ok"; readonly landed?: string }
  | {
      readonly verdict: "broken";
      readonly answer: string;
      readonly gone: boolean;
      readonly unanswered?: boolean;
    }
  | { readonly verdict: "open"; readonly why: string };

export const isGone = (judgement: Judgement): boolean =>
  judgement.verdict === "broken" && judgement.gone;

const NOT_FOUND_TITLES: ReadonlySet<string> = new Set(
  NOT_FOUND_COPY.variants.map(({ title }) => title),
);
const isNotFoundTitle = (heading: string): boolean =>
  NOT_FOUND_TITLES.has(heading.trim());

/**
 * The form that asks who the visitor is. It is told by its heading: every form
 * of the sign-in host first answers under one address and renames it later.
 */
const SIGN_IN_HEADINGS: ReadonlySet<string> = new Set(
  Object.values(HOSTS).map(({ loginHeading }) => loginHeading),
);
const isSignInForm = (url: string, headings: readonly string[]): boolean =>
  isSignInHostForm(url) && headings.some((text) => SIGN_IN_HEADINGS.has(text));

const broken = (answer: string, gone = false): Judgement => ({
  verdict: "broken",
  answer,
  gone,
});
const LOST_SESSION = "but the signed-in doctor got the sign-in form";

/** Next's own not-found digest: `NEXT_HTTP_ERROR_FALLBACK;404`. */
const NOT_FOUND_DIGEST = /^NEXT_HTTP_ERROR_FALLBACK;404/;
/** A part Next leaves to the client on purpose; it renders there as usual. */
const CLIENT_ONLY_DIGEST = "BAILOUT_TO_CLIENT_SIDE_RENDERING";

/**
 * The digests of everything that threw while the server streamed the page: rows
 * of the flight payload (escaped inside a script) and React's own templates.
 */
function thrownDigests(body: string): string[] {
  return [
    ...body.matchAll(/\\?"digest\\?":\\?"([^"\\]+)/g),
    ...body.matchAll(/data-dgst="([^"]+)"/g),
  ]
    .map(([, digest]) => digest!)
    .filter((digest) => digest !== CLIENT_ONLY_DIGEST);
}

/**
 * The texts of the `h1` elements of the MARKUP. Scripts are cut first: Next puts
 * the not-found screen of a route into the payload of every page that has one.
 */
function headingsOf(body: string): string[] {
  const markup = body.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  return [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map(([, inner]) =>
      inner!
        .replace(/<!--[\s\S]*?-->|<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((text) => text !== "");
}

export interface JudgeOptions {
  readonly signInFormAllowed: boolean;
  readonly askedUrl: string;
  readonly origins: LinkOrigins;
}

/**
 * A good answer, of the asked address or of another one. The sign-in host's form
 * is no «other page»: it is where a guest's gated link ends.
 */
function landedAt(
  finalUrl: string,
  { askedUrl, origins }: JudgeOptions,
): Judgement {
  const host = hostsByOrigin(origins).get(new URL(finalUrl).origin);
  if (host === undefined)
    return broken(`it ends outside our hosts, on ${new URL(finalUrl).origin}`);
  if (isSignInHostForm(finalUrl)) return { verdict: "ok" };
  const { key, label } = identityOf(finalUrl, host);
  return key === identityOf(askedUrl, host).key
    ? { verdict: "ok" }
    : { verdict: "ok", landed: label };
}

/**
 * Where a page settled, when that is not the asked address. The sign-in host
 * renames its forms' addresses, so all of them are one place.
 */
export function settledElsewhere(
  url: string,
  { askedUrl, origins }: Pick<JudgeOptions, "askedUrl" | "origins">,
): string | undefined {
  if (isSignInHostForm(url)) return "a form of the sign-in host";
  const host = hostsByOrigin(origins).get(new URL(url).origin);
  if (host === undefined) return new URL(url).origin;
  const { key, label } = identityOf(url, host);
  return key === identityOf(askedUrl, host).key ? undefined : label;
}

/**
 * What an answer proves. A 200 alone proves nothing (§6.2, #2012): a route with
 * a loading boundary commits its 200 first and streams the not-found or the
 * error screen after it, so the body is read too.
 */
export function judgeAnswer(
  { status, contentType, finalUrl, body }: Answer,
  options: JudgeOptions,
): Judgement {
  if (status < 200 || status >= 300)
    return broken(`HTTP ${status}`, status === 404 || status === 410);
  if (!/^text\/html\b/i.test(contentType)) return landedAt(finalUrl, options);

  const digests = thrownDigests(body);
  const headings = headingsOf(body);
  if (
    digests.some((digest) => NOT_FOUND_DIGEST.test(digest)) ||
    headings.some(isNotFoundTitle)
  )
    return broken(`HTTP ${status} with the not-found screen`, true);
  if (!options.signInFormAllowed && isSignInForm(finalUrl, headings))
    return broken(`HTTP ${status}, ${LOST_SESSION}`);
  if (digests.length > 0)
    return { verdict: "open", why: "a part of the page threw on the server" };
  if (headings.length === 0)
    return { verdict: "open", why: "the markup carries no h1 text" };
  return landedAt(finalUrl, options);
}

/** What a hydrated page shows, read by `renderedScreen` in the browser. */
export interface Screen {
  /** The Next boundary that caught a failure of the page, if one did. */
  readonly caught: "error" | "not-found" | null;
  readonly heading: string;
  /** The design system's failed-read block is visible. */
  readonly failed: boolean;
  readonly text: boolean;
}

/**
 * The same question for a page the browser opened. An `h1` is no condition: a
 * live room has none. Without one, a failed-read block stands for the whole page.
 */
export function judgeScreen(
  { caught, heading, failed, text }: Screen,
  url: string,
  why: string,
  options: JudgeOptions,
): Judgement {
  const shows = (what: string, gone = false) =>
    broken(`HTTP 200 with ${what} in the browser (${why})`, gone);
  if (caught === "not-found" || isNotFoundTitle(heading))
    return shows("the not-found screen", true);
  if (caught === "error") return shows("an error screen");
  if (!options.signInFormAllowed && isSignInForm(url, [heading]))
    return broken(`HTTP 200, ${LOST_SESSION}`);
  if (heading === "" && failed) return shows("a failed read");
  if (!text) return shows("an empty page");
  return landedAt(url, options);
}
