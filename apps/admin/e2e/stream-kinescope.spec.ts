import {
  createDraftEvent,
  openEventLive,
  publishEvent,
  runLifecycleAction,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-32 (#5236) — the stream card of a `live` event: the confirmation in
 * place and what a cancel, a double click and a refusal do. The choice of Kinescope
 * joins this file with its own Issue (#5234); what the rooms show is
 * `stage-stream-change.spec.ts`. `E2E_SHOT_DIR` opts into the captures.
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
      saves.push((request.postDataJSON() as { embedRef: string }).embedRef);
  });
  return saves;
}

async function press(page: Page, ref: string): Promise<void> {
  await page.getByTestId("provider").selectOption("youtube");
  await page.getByTestId("embed-ref").fill(ref);
  await page.getByTestId("save-stream").click();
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
