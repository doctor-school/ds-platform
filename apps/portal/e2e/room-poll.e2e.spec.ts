import { join } from "node:path";
import {
  endWithLostVote,
  expectClosingBeforeTheChannel,
  expectLateRepeatByKeyboard,
  expectPollLeavesTheChatAlone,
  expectPollStateInEveryRender,
  expectResultsBuildUp,
  expectSelfSettlingLeavesTheChatAlone,
  expectVoteByKeyboard,
  LiveRoom,
  LIVE_ROOM_LATE_VOTES,
  LIVE_ROOM_POLL_STATES,
} from "@ds/e2e/live-room";
import { expect, test } from "@playwright/test";

/**
 * 052 V-11 (#5026, #5027) — the poll in the live room of the Academy. Backend-free tier:
 * the built site with the room's server reads from its upstream double, the poll
 * requests and the live channel answered by `@ds/e2e/live-room`. The journey over
 * the real API is `apps/admin/e2e/room-polls/steps.ts`; the twin of the other
 * storefront is `apps/doctor/e2e/room-poll.spec.ts`.
 */
const ROOM = LiveRoom.path("/webinars");

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    {
      name: "__Host-ds_session",
      value: "e2e-room-poll",
      domain: new URL(baseURL!).hostname,
      path: "/",
      secure: true,
    },
  ]);
});

for (const [width, tab] of [
  [1280, "beside the chat"],
  [390, "on the phone"],
] as const) {
  test(`052 EARS-11: ${tab}, a poll opens and closes while the viewer types: the focus and the text stay in the chat, the tab shows the open poll and one polite region speaks`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await expectPollLeavesTheChatAlone(await LiveRoom.enter(page, ROOM));
  });

  test(`052 EARS-6, EARS-11: ${tab}, a viewer answers the poll with the keyboard alone, repeats a vote that got no answer without losing the focus and hears that it is accepted`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await expectVoteByKeyboard(
      await LiveRoom.enter(page, ROOM, { state: "open", secondsLeft: 3000 }),
    );
  });
}

test("052 EARS-5: a poll that closes between the entry and the live channel is shown closed", async ({
  page,
}) => {
  await expectClosingBeforeTheChannel(page, ROOM);
});

test("052 EARS-9, EARS-11: the results change on the screen of a viewer who voted, older ones do not come back, and the numbers are not spoken", async ({
  page,
}) => {
  await expectResultsBuildUp(
    await LiveRoom.enter(page, ROOM, { state: "open", own: [1] }),
  );
});

for (const [width, device] of [
  [1280, "desktop"],
  [390, "phone"],
] as const) {
  test(`052 EARS-7, EARS-11: on the ${device} the room settles a lost vote by itself at the closing and at the end, says it and leaves the focus alone`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await expectSelfSettlingLeavesTheChatAlone(
      await LiveRoom.enter(page, ROOM, { state: "open" }),
    );
  });

  test(`052 EARS-7, EARS-11: on the ${device} a viewer repeats the vote beside the end card with the keyboard alone`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await expectLateRepeatByKeyboard(
      await LiveRoom.enter(page, ROOM, { state: "open" }),
    );
  });
}

for (const [state, { reply, shows }] of Object.entries(LIVE_ROOM_LATE_VOTES)) {
  test(`052 EARS-7, EARS-11: the line beside the end card «${state}» fits and passes axe at 1280 and 390 in both themes`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const room = await LiveRoom.enter(page, ROOM, { state: "open" });
    await endWithLostVote(room, reply);
    const dir = process.env.E2E_SHOT_DIR;
    await expectPollStateInEveryRender(
      room,
      shows,
      dir
        ? (render) => join(dir, `academy, late ${state}, ${render}.png`)
        : undefined,
      room.late,
    );
  });
}

for (const [state, { entry, arrange, shows }] of Object.entries(
  LIVE_ROOM_POLL_STATES,
)) {
  test(`052 EARS-5, EARS-8, EARS-11: the poll «${state}» fits and passes axe at 1280 and 390 in both themes`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const room = await LiveRoom.enter(page, ROOM, entry);
    await room.tab("Опрос").click();
    await expect(room.block).toBeVisible();
    await arrange?.(room);
    const dir = process.env.E2E_SHOT_DIR;
    await expectPollStateInEveryRender(
      room,
      shows,
      dir
        ? (render) => join(dir, `portal, ${state}, ${render}.png`)
        : undefined,
    );
  });
}
