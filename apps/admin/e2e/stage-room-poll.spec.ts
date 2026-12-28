import { randomUUID } from "node:crypto";
import {
  expect,
  test as base,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  createDraftEvent,
  eventSlugFromDetail,
  openEventLive,
  publishEvent,
  retireEventFromStorefronts,
  runLifecycleAction,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { addPoll, openPollsTab, pollCard } from "./support/event-polls";

/**
 * 052 V-7 and V-8 (#5026) — a poll in the broadcast room over the real admin, api and
 * live channel, on each storefront. V-7 is a key journey of each site (regression
 * contour §6.7). The states of the poll block, its keyboard and axe are proven
 * without a stand in `apps/{doctor,portal}/e2e/room-poll*.spec.ts`.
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

function required(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Stage room poll requires ${name}`);
  return value;
}

const STOREFRONTS = {
  doctor: {
    origin: "E2E_DOCTOR_URL",
    events: "/events",
    audience: "doctors",
  },
  academy: {
    origin: "E2E_PORTAL_URL",
    events: "/webinars",
    audience: "experts",
  },
} as const;
type Storefront = (typeof STOREFRONTS)[keyof typeof STOREFRONTS];
type Audience = Storefront["audience"];

const OPTIONS = [
  "Открытая остеотомия",
  "Малоинвазивная остеотомия",
  "Консервативное лечение",
  "Направляю к хирургу стопы",
];
const CHOICE = OPTIONS[1]!;

/** Staff sign in and open the broadcast of their own new event; returns its slug. */
async function startBroadcast(
  admin: Page,
  ownedEvent: { id?: string },
  audience: Audience,
): Promise<{ id: string; slug: string }> {
  await signInAsAdmin(admin, {
    email: required("E2E_STAGE_ADMIN_EMAIL"),
    password: required("DS_STAGE_AGENT_ADMIN_PASSWORD"),
    totpSecret: required("DS_STAGE_AGENT_ADMIN_TOTP_SECRET"),
  });
  const id = await createDraftEvent(admin, `Тестовый эфир ${randomUUID()}`, {
    startsInMs: 5 * 60_000,
    audience,
  });
  ownedEvent.id = id;
  await admin.getByTestId("provider").selectOption("rutube");
  // The same public Rutube video linked in the Academy's footer fixtures.
  await admin.getByTestId("embed-ref").fill("a682bead10b37ce96beef4f3a6d59b08");
  await admin.getByTestId("save-stream").click();
  await expect(admin.getByTestId("stream-ok")).toBeVisible();
  // Saving the stream advances the event version the next command must name.
  await admin.reload({ waitUntil: "domcontentloaded" });
  await expect(admin.getByTestId("state-draft")).toBeVisible();
  await publishEvent(admin);
  const slug = encodeURIComponent(await eventSlugFromDetail(admin, id));
  await openEventLive(admin);
  return { id, slug };
}

/** A registered viewer enters the room of the live event. */
async function enterRoom(
  viewer: Page,
  { origin, events }: Storefront,
  slug: string,
  account: "E2E_DOCTOR" | "E2E_DOCTOR2",
): Promise<void> {
  const base = required(origin);
  try {
    await signInPageThroughHost(viewer, base, {
      email: required(`${account}_EMAIL`),
      password: required(`${account}_PASSWORD`),
    });
  } catch {
    throw new Error("The viewer could not sign in through the sign-in host");
  }
  const event = new URL(`${events}/${slug}`, base).href;
  await viewer.goto(event);
  await viewer.getByTestId("event-register-one-tap").click();
  const card = viewer.getByTestId("event-signup-card");
  await expect(card).toHaveAttribute("data-cta-action", "enter-room");
  await viewer.goto(`${event}/room`, { waitUntil: "domcontentloaded" });
  await expect(viewer).toHaveURL(`${event}/room`);
  await expect(viewer.getByTestId("room-chat-messages").first()).toBeVisible();
  // The live channel is up once the history has been read.
  await expect(viewer.getByTestId("room-chat-loading")).toHaveCount(0);
}

function newViewer(browser: Browser) {
  return browser.newContext({
    locale: "ru-RU",
    httpCredentials: standHttpCredentials(),
  });
}

/** Opens the poll for `minutes`, or as long as the form proposes. */
async function openPoll(card: Locator, minutes?: number): Promise<void> {
  if (minutes !== undefined) {
    await card.getByText("Другое время", { exact: true }).click();
    await card.getByTestId("event-poll-duration-minutes").fill(`${minutes}`);
  }
  await card.getByTestId("event-poll-open").click();
  await expect(card).toHaveAttribute("data-state", "open");
}

const pollTab = (viewer: Page) =>
  viewer.getByRole("button", { name: /^Опрос(\s*,|$)/u });

async function choose(viewer: Page, option: string): Promise<void> {
  const block = viewer.getByTestId("room-poll");
  await expect(block).toContainText("После отправки ответ изменить нельзя.");
  await block.getByText(option, { exact: true }).click();
}

const send = (viewer: Page) =>
  viewer
    .getByTestId("room-poll")
    .getByRole("button", { name: "Проголосовать" })
    .click();

async function vote(viewer: Page, option: string): Promise<void> {
  await choose(viewer, option);
  await send(viewer);
  await expect(viewer.getByTestId("room-poll")).toContainText("Голос принят");
}

/**
 * Counts the answers to the page's reads of the poll. To be called before the page
 * enters the room.
 */
function pollAnswers(page: Page): () => number {
  let answers = 0;
  page.on("response", (response) => {
    if (
      response.request().method() === "GET" &&
      /\/v1\/events\/[^/]+\/poll$/u.test(new URL(response.url()).pathname)
    )
      answers += 1;
  });
  return () => answers;
}

/**
 * Lets the test keep back what the live channel sends to the page. To be called
 * before the page enters the room.
 */
async function holdableChannel(page: Page) {
  let held: (() => void)[] | null = null;
  await page.routeWebSocket(/\/connection\/websocket/, (socket) => {
    socket.connectToServer().onMessage((message) => {
      const pass = () => socket.send(message);
      if (held) held.push(pass);
      else pass();
    });
  });
  return {
    hold: () => {
      held = [];
    },
    held: () => held?.length ?? 0,
    release: () => {
      const due = held ?? [];
      held = null;
      for (const pass of due) pass();
    },
  };
}

/** The results with the own choice marked: the only voter chose `CHOICE`. */
async function expectOwnResults(viewer: Page): Promise<void> {
  const block = viewer.getByTestId("room-poll");
  await expect(block.getByRole("listitem")).toHaveCount(OPTIONS.length);
  const own = block.getByRole("listitem").filter({ hasText: CHOICE });
  await expect(own).toContainText("100%");
  await expect(own).toContainText("Ваш ответ");
  await expect(block.getByText("Ваш ответ", { exact: true })).toHaveCount(1);
}

async function staffRunPoll(
  admin: Page,
  browser: Browser,
  ownedEvent: { id?: string },
  site: Storefront,
): Promise<void> {
  const { id, slug } = await startBroadcast(admin, ownedEvent, site.audience);
  const context = await newViewer(browser);
  try {
    const viewer = await context.newPage();
    await enterRoom(viewer, site, slug, "E2E_DOCTOR");
    const composer = viewer.getByRole("textbox", { name: "Написать в чат…" });
    await composer.fill("Коллеги, вопрос");
    await composer.focus();
    // A mark that a reload of the page would take away.
    await viewer.evaluate(() => {
      (window as { sameDocument?: boolean }).sameDocument = true;
    });

    const question = `Какой метод вы выбираете? ${randomUUID()}`;
    await openPollsTab(admin, id);
    const card = await addPoll(admin, question, OPTIONS);
    await expect(pollTab(viewer)).toHaveCount(0);
    await openPoll(card);

    await expect(viewer.getByTestId("room-poll-notice")).toBeVisible();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue("Коллеги, вопрос");
    expect(
      await viewer.evaluate(
        () => (window as { sameDocument?: boolean }).sameDocument,
      ),
      "the poll came without a reload",
    ).toBe(true);
    await viewer.getByRole("button", { name: "Ответить" }).click();
    const block = viewer.getByTestId("room-poll");
    await expect(block).toContainText(question);
    for (const option of OPTIONS)
      await expect(block.getByRole("radio", { name: option })).toBeEnabled();
    await expect(block.getByRole("listitem")).toHaveCount(0);

    await vote(viewer, CHOICE);
    await expectOwnResults(viewer);
    await openPollsTab(admin, id);
    await expect(card.getByTestId("event-poll-voters")).toContainText("1");

    await viewer.reload({ waitUntil: "domcontentloaded" });
    await pollTab(viewer).click();
    await expect(block).toContainText("Голос принят");
    await expectOwnResults(viewer);

    await card.getByTestId("event-poll-close").click();
    await expect(card).toHaveAttribute("data-state", "closed");
    await expect(block).toContainText("Опрос закрыт");
    await expectOwnResults(viewer);

    await admin.goto(`/events/${id}`);
    await runLifecycleAction(admin, "action-close");
    await expect(admin.getByTestId("state-ended")).toBeVisible();
    // The room learns of the end on a heartbeat: 60 seconds on a slot.
    await viewer.bringToFront();
    await expect(viewer.getByTestId("room-player-ended")).toBeVisible({
      timeout: 75_000,
    });
    await expect(pollTab(viewer)).toHaveCount(0);
    await expect(block).toHaveCount(0);

    await openPollsTab(admin, id);
    const kept = pollCard(admin, question);
    await expect(kept.getByTestId("event-poll-voters")).toContainText("1");
    await expect(
      kept.getByTestId("event-poll-result").filter({ hasText: CHOICE }),
    ).toContainText("100%");
  } finally {
    await context.close();
  }
}

test("052 EARS-1, EARS-2, EARS-4, EARS-5, EARS-6, EARS-8, EARS-12: staff run a poll and a doctor in the room on doctor.school answers it", async ({
  page,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(300_000);
  await staffRunPoll(page, browser, ownedEvent, STOREFRONTS.doctor);
});

test("052 EARS-1, EARS-2, EARS-4, EARS-5, EARS-6, EARS-8, EARS-12: staff run a poll and a viewer in the room on the Academy answers it", async ({
  page,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(300_000);
  await staffRunPoll(page, browser, ownedEvent, STOREFRONTS.academy);
});

// One broadcast for both sites: each has its own late viewer.
test("052 EARS-5: a viewer who comes late finds the open poll with the time left and votes, on doctor.school and on the Academy", async ({
  page: admin,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(300_000);
  const { id, slug } = await startBroadcast(admin, ownedEvent, "doctors");
  const question = `Какой метод вы выбираете? ${randomUUID()}`;
  await openPollsTab(admin, id);
  const card = await addPoll(admin, question, OPTIONS);
  await openPoll(card, 30);

  for (const [site, account] of [
    [STOREFRONTS.doctor, "E2E_DOCTOR"],
    [STOREFRONTS.academy, "E2E_DOCTOR2"],
  ] as const) {
    const context = await newViewer(browser);
    try {
      const viewer = await context.newPage();
      await enterRoom(viewer, site, slug, account);
      await viewer.getByRole("button", { name: "Ответить" }).click();
      const block = viewer.getByTestId("room-poll");
      await expect(block).toContainText(question);
      await expect(block).toContainText(/Осталось (2\d|30):\d\d/);
      await vote(viewer, CHOICE);
      await expectOwnResults(viewer);
    } finally {
      await context.close();
    }
  }
  await openPollsTab(admin, id);
  await expect(card.getByTestId("event-poll-voters")).toContainText("2");
});

// The refusals are the server's, so a double proves nothing about them.
test("052 EARS-6: another choice of an account that has voted and a vote after the closing are refused, and staff count neither", async ({
  page: admin,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(300_000);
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
    await expect(firstCard.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовал 1 человек",
    );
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
    await expect(nextCard.getByTestId("event-poll-voters")).toHaveText(
      "Ответов нет",
    );
  } finally {
    await context.close();
  }
});
