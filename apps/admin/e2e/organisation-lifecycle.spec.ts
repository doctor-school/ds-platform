import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";

import {
  newLedger,
  openProjectPage,
  portal,
  removeSeed,
  seedPartnerEvent,
  seedProject,
} from "./support/project-page";

/**
 * 032 EARS-4, EARS-6, EARS-7, EARS-8, EARS-14 (#3493) — the lifecycle of an
 * organisation and of a role in the live admin, accept and reject paths, each
 * state at a desktop width and at a 390 px phone. The axe half (V-10) is
 * `e2e/a11y/a11y-axe.e2e.spec.ts`; the whole registry journey is V-8 (#3496).
 *
 * The retire journey also reads the Academy storefront (`E2E_PORTAL_URL`) as a
 * guest, over a project, an event and an organisation of the run's own
 * (`DATABASE_URL`).
 *
 * `E2E_SHOT_DIR` opts into the captures the PR body cites; unset, the spec
 * still asserts.
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const SIZES = { 1280: 900, 390: 844 } as const;
const DETAIL = /\/organisations\/[0-9a-f-]{36}$/;

/** At both widths the page never scrolls sideways (EARS-14); a capture when asked. */
async function state(page: Page, name: string): Promise<void> {
  for (const width of [390, 1280] as const) {
    await page.setViewportSize({ width, height: SIZES[width] });
    // A button that has just become available is still fading in.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
    );
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `${name} at ${width} px`).toBe(0);
    if (!SHOT_DIR) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({
        path: `${SHOT_DIR}/${name}-${width}-${colorScheme}.png`,
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
}

/** The input is `sr-only` behind its painted box: the label is the click target. */
const toggle = (box: Locator) =>
  box.locator("xpath=ancestor::label[1]").click();

const status = (page: Page) => page.getByTestId("organisation-status");

/** A refusal is a Russian sentence, never the code of the API. */
async function expectNoRawCode(page: Page): Promise<void> {
  await expect(page.locator("body")).not.toContainText(
    /[A-Z]{3,}_[A-Z_]{3,}|organisations?\.(errors|publish)|organisationRoles\./,
  );
}

async function createDraft(page: Page, title: string): Promise<string> {
  await page.goto("/organisations/create");
  await page.getByTestId("organisation-title").fill(title);
  await page.getByTestId("submit-organisation").click();
  await page.waitForURL(DETAIL, { timeout: 20_000 });
  await expect(status(page)).toHaveText("Черновик");
  return page.url();
}

/** Console errors of the page; a refused command is logged by the browser itself. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/Failed to load resource.*40[0-9]/.test(message.text())) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.describe("032 — the organisation and role lifecycle in the live admin", () => {
  const ledger = newLedger("3493");
  test.afterAll(() => removeSeed(ledger));

  test("032 EARS-6: a publish without a role is refused at the roles, with one it goes through, and the last active role cannot be taken off a published organisation", async ({
    page,
  }) => {
    const errors = watchConsole(page);
    await signInAsAdmin(page);
    await createDraft(page, `Новая компания ${Date.now()}`);

    await page.getByTestId("tab-publish").click();
    await page.getByTestId("organisations-publish").click();
    await expect(page.getByTestId("publish-error")).toBeVisible();
    await expect(page.getByTestId("publish-blocker-roleIds")).toContainText(
      "Хотя бы одна действующая роль",
    );
    await expect(status(page)).toHaveText("Черновик");
    await expectNoRawCode(page);
    await state(page, "publish-refused");

    // The named item opens the form with the roles marked and focused.
    await page.getByTestId("publish-blocker-roleIds-open").click();
    const investor = page.getByTestId("organisation-role-investor");
    await expect(
      page.getByText("У опубликованной организации должна быть", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByTestId("organisation-roles").locator("input").first(),
    ).toBeFocused();
    await state(page, "publish-refused-roles");

    await toggle(investor);
    await page.getByTestId("submit-organisation").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("organisations-publish").click();
    await expect(page.getByTestId("publish-notice")).toBeVisible();
    await expect(status(page)).toHaveText("Опубликована");
    await expect(page.getByTestId("organisations-publish")).toHaveCount(0);
    await state(page, "published");

    // An edit that would leave it without an active role changes nothing.
    await page.getByTestId("tab-main").click();
    await expect(investor).toBeChecked();
    await toggle(investor);
    await page.getByTestId("submit-organisation").click();
    await expect(page.getByTestId("update-error")).toBeVisible();
    await expectNoRawCode(page);
    await state(page, "edit-refused");
    await page.reload();
    await expect(investor).toBeChecked();
    await expect(status(page)).toHaveText("Опубликована");
    expect(errors).toEqual([]);
  });

  test("032 EARS-7, EARS-8: an organisation is taken off publication through the list of the pages that name it, returned to a draft and published again at the same address", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const errors = watchConsole(page);
    const project = await seedProject(ledger, {
      name: "Школа кардиологии",
      stage: "running",
      results: [{ kind: "school", title: "Школа" }],
      organisations: [{ name: "Фарма Плюс", role: "investor" }],
    });
    const id = ledger.organisations.at(-1)!;
    const event = await seedPartnerEvent(ledger, id, "Эфир с партнёром");
    const name = `Фарма Плюс ${ledger.run}`;
    const guest = await (await browser.newContext()).newPage();
    const partnerPage = `${portal()}/partners/e2e-${ledger.run}-org-0`;
    const partnerStatus = async () => (await guest.goto(partnerPage))!.status();
    const publicCount = async () =>
      (
        (await (
          await guest.request.get(`${portal()}/v1/public/organisations/count`)
        ).json()) as { count: number }
      ).count;
    const namedOnProject = async (named: boolean) => {
      // The project read is cached for 30 seconds.
      await expect(async () => {
        await openProjectPage(guest, project);
        await expect(guest.getByText(name)).toHaveCount(named ? 1 : 0, {
          timeout: 2_000,
        });
      }).toPass({ timeout: 60_000 });
    };
    expect(await partnerStatus()).toBe(200);
    const counted = await publicCount();

    await signInAsAdmin(page);
    await page.goto(`/organisations/${id}`);
    await page.getByTestId("tab-publish").click();
    const open = page.getByTestId("organisation-retire");
    const dialog = page.getByTestId("organisation-retire-dialog");
    const rows = page.getByTestId("organisation-retire-affected-row");
    await expect(open).toHaveText("Снять с публикации");
    await open.click();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(name);
    await expect(rows.nth(1)).toContainText(project.title);
    await expect(rows.nth(2)).toContainText(event.title);
    await expectNoRawCode(page);
    await state(page, "retire-dialog");

    // Cancel: nothing changed.
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(status(page)).toHaveText("Опубликована");
    expect(await partnerStatus()).toBe(200);

    // Confirm: gone from the partner page, the project and the count.
    await page.getByTestId("tab-publish").click();
    await open.click();
    await expect(rows).toHaveCount(3);
    await page.getByTestId("organisation-retire-submit").click();
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Организация снята с публикации.",
    );
    await expect(status(page)).toHaveText("Снята с публикации");
    await state(page, "retired");
    await expect
      .poll(partnerStatus, { timeout: 60_000, intervals: [1_000] })
      .toBe(404);
    await namedOnProject(false);
    expect(await publicCount()).toBe(counted - 1);

    // Restore lists nothing and answers a draft, still off the site.
    await page.getByTestId("organisation-restore").click();
    await expect(
      page.getByTestId("organisation-restore-affected-empty"),
    ).toBeVisible();
    await state(page, "restore-dialog");
    await page.getByTestId("organisation-restore-submit").click();
    await expect(page.getByTestId("transition-notice")).toBeVisible();
    await expect(status(page)).toHaveText("Черновик");
    expect(await partnerStatus()).toBe(404);
    expect(await publicCount()).toBe(counted - 1);

    // The links were kept: a new publish brings the same page back.
    await page.getByTestId("organisations-publish").click();
    await expect(status(page)).toHaveText("Опубликована");
    await expect
      .poll(partnerStatus, { timeout: 60_000, intervals: [1_000] })
      .toBe(200);
    await namedOnProject(true);
    expect(await publicCount()).toBe(counted);
    expect(errors).toEqual([]);
    await guest.context().close();
  });

  test("032 EARS-7: retiring a draft says that nothing public changes", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await createDraft(page, `Черновик компании ${Date.now()}`);
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("organisation-retire").click();
    await expect(
      page.getByTestId("organisation-retire-affected-empty"),
    ).toHaveText("На публичных страницах ничего не изменится.");
    await expect(page.getByTestId("organisation-retire-dialog")).toContainText(
      "Карточка сейчас не опубликована",
    );
    await state(page, "retire-draft-dialog");
    await page.getByTestId("organisation-retire-submit").click();
    await expect(status(page)).toHaveText("Снята с публикации");
  });

  test("032 EARS-4: a held role is refused with the organisations that hold it, a free one is retired, leaves the form and is restored", async ({
    page,
  }) => {
    const errors = watchConsole(page);
    const stamp = Date.now();
    const roleTitle = `Производитель оборудования ${stamp}`;
    const holder = `Завод приборов ${stamp}`;
    await signInAsAdmin(page);
    await page.goto("/organisation-roles/create");
    await page.getByTestId("organisation-role-title").fill(roleTitle);
    await page.getByTestId("submit-organisation-role").click();
    await page.waitForURL(/\/organisation-roles$/, { timeout: 20_000 });

    const holderUrl = await createDraft(page, holder);
    const offered = page.getByTestId("organisation-roles");
    const box = offered.getByLabel(roleTitle);
    await toggle(box);
    await page.getByTestId("submit-organisation").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();

    await page.goto("/organisation-roles");
    await page
      .getByTestId("organisation-roles-table")
      .getByRole("link", { name: roleTitle })
      .click();
    await page.waitForURL(/\/organisation-roles\/[0-9a-f-]{36}$/);
    const roleUrl = page.url();
    await page.getByTestId("organisation-role-retire").click();
    const named = page
      .getByTestId("organisation-role-refused-holders")
      .getByRole("link", { name: holder });
    await expect(named).toBeVisible();
    await expect(page.getByTestId("organisation-role-status")).toHaveText(
      "Действует",
    );
    await expectNoRawCode(page);
    await state(page, "role-refused");

    // The link leads to the card where the role is taken off.
    await named.click();
    await page.waitForURL(holderUrl);
    await expect(box).toBeChecked();
    await toggle(box);
    await page.getByTestId("submit-organisation").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();

    await page.goto(roleUrl);
    await page.getByTestId("organisation-role-retire").click();
    await expect(page.getByTestId("organisation-role-status")).toHaveText(
      "Снята",
    );
    await state(page, "role-retired");
    await page.goto(holderUrl);
    await expect(page.getByTestId("organisation-role-investor")).toBeAttached();
    await expect(offered).not.toContainText(roleTitle);

    await page.goto(roleUrl);
    await page.getByTestId("organisation-role-restore").click();
    await expect(page.getByTestId("organisation-role-status")).toHaveText(
      "Действует",
    );
    await page.goto(holderUrl);
    await expect(offered).toContainText(roleTitle);
    expect(errors).toEqual([]);
  });
});
