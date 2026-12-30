/**
 * The page routes the slot under test serves, for every walk that opens them
 * (staging/regression-contour tech spec §6.3): the route walk and the link walk.
 */
import {
  HostConfigError,
  MANIFEST_PATH,
  baseUrlFor,
  type HostConfig,
} from "../hosts.js";
import {
  LOST_REQUEST_PAUSES_MS,
  LOST_REQUEST_STATUSES,
  LOST_REQUEST_TIMEOUT_MS,
} from "./lost-request.js";
import { pageRoutesFrom, type AppPathsManifest } from "./routes.js";
import { standBasicAuthHeaders } from "./stand-http-credentials.js";

/** What collection produced for a host: its routes, or the reason there are none. */
export type HostRoutes =
  | {
      readonly kind: "routes";
      readonly base: string;
      readonly routes: string[];
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface RouteListEffects {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  /** At collection the console is the public log: no address, no credential. */
  readonly log: (line: string) => void;
  readonly env: NodeJS.ProcessEnv;
}

const REAL: RouteListEffects = {
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (line) => console.log(line),
  env: process.env,
};

/** One request: nothing usable came back, or an answer that decides. */
type Attempt =
  | { readonly kind: "lost"; readonly why: string }
  | { readonly kind: "refused"; readonly why: string }
  | { readonly kind: "list"; readonly routes: string[] };

/**
 * What happened to a request, in words that are safe in the public log: undici
 * says «fetch failed», the code is in `cause`, and a message may hold the address.
 */
function lostBecause(error: unknown): string {
  const { name, code, cause } = error as {
    name?: string;
    code?: unknown;
    cause?: { code?: unknown };
  };
  if (name === "TimeoutError")
    return `no answer in ${LOST_REQUEST_TIMEOUT_MS / 1000} s`;
  const named = [cause?.code, code].find(
    (value) => typeof value === "string" && /^[A-Z][A-Z0-9_]*$/.test(value),
  );
  return named ? String(named) : "a network error without a code";
}

function manifestOf(body: string): AppPathsManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as AppPathsManifest)
      : undefined;
  } catch {
    return undefined;
  }
}

async function askOnce(
  url: string,
  request: RouteListEffects["fetch"],
): Promise<Attempt> {
  let status: number;
  let body: string;
  try {
    const response = await request(url, {
      headers: standBasicAuthHeaders(),
      signal: AbortSignal.timeout(LOST_REQUEST_TIMEOUT_MS),
    });
    status = response.status;
    if (!response.ok) {
      const kind = LOST_REQUEST_STATUSES.includes(status) ? "lost" : "refused";
      return { kind, why: `HTTP ${status}` };
    }
    body = await response.text(); // one that breaks off is a lost request too
  } catch (error) {
    return { kind: "lost", why: lostBecause(error) };
  }
  // A list with no page in it would define no test, and nothing would be red.
  const routes = pageRoutesFrom(manifestOf(body) ?? {});
  return routes.length > 0
    ? { kind: "list", routes }
    : { kind: "refused", why: `HTTP ${status} with no page route in it` };
}

async function collect(
  host: HostConfig,
  base: string,
  { fetch: request, sleep, log }: RouteListEffects,
): Promise<HostRoutes> {
  const most = LOST_REQUEST_PAUSES_MS.length + 1;
  for (let attempt = 1; ; attempt += 1) {
    const got = await askOnce(`${base}${MANIFEST_PATH}`, request);
    if (got.kind === "list")
      return { kind: "routes", base, routes: got.routes };

    const pause = LOST_REQUEST_PAUSES_MS[attempt - 1];
    if (got.kind === "lost" && pause !== undefined) {
      log(
        `${host.id} route list: ${got.why}, attempt ${attempt} of ${most}; again in ${pause / 1000} s`,
      );
      await sleep(pause);
      continue;
    }
    const attempts = `${attempt} ${attempt === 1 ? "attempt" : "attempts"}`;
    log(`${host.id} route list: unavailable, ${got.why}, ${attempts}`);
    return {
      kind: "unavailable",
      reason:
        `the ${host.id} host gave no route list: ${got.why}, ${attempts}. ` +
        (got.kind === "lost"
          ? `It did not answer, so no walk can know what this slot mounts.`
          : `The image serves no route manifest, so no walk can know what this ` +
            `slot mounts — rebuild the slot from a branch whose Dockerfile ` +
            `exports ${MANIFEST_PATH}.`),
    };
  }
}

/**
 * Asked at COLLECTION time, in Node, before any browser exists, so the staging
 * basic-auth pair travels as an explicit header, not as `httpCredentials`.
 *
 * Playwright loads a test file in its main process and again in every worker, and a
 * failed test costs a worker. So the main process, which loads first, leaves its
 * answer in the environment its workers are started with. A lost request in a worker
 * can then no longer change which tests the file defines, and one run waits for a
 * silent host once, not once per worker.
 */
export async function routesFor(
  host: HostConfig,
  effects: Partial<RouteListEffects> = {},
): Promise<HostRoutes> {
  const all = { ...REAL, ...effects };
  let base: string;
  try {
    base = baseUrlFor(host);
  } catch (error) {
    if (error instanceof HostConfigError) {
      all.log(`${host.id} route list: unavailable, ${error.message}`);
      return { kind: "unavailable", reason: error.message };
    }
    throw error;
  }

  const name = `DS_E2E_ROUTE_LIST_${host.id.toUpperCase()}`;
  const left = all.env[name];
  if (left) {
    const known = JSON.parse(left) as { base: string; served: HostRoutes };
    if (known.base === base) return known.served;
  }
  const served = await collect(host, base, all);
  all.env[name] = JSON.stringify({ base, served });
  return served;
}
