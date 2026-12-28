import { randomUUID } from "node:crypto";
import { expect, test as base } from "@playwright/test";
import { retireEventFromStorefronts } from "@ds/e2e/admin-events";
import { addPoll, openPollsTab } from "./support/event-polls";
import {
  CHOICE,
  OPTIONS,
  STOREFRONTS,
  choose,
  enterRoom,
  expectOwnResults,
  expectVoters,
  holdableChannel,
  loseVoteAnswers,
  newViewer,
  openPoll,
  pollAnswers,
  send,
  signInStaff,
  startBroadcast,
  vote,
} from "./support/room-poll";

/**
 * 052 — what the scenarios of the poll in the broadcast room do not describe, over
 * the real admin, api and live channel: the refusals of a vote (#5026) and the rest
 * of V-10 (#5027). The scenarios themselves run from the feature file
 * (`room-polls/steps.ts`). The states of the poll block, its keyboard and axe are
 * proven without a stand in `apps/{doctor,portal}/e2e/room-poll*.spec.ts`.
 */

const test = base.extend<{ ownedEvent: { id?: string } }>({
  ownedEvent: async ({ page }, use) => {
    const event: { id?: string } = {};
    await use(event);
    const id = event.id;
    if (id) {
      await test.step("Retire the event created by this run", async () => {
        await retireEventFromStorefronts(page, id);
      });
    }
  },
});

// The stage workflow publishes its reports. Keep the staff login and MFA
// challenge out of the trace and captures, including on a failed attempt.
test.use({ trace: "off", screenshot: "off", video: "off" });
// A button that is not there fails with its name, not as the time of the test.
test.use({ actionTimeout: 20_000 });

// The refusals are the server's, so a double proves nothing about them.
test("052 EARS-6: another choice of an account that has voted and a vote after the closing are refused, and staff count neither", async ({
  page: admin,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(300_000);
  await signInStaff(admin);
  const { id, slug } = await startBroadcast(admin, ownedEvent, "doctors");
  const context = await newViewer(browser);
  try {
    const viewer = await context.newPage();
    const channel = await holdableChannel(viewer);
    await enterRoom(viewer, STOREFRONTS.doctor, slug, "E2E_DOCTOR");
    const first = `Первый вопрос ${randomUUID()}`;
    await openPollsTab(admin, id);
    const firstCard = await addPoll(admin, first, OPTIONS);
    await openPoll(firstCard);
    const block = viewer.getByTestId("room-poll");
    await viewer.getByRole("button", { name: "Ответить" }).click();
    await expect(block).toContainText(first);

    // The same account in another tab, in the room since before the vote.
    const second = await context.newPage();
    const answers = pollAnswers(second);
    await second.goto(viewer.url(), { waitUntil: "domcontentloaded" });
    // The room reads at the entry and once the live channel is up. A read answered
    // after the vote below would show that vote here instead of the form.
    await expect
      .poll(answers, "the answers to both entry reads")
      .toBeGreaterThanOrEqual(2);
    await second.getByRole("button", { name: "Ответить" }).click();
    await choose(second, OPTIONS[0]!);
    await vote(viewer, CHOICE);
    await send(second);
    await expect(second.getByTestId("room-poll")).toContainText(
      "Вы уже голосовали в этом опросе. Засчитан первый ответ.",
    );
    await expectOwnResults(second);
    await second.close();
    await openPollsTab(admin, id);
    await expectVoters(firstCard, "Проголосовал 1 человек");
    await firstCard.getByTestId("event-poll-close").click();
    await expect(firstCard).toHaveAttribute("data-state", "closed");

    const next = `Второй вопрос ${randomUUID()}`;
    const nextCard = await addPoll(admin, next, OPTIONS);
    await openPoll(nextCard);
    await expect(block).toContainText(next);
    await choose(viewer, CHOICE);
    channel.hold();
    await nextCard.getByTestId("event-poll-close").click();
    await expect(nextCard).toHaveAttribute("data-state", "closed");
    await expect
      .poll(channel.held, "the news of the closing is kept from the page")
      .toBeGreaterThan(0);
    await expect(block).toContainText("Идёт опрос");
    await send(viewer);
    await expect(block).toContainText("Опрос закрыт, голос не принят.");
    channel.release();
    await expect(block).toContainText("Ответов нет");
    await expect(block).toContainText("Опрос закрыт, голос не принят.");
    await expect(block).not.toContainText("Ваш ответ");
    await openPollsTab(admin, id);
    await expectVoters(nextCard, "Ответов нет");
  } finally {
    await context.close();
  }
});

for (const [name, site] of Object.entries(STOREFRONTS)) {
  test(`052 EARS-7: on ${name}, a vote without an answer is settled as the server has it, by hand in an open poll and by the room when the poll closes`, async ({
    page: admin,
    browser,
    ownedEvent,
  }) => {
    test.setTimeout(300_000);
    await signInStaff(admin);
    const { id, slug } = await startBroadcast(admin, ownedEvent, site.audience);
    const context = await newViewer(browser);
    try {
      const viewer = await context.newPage();
      await enterRoom(viewer, site, slug, "E2E_DOCTOR");
      const block = viewer.getByTestId("room-poll");
      for (const { closed, stored, says, voters } of [
        {
          closed: false,
          stored: false,
          says: "Голос принят",
          voters: "Проголосовал 1 человек",
        },
        {
          closed: true,
          stored: true,
          says: "Голос принят",
          voters: "Проголосовал 1 человек",
        },
        {
          closed: true,
          stored: false,
          says: "Опрос закрыт, голос не принят.",
          voters: "Ответов нет",
        },
      ]) {
        const question = `Какой метод вы выбираете? ${randomUUID()}`;
        await openPollsTab(admin, id);
        const card = await addPoll(admin, question, OPTIONS);
        await openPoll(card);
        // On the poll's tab already after the first one.
        const call = viewer.getByRole("button", { name: "Ответить" });
        await expect(call.or(block)).toBeVisible();
        if (await call.isVisible()) await call.click();
        await expect(block).toContainText(question);

        const answers = await loseVoteAnswers(viewer, stored);
        await choose(viewer, CHOICE);
        await send(viewer);
        await expect(block).toContainText("Голос не подтверждён");
        await expect(block).not.toContainText("Голос принят");
        answers.restore();
        if (closed) {
          await card.getByTestId("event-poll-close").click();
          await expect(card).toHaveAttribute("data-state", "closed");
        } else {
          await block.getByRole("button", { name: "Повторить" }).click();
        }
        await expect(block).toContainText(says);
        expect(answers.sent).toHaveLength(2);
        expect(answers.sent[1], "the same request").toEqual(answers.sent[0]);
        await viewer.unrouteAll({ behavior: "wait" });

        await openPollsTab(admin, id);
        await expectVoters(card, voters);
        if (!closed) {
          await card.getByTestId("event-poll-close").click();
          await expect(card).toHaveAttribute("data-state", "closed");
        }
      }
    } finally {
      await context.close();
    }
  });
}
