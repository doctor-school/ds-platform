import { join } from "node:path";
import {
  expectBoundedRetry,
  expectEndCardAfterThePicture,
  expectEndCardAfterWaiting,
  expectRefusedReadEntersAgain,
  expectSurvivesALostSignal,
  expectWaitsForTheStart,
  KinescopeRoom,
} from "@ds/e2e/kinescope-room";
import { expectEveryRender } from "@ds/e2e/live-room";
import { expect, test } from "@playwright/test";

/**
 * 006 EARS-20, EARS-22…EARS-24 (#5233) — the live room of doctor.school on Kinescope,
 * with a fake player factory (`@ds/e2e/kinescope-room`). The twin of the other
 * storefront is `apps/portal/e2e/room-kinescope.e2e.spec.ts`.
 */
const EVENTS = "/events";

// The viewer the canvas draws: the start time names the zone of the viewer.
test.use({ timezoneId: "Europe/Moscow" });

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    {
      name: "__Host-ds_session",
      value: "e2e-room-kinescope",
      domain: new URL(baseURL!).hostname,
      path: "/",
      secure: true,
    },
  ]);
});

test("006 EARS-23: before the start the room waits, the text changes at the start, and the picture appears by itself with no reload", async ({
  page,
}) => {
  await expectWaitsForTheStart(
    await KinescopeRoom.enter(page, EVENTS, "before"),
  );
});

test("006 EARS-23: after a long loss of the signal the room waits and shows the picture again", async ({
  page,
}) => {
  await expectSurvivesALostSignal(
    await KinescopeRoom.enter(page, EVENTS, "open"),
  );
});

test("006 EARS-24: an Error retries a bounded number of times, then the viewer restarts the player in the room", async ({
  page,
}) => {
  await expectBoundedRetry(await KinescopeRoom.enter(page, EVENTS, "open"));
});

test("006 EARS-7: a room closed while it waits shows the end card", async ({
  page,
}) => {
  await expectEndCardAfterWaiting(
    await KinescopeRoom.enter(page, EVENTS, "open"),
  );
});

test("006 EARS-23: a broadcast that ends with its event never shows the waiting state", async ({
  page,
}) => {
  await expectEndCardAfterThePicture(
    await KinescopeRoom.enter(page, EVENTS, "open"),
  );
});

test("006 EARS-22: a viewer whose repeated read is refused enters again through the gate", async ({
  page,
}) => {
  await expectRefusedReadEntersAgain(
    await KinescopeRoom.enter(page, EVENTS, "shortToken"),
  );
});

for (const [state, room] of [
  ["before-start", "before"],
  ["no-signal", "open"],
] as const) {
  test(`006 EARS-23: the waiting state «${state}» fits and passes axe at 1280 and 390 in both themes`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const it = await KinescopeRoom.enter(page, EVENTS, room);
    await it.waits();
    const dir = process.env.E2E_SHOT_DIR;
    await expectEveryRender(page, {
      // A new width may bring the other layout, and its player settles anew.
      reach: async () => {
        await it.passes(8_000);
        await expect(it.plate).toBeVisible();
      },
      player: "room-player-kinescope",
      shot: dir
        ? (render) => join(dir, `doctor, ${state}, ${render}.png`)
        : undefined,
    });
  });
}
