import { expect, type Locator, type Page } from "@playwright/test";

/**
 * 006 EARS-20…EARS-24 — the live room of either storefront on Kinescope, with a
 * fake player factory: the cloud and CI have no Kinescope. The spec says what the
 * player says, and the page's clock is the spec's, so the minutes of a broadcast
 * pass at once. The three reads the page makes on its server come from
 * `doubles/live-room.mjs`; playback under DRM is a check on the stage main slot.
 */

export const KINESCOPE_ROOMS = {
  open: "double-kinescope-room",
  shortToken: "double-kinescope-short-token",
  before: "double-kinescope-before",
} as const;

/** The longest interval between two players of a waiting room (006 design). */
const NEXT_PLAYER_MS = 40_000;
const SETTLE_MS = 8_000;
const RETRY_MS = 4_000;
/** `heartbeatIntervalSeconds` of the double. */
const HEARTBEAT_MS = 600_000;

const EVENT_ID = "00000000-0000-4000-8000-000000000520";
/** What a repeated read of the room brings: the same broadcast, a new token. */
const FRESH_GRANT = {
  eventId: EVENT_ID,
  heartbeatIntervalSeconds: 600,
  liveAt: null,
  presenceCount: 128,
  stream: {
    provider: "kinescope",
    embedRef: "double-kinescope-event",
    viewerToken: { value: "fresh-viewer-token", expiresInSec: 43_200 },
  },
  streamVersion: 0,
  chat: null,
};

/** The provider's CDN: one playlist address for each player of the page. */
const CDN = "https://cdn.kinescope.double";

interface FakeKinescope {
  /** One entry per `create`, in order. */
  tokens: (string | null)[];
  say: (type: string, data?: unknown) => void;
}
type FakeWindow = Window & { fakeKinescope: FakeKinescope };

export class KinescopeRoom {
  private ended = false;
  /** What a repeated read of the room meets. */
  private readStatus = 200;
  /** Players whose stream Kinescope has finished, by the order of creation. */
  private readonly finished = new Set<number>();
  readonly plate: Locator;
  readonly picture: Locator;
  readonly failure: Locator;
  readonly restart: Locator;

  private constructor(readonly page: Page) {
    this.plate = page.getByTestId("room-player-waiting");
    this.picture = page.getByTestId("fake-kinescope-picture");
    this.failure = page.getByTestId("room-player-failure");
    this.restart = page.getByTestId("room-player-restart");
  }

  /** Enters the room under a storefront's event route (`/events`, `/webinars`). */
  static async enter(
    page: Page,
    events: string,
    room: keyof typeof KINESCOPE_ROOMS,
  ): Promise<KinescopeRoom> {
    const it = new KinescopeRoom(page);
    await page.clock.install();
    await it.stub();
    const answer = await page.goto(`${events}/${KINESCOPE_ROOMS[room]}/room`, {
      waitUntil: "domcontentloaded",
    });
    expect(answer?.status(), "the room opens").toBe(200);
    await it.playerCreated(1);
    return it;
  }

  private async stub(): Promise<void> {
    const { page } = this;
    await page.addInitScript(() => {
      const w = window as unknown as FakeWindow & { Kinescope: unknown };
      const fake: FakeKinescope = { tokens: [], say: () => undefined };
      w.fakeKinescope = fake;
      w.Kinescope = {
        IframePlayer: {
          create: async (
            id: string,
            options: {
              playlist: { drm?: { auth: { token: string } } }[];
            },
          ) => {
            const handlers = new Map<string, (event: object) => void>();
            const picture = document.createElement("div");
            picture.dataset.testid = "fake-kinescope-picture";
            picture.style.cssText =
              "width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#123;color:#fff";
            const play = document.createElement("button");
            play.textContent = "Кадр тестового эфира";
            picture.append(play);
            document.getElementById(id)?.replaceChildren(picture);
            fake.tokens.push(options.playlist[0]?.drm?.auth.token ?? null);
            fake.say = (type, data) => handlers.get(type)?.({ type, data });
            const names = [
              "Ready",
              "Loaded",
              "Playing",
              "Pause",
              "TimeUpdate",
              "DurationChange",
              "Ended",
              "Error",
            ];
            return {
              Events: Object.fromEntries(names.map((name) => [name, name])),
              on: (type: string, handler: (event: object) => void) =>
                handlers.set(type, handler),
              seekTo: async () => undefined,
              pause: async () => undefined,
              destroy: async () => picture.remove(),
            };
          },
        },
      };
    });
    await page.route(`${CDN}/**`, (route) => {
      const [, player, file] = new URL(route.request().url()).pathname.split(
        "/",
      );
      return route.fulfill({
        contentType: "application/vnd.apple.mpegurl",
        headers: { "access-control-allow-origin": "*" },
        body:
          file === "master.m3u8"
            ? "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nmedia.m3u8\n"
            : `#EXTM3U\n#EXTINF:4,\n1.ts\n${this.finished.has(Number(player)) ? "#EXT-X-ENDLIST\n" : ""}`,
      });
    });
    const refused = {
      json: { message: "the room is not open", state: "ended" },
    };
    await page.route("**/v1/events/*/heartbeat", (route) =>
      this.ended
        ? route.fulfill({ status: 409, ...refused })
        : route.fulfill({
            json: {
              eventId: EVENT_ID,
              beatAt: "2026-12-30T16:00:00.000Z",
              presenceCount: 128,
              pollVersion: 0,
              streamVersion: 0,
            },
          }),
    );
    await page.route("**/v1/events/*/poll", (route) =>
      route.fulfill({
        json: {
          version: 0,
          serverNow: "2026-12-30T16:00:00.000Z",
          poll: null,
          ownVote: null,
          results: null,
        },
      }),
    );
    await page.route("**/v1/events/*/room", (route) =>
      this.ended
        ? route.fulfill({ status: 409, ...refused })
        : route.fulfill({
            status: this.readStatus,
            json: this.readStatus === 200 ? FRESH_GRANT : {},
          }),
    );
  }

  /** The gate answers the next reads of the room with this refusal. */
  refusesReads(status: number): void {
    this.readStatus = status;
  }

  /** The event is over; the room learns it from its next question. */
  closes(): void {
    this.ended = true;
  }

  tokens(): Promise<(string | null)[]> {
    return this.page.evaluate(
      () => (window as unknown as FakeWindow).fakeKinescope.tokens,
    );
  }

  playerCreated(count: number): Promise<void> {
    return expect
      .poll(async () => (await this.tokens()).length, "players created")
      .toBe(count);
  }

  async says(type: string, data?: unknown): Promise<void> {
    await this.page.evaluate(
      ([name, body]) =>
        (window as unknown as FakeWindow).fakeKinescope.say(
          name as string,
          body,
        ),
      [type, data] as const,
    );
  }

  /** The signal of the studio reaches the player. */
  async picturesUp(): Promise<void> {
    const player = (await this.tokens()).length;
    await this.says("Loaded", {
      liveState: { live: true },
      masterSource: `${CDN}/${player}/master.m3u8`,
    });
    await this.says("Playing");
    await expect(this.plate).toHaveCount(0);
    await expect(this.picture).toBeVisible();
  }

  /**
   * The signal is lost for longer than the reconnect window: Kinescope finishes
   * the stream, and its player only pauses (measured 2026-12-30, #4987).
   */
  async streamFinishes(): Promise<void> {
    this.finished.add((await this.tokens()).length);
    for (const type of ["Seeking", "Waiting", "Seeked", "Playing"])
      await this.says(type);
    await this.says("Pause", { suspended: false, ended: false });
  }

  passes(ms: number): Promise<void> {
    return this.page.clock.fastForward(ms);
  }

  async waits(): Promise<void> {
    await this.passes(SETTLE_MS);
    await expect(this.plate).toBeVisible();
    await expectNoFailure(this);
  }
}

async function expectNoFailure(room: KinescopeRoom): Promise<void> {
  await expect(room.failure).toHaveCount(0);
  await expect(room.restart).toHaveCount(0);
}

/** Before the start, the start itself, and the picture that appears by itself. */
export async function expectWaitsForTheStart(room: KinescopeRoom) {
  const { page, plate } = room;
  await room.waits();
  await expect(plate).toContainText("Эфир ещё не начался");
  await expect(plate).toContainText(
    /Начало в \d\d:\d\d МСК\. Видео появится само, обновлять страницу не нужно\./,
  );
  await expect(page.getByTestId("room-pill")).toContainText(/Начало в/);
  await room.passes(24 * 3_600_000);
  await expect(plate).toContainText("Ждём сигнал из студии");
  await expect(page.getByTestId("room-pill")).toContainText("В эфире");
  // A day outlives the token of 12 hours: the room took a new one by itself.
  await room.playerCreated(2);
  expect(await room.tokens()).toEqual([
    "double-viewer-token",
    "fresh-viewer-token",
  ]);
  await expectPictureAppears(room);
}

/** The next player finds the signal; the document is the one the viewer entered. */
async function expectPictureAppears(room: KinescopeRoom) {
  const { page, plate } = room;
  await page.evaluate(() => (document.body.dataset.entered = "once"));
  const before = (await room.tokens()).length;
  await room.passes(NEXT_PLAYER_MS);
  await room.playerCreated(before + 1);
  await expect(plate).toBeVisible();
  await room.picturesUp();
  expect(await page.evaluate(() => document.body.dataset.entered)).toBe("once");
  await expect(page.locator('a[href*="kinescope.io"]')).toHaveCount(0);
}

/** The signal lost for longer than the reconnect window, and back. */
export async function expectSurvivesALostSignal(room: KinescopeRoom) {
  await room.picturesUp();
  // The viewer's own pause stays theirs, also when the room looks again.
  await room.says("Pause", { suspended: false, ended: false });
  await room.passes(NEXT_PLAYER_MS);
  await expect(room.plate).toHaveCount(0);
  await expect(room.picture).toBeVisible();
  await room.says("Playing");
  await room.streamFinishes();
  await expect(room.plate).toContainText("Ждём сигнал из студии");
  await expectNoFailure(room);
  // The player under the plate takes no focus.
  const button = room.picture.getByRole("button");
  expect(
    await button.evaluate((el: HTMLElement) => {
      el.focus();
      return el === document.activeElement;
    }),
  ).toBe(false);
  await expectPictureAppears(room);
}

/** A broken player: two automatic retries, then only the viewer's own. */
export async function expectBoundedRetry(room: KinescopeRoom) {
  await room.picturesUp();
  for (let retry = 1; retry <= 2; retry += 1) {
    await room.says("Error", { error: "ERR-DRM-LICENSE" });
    await expect(room.failure).toContainText("Переподключаемся");
    await expect(room.restart).toHaveCount(0);
    await room.passes(RETRY_MS);
    await room.playerCreated(retry + 1);
    await expect(room.failure).toHaveCount(0);
  }
  await room.says("Error", { error: "ERR-DRM-LICENSE" });
  await expect(room.restart).toBeVisible();
  await room.passes(RETRY_MS);
  expect(await room.tokens()).toHaveLength(3);
  await room.restart.click();
  await room.playerCreated(4);
  await room.picturesUp();
}

/** The close reaches a waiting room and one whose picture has just ended. */
export async function expectEndCardAfterWaiting(room: KinescopeRoom) {
  const { page, plate } = room;
  await room.waits();
  room.closes();
  await room.passes(HEARTBEAT_MS);
  await expect(page.getByTestId("room-player-ended")).toBeVisible();
  await expect(plate).toHaveCount(0);
  await expect(room.picture).toHaveCount(0);
}

export async function expectEndCardAfterThePicture(room: KinescopeRoom) {
  const { page } = room;
  await room.picturesUp();
  await page.evaluate(() => {
    const seen = window as unknown as { plateSeen: boolean };
    seen.plateSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="room-player-waiting"]'))
        seen.plateSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  room.closes();
  await room.streamFinishes();
  await expect(page.getByTestId("room-player-ended")).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { plateSeen: boolean }).plateSeen,
    ),
    "the waiting state in a closed room",
  ).toBe(false);
}

/** A viewer whose session is over is sent through the server's own gate (EARS-6). */
export async function expectRefusedReadEntersAgain(room: KinescopeRoom) {
  const { page } = room;
  await room.waits();
  room.refusesReads(401);
  const again = page.waitForEvent("framenavigated");
  await room.passes(NEXT_PLAYER_MS);
  expect(new URL((await again).url()).pathname).toBe(
    new URL(page.url()).pathname,
  );
}
