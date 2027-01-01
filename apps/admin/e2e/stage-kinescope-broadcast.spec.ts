import {
  createDraftEvent,
  openEventLive,
  publishEvent,
  retireEventFromStorefronts,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { signInStaff } from "./support/room-poll";

/**
 * 007 EARS-29, EARS-31…33 (#5234; S8 of the key-journey register) — staff create a
 * Kinescope broadcast for their own event, see the server and the key, and switch the
 * live stream to CDNvideo and back. On a slot this is the real live project, so:
 *
 * - the broadcast is finished in a `finally`, and the spec waits until the api says so;
 * - the real key never reaches the page: the answer that carries it is checked and
 *   masked on its way, so no report, trace or screenshot can hold it.
 *
 * The rest of the rules is proven over the double, in `stream-kinescope.spec.ts`.
 */
// The stage workflow publishes its reports: the staff login stays out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });
test.use({ actionTimeout: 30_000 });

const CDNVIDEO =
  "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=stage&plid=5234";
const MASKED = { server: "rtmps://masked", streamKey: "masked" };
/** The sweep of a slot runs every minute; a finish missed at the close is its work. */
const FINISH_MS = 180_000;

async function broadcastState(page: Page, id: string): Promise<string> {
  return page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}/kinescope-broadcast`, {
      credentials: "include",
    });
    if (!res.ok) return `HTTP ${res.status}`;
    const { broadcast } = (await res.json()) as {
      broadcast: { state: string } | null;
    };
    return broadcast?.state ?? "none";
  }, id);
}

/** Answers the page with a mask, and tells whether the real answer had both values. */
async function maskIngest(page: Page): Promise<() => boolean> {
  let complete = false;
  await page.route("**/kinescope-broadcast/ingest", async (route) => {
    const response = await route.fetch();
    const body = (await response.json().catch(() => null)) as {
      server?: unknown;
      streamKey?: unknown;
    } | null;
    complete =
      response.ok() &&
      /^rtmps?:\/\//u.test(String(body?.server)) &&
      typeof body?.streamKey === "string" &&
      body.streamKey.length > 0;
    await route.fulfill({
      status: response.status(),
      json: complete ? MASKED : {},
    });
  });
  return () => complete;
}

async function confirmSwitch(page: Page): Promise<void> {
  await page.getByTestId("save-stream").click();
  await page.getByTestId("stream-confirm-submit").click();
  await expect(page.getByTestId("stream-ok")).toBeVisible();
}

test("007 EARS-29: staff create a Kinescope broadcast, see the server and the key for the studio, and switch the live stream to CDNvideo and back", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await signInStaff(page);
  const block = (state: string) =>
    page.locator(`[data-testid="kinescope-block"][data-state="${state}"]`);
  const id = await createDraftEvent(page, `Тестовый эфир ${Date.now()}`, {
    startsInMs: 5 * 60_000,
    audience: "experts",
  });
  try {
    await publishEvent(page);
    const complete = await maskIngest(page);
    await page.getByTestId("provider").selectOption("kinescope");
    await page.getByTestId("kinescope-create").click();
    await expect(block("ready")).toBeVisible({ timeout: 60_000 });

    await page.getByTestId("kinescope-key-show").click();
    await expect(page.getByTestId("kinescope-key")).toBeVisible();
    expect(complete(), "Kinescope gave a server and a key").toBe(true);
    await page.getByTestId("kinescope-key-hide").click();

    await openEventLive(page);
    await page.getByTestId("provider").selectOption("cdnvideo");
    await page.getByTestId("embed-ref").fill(CDNVIDEO);
    await confirmSwitch(page);
    await page.getByTestId("provider").selectOption("kinescope");
    await expect(block("ready-other")).toBeVisible();
    await confirmSwitch(page);
    await expect(block("ready")).toBeVisible();
  } finally {
    await retireEventFromStorefronts(page, id);
    await expect
      .poll(() => broadcastState(page, id), {
        message: "the broadcast is finished in Kinescope",
        timeout: FINISH_MS,
        intervals: [1_000, 5_000],
      })
      // `failed`, `none`: nothing was created.
      .toMatch(/^(?:finished|failed|none)$/u);
  }
  expect(await broadcastState(page, id)).toBe("finished");
});
