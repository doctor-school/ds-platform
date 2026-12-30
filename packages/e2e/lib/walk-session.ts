import type { BrowserContext, Page } from "@playwright/test";

import { baseUrlFor, type HostConfig, type HostId } from "../hosts.js";
import { signInGoldenDoctor } from "./sign-in.js";

/** The golden doctor the walks sign in as — the ordinary verified audience. */
export const WALK_DOCTOR = "verified-cardiologist";

/**
 * #2805 — the signed-in doctor's cookies per host, for THIS worker process only
 * (module state lives in one worker), so a worker reuses its own pool account's
 * session and never another worker's.
 */
const workerSessions = new Map<
  HostId,
  Awaited<ReturnType<BrowserContext["storageState"]>>["cookies"]
>();

/** Makes `page` the walk's golden doctor on `host`, by one sign-in per worker. */
export async function signInWalkDoctor(
  page: Page,
  host: HostConfig,
): Promise<void> {
  const cookies = workerSessions.get(host.id);
  if (cookies) {
    await page.context().addCookies(cookies);
    return;
  }
  await signInGoldenDoctor(page, host, WALK_DOCTOR, baseUrlFor(host));
  workerSessions.set(host.id, (await page.context().storageState()).cookies);
}
