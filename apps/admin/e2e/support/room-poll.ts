import { randomUUID } from "node:crypto";
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  createDraftEvent,
  eventSlugFromDetail,
  openEventLive,
  publishEvent,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { openPlayerPage } from "@ds/e2e/page-ready";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";

/**
 * 052 — staff and viewers of a poll in the broadcast room over the real admin, api
 * and live channel. Shared by the journeys (`../room-polls/steps.ts`) and
 * `../stage-room-poll.spec.ts`.
 */

export function required(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`A room poll run requires ${name}`);
  return value;
}

export const STOREFRONTS = {
  doctor: {
    host: "doctor",
    origin: "E2E_DOCTOR_URL",
    events: "/events",
    audience: "doctors",
  },
  academy: {
    host: "academy",
    origin: "E2E_PORTAL_URL",
    events: "/webinars",
    audience: "experts",
  },
} as const;
export type StorefrontName = keyof typeof STOREFRONTS;
export type Storefront = (typeof STOREFRONTS)[keyof typeof STOREFRONTS];
export type Audience = Storefront["audience"];

export const OPTIONS = [
  "Открытая остеотомия",
  "Малоинвазивная остеотомия",
  "Консервативное лечение",
  "Направляю к хирургу стопы",
];
export const CHOICE = OPTIONS[1]!;

/** The stage agent admin on a slot, a fresh admin of the run on a local stand. */
export async function signInStaff(admin: Page): Promise<void> {
  if (!process.env.E2E_STAGE_ADMIN_EMAIL) {
    await signInAsAdmin(admin);
    return;
  }
  await signInAsAdmin(admin, {
    email: required("E2E_STAGE_ADMIN_EMAIL"),
    password: required("DS_STAGE_AGENT_ADMIN_PASSWORD"),
    totpSecret: required("DS_STAGE_AGENT_ADMIN_TOTP_SECRET"),
  });
}

/** Signed-in staff open the broadcast of their own new event; returns its slug. */
export async function startBroadcast(
  admin: Page,
  ownedEvent: { id?: string },
  audience: Audience,
): Promise<{ id: string; slug: string }> {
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
export async function enterRoom(
  viewer: Page,
  { origin, events }: Storefront,
  slug: string,
  account: "E2E_DOCTOR" | "E2E_DOCTOR2",
  /** `false`: the live channel of this viewer never comes up. */
  liveChannel = true,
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
  await registerFor(viewer, event);
  await viewer.goto(`${event}/room`, { waitUntil: "domcontentloaded" });
  await expect(viewer).toHaveURL(`${event}/room`);
  await expect(viewer.getByTestId("room-chat-messages").first()).toBeVisible();
  // The live channel is up once the history has been read.
  if (liveChannel)
    await expect(viewer.getByTestId("room-chat-loading")).toHaveCount(0);
}

/** A signed-in viewer registers for the live event at `event`. */
export async function registerFor(viewer: Page, event: string): Promise<void> {
  await openPlayerPage(viewer, event);
  await viewer.getByTestId("event-register-one-tap").click();
  const card = viewer.getByTestId("event-signup-card");
  await expect(card).toHaveAttribute("data-cta-action", "enter-room");
}

export function newViewer(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    locale: "ru-RU",
    httpCredentials: standHttpCredentials(),
  });
}

/** Opens the poll for `minutes`, or as long as the form proposes. */
export async function openPoll(card: Locator, minutes?: number): Promise<void> {
  if (minutes !== undefined) {
    await card.getByText("Другое время", { exact: true }).click();
    await card.getByTestId("event-poll-duration-minutes").fill(`${minutes}`);
  }
  await card.getByTestId("event-poll-open").click();
  await expect(card).toHaveAttribute("data-state", "open");
}

export const pollTab = (viewer: Page) =>
  viewer.getByRole("button", { name: /^Опрос(\s*,|$)/u });

export async function choose(viewer: Page, option: string): Promise<void> {
  const block = viewer.getByTestId("room-poll");
  await expect(block).toContainText("После отправки ответ изменить нельзя.");
  await block.getByText(option, { exact: true }).click();
}

export const send = (viewer: Page) =>
  viewer
    .getByTestId("room-poll")
    .getByRole("button", { name: "Проголосовать" })
    .click();

export async function vote(viewer: Page, option: string): Promise<void> {
  await choose(viewer, option);
  await send(viewer);
  await expect(viewer.getByTestId("room-poll")).toContainText("Голос принят");
}

/**
 * Counts the answers to the page's reads of the poll. To be called before the page
 * enters the room.
 */
export function pollAnswers(page: Page): () => number {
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
export async function holdableChannel(page: Page) {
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
export async function expectOwnResults(viewer: Page): Promise<void> {
  const block = viewer.getByTestId("room-poll");
  await expect(block.getByRole("listitem")).toHaveCount(OPTIONS.length);
  const own = block.getByRole("listitem").filter({ hasText: CHOICE });
  await expect(own).toContainText("100%");
  await expect(own).toContainText("Ваш ответ");
  await expect(block.getByText("Ваш ответ", { exact: true })).toHaveCount(1);
}

const VOTE_URL = /\/v1\/events\/[^/]+\/polls\/[^/]+\/vote$/u;

/** A vote request as the browser sent it. */
export interface SentVote {
  key: string | undefined;
  body: string | null;
}

/**
 * Takes the answers away from the page's votes until {@link LostAnswers.restore}:
 * with `stored` the vote reaches the server and only its answer is lost, otherwise
 * it never leaves the browser. Counts every vote the page sends.
 */
export async function loseVoteAnswers(page: Page, stored: boolean) {
  const sent: SentVote[] = [];
  let lost = true;
  await page.route(VOTE_URL, async (route) => {
    const request = route.request();
    sent.push({
      key: request.headers()["idempotency-key"],
      body: request.postData(),
    });
    if (!lost) return route.continue();
    if (stored) {
      const answer = await route.fetch();
      expect(answer.status(), "the vote is stored").toBe(200);
    }
    await route.abort("connectionreset");
  });
  return {
    sent,
    restore: () => {
      lost = false;
    },
  };
}
export type LostAnswers = Awaited<ReturnType<typeof loseVoteAnswers>>;

/**
 * Puts the page's network in the hands of the test and keeps what the live channel
 * sends. The browser's offline mode leaves an open web socket alone, so the live
 * channel is cut here as well. To be called before the page enters the room.
 */
export async function cuttableNetwork(page: Page) {
  let up = true;
  const open = new Set<() => void>();
  const received: string[] = [];
  await page.routeWebSocket(/\/connection\/websocket/, (socket) => {
    if (!up) return void socket.close();
    const server = socket.connectToServer();
    server.onMessage((message) => {
      received.push(String(message));
      socket.send(message);
    });
    open.add(() => {
      void server.close();
      void socket.close();
    });
  });
  return {
    received: received as readonly string[],
    down: async () => {
      up = false;
      await page.context().setOffline(true);
      for (const cut of open) cut();
      open.clear();
    },
    restore: async () => {
      up = true;
      await page.context().setOffline(false);
    },
  };
}
export type CuttableNetwork = Awaited<ReturnType<typeof cuttableNetwork>>;

/** The live channel of the page never comes up. To be called before the entry. */
export const blockLiveChannel = (page: Page): Promise<void> =>
  page.routeWebSocket(/\/connection\/websocket/, (socket) => socket.close());

/** The number of voters in the event card, read anew. */
export async function expectVoters(card: Locator, words: string) {
  await expect(card.getByTestId("event-poll-voters")).toHaveText(words, {
    timeout: 10_000,
  });
}
