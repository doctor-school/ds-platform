import {
  createDraftEvent,
  openEventLive,
  publishEvent,
  runLifecycleAction,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";
import {
  FAKE_SERVER,
  FAKE_STREAM_KEY,
  kinescopeDouble,
} from "./support/kinescope-double";

/**
 * 007 EARS-29…EARS-34 (#5234, #5236) — the stream card: the Kinescope broadcast, the
 * server and the key, and the confirmation of a change on a `live` event. The api
 * runs over the double of Kinescope (`support/kinescope-double.ts`); the record
 * itself is `apps/api/test/admin/kinescope-broadcast.e2e-spec.ts`, and what the rooms
 * show is `stage-stream-change.spec.ts`. `E2E_SHOT_DIR` opts into the captures.
 */
const FIRST = "dQw4w9WgXcQ";
const SECOND = "9bZkp7q19f0";
const WARNING =
  "Все, кто сейчас в комнате, увидят новый плеер. Картинка прервётся на несколько секунд.";

/** The stream saves the page sends from now on. */
function savesOf(page: Page): string[] {
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/stream"))
      saves.push(
        (request.postDataJSON() as { embedRef?: string }).embedRef ??
          "kinescope",
      );
  });
  return saves;
}

async function press(page: Page, ref: string): Promise<void> {
  await page.getByTestId("provider").selectOption("youtube");
  await page.getByTestId("embed-ref").fill(ref);
  await page.getByTestId("save-stream").click();
}

const CDNVIDEO =
  "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=a&plid=b";
const SHOT = { desktopWidth: 1280 };

async function pressCdnvideo(page: Page): Promise<void> {
  await page.getByTestId("provider").selectOption("cdnvideo");
  await page.getByTestId("embed-ref").fill(CDNVIDEO);
  await page.getByTestId("save-stream").click();
}

/** A new event with CDNvideo as its stream, in `state`. */
async function eventOnCdnvideo(
  page: Page,
  state: "draft" | "published" | "live",
): Promise<string> {
  const id = await createDraftEvent(page, `Эфир на Kinescope ${Date.now()}`);
  await pressCdnvideo(page);
  await expect(page.getByTestId("stream-ok")).toBeVisible();
  if (state !== "draft") await publishEvent(page);
  if (state === "live") await openEventLive(page);
  return id;
}

/** The block of the card, in the state the record has. */
const block = (page: Page, state: string) =>
  page.locator(`[data-testid="kinescope-block"][data-state="${state}"]`);

async function choose(page: Page): Promise<void> {
  await page.getByTestId("provider").selectOption("kinescope");
  await expect(page.getByTestId("embed-ref")).toHaveCount(0);
}

/**
 * «Проверить сейчас». Until then the double answers no lookup: the sweep of the api
 * must not find the event before the press.
 */
async function checkNow(page: Page): Promise<void> {
  await expect(page.getByTestId("kinescope-check")).toBeVisible();
  await kinescopeDouble.plan({ lookupSilent: false });
  await page.getByTestId("kinescope-check").click();
}

/** Makes the page read the event again under its open forms: an outdated title. */
async function readAgain(page: Page): Promise<void> {
  await page.locator("#title").fill(`Устаревшая правка ${Date.now()}`);
  await page.getByTestId("submit-event").click();
  await page.getByTestId("edit-reload").click();
  await expect(page.getByTestId("edit-error")).toHaveCount(0);
}

const OTHER_LINK = CDNVIDEO.replace("plid=b", "plid=c");

/** An unsaved link of this page must not replace the Kinescope another one chose. */
async function expectSaveRefused(page: Page, id: string): Promise<void> {
  await page.getByTestId("save-stream").click();
  await expect(page.getByTestId("stream-error")).toContainText(
    "Ничего не сохранено",
  );
  expect((await storedStream(page, id))?.provider).toBe("kinescope");
}

async function storedStream(
  page: Page,
  id: string,
): Promise<{ provider: string; embedRef: string } | null> {
  return page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
    });
    return ((await res.json()) as { streamConfig: never }).streamConfig;
  }, id);
}

async function storedRef(page: Page, id: string): Promise<string | undefined> {
  return page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
    });
    const event = (await res.json()) as {
      streamConfig: { embedRef: string } | null;
    };
    return event.streamConfig?.embedRef;
  }, id);
}

test.describe("007 EARS-32 — a stream change on a live event", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("007 EARS-32: a draft and a published event ask nothing; a live one asks in place, a cancel sends nothing and a double click sends one command", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Смена стрима ${Date.now()}`);
    const saves = savesOf(page);
    const confirm = page.getByTestId("stream-confirm");
    await press(page, FIRST);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await publishEvent(page);
    await press(page, SECOND);
    await expect.poll(() => saves).toEqual([FIRST, SECOND]);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await expect(confirm).toHaveCount(0);

    await openEventLive(page);
    // A reference the form refuses asks for no confirmation.
    await press(page, "не ссылка");
    await expect(confirm).toHaveCount(0);

    await press(page, FIRST);
    await expect(confirm).toContainText(WARNING);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("save-stream")).toHaveCount(0);
    await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
    await expect(page.getByTestId("embed-ref")).toBeDisabled();
    await evidenceShot(page, "stream-confirm", { desktopWidth: 1280 });

    for (const cancel of [
      () => page.getByTestId("stream-confirm-cancel").click(),
      () => page.keyboard.press("Escape"),
    ]) {
      await cancel();
      await expect(confirm).toHaveCount(0);
      await expect(page.getByTestId("save-stream")).toBeFocused();
      await expect(page.getByTestId("embed-ref")).toHaveValue(FIRST);
      await page.getByTestId("save-stream").click();
      await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
    }
    await page.getByTestId("stream-confirm-cancel").click();

    // The second click of a double-click lands on the confirm and does not confirm.
    await page.getByTestId("save-stream").dblclick();
    await expect(confirm).toBeVisible();
    expect(saves).toEqual([FIRST, SECOND]);
    expect(await storedRef(page, id)).toBe(SECOND);

    // Nor does an Enter held down on the field or on the button: its repeats land
    // on the confirm button, which has taken the focus.
    for (const from of ["embed-ref", "save-stream"]) {
      await page.getByTestId("stream-confirm-cancel").click();
      await page.getByTestId(from).focus();
      await page.keyboard.down("Enter");
      await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(confirm).toBeVisible();
      expect(await storedRef(page, id)).toBe(SECOND);
      expect(saves).toEqual([FIRST, SECOND]);
    }

    await page
      .getByTestId("stream-confirm-submit")
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(saves).toEqual([FIRST, SECOND, FIRST]);
    expect(await storedRef(page, id)).toBe(FIRST);

    // A press of Enter of its own confirms.
    await page.getByTestId("embed-ref").fill(SECOND);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
    expect(saves).toHaveLength(3);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    expect(saves).toEqual([FIRST, SECOND, FIRST, SECOND]);
    await expect(page.getByTestId("state-live")).toBeVisible();
  });

  test("007 EARS-32: a form opened before the room does not change it, and after the end the card is read-only", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Форма до эфира ${Date.now()}`);
    await press(page, FIRST);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await publishEvent(page);
    const early = await page.context().newPage();
    await early.goto(`/events/${id}`);
    await expect(early.getByTestId("state-published")).toBeVisible();
    await openEventLive(page);

    // This tab still shows a published event, so it asks nothing and is refused.
    await press(early, SECOND);
    const refusal = early.getByTestId("stream-error");
    await expect(refusal).toContainText("Ничего не сохранено");
    await expect(early.getByTestId("stream-confirm")).toHaveCount(0);
    expect(await storedRef(page, id)).toBe(FIRST);

    await evidenceShot(early, "stream-change-refused", { desktopWidth: 1280 });
    await early.getByTestId("stream-reload").click();
    await expect(early.getByTestId("state-live")).toBeVisible();
    await expect(early.getByTestId("embed-ref")).toHaveValue(FIRST);
    await press(early, SECOND);
    await expect(early.getByTestId("stream-confirm")).toBeVisible();

    // Another save lands while this tab asks: the confirm is refused as outdated.
    await press(page, FIRST);
    await page.getByTestId("stream-confirm-submit").click();
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await early.getByTestId("stream-confirm-submit").click();
    await expect(refusal).toContainText("Ничего не сохранено");
    await expect(early.getByTestId("stream-confirm")).toHaveCount(0);
    await expect(early.getByTestId("embed-ref")).toHaveValue(SECOND);
    expect(await storedRef(page, id)).toBe(FIRST);

    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("stream-form")).toHaveCount(0);
    await expect(page.getByTestId("stream-read-only")).toContainText(
      "Эфир завершён",
    );
    await evidenceShot(page, "stream-change-locked", { desktopWidth: 1280 });
  });
});

test.describe("007 EARS-29…EARS-34 — the Kinescope broadcast in the stream card", () => {
  test.beforeEach(async ({ page }) => {
    await kinescopeDouble.reset();
    await signInAsAdmin(page);
  });
  test.afterAll(() => kinescopeDouble.reset());

  test("007 EARS-29: a broadcast is created on a draft and on a published event, and the stream becomes Kinescope with no reference typed", async ({
    page,
  }) => {
    for (const state of ["draft", "published"] as const) {
      const id = await eventOnCdnvideo(page, state);
      await choose(page);
      await expect(block(page, "none")).toContainText(
        "Трансляция ещё не создана",
      );
      await expect(page.getByTestId("kinescope-becomes-stream")).toContainText(
        "с CDNVideo на Kinescope",
      );
      // Nothing can be saved before there is a broadcast.
      await expect(page.getByTestId("save-stream")).toHaveCount(0);
      if (state === "published")
        await evidenceShot(page, "kinescope-none", SHOT);

      // The answer is held, so that the state between is seen.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/kinescope-broadcast", async (route) => {
        if (route.request().method() === "POST") await held;
        await route.continue();
      });
      await page.getByTestId("kinescope-create").click();
      await expect(block(page, "creating")).toContainText(
        "Создаём трансляцию…",
      );
      await expect(page.getByTestId("kinescope-create")).toBeDisabled();
      if (state === "published")
        await evidenceShot(page, "kinescope-creating", SHOT);
      release();
      await expect(block(page, "ready")).toContainText("Трансляция готова");
      await page.unroute("**/kinescope-broadcast");

      const stored = await storedStream(page, id);
      expect(stored?.provider).toBe("kinescope");
      const { events } = await kinescopeDouble.state();
      expect(events.map((e) => e.id)).toContain(stored?.embedRef);
      await expect(page.getByTestId("provider")).toHaveValue("kinescope");
      await expect(page.getByTestId("save-stream")).toHaveCount(0);

      // The form took the event as it is: the next save is not outdated.
      await pressCdnvideo(page);
      await expect(page.getByTestId("stream-ok")).toBeVisible();
      expect((await storedStream(page, id))?.provider).toBe("cdnvideo");
    }
  });

  test("007 EARS-30: a refusal says why and is repeated under the same id", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["refuse"] });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "failed")).toContainText(
      "Kinescope отказался создать трансляцию",
    );
    await expect(page.getByTestId("kinescope-becomes-stream")).toBeVisible();
    expect((await storedStream(page, id))?.provider).toBe("cdnvideo");
    await evidenceShot(page, "kinescope-failed", SHOT);

    // Opened again, the card still tells it.
    await page.reload();
    await choose(page);
    await expect(block(page, "failed")).toBeVisible();
    await expect(page.getByTestId("kinescope-create")).toHaveText("Повторить");
    // An Enter held down repeats once.
    const before = (await kinescopeDouble.state()).creates;
    await kinescopeDouble.plan({ creates: ["refuse"] });
    await page.getByTestId("kinescope-create").focus();
    await page.keyboard.down("Enter");
    await expect
      .poll(async () => (await kinescopeDouble.state()).creates)
      .toBe(before + 1);
    await expect(block(page, "failed")).toBeVisible();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect((await kinescopeDouble.state()).creates).toBe(before + 1);

    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "ready")).toBeVisible();
    expect((await storedStream(page, id))?.provider).toBe("kinescope");
  });

  for (const [found, outcome] of [
    ["none", "lost"],
    ["one", "created"],
    ["two", "twice"],
  ] as const)
    test(`007 EARS-30: an unanswered creation is checked at the press, with ${found} found`, async ({
      page,
    }) => {
      const id = await eventOnCdnvideo(page, "published");
      await choose(page);
      const before = await kinescopeDouble.state();
      await kinescopeDouble.plan({ creates: [outcome], lookupSilent: true });
      await page.getByTestId("kinescope-create").click();
      await expect(block(page, "unknown")).toContainText(
        "Kinescope не ответил. Проверяем, создана ли трансляция",
      );
      if (found === "one") await evidenceShot(page, "kinescope-unknown", SHOT);
      await checkNow(page);
      await expect(block(page, "ready")).toBeVisible();

      const after = await kinescopeDouble.state();
      const own = after.events.filter(
        (e) => !before.events.some((was) => was.id === e.id),
      );
      expect(own).toHaveLength(1);
      expect(after.creates - before.creates).toBe(found === "none" ? 2 : 1);
      expect((await storedStream(page, id))?.embedRef).toBe(own[0]!.id);
    });

  test("007 EARS-29, EARS-32: another provider saved meanwhile stays, and «Показывать в комнате» switches with no question before the broadcast", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["created"], lookupSilent: true });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "unknown")).toBeVisible();
    await pressCdnvideo(page);
    await expect(page.getByTestId("stream-ok")).toBeVisible();

    await choose(page);
    await checkNow(page);
    await expect(block(page, "ready-other")).toContainText("Трансляция готова");
    expect((await storedStream(page, id))?.provider).toBe("cdnvideo");
    await expect(page.getByTestId("save-stream")).toHaveText(
      "Показывать в комнате",
    );
    await evidenceShot(page, "kinescope-ready-other", SHOT);

    await page.getByTestId("save-stream").click();
    await expect(page.getByTestId("stream-confirm")).toHaveCount(0);
    await expect(block(page, "ready")).toBeVisible();
    expect((await storedStream(page, id))?.provider).toBe("kinescope");
    await evidenceShot(page, "kinescope-ready", SHOT);
  });

  for (const by of ["create", "check", "sweep"] as const)
    test(`007 EARS-25: an unsaved title survives the broadcast this tab made ready by ${by} and is saved`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      const id = await eventOnCdnvideo(page, "published");
      const title = `Правка до трансляции ${Date.now()}`;
      await page.locator("#title").fill(title);
      await choose(page);
      if (by !== "create")
        await kinescopeDouble.plan({
          creates: ["created"],
          lookupSilent: by === "check",
        });
      await page.getByTestId("kinescope-create").click();
      if (by === "check") await checkNow(page);
      // The api of this run sweeps every minute (`KINESCOPE_RECONCILE_EVERY_MIN`).
      await expect(block(page, "ready")).toBeVisible({ timeout: 90_000 });
      await expect(page.locator("#title")).toHaveValue(title);

      await page.getByTestId("submit-event").click();
      await expect(page.getByTestId("edit-ok")).toBeVisible();
      const stored = await page.evaluate(
        async (eventId) =>
          (
            (await (
              await fetch(`/v1/admin/events/${eventId}`, {
                credentials: "include",
              })
            ).json()) as { title: string }
          ).title,
        id,
      );
      expect(stored).toBe(title);
      expect((await storedStream(page, id))?.provider).toBe("kinescope");
    });

  test("007 EARS-25: another administrator's write beside the broadcast still refuses the save", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await page.locator("#title").fill("Правка, которую нельзя сохранить");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["created"], lookupSilent: true });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "unknown")).toBeVisible();
    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await other.locator("#title").fill("Правка другого окна");
    await other.getByTestId("submit-event").click();
    await expect(other.getByTestId("edit-ok")).toBeVisible();

    await checkNow(page);
    await expect(block(page, "ready")).toBeVisible();
    await page.getByTestId("submit-event").click();
    await expect(page.getByText("Ничего не сохранено")).toBeVisible();
    await expect(page.locator("#title")).toHaveValue(
      "Правка, которую нельзя сохранить",
    );
  });

  test("007 EARS-25: after a refused create, another operator's broadcast is not this tab's own write", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await page.route("**/kinescope-broadcast", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            json: { code: "KINESCOPE_NOT_CONFIGURED", message: "x" },
          })
        : route.continue(),
    );
    await choose(page);
    await page.getByTestId("kinescope-create").click();
    await expect(page.getByTestId("stream-error")).toBeVisible();
    await page.unroute("**/kinescope-broadcast");
    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(FIRST);

    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await choose(other);
    await other.getByTestId("kinescope-create").click();
    await expect(block(other, "ready")).toBeVisible();

    await readAgain(page);
    await expectSaveRefused(page, id);
  });

  test("007 EARS-25: after a broadcast that left the stream alone, another operator's switch is not this tab's own write", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["created"], lookupSilent: true });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "unknown")).toBeVisible();

    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await other.getByTestId("embed-ref").fill(OTHER_LINK);
    await other.getByTestId("save-stream").click();
    await expect(other.getByTestId("stream-ok")).toBeVisible();
    // The form shows exactly the event as it is now, so its version is the newest.
    await page.getByTestId("provider").selectOption("cdnvideo");
    await readAgain(page);
    await expect(page.getByTestId("embed-ref")).toHaveValue(OTHER_LINK);

    await choose(page);
    await checkNow(page);
    await expect(block(page, "ready-other")).toBeVisible();
    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(FIRST);

    await other.reload();
    await choose(other);
    await expect(block(other, "ready-other")).toBeVisible();
    await other.getByTestId("save-stream").click();
    await expect(block(other, "ready")).toBeVisible();

    await readAgain(page);
    await expectSaveRefused(page, id);
  });

  test("007 EARS-25: a link typed for the provider of the event survives another operator's switch to Kinescope, and its save is refused", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await page.getByTestId("embed-ref").fill(OTHER_LINK);
    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await choose(other);
    await other.getByTestId("kinescope-create").click();
    await expect(block(other, "ready")).toBeVisible();

    await readAgain(page);
    await expect(page.getByTestId("provider")).toHaveValue("kinescope");
    await page.getByTestId("provider").selectOption("cdnvideo");
    await expect(page.getByTestId("embed-ref")).toHaveValue(OTHER_LINK);
    await expectSaveRefused(page, id);
  });

  test("007 EARS-25: after this tab's own save of the stream, another operator's switch is not this tab's own write", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["created"], lookupSilent: true });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "unknown")).toBeVisible();
    // The record moves on between two reads of this card.
    await page.route("**/kinescope-broadcast", (route) => route.abort());
    await pressCdnvideo(page);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(FIRST);

    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await choose(other);
    await checkNow(other);
    await expect(block(other, "ready-other")).toBeVisible();
    await other.getByTestId("save-stream").click();
    await expect(block(other, "ready")).toBeVisible();

    await readAgain(page);
    await expectSaveRefused(page, id);
  });

  test("007 EARS-25: after a refused save of the stream, the broadcast this tab asked for is still its own write", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await kinescopeDouble.plan({ creates: ["created"], lookupSilent: true });
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "unknown")).toBeVisible();
    const title = `Правка до трансляции ${Date.now()}`;
    await page.locator("#title").fill(title);
    await page.route("**/stream", (route) =>
      route.fulfill({ status: 400, json: { message: "x" } }),
    );
    await pressCdnvideo(page);
    await expect(page.getByTestId("stream-error")).toBeVisible();

    // Not a check of this tab: that would be a new request of its own.
    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await choose(other);
    await checkNow(other);
    await expect(block(other, "ready")).toBeVisible();

    await expect(page.getByTestId("provider")).toHaveValue("kinescope");
    await page.getByTestId("submit-event").click();
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    await expect(page.getByTestId("edit-error")).toHaveCount(0);
  });

  test("007 EARS-25: after this tab's own broadcast, a link typed here survives another operator's switch to Kinescope", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "published");
    await choose(page);
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "ready")).toBeVisible();

    const other = await page.context().newPage();
    await other.goto(`/events/${id}`);
    await pressCdnvideo(other);
    await expect(other.getByTestId("stream-ok")).toBeVisible();
    await readAgain(page);
    await expect(page.getByTestId("embed-ref")).toHaveValue(CDNVIDEO);
    await page.getByTestId("embed-ref").fill(OTHER_LINK);

    await choose(other);
    await other.getByTestId("save-stream").click();
    await expect(block(other, "ready")).toBeVisible();

    await readAgain(page);
    await expect(page.getByTestId("provider")).toHaveValue("kinescope");
    await page.getByTestId("provider").selectOption("cdnvideo");
    await expect(page.getByTestId("embed-ref")).toHaveValue(OTHER_LINK);
    await expectSaveRefused(page, id);
  });

  test("007 EARS-29: the chosen provider is shown whole, in a field of the same height", async ({
    page,
  }) => {
    await createDraftEvent(page, `Поле провайдера ${Date.now()}`);
    const room = await page.getByTestId("provider").evaluate((select) => {
      const style = getComputedStyle(select);
      const px = (value: string) => Number.parseFloat(value);
      return {
        height: (select as HTMLElement).offsetHeight,
        text:
          select.clientHeight - px(style.paddingTop) - px(style.paddingBottom),
      };
    });
    expect(room.height).toBe(44);
    // A line of `text-sm`; a select reports its own line height as «normal».
    expect(room.text).toBeGreaterThanOrEqual(20);
  });

  test("007 EARS-31: the server and the key are shown, copied and hidden, and are gone after the page is left", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await eventOnCdnvideo(page, "published");
    await choose(page);
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "ready")).toBeVisible();
    const show = page.getByTestId("kinescope-key-show");
    const shown = page.getByTestId("kinescope-key");
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

    await show.click();
    await expect(page.getByTestId("kinescope-server-value")).toHaveText(
      FAKE_SERVER,
    );
    await expect(page.getByTestId("kinescope-key-value")).toHaveText(
      FAKE_STREAM_KEY,
    );
    await expect(shown).toContainText(
      "Ключ даёт право вести эфир. Передавайте его только студии",
    );
    await evidenceShot(page, "kinescope-key-shown", SHOT);
    for (const [which, other, value] of [
      ["server", "key", FAKE_SERVER],
      ["key", "server", FAKE_STREAM_KEY],
    ] as const) {
      await page.getByTestId(`kinescope-${which}-copy`).click();
      await expect(page.getByTestId(`kinescope-${which}-copy`)).toHaveText(
        "Скопировано",
      );
      expect(await clipboard()).toBe(value);
      if (which === "server")
        await expect(page.getByTestId(`kinescope-${other}-copy`)).toHaveText(
          "Скопировать",
        );
    }

    // In no storage, address or field of the browser.
    const kept = await page.evaluate(() =>
      JSON.stringify([
        { ...localStorage },
        { ...sessionStorage },
        location.href,
        history.state,
        document.cookie,
        [...document.querySelectorAll("input, textarea")].map(
          (field) => (field as HTMLInputElement).value,
        ),
      ]),
    );
    expect(kept).not.toContain(FAKE_STREAM_KEY);

    await page.getByTestId("kinescope-key-hide").click();
    await expect(shown).toHaveCount(0);
    expect(await page.content()).not.toContain(FAKE_STREAM_KEY);

    for (const leave of [
      // Another provider, another page of the admin, another document.
      async () => {
        await page.getByTestId("provider").selectOption("cdnvideo");
        await page.getByTestId("provider").selectOption("kinescope");
      },
      async () => {
        await page.goto("about:blank");
        await page.goBack();
      },
      () => page.reload(),
    ]) {
      await show.click();
      await expect(shown).toBeVisible();
      await leave();
      await expect(show).toBeVisible();
      await expect(shown).toHaveCount(0);
    }
  });

  test("007 EARS-31: a silent Kinescope is told, offers to try again and shows nothing old", async ({
    page,
  }) => {
    await eventOnCdnvideo(page, "draft");
    await choose(page);
    await page.getByTestId("kinescope-create").click();
    const show = page.getByTestId("kinescope-key-show");
    await show.click();
    await expect(page.getByTestId("kinescope-key")).toBeVisible();
    await page.getByTestId("kinescope-key-hide").click();

    await kinescopeDouble.plan({ silent: true });
    await show.click();
    await expect(page.getByTestId("kinescope-key-problem")).toContainText(
      "Kinescope не ответил",
    );
    await expect(show).toHaveText("Попробовать ещё раз");
    expect(await page.content()).not.toContain(FAKE_STREAM_KEY);
    await evidenceShot(page, "kinescope-key-unavailable", SHOT);
    await kinescopeDouble.plan({ silent: false });
    await show.click();
    await expect(page.getByTestId("kinescope-key-value")).toHaveText(
      FAKE_STREAM_KEY,
    );
  });

  test("007 EARS-32, EARS-33: a live event goes over from CDNvideo to Kinescope and back after the confirmation, and a silent Kinescope does not hold the close", async ({
    page,
  }) => {
    const id = await eventOnCdnvideo(page, "live");
    const saves = savesOf(page);
    const confirm = page.getByTestId("stream-confirm");
    await choose(page);
    await expect(page.getByTestId("kinescope-becomes-stream")).toHaveCount(0);
    await page.getByTestId("kinescope-create").click();
    await expect(block(page, "ready-other")).toBeVisible();
    expect((await storedStream(page, id))?.provider).toBe("cdnvideo");

    const show = page.getByTestId("save-stream");
    await show.click();
    await expect(confirm).toContainText(WARNING);
    await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
    await expect(page.getByTestId("provider")).toBeDisabled();
    await evidenceShot(page, "kinescope-switch-confirm", SHOT);
    await page.keyboard.press("Escape");
    await expect(show).toBeFocused();

    await show.dblclick();
    await expect(confirm).toBeVisible();
    await page.getByTestId("stream-confirm-cancel").click();
    await show.focus();
    await page.keyboard.down("Enter");
    await expect(page.getByTestId("stream-confirm-submit")).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(confirm).toBeVisible();
    expect(saves).toEqual([]);

    await page
      .getByTestId("stream-confirm-submit")
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(block(page, "ready")).toBeVisible();
    expect(saves).toEqual(["kinescope"]);
    const first = await storedStream(page, id);
    expect(first?.provider).toBe("kinescope");

    await pressCdnvideo(page);
    await page.getByTestId("stream-confirm-submit").click();
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    expect((await storedStream(page, id))?.provider).toBe("cdnvideo");

    // Back to the same broadcast, whose server and key stayed the same.
    await choose(page);
    await show.click();
    await page.getByTestId("stream-confirm-submit").click();
    await expect(block(page, "ready")).toBeVisible();
    expect(await storedStream(page, id)).toEqual(first);

    await kinescopeDouble.plan({ silent: true });
    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("state-ended")).toBeVisible();
    const facts = page.getByTestId("stream-read-only");
    await expect(facts).toContainText("Kinescope");
    await expect(page.getByTestId("kinescope-finished")).toHaveText(
      "Трансляция завершена",
    );
    await expect(page.getByTestId("kinescope-key-show")).toHaveCount(0);
    await evidenceShot(page, "kinescope-finished", SHOT);
  });

  test("007 EARS-34: no live project means no Kinescope in the list; a refusal of production is told", async ({
    page,
  }) => {
    // The api of this run has a live project and is not production; what it answers
    // otherwise is in `kinescope-broadcast.e2e-spec.ts`.
    await page.route("**/kinescope-broadcast", (route) =>
      route.fulfill({ json: { available: false, broadcast: null } }),
    );
    await eventOnCdnvideo(page, "draft");
    await expect(page.getByTestId("provider").locator("option")).toHaveText([
      "RuTube",
      "YouTube",
      "VK Видео",
      "CDNVideo",
    ]);
    await page.unroute("**/kinescope-broadcast");

    await page.reload();
    await page.route("**/kinescope-broadcast", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            json: { code: "KINESCOPE_NOT_CONFIGURED", message: "x" },
          })
        : route.continue(),
    );
    await choose(page);
    await page.getByTestId("kinescope-create").click();
    await expect(page.getByTestId("stream-error")).toContainText(
      "не настроена защита просмотра",
    );
    await expect(block(page, "none")).toBeVisible();
  });
});
