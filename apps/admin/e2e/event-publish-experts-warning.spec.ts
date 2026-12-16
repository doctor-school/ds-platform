import { createDraftEvent, signInAsAdmin } from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { adminWrite } from "./support/admin-write";
import { linkExpert, seedExpert } from "./support/event-experts";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-24 (#4719) — publishing an event says how many of its linked experts
 * the site will not show, and never holds the publish back.
 *
 * Dev-stand-gated like every `apps/admin/e2e` flow spec; run and env as in
 * `playwright.flows.config.ts`. `E2E_SHOT_DIR` opts into the render evidence.
 */
const confirm = (page: Page) => page.getByTestId("transition-confirm");
const warning = (page: Page) => page.getByTestId("transition-confirm-experts");
const submit = (page: Page) => page.getByTestId("transition-confirm-submit");

/** The `publish` commands this page has sent. */
function publishCommands(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (/\/v1\/admin\/events\/[^/]+\/publish$/.test(request.url()))
      sent.push(request.url());
  });
  return sent;
}

test("007 EARS-24: the publish confirm names the experts the site will not show; cancel sends nothing, continue publishes", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const stamp = Date.now();
  const eventId = await createDraftEvent(page, `Тест публикации ${stamp}`);
  for (const [position, publish] of [false, false, true].entries()) {
    const expert = await seedExpert(page, `Тестов-${position}-${stamp}`, {
      publish,
    });
    await linkExpert(page, eventId, expert.id, position);
  }
  const sent = publishCommands(page);

  await page.getByTestId("action-publish").click();
  await expect(confirm(page)).toBeVisible();
  await expect(warning(page)).toContainText("2 экспертов");
  // The focus lands on the confirm, so the warning is its description.
  await expect(submit(page)).toBeFocused();
  await expect(submit(page)).toHaveAccessibleDescription(/2 экспертов/);
  // Read once, as that description: the warning is not a live region too.
  await expect(warning(page)).toHaveAttribute("role", "note");
  await evidenceShot(page, "publish-confirm-warning", {
    prepare: () => confirm(page).scrollIntoViewIfNeeded(),
    fullPage: false,
    desktopWidth: 1280,
  });

  await page.getByTestId("transition-confirm-cancel").click();
  await expect(confirm(page)).toHaveCount(0);
  await expect(page.getByTestId("action-publish")).toBeFocused();
  await expect(page.getByTestId("state-draft")).toBeVisible();
  expect(sent, "a cancelled publish sends nothing").toEqual([]);

  await page.getByTestId("action-publish").click();
  await submit(page).click();
  await expect(page.getByTestId("state-published")).toBeVisible();
  expect(sent).toHaveLength(1);

  // Only publishing reads the links: the next transition carries no warning.
  await page.getByTestId("action-open").click();
  await expect(confirm(page)).toBeVisible();
  await expect(warning(page)).toHaveCount(0);
});

test("007 EARS-24: the number is read at the press, one expert reads in the singular, and published or unlinked experts raise no warning", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const stamp = Date.now();
  const eventId = await createDraftEvent(page, `Тест публикации ${stamp}`);
  const draft = await seedExpert(page, `Тестов-а-${stamp}`);
  const withdrawn = await seedExpert(page, `Тестов-б-${stamp}`);
  await linkExpert(page, eventId, draft.id, 0);
  const link = await linkExpert(page, eventId, withdrawn.id, 1);
  await adminWrite(page, {
    path: `/v1/admin/event-experts/${link.id}/retire`,
    version: link.version,
  });

  await page.getByTestId("action-publish").click();
  await expect(warning(page)).toContainText("1 эксперта: его карточка");
  await page.getByTestId("transition-confirm-cancel").click();

  // Published meanwhile, with no reload of the event page.
  await adminWrite(page, {
    path: `/v1/admin/experts/${draft.id}/publish`,
    version: draft.version,
  });
  await page.getByTestId("action-publish").click();
  await expect(confirm(page)).toBeVisible();
  await expect(warning(page)).toHaveCount(0);
  await expect(submit(page)).toHaveAccessibleDescription("");
  await evidenceShot(page, "publish-confirm-clear", {
    prepare: () => confirm(page).scrollIntoViewIfNeeded(),
    fullPage: false,
    desktopWidth: 1280,
  });
});

test("007 EARS-24: while the links are read no second command can start, and a failed read does not hold the publish back", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await createDraftEvent(page, `Тест публикации ${Date.now()}`);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/v1/admin/event-experts?**", async (route) => {
    await held;
    await route.fulfill({ status: 500, json: { message: "injected" } });
  });

  await page.getByTestId("action-publish").click();
  await expect(page.getByTestId("action-publish")).toBeDisabled();
  await expect(page.getByTestId("action-publish")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(page.getByTestId("action-cancel")).toBeDisabled();
  await expect(confirm(page)).toHaveCount(0);
  release();

  await expect(warning(page)).toContainText("Не удалось проверить");
  await evidenceShot(page, "publish-confirm-check-failed", {
    prepare: () => confirm(page).scrollIntoViewIfNeeded(),
    fullPage: false,
    desktopWidth: 1280,
  });
  await submit(page).click();
  await expect(page.getByTestId("state-published")).toBeVisible();
});

test("007 EARS-24: an operator who moved on during the read keeps the focus, and Enter there publishes nothing", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const stamp = Date.now();
  const eventId = await createDraftEvent(page, `Тест публикации ${stamp}`);
  const draft = await seedExpert(page, `Тестов-${stamp}`);
  await linkExpert(page, eventId, draft.id, 0);
  const sent = publishCommands(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/v1/admin/event-experts?**", async (route) => {
    await held;
    await route.continue();
  });

  await page.getByTestId("action-publish").click();
  await expect(page.getByTestId("action-publish")).toBeDisabled();
  const field = page.getByTestId("embed-ref");
  await field.focus();
  release();

  await expect(confirm(page)).toBeVisible();
  // No focus to carry the description, so the warning announces itself.
  await expect(warning(page)).toHaveAttribute("role", "alert");
  await expect(field).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm(page)).toBeVisible();
  await expect(page.getByTestId("state-draft")).toBeVisible();
  expect(sent, "Enter in the field publishes nothing").toEqual([]);
});
