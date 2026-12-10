import { expect, test, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 030 EARS-5 (#3504), browser half — «Порядок показа» over the REAL Refine →
 * NestJS → Postgres path. `apps/api/test/taxonomy/project-order.e2e-spec.ts`
 * proves the contract (whole-list `PUT` under the order `ETag`, 412 on a stale
 * one); this proves the operator's arc: the screen is entered from the project
 * list, moves are local until «Сохранить порядок», a saved order is what the
 * next read returns, and a save made on a list that changed meanwhile is
 * refused with a notice and «Обновить» — never retried on its own.
 *
 * Dev-stand-gated + MANUAL like every other `apps/admin/e2e` flow spec:
 *
 *   E2E_ADMIN_URL=http://localhost:3201 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     e2e/taxonomy-project-order.spec.ts --config=playwright.flows.config.ts
 *
 * `E2E_SHOT_DIR` opts into the four renders of each state cited by the PR.
 */

/**
 * Create a draft project as «another operator» would — through the admin API
 * from the signed-in page (cookie + CSRF + Idempotency-Key). A new project
 * joins the order, so it also moves the order's `ETag`.
 */
async function createProjectViaApi(page: Page, title: string): Promise<string> {
  const answer = await page.evaluate(async (title) => {
    const csrf = document.cookie
      .split("; ")
      .find((s) => s.startsWith("__Host-ds_admin_csrf="));
    if (!csrf) throw new Error("Admin CSRF cookie is absent");
    const response = await fetch("/v1/admin/projects", {
      method: "POST",
      credentials: "include",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
        "x-ds-admin-csrf": decodeURIComponent(
          csrf.slice(csrf.indexOf("=") + 1),
        ),
      },
      body: JSON.stringify({
        title,
        description: "Проект для проверки порядка показа.",
        stage: "running",
        defaultAudience: "experts",
      }),
    });
    return { status: response.status, body: await response.json() };
  }, title);
  if (answer.status !== 201 && answer.status !== 200) {
    throw new Error(
      `POST /v1/admin/projects → ${answer.status}: ${JSON.stringify(answer.body)}`,
    );
  }
  return (answer.body as { id: string }).id;
}

/**
 * One control of a row. The record column and the actions render twice — in the
 * table and in the below-`md` record card — so the VISIBLE one is the target.
 */
function visible(page: Page, testId: string) {
  return page.locator(`[data-testid="${testId}"]:visible`);
}

/** The ids of the order rows, top to bottom, as the screen draws them. */
async function drawnOrder(page: Page): Promise<string[]> {
  const testIds = await page
    .getByTestId("project-order-table")
    .locator('[data-testid^="project-order-row-"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-testid") ?? ""),
    );
  // The record column renders once per row in the table and once in the
  // below-`md` card; keep the first occurrence of each id.
  return [
    ...new Set(testIds.map((id) => id.replace("project-order-row-", ""))),
  ];
}

async function openOrderFromList(page: Page): Promise<void> {
  await page.goto("/projects");
  await page.getByTestId("projects-order-link").click();
  await page.waitForURL(/\/projects\/order$/);
  await expect(
    page.getByRole("heading", { name: "Порядок показа" }),
  ).toBeVisible();
  await expect(page.getByTestId("project-order-save")).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.describe("030 EARS-5 — «Порядок показа» in the live admin", () => {
  test("030 EARS-5: an operator moves a project and saves the order, and the next read returns that order", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    await page.goto("/projects");
    const first = await createProjectViaApi(page, `Порядок А ${stamp}`);
    const second = await createProjectViaApi(page, `Порядок Б ${stamp}`);

    await openOrderFromList(page);
    await expect(visible(page, `project-order-row-${first}`)).toBeVisible();
    // Nothing moved yet: nothing to save.
    await expect(page.getByTestId("project-order-save")).toBeDisabled();
    await evidenceShot(page, "order-list");

    const before = await drawnOrder(page);
    const index = before.indexOf(second);
    expect(index).toBeGreaterThan(0);
    const expected = [...before];
    [expected[index - 1], expected[index]] = [
      expected[index]!,
      expected[index - 1]!,
    ];

    await visible(page, `project-order-up-${second}`).click();
    expect(await drawnOrder(page)).toEqual(expected);
    await expect(page.getByTestId("project-order-unsaved")).toBeVisible();
    await expect(page.getByTestId("project-order-save")).toBeEnabled();
    await evidenceShot(page, "order-unsaved");

    await page.getByTestId("project-order-save").click();
    await expect(page.getByTestId("project-order-saved")).toContainText(
      "Порядок сохранён.",
    );
    await expect(page.getByTestId("project-order-save")).toBeDisabled();
    await evidenceShot(page, "order-saved");

    // The saved order is what a fresh read answers.
    await page.reload();
    await expect(page.getByTestId("project-order-save")).toBeVisible();
    expect(await drawnOrder(page)).toEqual(expected);
  });

  test("030 EARS-5: a save on a list that changed meanwhile is refused with «Обновить», and nothing is retried", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    await page.goto("/projects");
    await createProjectViaApi(page, `Порядок В ${stamp}`);

    await openOrderFromList(page);
    const before = await drawnOrder(page);
    expect(before.length).toBeGreaterThan(1);
    await visible(page, `project-order-down-${before[0]}`).click();

    // Another operator creates a project: the order the screen holds is stale.
    const late = await createProjectViaApi(page, `Порядок Г ${stamp}`);

    await page.getByTestId("project-order-save").click();
    const stale = page.getByTestId("project-order-stale");
    await expect(stale).toContainText("Список изменился");
    await expect(stale).toContainText("Порядок не сохранён");
    await expect(page.getByTestId("project-order-save")).toBeDisabled();
    await evidenceShot(page, "order-stale");

    // «Обновить» re-reads: the new project is in, the local moves are gone.
    await page.getByTestId("project-order-refresh").click();
    await expect(stale).toHaveCount(0);
    await expect(visible(page, `project-order-row-${late}`)).toBeVisible();
    await expect(page.getByTestId("project-order-unsaved")).toHaveCount(0);
    const after = await drawnOrder(page);
    expect(after).toContain(late);
    // The refused save left the stored order as it was before the moves.
    expect(after.filter((id) => id !== late)).toEqual(before);
  });
});
