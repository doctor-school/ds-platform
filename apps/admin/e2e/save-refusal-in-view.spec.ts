import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import { adminWrite } from "./support/admin-write";

/**
 * #4718 — a refused save is seen from where «Сохранить» was pressed.
 *
 * The refusal banner of an admin form is drawn above it and the button is at
 * its bottom, so on a long form the banner used to appear out of view. The
 * expert edit form carries the proof: a real version conflict (the same row
 * saved elsewhere), refused twice, then the accept path; and two refusals the
 * browser makes itself — an empty required field and a file that is not an
 * image. Assertions are the viewport and the focus, never the wording.
 *
 * Runs in CI in the Admin flows tier and authors its own expert. Locally:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/save-refusal-in-view.spec.ts
 */
const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
] as const;

/** «Сохранить» as the operator reaches it: scrolled to the end of the form. */
async function pressSave(page: Page): Promise<void> {
  const save = page.getByTestId("submit-expert");
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
}

async function expectInViewAndFocused(problem: Locator): Promise<void> {
  await expect(problem).toBeVisible();
  await expect(problem).toBeInViewport({ ratio: 1 });
  await expect(problem).toBeFocused();
}

test("#4718 a refused expert save puts its reason in view and in focus", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signInAsAdmin(page);

  for (const viewport of WIDTHS) {
    await test.step(`${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      const run = Date.now().toString(36);
      const expert = await adminWrite(page, {
        path: "/v1/admin/experts",
        payload: { familyName: `Конфликтова${run}`, givenName: "Анна" },
      });
      await page.goto(`/experts/${expert.id}`);
      await expect(page.getByTestId("expert-family-name")).toHaveValue(
        `Конфликтова${run}`,
      );

      // The same row saved elsewhere: this page then holds a stale version.
      const savedElsewhere = (version: number) =>
        adminWrite(page, {
          path: `/v1/admin/experts/${expert.id}`,
          method: "PATCH",
          payload: { affiliation: `Другая вкладка ${version}` },
          version,
        });
      const refusal = page.getByTestId("update-error");

      await savedElsewhere(expert.version);
      await page.getByTestId("expert-professional-role").fill("Кардиолог");
      // A refused save makes the page read the row again, so it knows the
      // current version; the next conflict has to come after that read.
      const readAgain = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).pathname === `/v1/admin/experts/${expert.id}`,
      );
      await pressSave(page);
      await expectInViewAndFocused(refusal);
      const current = (await (await readAgain).json()) as { version: number };

      // Refused again: the banner comes back to the operator, not only once.
      await savedElsewhere(current.version);
      await pressSave(page);
      await expectInViewAndFocused(refusal);

      // Refused by the browser: an empty required field at the top of the form.
      await page.reload();
      const familyName = page.getByTestId("expert-family-name");
      await expect(familyName).toHaveValue(`Конфликтова${run}`);
      await familyName.fill("");
      await pressSave(page);
      await expectInViewAndFocused(familyName);
      await familyName.fill(`Конфликтова${run}`);

      // A file that is not an image: no field is invalid, the save still stops.
      await page.locator("#photo").setInputFiles({
        name: "photo.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("не изображение"),
      });
      const photoProblem = page.getByTestId("expert-photo-error");
      await expect(photoProblem).toBeVisible();
      await pressSave(page);
      await expectInViewAndFocused(photoProblem);

      // Accepted after a reload: the saved notice, no refusal.
      await page.reload();
      await expect(familyName).toHaveValue(`Конфликтова${run}`);
      await page.getByTestId("expert-professional-role").fill("Кардиолог");
      await pressSave(page);
      await expect(page.getByTestId("update-saved")).toBeAttached();
      await expect(refusal).toHaveCount(0);
    });
  }
});

/**
 * A picker that gives react-hook-form nothing to focus: on the direction
 * adjacency form the two selects are filled and only «Вид связи» is empty.
 */
test("#4718 a save refused over an empty picker alone puts the picker in view and in focus", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signInAsAdmin(page);
  const run = Date.now().toString(36);
  const direction = (title: string) =>
    adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title: `${title} ${run}` },
    });
  const from = await direction("Смежность А");
  const to = await direction("Смежность Б");

  for (const viewport of WIDTHS) {
    await test.step(`${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await page.goto("/direction-adjacency/create");
      await page
        .getByTestId("direction-adjacency-direction")
        .selectOption(from.id);
      await page
        .getByTestId("direction-adjacency-adjacent")
        .selectOption(to.id);
      await page.getByTestId("submit-direction-adjacency").click();
      await expectInViewAndFocused(page.locator("#kind"));
    });
  }
});
