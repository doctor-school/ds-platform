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

const FETCH_TIMEOUT_MS = 30_000;

/**
 * Asked at COLLECTION time, in Node, before any browser exists, so the staging
 * basic-auth pair travels as an explicit header, not as `httpCredentials`.
 */
export async function routesFor(host: HostConfig): Promise<HostRoutes> {
  let base: string;
  try {
    base = baseUrlFor(host);
  } catch (error) {
    if (error instanceof HostConfigError) {
      return { kind: "unavailable", reason: error.message };
    }
    throw error;
  }

  const url = `${base}${MANIFEST_PATH}`;
  try {
    const response = await fetch(url, {
      headers: standBasicAuthHeaders(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        kind: "unavailable",
        reason:
          `${url} answered ${response.status}. The image serves no route manifest, ` +
          `so the route walk cannot know what this slot mounts — rebuild the slot ` +
          `from a branch whose Dockerfile exports ${MANIFEST_PATH}.`,
      };
    }
    const manifest = (await response.json()) as AppPathsManifest;
    return { kind: "routes", base, routes: pageRoutesFrom(manifest) };
  } catch (error) {
    return {
      kind: "unavailable",
      reason: `${url} could not be read: ${(error as Error).message}`,
    };
  }
}
