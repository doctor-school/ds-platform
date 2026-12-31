import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type Locator,
  type Page,
  type WebSocketRoute,
} from "@playwright/test";

import { MAIN_LANDMARK_RULES } from "./axe-landmarks.js";

/**
 * 052 V-11 — the poll in the live room of either storefront, with the server's side
 * in the hands of the spec: the answers of the poll requests and the messages of the
 * live channel. The room, its live client and the page around them are the built
 * site; the three reads the page makes on its server come from
 * `doubles/live-room.mjs`.
 */

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const SLUG = "double-live-room";
const CHANNEL = `room:event:${SLUG}`;
const POLL_ID = "11111111-1111-4111-8111-111111111111";

export const LIVE_ROOM_QUESTION =
  "Какой метод вы выбираете при вальгусной деформации первого пальца средней степени?";

const optionId = (n: number) =>
  `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const UNCONFIRMED =
  "Голос не подтверждён: сервер не ответил. Ваш выбор сохранён, отправьте его ещё раз.";
const OPTIONS = [
  "Открытая остеотомия",
  "Малоинвазивная остеотомия",
  "Консервативное лечение",
  "Направляю к хирургу стопы",
].map((label, n) => ({ id: optionId(n), label }));

/** The results every answer and message of this poll carries once it has any. */
const RESULTS = {
  asOf: "2026-12-25T16:10:00.000Z",
  percents: [41, 33, 8, 18].map((percent, n) => ({
    optionId: optionId(n),
    percent,
  })),
  voters: 87,
};

/** What the server answers for a closed poll without a vote. */
const NO_RESULTS = { asOf: RESULTS.asOf, percents: [], voters: 0 };

/** What every gated read of the room gets once the broadcast is over. */
const ENDED = {
  status: 409,
  json: { message: "the room is not open", state: "ended" },
};

export interface LiveRoomPoll {
  state: "open" | "closed";
  kind?: "single" | "multiple";
  /** Seconds left; without it the poll has no limit. */
  secondsLeft?: number;
  /** The places (from 0) of the options this viewer has voted for. */
  own?: number[];
  /** A closed poll nobody answered. */
  nobody?: boolean;
  /** The end of the broadcast closed the poll. */
  byEnd?: boolean;
}

type Answer = { status: number; body: unknown };
/** What a poll request meets: an answer, a lost connection, or silence so far. */
type Reply = Answer | "lost" | "waiting";

export class LiveRoom {
  private version = 0;
  private readReply: Reply;
  private ended = false;
  private voteReply: Reply = "waiting";
  private release: (() => void)[] = [];
  private channel: WebSocketRoute | null = null;
  private letChannelUp = () => {};
  private channelMayComeUp = Promise.resolve();
  /** How many times the room has read the poll. */
  private reads = 0;
  /** The vote requests the browser has sent, in order. */
  readonly votes: { optionIds: string[] }[] = [];
  readonly block: Locator;
  /** The line about a late vote beside the end card. */
  readonly late: Locator;
  /** The one region that speaks about the poll. */
  readonly announcer: Locator;
  readonly composer: Locator;

  private constructor(readonly page: Page) {
    this.readReply = this.read(null);
    this.block = page.getByTestId("room-poll");
    this.late = page.getByTestId("room-poll-late");
    this.announcer = page.locator(
      'p[role="status"][aria-live="polite"].sr-only',
    );
    this.composer = page.getByRole("textbox", { name: "Написать в чат…" });
  }

  /** Enters the room at `path` as a signed-in viewer; `poll` is what the entry finds. */
  static async enter(
    page: Page,
    path: string,
    poll: LiveRoomPoll | null = null,
  ): Promise<LiveRoom> {
    const room = await LiveRoom.enterBeforeTheChannel(page, path, poll);
    await room.channelComesUp();
    return room;
  }

  /** The same entry, stopped after its read: the live channel waits for {@link channelComesUp}. */
  static async enterBeforeTheChannel(
    page: Page,
    path: string,
    poll: LiveRoomPoll | null,
  ): Promise<LiveRoom> {
    const room = new LiveRoom(page);
    if (poll) room.serves(poll);
    room.channelMayComeUp = new Promise((go) => (room.letChannelUp = go));
    await room.stub();
    const answer = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(answer?.status(), "the room opens").toBe(200);
    await expect(room.composer).toBeEnabled();
    await expect
      .poll(() => room.reads, "the entry read")
      .toBeGreaterThanOrEqual(1);
    return room;
  }

  async channelComesUp(): Promise<void> {
    const { reads } = this;
    this.letChannelUp();
    await expect(this.page.getByTestId("room-chat-loading")).toHaveCount(0);
    await expect
      .poll(() => this.channel !== null, "the live channel")
      .toBe(true);
    // Without a channel the room also reads now and then by itself.
    await expect
      .poll(() => this.reads, "the read of the channel")
      .toBeGreaterThan(reads);
  }

  /** The address of the room under a storefront's event route. */
  static path(events: string): string {
    return `${events}/${SLUG}/room`;
  }

  private read(poll: LiveRoomPoll | null): Answer {
    const closed = poll?.state === "closed";
    const own = poll?.own ? { optionIds: poll.own.map(optionId) } : null;
    return {
      status: 200,
      body: {
        version: this.version,
        serverNow: new Date().toISOString(),
        poll: poll && this.poll(poll),
        ownVote: own,
        results: closed || own ? (poll?.nobody ? NO_RESULTS : RESULTS) : null,
      },
    };
  }

  private poll({
    state,
    kind = "single",
    secondsLeft,
    byEnd = false,
  }: LiveRoomPoll) {
    return {
      id: POLL_ID,
      question: LIVE_ROOM_QUESTION,
      kind,
      state,
      options: OPTIONS,
      openedAt: new Date(Date.now() - 60_000).toISOString(),
      closesAt:
        secondsLeft === undefined
          ? null
          : new Date(Date.now() + secondsLeft * 1000).toISOString(),
      closedAt: state === "closed" ? new Date().toISOString() : null,
      closedBy: state === "closed" ? (byEnd ? "event_end" : "staff") : null,
    };
  }

  /** The next reads answer with this poll. */
  serves(poll: LiveRoomPoll): void {
    this.version += 1;
    this.readReply = this.read(poll);
  }

  /** Every read from now on gets no answer. */
  servesNothing(): void {
    this.readReply = "waiting";
  }

  /** The live channel tells the room of this state of the poll. */
  tells(poll: LiveRoomPoll, openedBefore = poll.state === "closed"): void {
    this.version += 1;
    this.publishes({
      type: "poll-state",
      version: this.version,
      serverNow: new Date().toISOString(),
      poll: this.poll(poll),
      openedBefore,
      results: poll.state === "closed" ? RESULTS : null,
    });
  }

  /** The live channel brings results counted `minute` minutes after the others. */
  tellsResults(percents: readonly number[], minute = 1): void {
    this.publishes({
      type: "poll-results",
      pollId: POLL_ID,
      results: {
        asOf: new Date(
          Date.parse(RESULTS.asOf) + minute * 60_000,
        ).toISOString(),
        percents: percents.map((percent, n) => ({
          optionId: optionId(n),
          percent,
        })),
        voters: RESULTS.voters + minute,
      },
    });
  }

  private publishes(data: object): void {
    if (!this.channel) throw new Error("the live channel is not connected");
    this.channel.send(
      JSON.stringify({ push: { channel: CHANNEL, pub: { data } } }),
    );
  }

  /** The broadcast is over, and the room learns it from its next request. */
  async ends(): Promise<void> {
    this.ended = true;
    await this.page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(this.page.getByTestId("room-player-ended")).toBeVisible();
  }

  /** What the votes meet from now on; a vote already waiting meets it too. */
  answersVotes(reply: "accepts" | "lost" | "too late" | "had voted"): void {
    // `had voted`: the stored vote is for another option than the viewer sends.
    const own = { optionIds: [optionId(reply === "had voted" ? 0 : 1)] };
    this.voteReply =
      reply === "lost"
        ? "lost"
        : reply === "accepts"
          ? { status: 200, body: { ownVote: own, results: RESULTS } }
          : {
              status: 409,
              body:
                reply === "too late"
                  ? { code: "poll-closed", message: "the poll is closed" }
                  : {
                      code: "already-voted",
                      message: "the account has voted",
                      ownVote: own,
                      results: RESULTS,
                    },
            };
    for (const go of this.release.splice(0)) go();
  }

  /** The next votes get no answer yet. */
  keepsVotesWaiting(): void {
    this.voteReply = "waiting";
  }

  private async stub(): Promise<void> {
    const { page } = this;
    await page.route("https://rutube.ru/**", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html lang=ru><title>Плеер</title><main>Плеер</main></html>",
      }),
    );
    const events = `**/v1/events/${SLUG}`;
    await page.route(`${events}/heartbeat`, (route) =>
      this.ended
        ? route.fulfill(ENDED)
        : route.fulfill({
            json: {
              eventId: POLL_ID,
              beatAt: new Date().toISOString(),
              presenceCount: 128,
              pollVersion: this.version,
              streamVersion: 0,
            },
          }),
    );
    await page.route(`${events}/poll`, async (route) => {
      this.reads += 1;
      if (this.ended) return route.fulfill(ENDED);
      const reply = this.readReply;
      if (reply === "waiting") return;
      if (reply === "lost") return route.abort("connectionfailed");
      await route.fulfill({ status: reply.status, json: reply.body });
    });
    await page.route(`${events}/polls/*/vote`, async (route) => {
      this.votes.push(
        route.request().postDataJSON() as { optionIds: string[] },
      );
      if (this.voteReply === "waiting")
        await new Promise<void>((go) => this.release.push(go));
      const reply = this.voteReply;
      if (reply === "waiting") return;
      if (reply === "lost") return route.abort("connectionfailed");
      await route.fulfill({ status: reply.status, json: reply.body });
    });
    // The JSON protocol of the live channel: a line is one command or reply.
    await page.routeWebSocket(/live-channel\.double/, (socket) => {
      socket.onMessage(async (message) => {
        await this.channelMayComeUp;
        for (const line of String(message).split("\n").filter(Boolean)) {
          const command = JSON.parse(line) as {
            id?: number;
            connect?: object;
            history?: object;
          };
          if (command.connect) {
            socket.send(
              JSON.stringify({
                id: command.id,
                connect: {
                  client: "double",
                  version: "0",
                  subs: { [CHANNEL]: {} },
                },
              }),
            );
            this.channel = socket;
          } else if (command.history) {
            socket.send(
              JSON.stringify({ id: command.id, history: { publications: [] } }),
            );
          }
        }
      });
    });
  }

  tab(name: "Чат" | "Опрос"): Locator {
    return this.page.getByRole("button", {
      name: new RegExp(`^${name}(\\s*,|$)`, "u"),
    });
  }

  option(place: number): Locator {
    return this.block
      .getByRole("radio", { name: OPTIONS[place]!.label })
      .or(this.block.getByRole("checkbox", { name: OPTIONS[place]!.label }));
  }

  /** Chooses an option the way a pointer does: anywhere on its row. */
  choose(place: number): Promise<void> {
    return this.block.getByText(OPTIONS[place]!.label, { exact: true }).click();
  }

  submit(name: "Проголосовать" | "Отправляем…" | "Повторить"): Locator {
    return this.block.getByRole("button", { name });
  }
}

/**
 * The states of the block that differ on the screen, each reached the way a viewer
 * reaches it. `shows` is what tells the state from the others.
 */
export const LIVE_ROOM_POLL_STATES: Record<
  string,
  {
    entry: LiveRoomPoll;
    arrange?: (room: LiveRoom) => Promise<void> | void;
    shows: (string | RegExp)[];
  }
> = {
  "open, not answered": {
    entry: { state: "open", secondsLeft: 3000 },
    shows: ["Идёт опрос", /Осталось \d+:\d\d/, "Выберите один ответ"],
  },
  "open, several answers chosen": {
    entry: { state: "open", kind: "multiple" },
    arrange: async (room) => {
      await room.choose(0);
      await room.choose(2);
    },
    shows: ["Можно выбрать несколько ответов"],
  },
  sending: {
    entry: { state: "open", secondsLeft: 3000 },
    arrange: vote,
    shows: ["Идёт опрос", "Отправляем…"],
  },
  "not confirmed": {
    entry: { state: "open", secondsLeft: 3000 },
    arrange: async (room) => {
      room.answersVotes("lost");
      await vote(room);
    },
    shows: ["Идёт опрос", "Голос не подтверждён", "Повторить"],
  },
  "accepted, with the results": {
    entry: { state: "open", secondsLeft: 3000 },
    arrange: async (room) => {
      room.answersVotes("accepts");
      await vote(room);
    },
    shows: ["Идёт опрос", "Голос принят", "Ваш ответ", "87 человек"],
  },
  "another choice refused": {
    entry: { state: "open" },
    arrange: async (room) => {
      room.answersVotes("had voted");
      await vote(room);
    },
    shows: ["Засчитан первый ответ", "Ваш ответ"],
  },
  "opened again, the own vote not known": {
    entry: { state: "closed" },
    arrange: (room) => {
      room.servesNothing();
      room.tells({ state: "open", secondsLeft: 3000 }, true);
    },
    shows: ["Идёт опрос", "Проверяем, голосовали ли вы в нём"],
  },
  "closed, the vote counted": {
    entry: { state: "closed", kind: "multiple", own: [0, 1] },
    shows: ["Опрос закрыт", "Голос принят", "Проценты считаются от числа"],
  },
  "closed, not voted": {
    entry: { state: "closed" },
    shows: ["Опрос закрыт", "Вы не голосовали", "87 человек"],
  },
  "closed, nobody answered": {
    entry: { state: "closed", nobody: true },
    shows: ["Опрос закрыт", "Ответов нет"],
  },
  "closed before the vote": {
    entry: { state: "open" },
    arrange: async (room) => {
      room.serves({ state: "closed" });
      room.answersVotes("too late");
      await vote(room);
    },
    shows: ["Опрос закрыт, голос не принят.", "41%"],
  },
  "closed, the own vote not known": {
    entry: { state: "open" },
    arrange: (room) => {
      room.servesNothing();
      room.tells({ state: "closed" });
    },
    shows: ["Опрос закрыт", "41%"],
  },
  "sending under the closed poll": {
    entry: { state: "open" },
    arrange: async (room) => {
      await vote(room);
      await expect(room.submit("Отправляем…")).toBeVisible();
      room.servesNothing();
      room.tells({ state: "closed" });
    },
    shows: ["Опрос закрыт", "Отправляем…"],
  },
  "not confirmed under the closed poll": {
    entry: { state: "open" },
    arrange: async (room) => {
      room.answersVotes("lost");
      await vote(room);
      await expect(room.submit("Повторить")).toBeVisible();
      room.servesNothing();
      room.tells({ state: "closed" });
    },
    shows: ["Опрос закрыт", "Голос не подтверждён", "Повторить"],
  },
};

/**
 * The line beside the end card (052 EARS-7), by what the repeat of the room meets.
 */
export const LIVE_ROOM_LATE_VOTES: Record<
  string,
  { reply: "accepts" | "lost" | "too late" | null; shows: string[] }
> = {
  "not confirmed": { reply: "lost", shows: [UNCONFIRMED, "Повторить"] },
  "the repeat on its way": { reply: null, shows: [UNCONFIRMED, "Отправляем…"] },
  accepted: { reply: "accepts", shows: ["Голос принят"] },
  "not accepted": {
    reply: "too late",
    shows: ["Эфир завершён, голос не принят."],
  },
};

/** The broadcast ends with a vote that nobody has answered. */
export async function endWithLostVote(
  room: LiveRoom,
  reply: "accepts" | "lost" | "too late" | null,
): Promise<void> {
  await room.tab("Опрос").click();
  room.answersVotes("lost");
  await vote(room);
  await expect(room.submit("Повторить")).toBeVisible();
  if (reply) room.answersVotes(reply);
  else room.keepsVotesWaiting();
  await room.ends();
  await expect(room.late).toBeVisible();
  await expect(room.block).toHaveCount(0);
  await expect.poll(() => room.votes.length, "the room's own repeat").toBe(2);
}

async function vote(room: LiveRoom): Promise<void> {
  await room.choose(1);
  await room.submit("Проголосовать").click();
}

/** The four renders of a state: nothing scrolls sideways, nothing covers the player, axe is clean. */
export async function expectPollStateInEveryRender(
  room: LiveRoom,
  shows: readonly (string | RegExp)[],
  shot?: (render: string) => string,
  /** Where the words stand; the poll's block is behind its tab. */
  place: Locator = room.block,
): Promise<void> {
  const { page } = room;
  await expectEveryRender(page, {
    reach: async () => {
      if (place === room.block && !(await place.isVisible()))
        await room.tab("Опрос").click();
      for (const text of shows) await expect(place).toContainText(text);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    },
    player: "room-player-rutube",
    shot,
  });
}

/** The room as it stands fits and passes axe at 1280 and 390 in both themes. */
export async function expectEveryRender(
  page: Page,
  {
    reach,
    player,
    shot,
  }: {
    /** What must be on the screen at every width. */
    reach: () => Promise<void>;
    /** The test id of the provider's frame: its inside is not ours. */
    player: string;
    shot?: ((render: string) => string) | undefined;
  },
): Promise<void> {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await reach();
    for (const theme of ["light", "dark"]) {
      const render = `${width}, ${theme}`;
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle("dark", dark),
        theme === "dark",
      );
      // A colour in transition reads as a contrast that nobody ever sees.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a instanceof CSSTransition)
            .map((a) => a.finished.catch(() => undefined)),
        ),
      );
      const { violations } = await new AxeBuilder({ page })
        .options({ rules: MAIN_LANDMARK_RULES })
        .withTags(WCAG_TAGS)
        .exclude(`[data-testid="${player}"]`)
        .analyze();
      expect(
        violations.map(({ id, nodes }) => ({
          id,
          nodes: nodes.flatMap(({ target }) => target),
        })),
        `axe: ${render}`,
      ).toEqual([]);
      if (shot) await page.screenshot({ path: shot(render) });
    }
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      `side scroll: ${width}`,
    ).toBeLessThanOrEqual(0);
  }
}

/** The poll opens, takes a vote and closes while the viewer is in the chat. */
export async function expectPollLeavesTheChatAlone(room: LiveRoom) {
  const { page, composer, announcer } = room;
  const chatHasIt = async () => {
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(/^Коллеги, вопрос/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await expect(announcer).toHaveText("");
  await composer.click();
  await page.keyboard.type("Коллеги, вопрос");
  room.tells({ state: "open", secondsLeft: 3000 });
  await expect(announcer).toHaveText(`Открыт опрос: ${LIVE_ROOM_QUESTION}`);
  await expect(page.getByTestId("room-poll-notice")).toBeVisible();
  await expect(page.getByTestId("room-poll-dot")).toBeVisible();
  await expect(room.tab("Опрос")).toHaveAccessibleName(/идёт сейчас$/);
  await chatHasIt();
  await page.keyboard.type(" к лектору");
  room.tells({ state: "closed" });
  await expect(announcer).toHaveText("Опрос закрыт");
  await expect(page.getByTestId("room-poll-notice")).toHaveCount(0);
  await expect(page.getByTestId("room-poll-dot")).toHaveCount(0);
  await expect(composer).toHaveValue("Коллеги, вопрос к лектору");
  await chatHasIt();
}

/** The poll closes after the room has read it and before the live channel is up. */
export async function expectClosingBeforeTheChannel(
  page: Page,
  path: string,
): Promise<void> {
  const room = await LiveRoom.enterBeforeTheChannel(page, path, {
    state: "open",
  });
  await room.tab("Опрос").click();
  await expect(room.block).toContainText("Идёт опрос");
  room.serves({ state: "closed" });
  await room.channelComesUp();
  await expect(room.block).toContainText("Опрос закрыт");
  await expect(room.block).toContainText("41%");
}

/** Presses Tab until `target` has the focus. */
async function tabTo(room: LiveRoom, target: Locator): Promise<void> {
  for (let stop = 0; stop < 40; stop += 1) {
    if (await target.evaluate((node) => node === document.activeElement))
      return;
    await room.page.keyboard.press("Tab");
  }
  throw new Error("the keyboard does not reach the control");
}

/**
 * From the call to the poll to an accepted vote without a pointer, over a vote that
 * gets no answer: the focus stays on the button until the button leaves.
 */
export async function expectVoteByKeyboard(room: LiveRoom): Promise<void> {
  const { page, block, announcer } = room;
  await tabTo(room, page.getByRole("button", { name: "Ответить" }));
  await page.keyboard.press("Enter");
  await expect(block).toBeVisible();
  // The button that was pressed is gone; the focus goes on from the tab.
  await expect(room.tab("Опрос")).toBeFocused();
  await expect(room.submit("Проголосовать")).toBeDisabled();
  await tabTo(room, room.option(0));
  await page.keyboard.press("ArrowDown");
  await expect(room.option(1)).toBeChecked();
  await tabTo(room, room.submit("Проголосовать"));
  await page.keyboard.press("Enter");
  await expect(room.submit("Отправляем…")).toBeFocused();
  // While the vote is sent the button looks and acts disabled.
  await expect(room.submit("Отправляем…")).toHaveCSS("opacity", "0.4");
  await page.keyboard.press("Enter");
  room.answersVotes("lost");
  await expect(room.submit("Повторить")).toBeFocused();
  await expect(announcer).toContainText("Голос не подтверждён");
  expect(room.votes).toHaveLength(1);
  room.answersVotes("accepts");
  await page.keyboard.press("Enter");
  await expect(block).toContainText("Голос принят");
  await expect(block).toContainText("Ваш ответ");
  await expect(announcer).toHaveText("Голос принят");
  await expect(
    block.getByRole("group", { name: LIVE_ROOM_QUESTION }),
  ).toBeFocused();
  expect(room.votes).toEqual([
    { optionIds: [optionId(1)] },
    { optionIds: [optionId(1)] },
  ]);
}

/**
 * EARS-7, EARS-9 — what changes by itself while the viewer types in the chat: the
 * results build up unspoken, the closing repeats a lost vote and says what came of
 * it, and the end of the broadcast does the same. The focus stays in the chat.
 */
export async function expectSelfSettlingLeavesTheChatAlone(
  room: LiveRoom,
): Promise<void> {
  const { page, block, composer, announcer } = room;
  await room.tab("Опрос").click();
  room.answersVotes("lost");
  await vote(room);
  await expect(announcer).toContainText("Голос не подтверждён");
  await room.tab("Чат").click();
  await composer.click();
  await page.keyboard.type("Коллеги, вопрос");
  room.serves({ state: "closed" });
  room.tells({ state: "closed" });
  await expect.poll(() => room.votes.length, "one repeat").toBe(2);
  // The repeat was lost too: the vote stays unconfirmed.
  await expect(announcer).toContainText("Голос не подтверждён");
  await expect(composer).toBeFocused();
  room.answersVotes("accepts");
  await room.ends();
  await expect(room.late).toHaveText("Голос принят");
  await expect(announcer).toHaveText("Голос принят");
  await expect(block).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The end takes the chat's field away; nothing else may take the focus.
  await expect(room.late).not.toBeFocused();
  expect(new Set(room.votes.map((sent) => JSON.stringify(sent))).size).toBe(1);
  expect(room.votes).toHaveLength(3);
}

/** EARS-9 — newer results take the place of the shown ones, older ones do not. */
export async function expectResultsBuildUp(room: LiveRoom): Promise<void> {
  const { block, announcer } = room;
  await room.tab("Опрос").click();
  await expect(block).toContainText("41%");
  room.tellsResults([20, 60, 10, 10], 2);
  await expect(block).toContainText("60%");
  await expect(block).toContainText("89 человек");
  room.tellsResults([25, 55, 10, 10], 1);
  // Told after the older results, so they have come when it has.
  room.tells({ state: "closed", own: [1] });
  await expect(block).toContainText("Опрос закрыт");
  await expect(block).toContainText("60%");
  await expect(announcer).toHaveText("Опрос закрыт");
}

/** The repeat beside the end card with the keyboard alone, over a second failure. */
export async function expectLateRepeatByKeyboard(
  room: LiveRoom,
): Promise<void> {
  const { page, late, announcer } = room;
  await endWithLostVote(room, "lost");
  const button = (name: string) => late.getByRole("button", { name });
  await expect(announcer).toContainText("Голос не подтверждён");
  await expect(late).not.toBeFocused();
  await tabTo(room, button("Повторить"));
  room.keepsVotesWaiting();
  await page.keyboard.press("Enter");
  await expect(button("Отправляем…")).toBeFocused();
  room.answersVotes("lost");
  await expect(button("Повторить")).toBeFocused();
  await expect(announcer).toContainText("Голос не подтверждён");
  room.answersVotes("accepts");
  await page.keyboard.press("Enter");
  await expect(late).toHaveText("Голос принят");
  await expect(announcer).toHaveText("Голос принят");
  // The button left with the focus on it.
  await expect(late).toBeFocused();
  expect(room.votes).toHaveLength(4);
}
