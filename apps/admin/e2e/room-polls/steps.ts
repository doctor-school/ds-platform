import { randomUUID } from "node:crypto";
import { RoomPollResultsMessageSchema } from "@ds/schemas";
import {
  retireEventFromStorefronts,
  runLifecycleAction,
} from "@ds/e2e/admin-events";
import { registerSignedInAccount } from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, type Locator, type Page } from "@playwright/test";
import { createBdd, test as base } from "playwright-bdd";

import { addPoll, openPollsTab, pollCard } from "../support/event-polls";
import {
  CHOICE,
  OPTIONS,
  STOREFRONTS,
  blockLiveChannel,
  choose,
  cuttableNetwork,
  enterRoom,
  expectOwnResults,
  expectVoters,
  loseVoteAnswers,
  newViewer,
  openPoll,
  pollTab,
  registerFor,
  required,
  send,
  signInStaff,
  startBroadcast,
  vote,
  type CuttableNetwork,
  type LostAnswers,
  type Storefront,
  type StorefrontName,
} from "../support/room-poll";

/**
 * 052 V-7…V-10 — the scenarios of the poll in the broadcast room over the real
 * admin, api and live channel. The project names the storefront the doctor uses.
 */

/** What one scenario has: its own event, its poll and the doctor in the room. */
class Scene {
  id = "";
  slug = "";
  question = "";
  card!: Locator;
  doctor!: Page;
  network!: CuttableNetwork;
  answers!: LostAnswers;
  liveChannel = true;
  openedAt = 0;
  /** Every percent of the own option the doctor's screen has shown. */
  shown: () => Promise<number[]> = () => Promise.resolve([]);
  private readonly pages: Page[] = [];

  constructor(
    readonly staff: Page,
    readonly site: Storefront,
  ) {}

  get block(): Locator {
    return this.doctor.getByTestId("room-poll");
  }

  own(page: Page): Page {
    this.pages.push(page);
    return page;
  }

  async doctorEnters(): Promise<void> {
    const browser = this.staff.context().browser()!;
    this.doctor = this.own(await (await newViewer(browser)).newPage());
    if (this.liveChannel) this.network = await cuttableNetwork(this.doctor);
    else await blockLiveChannel(this.doctor);
    await enterRoom(
      this.doctor,
      this.site,
      this.slug,
      "E2E_DOCTOR",
      this.liveChannel,
    );
    // A mark that a reload of the page would take away.
    await this.doctor.evaluate(() => {
      (window as { sameDocument?: boolean }).sameDocument = true;
    });
  }

  async addsPoll(): Promise<void> {
    this.question = `Какой метод вы выбираете? ${randomUUID()}`;
    await openPollsTab(this.staff, this.id);
    this.card = await addPoll(this.staff, this.question, OPTIONS);
  }

  async opensPoll(minutes?: number): Promise<void> {
    if (!this.question) await this.addsPoll();
    await openPoll(this.card, minutes);
    this.openedAt = Date.now();
  }

  /** The doctor finds the poll of the staff in the room, without a reload. */
  async seesPoll(timeout: number): Promise<void> {
    await this.doctor
      .getByRole("button", { name: "Ответить" })
      .click({ timeout });
    await expect(this.block).toContainText(this.question);
    for (const option of OPTIONS)
      await expect(
        this.block.getByRole("radio", { name: option }),
      ).toBeEnabled();
    expect(
      await this.doctor.evaluate(
        () => (window as { sameDocument?: boolean }).sameDocument,
      ),
      "the poll came without a reload",
    ).toBe(true);
  }

  async loses(stored: boolean): Promise<void> {
    this.answers = await loseVoteAnswers(this.doctor, stored);
  }

  /** Staff read the number of voters in the event card anew. */
  async staffSee(words: string): Promise<void> {
    await openPollsTab(this.staff, this.id);
    await expectVoters(this.card, words);
  }

  async leave(): Promise<void> {
    for (const page of this.pages) await page.context().close();
    if (this.id) await retireEventFromStorefronts(this.staff, this.id);
  }
}

export const test = base.extend<{ scene: Scene }, { staff: Page }>({
  // One sign-in for the worker: the server takes a second-factor code once, so a
  // sign-in for each scenario would wait for the next code every time.
  staff: [
    async ({ browser }, use) => {
      const context = await browser.newContext({
        baseURL: process.env.E2E_ADMIN_URL ?? "http://localhost:3200",
        locale: "ru-RU",
        httpCredentials: standHttpCredentials(),
      });
      context.setDefaultTimeout(20_000);
      const page = await context.newPage();
      await signInStaff(page);
      await use(page);
      await context.close();
    },
    { scope: "worker", timeout: 120_000 },
  ],
  scene: async ({ staff }, use, info) => {
    const site = STOREFRONTS[info.project.name as StorefrontName];
    const scene = new Scene(staff, site);
    await use(scene);
    await scene.leave();
  },
});
const { Given, When, Then } = createBdd(test);

/** The heartbeat interval of the room (006, server setting). */
const HEARTBEAT_MS = 60_000;
/** The room learns of the end of the broadcast on a heartbeat at the latest. */
const END_MS = HEARTBEAT_MS + 15_000;
const TWENTY = 20;

Given("a live event with a room", async ({ scene }) => {
  Object.assign(
    scene,
    await startBroadcast(scene.staff, scene, scene.site.audience),
  );
});

// The stage agent admin on a slot; its role holds the director's reach (049 EARS-7).
Given(
  "a broadcast director is signed in to the admin",
  async ({ scene: { staff, id } }) => {
    await openPollsTab(staff, id);
  },
);

Given("a registered doctor is in the room", ({ scene }) =>
  scene.doctorEnters(),
);
When("a registered doctor enters the room", ({ scene }) =>
  scene.doctorEnters(),
);
Given(
  "a registered doctor is in the room with the tab visible",
  async ({ scene }) => {
    await scene.doctorEnters();
    expect(await scene.doctor.evaluate(() => document.visibilityState)).toBe(
      "visible",
    );
  },
);
Given("the live channel cannot be reached", ({ scene }) => {
  scene.liveChannel = false;
});

// --- staff ---------------------------------------------------------------------

When(
  "the director adds a poll with a question and four options in the event card",
  async ({ scene }) => {
    expect(OPTIONS).toHaveLength(4);
    await scene.addsPoll();
    await expect(pollTab(scene.doctor)).toHaveCount(0);
  },
);
When("presses «Открыть»", ({ scene }) => scene.opensPoll());
When("the director opens a poll", ({ scene }) => scene.opensPoll());
Given("the director has opened a poll", ({ scene }) => scene.opensPoll(30));
When("the director presses «Закрыть»", async ({ scene: { card } }) => {
  await card.getByTestId("event-poll-close").click();
  await expect(card).toHaveAttribute("data-state", "closed");
});
When("the director closes the room", async ({ scene: { staff, id } }) => {
  await staff.goto(`/events/${id}`);
  await runLifecycleAction(staff, "action-close");
  await expect(staff.getByTestId("state-ended")).toBeVisible();
});
Then("the event card shows one voter", ({ scene }) =>
  scene.staffSee("Проголосовал 1 человек"),
);
Then(
  "the event card of the ended event still shows the results",
  async ({ scene: { staff, id, question } }) => {
    await openPollsTab(staff, id);
    const kept = pollCard(staff, question);
    await expectVoters(kept, "Проголосовал 1 человек");
    await expect(
      kept.getByTestId("event-poll-result").filter({ hasText: CHOICE }),
    ).toContainText("100%");
  },
);

// --- the doctor sees and votes ---------------------------------------------------

Then(
  "the doctor sees the question and the options without reloading the page",
  ({ scene }) => scene.seesPoll(20_000),
);
Then("no results are shown", async ({ scene: { block } }) => {
  await expect(block.getByRole("listitem")).toHaveCount(0);
  await expect(block).not.toContainText("%");
});
Then("the room says that the answer cannot be changed", ({ scene }) =>
  expect(scene.block).toContainText("После отправки ответ изменить нельзя."),
);
When("the doctor chooses an option and votes", ({ scene }) =>
  vote(scene.doctor, CHOICE),
);
Then("the results appear with the doctor's choice marked", ({ scene }) =>
  expectOwnResults(scene.doctor),
);
When("the doctor reloads the page", async ({ scene: { doctor } }) => {
  await doctor.reload({ waitUntil: "domcontentloaded" });
  await pollTab(doctor).click();
});
Then("the same vote and the results are shown", async ({ scene }) => {
  await expect(scene.block).toContainText("Голос принят");
  await expectOwnResults(scene.doctor);
});
Then(
  "the room shows the poll as closed with its results",
  async ({ scene }) => {
    await expect(scene.block).toContainText("Опрос закрыт");
    await expectOwnResults(scene.doctor);
  },
);
Then(
  "the poll leaves the doctor's room with the end card",
  async ({ scene: { doctor, block } }) => {
    await expect(doctor.getByTestId("room-player-ended")).toBeVisible({
      timeout: END_MS,
    });
    await expect(pollTab(doctor)).toHaveCount(0);
    await expect(block).toHaveCount(0);
    // The vote was settled long ago: nothing is left to say of it.
    await expect(doctor.getByTestId("room-poll-late")).toHaveCount(0);
  },
);

Then("the open poll is shown with the time left", async ({ scene }) => {
  await scene.seesPoll(20_000);
  await expect(scene.block).toContainText(/Осталось (2\d|30):\d\d/);
});
Then("the doctor can vote", async ({ scene }) => {
  await vote(scene.doctor, CHOICE);
  await expectOwnResults(scene.doctor);
});

// --- recovery --------------------------------------------------------------------

Given("the doctor's network is down", ({ scene }) => scene.network.down());
When("the doctor's network returns", async ({ scene }) => {
  await expect(pollTab(scene.doctor)).toHaveCount(0);
  await scene.network.restore();
});
Then("the doctor sees the open poll without reloading the page", ({ scene }) =>
  scene.seesPoll(HEARTBEAT_MS),
);
Then("can vote", async ({ scene }) => {
  await vote(scene.doctor, CHOICE);
  await expectOwnResults(scene.doctor);
  await scene.staffSee("Проголосовал 1 человек");
});
Then("the doctor sees it within one heartbeat interval", async ({ scene }) => {
  await scene.seesPoll(HEARTBEAT_MS);
  expect(Date.now() - scene.openedAt).toBeLessThanOrEqual(HEARTBEAT_MS);
});
Then("a vote is accepted and the results are shown", async ({ scene }) => {
  await vote(scene.doctor, CHOICE);
  await expectOwnResults(scene.doctor);
  await scene.staffSee("Проголосовал 1 человек");
});

// --- a vote without an answer ------------------------------------------------------

Given("a registered doctor sees an open poll", async ({ scene }) => {
  await scene.doctorEnters();
  await scene.opensPoll();
  await scene.seesPoll(20_000);
});
Given("the answer to the doctor's vote is lost", ({ scene }) =>
  scene.loses(true),
);
When("the doctor votes", async ({ scene: { doctor } }) => {
  await choose(doctor, CHOICE);
  await send(doctor);
});
Then(
  "the choice stays on the screen and the room says that the vote was not confirmed",
  async ({ scene: { block } }) => {
    await expect(block).toContainText("Голос не подтверждён");
    await expect(block.getByRole("radio", { name: CHOICE })).toBeChecked();
    await expect(block).not.toContainText("Голос принят");
    await expect(block.getByRole("listitem")).toHaveCount(0);
  },
);
When("the doctor presses «Повторить»", async ({ scene }) => {
  scene.answers.restore();
  await scene.block.getByRole("button", { name: "Повторить" }).click();
});
Then("the vote is shown as accepted", async ({ scene }) => {
  await expect(scene.block).toContainText("Голос принят");
  await expectOwnResults(scene.doctor);
  const [first, ...repeats] = scene.answers.sent;
  expect(repeats, "one repeat, the same request").toEqual([first]);
});

Given(
  /^a doctor's vote was not confirmed and (it had been stored|it never arrived)$/,
  async ({ scene }, attempt: string) => {
    await scene.doctorEnters();
    await scene.opensPoll();
    await scene.seesPoll(20_000);
    await scene.loses(attempt === "it had been stored");
    await choose(scene.doctor, CHOICE);
    await send(scene.doctor);
    await expect(scene.block).toContainText("Голос не подтверждён");
    scene.answers.restore();
  },
);
Then("the room repeats the vote once by itself", async ({ scene }) => {
  await expect
    .poll(() => scene.answers.sent.length, { timeout: END_MS })
    .toBe(2);
  expect(scene.answers.sent[1]).toEqual(scene.answers.sent[0]);
});
Then(/^says «(.+)»$/, async ({ scene }, words: string) => {
  const { doctor, answers } = scene;
  await expect(doctor.getByTestId("room-player-ended")).toBeVisible({
    timeout: END_MS,
  });
  const line = doctor.getByTestId("room-poll-late");
  await expect(line).toHaveText(new RegExp(`${words}\\.?$`, "u"));
  await expect(line.getByRole("button")).toHaveCount(0);
  expect(answers.sent).toHaveLength(2);
  await scene.staffSee(
    words === "Голос принят" ? "Проголосовал 1 человек" : "Ответов нет",
  );
});

// --- the results build up ------------------------------------------------------------

Given(
  "a doctor has voted in an open poll and sees the results",
  async ({ scene }) => {
    await scene.doctorEnters();
    await scene.opensPoll();
    await scene.seesPoll(20_000);
    await vote(scene.doctor, CHOICE);
    await expectOwnResults(scene.doctor);
    const own = scene.block.getByRole("listitem").filter({ hasText: CHOICE });
    const log = await own.evaluateHandle((node) => {
      const seen: number[] = [];
      const note = () => {
        const percent = Number(/(\d+)%/u.exec(node.textContent ?? "")?.[1]);
        if (seen.at(-1) !== percent) seen.push(percent);
      };
      note();
      new MutationObserver(note).observe(node, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      return seen;
    });
    scene.shown = () => log.jsonValue();
  },
);

When("twenty other doctors vote within three seconds", async ({ scene }) => {
  const { site, slug, staff } = scene;
  const origin = required(site.origin);
  const event = new URL(`${site.events}/${slug}`, origin).href;
  const doctors: Page[] = [];
  const registers = async () => {
    const page = scene.own(
      await registerSignedInAccount(
        staff.context().browser()!,
        site.host,
        origin,
        {
          email: `poll-voter-${randomUUID()}@example.test`,
          password: `Aa1!${randomUUID()}`,
        },
      ),
    );
    await registerFor(page, event);
    doctors.push(page);
  };
  // Four at a time: each is a browser of its own.
  const lane = async () => {
    for (let n = 0; n < TWENTY / 4; n += 1) await registers();
  };
  await Promise.all([lane(), lane(), lane(), lane()]);
  expect(doctors).toHaveLength(TWENTY);

  const start = Date.now();
  await Promise.all(
    doctors.map(async (page, n) => {
      await page.waitForTimeout(n * 110);
      const status = await page.evaluate(
        async ([at, label]) => {
          const { poll } = (await (await fetch(`${at}/poll`)).json()) as {
            poll: { id: string; options: { id: string; label: string }[] };
          };
          const option = poll.options.find((o) => o.label === label)!;
          const answer = await fetch(`${at}/polls/${poll.id}/vote`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": crypto.randomUUID(),
            },
            body: JSON.stringify({ optionIds: [option.id] }),
          });
          return answer.status;
        },
        [`/v1/events/${slug}`, OPTIONS[0]!] as const,
      );
      expect(status, "the vote of another doctor").toBe(200);
    }),
  );
  expect(Date.now() - start, "the votes took").toBeLessThan(3_000);
});
Then(
  "the doctor sees the results change without reloading the page",
  async ({ scene }) => {
    const own = scene.block.getByRole("listitem").filter({ hasText: CHOICE });
    // One of twenty-one.
    await expect(own).toContainText("5%");
    expect((await scene.shown()).length).toBeGreaterThan(1);
  },
);

/** The `poll-results` messages in the order they came. */
function resultsMessages({ network }: Scene) {
  return network.received
    .flatMap((frame) => frame.split("\n"))
    .filter((line) => line.includes("poll-results"))
    .map((line) => {
      const { push } = JSON.parse(line) as { push: { pub: { data: unknown } } };
      return RoomPollResultsMessageSchema.parse(push.pub.data).results;
    });
}

// A new event hides its number of participants, so the beat sends the results.
Then(
  "the results were sent to the room every five seconds, however many votes came",
  ({ scene }) => {
    const at = resultsMessages(scene).map(({ asOf }) => Date.parse(asOf));
    expect(at.length).toBeGreaterThan(1);
    for (let n = 1; n < at.length; n += 1) {
      const gap = at[n]! - at[n - 1]!;
      // One beat may be missed: the next one brings the results.
      const beats = Math.round(gap / 5_000);
      expect([1, 2]).toContain(beats);
      // `asOf` is the time of the count, which a busy stand reaches later.
      expect(Math.abs(gap - beats * 5_000)).toBeLessThan(1_500);
    }
  },
);
Then("the last results shown include all twenty votes", async ({ scene }) => {
  const others = scene.block
    .getByRole("listitem")
    .filter({ hasText: OPTIONS[0]! });
  await expect(others).toContainText("95%");
  // A new event hides its number of participants, so only staff see the voters.
  await expect(scene.block).not.toContainText("Проголосовал");
  await scene.staffSee("Проголосовал 21 человек");
});
Then("older results never replaced newer ones", async ({ scene }) => {
  // Every other vote takes something from the only one for the own option.
  const shown = await scene.shown();
  expect(shown).toEqual([...shown].sort((a, b) => b - a));
  expect(shown.at(-1)).toBe(5);
});
