import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";

import {
  answered,
  chip,
  createdId,
  DETAIL,
  enter,
  hint,
  matches,
  search,
  status,
  table,
  title,
  toggle,
  total,
} from "./support/organisation-registry";
import { expectNoRawCode, watchConsole } from "./support/page-state";
import { newLedger, removeSeed } from "./support/project-page";

/**
 * 032 V-8 (#3496) — the organisation registry walked in one sitting by one
 * administrator over the real API. The state checks, the captures, the failed
 * reads and the storefront side of each step belong to the per-EARS specs
 * (`organisation-registry`, `organisation-lifecycle`,
 * `organisation-search-duplicates`).
 *
 * The organisations and the role are created on the screens and removed
 * afterwards (`DATABASE_URL`).
 */

/**
 * A partner the stand already holds: `seed:events` (CI) and `seed:golden` write
 * it. The conversion itself is `apps/api/test/db/organisations-migration.e2e-spec.ts`.
 */
const ABSORBED_PARTNER = "Ависта Фарм";
const INVESTOR = "Инвестор";
const CLINIC = "Клиническая площадка";
const LICENSEE = "Образовательный лицензиат";

test.describe("032 V-8 — the whole organisation registry in one sitting", () => {
  const ledger = newLedger("3496");
  test.afterAll(() => removeSeed(ledger));

  test("032 V-8 EARS-1, EARS-2, EARS-3, EARS-4, EARS-6, EARS-7, EARS-8, EARS-9, EARS-10, EARS-11: an administrator finds the absorbed partners, creates, publishes, retires and restores an organisation, extends the role book and finds the result in the list", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = watchConsole(page);
    const clinic = `Клиника Здоровье ${ledger.run}`;
    // The same name to the registry, another one to read in the list.
    const twin = clinic.toLowerCase();
    const roleTitle = `Производитель оборудования ${ledger.run}`;

    const roles = page.getByTestId("organisation-roles");
    const create = async (submit: string) => {
      const id = await createdId(page, "/v1/admin/organisations", () =>
        page.getByTestId(submit).click(),
      );
      ledger.organisations.push(id);
      await page.waitForURL(DETAIL, { timeout: 20_000 });
      await expect(status(page)).toHaveText("Черновик");
      return id;
    };
    const openCreate = async () => {
      await page.getByTestId("nav-organisations").click();
      await page.getByTestId("organisations-create").click();
      await page.waitForURL(/\/organisations\/create$/, { timeout: 20_000 });
      await expect(page.getByTestId("submit-organisation")).toBeEnabled();
    };
    const save = async () => {
      await page.getByTestId("submit-organisation").click();
      await expect(page.getByTestId("update-saved")).toContainText(
        "Изменения сохранены.",
      );
    };

    await signInAsAdmin(page);

    await test.step("the list shows an absorbed partner with «Инвестор»", async () => {
      await page.getByTestId("nav-organisations").click();
      await page.waitForURL(/\/organisations$/, { timeout: 20_000 });
      await search(page).fill(ABSORBED_PARTNER);
      const partner = table(page)
        .getByRole("row")
        .filter({ hasText: ABSORBED_PARTNER });
      await expect(partner).toHaveCount(1);
      await expect(partner).toContainText(INVESTOR);
      await expect(partner).toContainText("Опубликована");
      await expectNoRawCode(page);
    });

    await test.step("an organisation is created with two roles", async () => {
      await openCreate();
      expect(await answered(page, () => enter(title(page), clinic))).toBe(200);
      await expect(hint(page)).toHaveCount(0);
      await toggle(roles.getByLabel(CLINIC));
      await toggle(roles.getByLabel(LICENSEE));
      await create("submit-organisation");
      await expect(roles.getByLabel(CLINIC)).toBeChecked();
      await expect(roles.getByLabel(LICENSEE)).toBeChecked();
      await expect(roles.getByLabel(INVESTOR)).not.toBeChecked();
    });

    const twinId =
      await test.step("a matching name is flagged, and the administrator continues", async () => {
        await openCreate();
        await enter(title(page), twin);
        await expect(matches(page)).toHaveText(
          `Похожая организация уже есть: ${clinic}Открыть`,
        );
        await expectNoRawCode(page);
        return create("organisation-duplicate-create");
      });

    await test.step("without a role the publish is refused, with one it goes through", async () => {
      await page.getByTestId("tab-publish").click();
      await page.getByTestId("organisations-publish").click();
      await expect(page.getByTestId("publish-error")).toBeVisible();
      await expect(page.getByTestId("publish-blocker-roleIds")).toContainText(
        "Хотя бы одна действующая роль",
      );
      await expect(status(page)).toHaveText("Черновик");
      await expectNoRawCode(page);

      await page.getByTestId("publish-blocker-roleIds-open").click();
      await toggle(roles.getByLabel(INVESTOR));
      await save();
      await page.getByTestId("tab-publish").click();
      await page.getByTestId("organisations-publish").click();
      await expect(page.getByTestId("publish-notice")).toContainText(
        "Организация опубликована.",
      );
      await expect(status(page)).toHaveText("Опубликована");
    });

    const roleId =
      await test.step("a role added in «Роли организаций» is on the organisation form", async () => {
        await page.getByTestId("nav-organisation-roles").click();
        await page.getByTestId("organisation-roles-create").click();
        await page.waitForURL(/\/organisation-roles\/create$/, {
          timeout: 20_000,
        });
        await page.getByTestId("organisation-role-title").fill(roleTitle);
        const id = await createdId(page, "/v1/admin/organisation-roles", () =>
          page.getByTestId("submit-organisation-role").click(),
        );
        ledger.organisationRoles.push(id);
        await page.waitForURL(/\/organisation-roles$/, { timeout: 20_000 });

        await page.goto(`/organisations/${twinId}`);
        const added = roles.getByLabel(roleTitle);
        await expect(added).not.toBeChecked();
        await toggle(added);
        await save();
        await page.reload();
        await expect(added).toBeChecked();
        await expect(roles.getByLabel(INVESTOR)).toBeChecked();
        return id;
      });

    await test.step("a held role cannot be retired, and its holder is named", async () => {
      await page.goto(`/organisation-roles/${roleId}`);
      await page.getByTestId("organisation-role-retire").click();
      await expect(page.getByTestId("update-error")).toContainText(
        "Роль нельзя снять: она есть у организаций ниже.",
      );
      const holders = page
        .getByTestId("organisation-role-refused-holders")
        .getByRole("link");
      await expect(holders).toHaveText([twin]);
      await expectNoRawCode(page);
      await page.reload();
      await expect(page.getByTestId("organisation-role-status")).toHaveText(
        "Действует",
      );
    });

    await test.step("the organisation is retired through the impact dialog: cancelled, then confirmed", async () => {
      await page.goto(`/organisations/${twinId}`);
      await page.getByTestId("tab-publish").click();
      const retire = page.getByTestId("organisation-retire");
      const dialog = page.getByTestId("organisation-retire-dialog");
      const affected = page.getByTestId("organisation-retire-affected-row");
      await retire.click();
      await expect(affected).toHaveCount(1);
      await expect(affected).toContainText(twin);
      await expectNoRawCode(page);
      await dialog.getByRole("button", { name: "Отмена" }).click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await expect(status(page)).toHaveText("Опубликована");

      await page.getByTestId("tab-publish").click();
      await retire.click();
      await expect(affected).toHaveCount(1);
      await page.getByTestId("organisation-retire-submit").click();
      await expect(page.getByTestId("transition-notice")).toContainText(
        "Организация снята с публикации.",
      );
      await expect(status(page)).toHaveText("Снята с публикации");
    });

    await test.step("the organisation is restored to a draft with its roles", async () => {
      await page.getByTestId("organisation-restore").click();
      await page.getByTestId("organisation-restore-submit").click();
      await expect(page.getByTestId("transition-notice")).toContainText(
        "Организация возвращена в работу как черновик.",
      );
      await expect(status(page)).toHaveText("Черновик");
      await page.getByTestId("tab-main").click();
      await expect(roles.getByLabel(INVESTOR)).toBeChecked();
      await expect(roles.getByLabel(roleTitle)).toBeChecked();
    });

    await test.step("the list is searched and filtered", async () => {
      await page.getByTestId("nav-organisations").click();
      await page.waitForURL(/\/organisations$/, { timeout: 20_000 });
      const role = page.getByTestId("organisations-role-filter");
      const state = page.getByTestId("organisations-status");
      await search(page).fill(`ЗДОРОВЬЕ ${ledger.run}`);
      await expect(total(page)).toHaveText("Найдено: 2");

      await role.selectOption({ label: roleTitle });
      await expect(total(page)).toHaveText("Найдено: 1");
      await expect(table(page)).toContainText(twin);
      await role.selectOption({ label: CLINIC });
      await expect(table(page)).toContainText(clinic);
      await expect(table(page)).not.toContainText(twin);
      await expect(total(page)).toHaveText("Найдено: 1");

      // Nothing of the run is published any more: said in words.
      await state.selectOption("published");
      await expect(total(page)).toHaveText("Найдено: 0");
      await expect(
        page.getByText("Ничего не найдено").filter({ visible: true }),
      ).toHaveCount(1);
      await expectNoRawCode(page);
      await chip(page, "Опубликована").click();
      await expect(total(page)).toHaveText("Найдено: 1");
      await chip(page, CLINIC).click();
      await expect(total(page)).toHaveText("Найдено: 2");
    });

    expect(errors).toEqual([]);
  });
});
