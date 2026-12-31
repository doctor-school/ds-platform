import { retireEventFromStorefronts } from "@ds/e2e/admin-events";
import { expect, test as base, type Page } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";
import {
  STOREFRONTS,
  blockLiveChannel,
  enterRoom,
  newViewer,
  signInStaff,
  startBroadcast,
} from "./support/room-poll";

/**
 * 006 EARS-25, 007 EARS-32 (#5236) — the operator changes the stream of a live
 * event, and the rooms open on either storefront show the new player, over the real
 * admin, api and live channel. The rules around it are proven below: the client in
 * `packages/room`, the api in `apps/api/test/room/stream-change.e2e-spec.ts`, the
 * card in `stream-kinescope.spec.ts`.
 */
const test = base.extend<{ ownedEvent: { id?: string } }>({
  ownedEvent: async ({ page }, use) => {
    const event: { id?: string } = {};
    await use(event);
    if (event.id) await retireEventFromStorefronts(page, event.id);
  },
});

// The stage workflow publishes its reports: the staff login stays out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });
test.use({ actionTimeout: 20_000 });

const YOUTUBE_REF = "dQw4w9WgXcQ";
/** The spread of the reads after a change, with room for a slow stand. */
const AFTER_MESSAGE_MS = 15_000;
/** The heartbeat of the stands is 60 s, and the spread comes after it. */
const AFTER_BEAT_MS = 80_000;

/** A mark that neither a reload of the page nor a new player keeps. */
async function mark(room: Page, player: string): Promise<void> {
  await room.evaluate(() => {
    (window as unknown as { sameDocument: boolean }).sameDocument = true;
  });
  await room.getByTestId(player).evaluate((frame) => {
    frame.dataset.samePlayer = "yes";
  });
}
const sameDocument = (room: Page) =>
  room.evaluate(
    () => (window as unknown as { sameDocument?: boolean }).sameDocument,
  );

/** The `stream-changed` messages the page receives over the live channel. */
function streamMessages(page: Page): unknown[] {
  const got: unknown[] = [];
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      for (const line of String(payload).split("\n")) {
        if (!line.includes("stream-changed")) continue;
        const { push } = JSON.parse(line) as {
          push: { pub: { data: unknown } };
        };
        got.push(push.pub.data);
      }
    }),
  );
  return got;
}

async function changeStream(admin: Page, ref: string): Promise<void> {
  await admin.getByTestId("provider").selectOption("youtube");
  await admin.getByTestId("embed-ref").fill(ref);
  await admin.getByTestId("save-stream").click();
  await admin.getByTestId("stream-confirm-submit").click();
  await expect(admin.getByTestId("stream-ok")).toBeVisible();
}

for (const storefront of Object.values(STOREFRONTS)) {
  test(`006 EARS-25: the operator changes the stream and the rooms open on the ${storefront.host} storefront show the new player without a reload`, async ({
    page: admin,
    browser,
    ownedEvent,
  }) => {
    test.setTimeout(420_000);
    await signInStaff(admin);
    const { slug } = await startBroadcast(
      admin,
      ownedEvent,
      storefront.audience,
    );
    const context = await newViewer(browser);
    const room = await context.newPage();
    const messages = streamMessages(room);
    await enterRoom(room, storefront, slug, "E2E_DOCTOR");
    const withoutChannel = await context.newPage();
    await blockLiveChannel(withoutChannel);
    await withoutChannel.goto(room.url(), { waitUntil: "domcontentloaded" });
    for (const open of [room, withoutChannel]) {
      await expect(open.getByTestId("room-player-rutube")).toBeVisible();
      await mark(open, "room-player-rutube");
    }
    await evidenceShot(room, `room-before-${storefront.host}`, {
      desktopWidth: 1280,
      fullPage: false,
    });

    await changeStream(admin, YOUTUBE_REF);
    const youtube = room.getByTestId("room-player-youtube");
    await expect(youtube).toBeVisible({ timeout: AFTER_MESSAGE_MS });
    await expect(youtube).toHaveAttribute("src", new RegExp(YOUTUBE_REF, "u"));
    // It takes the place of a playing one, so it asks to start by itself.
    await expect(youtube).toHaveAttribute("src", /[?&]autoplay=1(?:&|$)/u);
    await expect(room.getByTestId("room-player-rutube")).toHaveCount(0);
    expect(await sameDocument(room)).toBe(true);
    expect(messages).toEqual([
      { type: "stream-changed", streamVersion: expect.any(Number) },
    ]);

    // The same config saved again: the room reads it and leaves the player alone.
    await mark(room, "room-player-youtube");
    const read = room.waitForResponse(
      (r) => r.url().endsWith("/room") && r.request().method() === "GET",
    );
    await changeStream(admin, YOUTUBE_REF);
    expect((await read).status()).toBe(200);
    await expect.poll(() => messages.length).toBe(2);
    await expect(youtube).toHaveAttribute("data-same-player", "yes");
    // Last on this page: a capture crosses the breakpoint, where the layout of the
    // room mounts its player anew.
    await evidenceShot(room, `room-after-${storefront.host}`, {
      desktopWidth: 1280,
      fullPage: false,
    });

    // The room without the live channel learns of it from its next heartbeat.
    await withoutChannel.bringToFront();
    await expect(withoutChannel.getByTestId("room-player-youtube")).toBeVisible(
      { timeout: AFTER_BEAT_MS },
    );
    expect(await sameDocument(withoutChannel)).toBe(true);
    await context.close();
  });
}
