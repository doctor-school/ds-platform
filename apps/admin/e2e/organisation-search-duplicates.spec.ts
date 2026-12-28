import { expect, test, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";

import { expectNoRawCode, pageState, watchConsole } from "./support/page-state";
import {
  client,
  newLedger,
  ORG_ROLE,
  removeSeed,
  type SeedLedger,
} from "./support/project-page";

/**
 * 032 EARS-9, EARS-10, EARS-14 (#3495) — the registry list searched and filtered
 * by role and status, and the duplicate hint of the create form, in the live
 * admin at a desktop width and at 390 px. The organisations are the run's own
 * (`DATABASE_URL`). The axe half (V-10) is `e2e/a11y/a11y-axe.e2e.spec.ts`; the
 * whole registry journey is V-8 (#3496).
 */
const DETAIL = /\/organisations\/[0-9a-f-]{36}$/;
const SIMILAR = "**/v1/admin/organisations/similar?*";

interface Seed {
  title: string;
  status?: "draft" | "published" | "retired";
  websiteUrl?: string;
  role?: keyof typeof ORG_ROLE;
}

/** Straight into the database: a retired row or a page of rows is not worth the clicks. */
async function seed(ledger: SeedLedger, rows: Seed[]): Promise<string[]> {
  const c = client();
  await c.connect();
  try {
    const ids: string[] = [];
    for (const row of rows) {
      const status = row.status ?? "published";
      const { rows: inserted } = await c.query<{ id: string }>(
        `INSERT INTO organisations
           (slug, title, website_url, status, first_published_at, deleted_at)
         VALUES ($1, $2, $3, $4::taxonomy_status,
                 CASE WHEN $4::text <> 'draft' THEN now() END,
                 CASE WHEN $4::text = 'retired' THEN now() END)
         RETURNING id`,
        [
          `e2e-${ledger.run}-org-${ledger.organisations.length}`,
          row.title,
          row.websiteUrl ?? null,
          status,
        ],
      );
      const id = inserted[0]!.id;
      ledger.organisations.push(id);
      ids.push(id);
      await c.query(
        "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
        [id, ORG_ROLE[row.role ?? "investor"]],
      );
    }
    return ids;
  } finally {
    await c.end();
  }
}

const table = (page: Page) => page.getByTestId("organisations-table");
const total = (page: Page) => page.getByTestId("organisations-total");
const search = (page: Page) => page.getByRole("searchbox", { name: "Поиск" });
const chip = (page: Page, label: string) =>
  page
    .getByTestId("organisations-filters")
    .getByRole("button", { name: `Убрать фильтр: ${label}` });
const hint = (page: Page) => page.getByTestId("organisation-duplicate-hint");
const matches = (page: Page) =>
  page.getByTestId("organisation-duplicate-match");
const title = (page: Page) => page.getByTestId("organisation-title");
const website = (page: Page) => page.getByTestId("organisation-website-url");

/** Fill a field and leave it, as an operator moving on does. */
async function enter(
  field: ReturnType<typeof title>,
  value: string,
): Promise<void> {
  await field.fill(value);
  await field.press("Tab");
}

/** The look-alike read of the last entered value has been answered. */
async function answered(page: Page, act: () => Promise<void>): Promise<number> {
  const [response] = await Promise.all([page.waitForResponse(SIMILAR), act()]);
  return response.status();
}

async function openCreate(page: Page): Promise<void> {
  await page.goto("/organisations/create");
  await expect(page.getByTestId("submit-organisation")).toBeEnabled();
}

test.describe("032 — finding an organisation and noticing a duplicate", () => {
  const ledger = newLedger("3495");
  test.afterAll(() => removeSeed(ledger));

  test("032 EARS-9: the list is searched by name and filtered by role and status at once, each filter is a chip, and any change returns to the first page", async ({
    page,
  }) => {
    const errors = watchConsole(page);
    const tag = `${ledger.run}a`;
    const clinic = `Клиника Здоровье ${tag}`;
    const draftClinic = `Клиника Пульс ${tag}`;
    const investor = `Инвест Здоровье ${tag}`;
    await seed(ledger, [
      { title: clinic, role: "clinic" },
      { title: draftClinic, role: "clinic", status: "draft" },
      { title: investor },
      ...Array.from({ length: 20 }, (_, n) => ({
        title: `Фонд ${String(n).padStart(2, "0")} ${tag}`,
      })),
    ]);
    await signInAsAdmin(page);
    await page.goto("/organisations");
    const role = page.getByTestId("organisations-role-filter");
    const status = page.getByTestId("organisations-status");
    await expect(role).toHaveValue("");

    // The second page of the search, then the role: back on the first one.
    await search(page).fill(tag);
    await expect(total(page)).toHaveText("Найдено: 23");
    await page.getByRole("button", { name: "Вперёд" }).click();
    // The pager draws its readout for the desktop and for the phone.
    const readout = page
      .getByTestId("organisations-page")
      .filter({ visible: true });
    await expect(readout).toHaveText("Страница 2 из 2");
    await role.selectOption({ label: "Клиническая площадка" });
    await expect(total(page)).toHaveText("Найдено: 2");
    // One page has no pager; were the list still on the second, it would be empty.
    await expect(readout).toHaveCount(0);
    await expect(table(page)).toContainText(clinic);
    await expect(table(page)).toContainText(draftClinic);
    await expect(table(page)).not.toContainText(investor);

    // The search joins the role, whatever its case, then the status.
    await search(page).fill(`здоровье ${tag}`);
    await expect(total(page)).toHaveText("Найдено: 1");
    await expect(table(page)).toContainText(clinic);
    await status.selectOption("published");
    await expect(chip(page, "Клиническая площадка")).toBeVisible();
    await expect(chip(page, "Опубликована")).toBeVisible();
    await expect(chip(page, `Поиск: здоровье ${tag}`)).toBeVisible();
    await expect(total(page)).toHaveText("Найдено: 1");
    await pageState(page, "list-filtered", table(page));

    // One chip taken off leaves the others at work.
    await chip(page, "Клиническая площадка").click();
    await expect(role).toHaveValue("");
    await expect(total(page)).toHaveText("Найдено: 2");
    await expect(table(page)).toContainText(investor);

    // Nothing fits: said in words, and one control brings the list back.
    await role.selectOption({ label: "Клиническая площадка" });
    await status.selectOption("retired");
    await expect(total(page)).toHaveText("Найдено: 0");
    await expect(
      page.getByText("Ничего не найдено").filter({ visible: true }),
    ).toHaveCount(1);
    await expectNoRawCode(page);
    await pageState(page, "list-empty", table(page));
    await page
      .getByTestId("organisations-filters")
      .getByRole("button", { name: "Сбросить всё" })
      .click();
    await expect(role).toHaveValue("");
    await expect(status).toHaveValue("");
    await expect(search(page)).toHaveValue("");
    await expect(page.getByText("Ничего не найдено")).toHaveCount(0);
    await expect(page.getByText("Выбрано:")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("032 EARS-9: the role filter is disabled while there is no role book to pick from, and the list works without it", async ({
    page,
  }) => {
    await page.route("**/v1/admin/organisation-roles", (route) =>
      route.fulfill({ status: 403, json: { errorCode: "FORBIDDEN" } }),
    );
    await signInAsAdmin(page);
    await page.goto("/organisations");
    await expect(total(page)).toBeVisible();
    await expect(page.getByTestId("organisations-role-filter")).toBeDisabled();
    await expect(page.getByTestId("organisations-status")).toBeEnabled();
    await expectNoRawCode(page);

    await page.unroute("**/v1/admin/organisation-roles");
    await page.reload();
    await expect(page.getByTestId("organisations-role-filter")).toBeEnabled();
  });

  test("032 EARS-9, EARS-14: the registry list is searched and filtered on a narrow screen", async ({
    page,
  }) => {
    const tag = `${ledger.run}b`;
    const clinic = `Клиника Здоровье ${tag}`;
    await seed(ledger, [
      { title: clinic, role: "clinic" },
      { title: `Фонд Здоровье ${tag}` },
      { title: `Клиника Пульс ${tag}`, role: "clinic" },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAsAdmin(page);
    await page.goto("/organisations");
    await page
      .getByTestId("organisations-role-filter")
      .selectOption({ label: "Клиническая площадка" });
    await search(page).fill(`здоровье ${tag}`);
    await expect(total(page)).toHaveText("Найдено: 1");
    await expect(table(page)).toContainText(clinic);
    await expect(table(page)).not.toContainText("Пульс");
    await expect(table(page)).not.toContainText("Фонд");
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });

  test("032 EARS-10: a look-alike organisation is flagged but not blocked", async ({
    page,
  }) => {
    const errors = watchConsole(page);
    const tag = `${ledger.run}c`;
    const existing = `Фарма Плюс ${tag}`;
    const [existingId] = await seed(ledger, [{ title: existing }]);
    await signInAsAdmin(page);
    await openCreate(page);

    // A new name has no look-alike.
    expect(await answered(page, () => enter(title(page), `Новая ${tag}`))).toBe(
      200,
    );
    await expect(hint(page)).toHaveCount(0);

    await enter(title(page), existing.toLowerCase());
    await expect(matches(page)).toHaveText(
      `Похожая организация уже есть: ${existing}Открыть`,
    );
    const create = page.getByTestId("organisation-duplicate-create");
    await expect(create).toHaveText("Всё равно создать");
    await expectNoRawCode(page);
    await pageState(page, "duplicate-hint", hint(page));

    // «Открыть» shows the existing one beside the form, which keeps its text.
    const [opened] = await Promise.all([
      page.waitForEvent("popup"),
      matches(page).getByRole("link", { name: "Открыть" }).click(),
    ]);
    await expect(opened).toHaveURL(new RegExp(`/organisations/${existingId}$`));
    await expect(opened.getByTestId("organisation-heading")).toHaveText(
      existing,
    );
    await opened.close();
    await expect(title(page)).toHaveValue(existing.toLowerCase());

    // The form's own checks still hold: a bad address is refused on its field.
    await website(page).fill("pharma.example");
    await create.click();
    await expect(
      page.getByText("должен начинаться с https://", { exact: false }),
    ).toBeVisible();
    await website(page).fill("");

    await create.click();
    await page.waitForURL(DETAIL, { timeout: 20_000 });
    ledger.organisations.push(page.url().split("/").at(-1)!);
    await expect(page.getByTestId("organisation-heading")).toHaveText(
      existing.toLowerCase(),
    );
    await expect(page.getByTestId("organisation-status")).toHaveText(
      "Черновик",
    );
    // Both exist; and a saved organisation is not checked against itself.
    await enter(title(page), existing.toLowerCase());
    await expect(hint(page)).toHaveCount(0);
    await page.goto("/organisations");
    await search(page).fill(existing);
    await expect(total(page)).toHaveText("Найдено: 2");
    expect(errors).toEqual([]);
  });

  test("032 EARS-10: a site already in the registry is flagged with or without www., for a retired organisation too, and each match is named", async ({
    page,
  }) => {
    const tag = `${ledger.run}d`;
    const host = `${tag}.example`;
    await seed(ledger, [
      {
        title: `Бывшая ${tag}`,
        websiteUrl: `https://www.${host}/about`,
        status: "retired",
      },
      { title: `Черновик ${tag}`, status: "draft" },
    ]);
    await signInAsAdmin(page);
    await openCreate(page);

    await enter(website(page), `https://${host}`);
    await expect(matches(page)).toHaveCount(1);
    await expect(matches(page)).toContainText(`Бывшая ${tag}`);
    await enter(title(page), `ЧЕРНОВИК ${tag}`);
    await expect(matches(page)).toHaveCount(2);
    await expect(matches(page).nth(1)).toContainText(`Черновик ${tag}`);
    await pageState(page, "duplicate-hint-two", hint(page));

    // The hint speaks of what the form holds: another value takes it away.
    await title(page).fill(`Другая ${tag}`);
    await expect(hint(page)).toHaveCount(0);
    await enter(website(page), "");
    await expect(hint(page)).toHaveCount(0);
  });

  test("032 EARS-10: a match shown for one value is not shown for the next one, whose own read is held or fails", async ({
    page,
  }) => {
    const tag = `${ledger.run}f`;
    const existing = `Фарма Плюс ${tag}`;
    await seed(ledger, [{ title: existing }]);
    await signInAsAdmin(page);
    await openCreate(page);
    await enter(title(page), existing);
    await expect(matches(page)).toHaveCount(1);

    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(SIMILAR, async (route) => {
      await held;
      return route.continue();
    });
    const asked = page.waitForRequest(SIMILAR);
    await enter(title(page), `Другая ${tag}`);
    await asked;
    // Once the read is out: before it the hint is gone in any case.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    expect(await hint(page).count()).toBe(0);
    const answer = page.waitForResponse(SIMILAR);
    release();
    await answer;
    await expect(hint(page)).toHaveCount(0);

    // The same when the next read fails and is tried again.
    await page.unroute(SIMILAR);
    // Its match is drawn from the cache at once; the read behind it must be over
    // before the route changes, or its answer is taken for the next one's.
    expect(await answered(page, () => enter(title(page), existing))).toBe(200);
    await expect(matches(page)).toHaveCount(1);
    await page.route(SIMILAR, (route) =>
      route.fulfill({ status: 500, json: { errorCode: "INTERNAL_ERROR" } }),
    );
    expect(
      await answered(page, () => enter(title(page), `Третья ${tag}`)),
    ).toBe(500);
    expect(await hint(page).count()).toBe(0);
    await page.waitForResponse(SIMILAR);
    expect(await hint(page).count()).toBe(0);
  });

  test("032 EARS-10: a failed, a late or an unanswered look-alike read shows nothing and does not hold the save", async ({
    page,
  }) => {
    const tag = `${ledger.run}e`;
    const existing = `Фарма Плюс ${tag}`;
    await seed(ledger, [{ title: existing }]);
    await signInAsAdmin(page);
    await openCreate(page);

    // Late: the answer about the first name lands after the name has changed.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(SIMILAR, async (route) => {
      if (decodeURIComponent(route.request().url()).includes("Другая"))
        return route.continue();
      await held;
      return route.continue();
    });
    const asked = page.waitForRequest(SIMILAR);
    await enter(title(page), existing);
    await asked;
    expect(
      await answered(page, () => enter(title(page), `Другая ${tag}`)),
    ).toBe(200);
    const late = page.waitForResponse(SIMILAR);
    release();
    expect(await (await late).json()).toMatchObject({
      data: [{ title: existing }],
    });
    await expect(hint(page)).toHaveCount(0);

    // Failed: silent.
    await page.unroute(SIMILAR);
    await page.route(SIMILAR, (route) =>
      route.fulfill({ status: 500, json: { errorCode: "INTERNAL_ERROR" } }),
    );
    expect(await answered(page, () => enter(title(page), existing))).toBe(500);
    await expect(hint(page)).toHaveCount(0);
    await expectNoRawCode(page);

    // Unanswered: the ordinary save does not wait for it.
    await page.unroute(SIMILAR);
    await page.route(SIMILAR, () => {});
    const pending = page.waitForRequest(SIMILAR);
    await enter(title(page), `${existing} новая`);
    await pending;
    await page.getByTestId("submit-organisation").click();
    await page.waitForURL(DETAIL, { timeout: 20_000 });
    ledger.organisations.push(page.url().split("/").at(-1)!);
    await expect(page.getByTestId("organisation-status")).toHaveText(
      "Черновик",
    );
  });
});
