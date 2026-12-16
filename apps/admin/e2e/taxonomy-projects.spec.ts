import {
  chooseProjectDefaultAudience,
  chooseProjectStage,
} from "./support/event-classification";
import { expect, test } from "@playwright/test";
import { academyPublicLinkPrefix } from "./support/academy-origin";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { evidenceShot } from "./support/evidence-shot";
import {
  newLedger,
  removeSeed,
  seatCurator,
  seedProject,
} from "./support/project-page";

/**
 * 012 EARS-1 (#1283), browser half — the REAL Refine → NestJS → Postgres path.
 *
 * The API e2e suites prove the contract against the API directly. This proves the
 * operator-facing arc on the running admin: sign in, create a project, copy its
 * server-derived public link, find it through the block-tier list's INSTANT
 * search (#1297, EARS-23 — no «Применить», a removable chip, one «Сбросить
 * всё», a pager that omits rather than disables a control it cannot act on),
 * edit it, then upload and remove a cover. An over-long title is refused before
 * any request leaves the browser; no slug authoring control exists.
 *
 * Dev-stand-gated + MANUAL like every other `apps/admin/e2e` flow spec — the
 * bootstrap provisions a real `platform_admin` against the stand's Zitadel and
 * throws when `IDP_*` is absent. Run against a booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3201 ACADEMY_PUBLIC_ORIGIN=http://localhost:3001 \
 *   IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test e2e/taxonomy-projects.spec.ts \
 *     --config=playwright.flows.config.ts
 */

/** A tiny valid PNG (1×1, opaque) — the cover fixture, built in-process. */
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

test.describe.configure({ mode: "serial" });

test.describe("012 EARS-1 — project authoring in the live admin", () => {
  test("012 EARS-1: an operator creates, finds, edits and covers a project through the real admin", async ({
    page,
    context,
  }) => {
    await signInAsAdmin(page);

    // ── Reach the resource through the chrome, not by typing a URL ─────────
    await page.getByTestId("nav-projects").click();
    await page.waitForURL(/\/projects$/, { timeout: 20_000 });
    await expect(page.getByTestId("projects-filters")).toBeVisible();
    // The retired-rows toggle is OFF by default (Stage-A answer 4).
    await expect(
      page.getByTestId("projects-include-retired"),
    ).not.toBeChecked();

    // ── Reject branch: garbage input never leaves the browser ──────────────
    await page.getByTestId("projects-create").click();
    await page.waitForURL(/\/projects\/create$/, { timeout: 20_000 });
    await page.getByTestId("project-title").fill("x".repeat(161));
    await page.getByTestId("project-description").fill("");
    await page.getByTestId("submit-project").click();
    // RU inline errors, and we are still on the create screen.
    await expect(
      page.getByText("Слишком длинное значение", { exact: false }),
    ).toBeVisible();
    await expect(page.getByTestId("project-slug")).toHaveCount(0);
    expect(page.url()).toMatch(/\/projects\/create$/);

    // ── Accept branch: server-owned address and the counter ────────────────
    const title = `Школа кардиологии ${Date.now()}`;
    await page.getByTestId("project-title").fill(title);
    await expect(page.getByTestId("project-public-link-note")).toContainText(
      "Адрес сгенерирует сервер",
    );
    await page
      .getByTestId("project-description")
      .fill("Программа для практикующих кардиологов.");
    // The counter reports the remaining budget, not a truncation.
    await expect(page.getByText("осталось", { exact: false })).toBeVisible();
    await chooseProjectDefaultAudience(page);
    await chooseProjectStage(page);
    await page.getByTestId("submit-project").click();

    // ── The created row renders on its own detail page ─────────────────────
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const detailUrl = page.url();
    await expect(page.getByTestId("project-heading")).toHaveText(title);
    await expect(page.getByTestId("project-status")).toHaveText("Черновик");
    const publicUrl = await page.getByTestId("project-public-link").innerText();
    expect(
      publicUrl.startsWith(
        academyPublicLinkPrefix("projects", "shkola-kardiologii"),
      ),
      `${publicUrl} points at the project on the configured Academy origin`,
    ).toBe(true);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: ADMIN_ORIGIN,
    });
    await page.getByTestId("project-copy-public-link").click();
    await expect(page.getByTestId("project-copy-public-link")).toHaveText(
      "Ссылка скопирована",
    );
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(publicUrl);
    // «Основное» plus the «События» read direction EARS-6 added (#1288), and
    // «Публикация» now that EARS-5 gave it a command to show (#1287). Still no
    // empty placeholder tab anywhere.
    await expect(page.getByTestId("tab-main")).toBeVisible();
    await expect(page.getByTestId("tab-events")).toBeVisible();
    await expect(page.getByTestId("tab-publish")).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(6);

    // ── The block-tier list finds it by search, with no «Применить» ────────
    await page.getByTestId("back-to-list").click();
    await page.waitForURL(/\/projects$/, { timeout: 20_000 });
    // EARS-23: typing is the whole gesture. No Enter, no Apply — the bar
    // debounces and applies on its own, so the assertion below is the proof
    // that no submit control was needed.
    await page.getByRole("searchbox", { name: "Поиск" }).fill(title);
    await expect(
      page.getByRole("button", { name: "Применить", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByTestId("projects-table")).toContainText(title);
    // EARS-23: the applied set is a removable chip, and one control clears all.
    await expect(page.getByText("Выбрано:", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Сбросить всё" }).click();
    await expect(page.getByText("Выбрано:", { exact: false })).toHaveCount(0);
    await expect(page.getByRole("searchbox", { name: "Поиск" })).toHaveValue(
      "",
    );

    // ── EARS-16: single-action list ⇒ the ROW is the action ────────────────
    await expect(
      page.getByRole("columnheader", { name: "Действия" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("projects-total")).toBeVisible();

    // ── EARS-23: no dead-end pager ─────────────────────────────────────────
    // The DS `Pagination` block never renders a focusable control that does
    // nothing: it OMITS «Назад» on the first page and the whole pager while
    // there is a single page (`packages/design-system/src/blocks/pagination.tsx`).
    await expect(
      page.getByRole("button", { name: "Назад", exact: true }),
    ).toHaveCount(0);

    // ── Edit the same row (If-Match round-trip) ────────────────────────────
    await page.goto(detailUrl);
    const editedTitle = `${title} — правка`;
    await page.getByTestId("project-title").fill(editedTitle);
    await page.getByTestId("submit-project").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await expect(page.getByTestId("project-heading")).toHaveText(editedTitle);

    // ── Cover: upload, see the preview, then remove it ─────────────────────
    await page.setInputFiles("#cover", {
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });
    await expect(page.getByAltText("Обложка проекта")).toBeVisible();
    await page.getByTestId("submit-project").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.reload();
    // The stored (normalized) cover comes back from the server.
    await expect(page.getByAltText("Обложка проекта")).toBeVisible();

    await page.getByRole("button", { name: "убрать" }).click();
    await expect(page.getByAltText("Обложка проекта")).toHaveCount(0);
    await page.getByTestId("submit-project").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.reload();
    await expect(page.getByAltText("Обложка проекта")).toHaveCount(0);

    // ── Preflight refusal: a non-image is refused in the browser ───────────
    await page.setInputFiles("#cover", {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    await expect(page.getByTestId("project-cover-error")).toBeVisible();

    // The address remains visible but never becomes an authored mutation field.
    await expect(page.getByTestId("project-slug")).toHaveCount(0);
    await expect(page.getByTestId("project-public-link")).toHaveText(publicUrl);
  });
});

/**
 * 012 EARS-13/14 + 030 EARS-7 (#4656), browser half — the project leaves and
 * re-enters circulation from its «Публикация» tab through the §3.1
 * lifecycle-impact preview. The API half (428 without a token, 412 on a moved
 * world, the public reads dropping a retired project) is proven in
 * `apps/api/test/taxonomy/project-lifecycle.e2e-spec.ts`; this proves the
 * operator's arc on the running admin:
 *
 * - accept: the preview lists the project and its public organisation link,
 *   the confirm retires the SAME record (URL unchanged), restore brings it back
 *   as a draft with publish on offer again;
 * - reject: «Отмена» changes nothing; a preview another operator outdated is
 *   SHOWN as stale and re-read — the confirm is never auto-retried.
 *
 * The published project and its organisation are a production-shaped seed
 * (`support/project-page.ts`), removed after the run.
 */
test.describe("012 EARS-13/14 — project retire / restore in the live admin", () => {
  const ledger = newLedger("4656");

  test.afterAll(async () => {
    await removeSeed(ledger);
  });

  test("012 EARS-13: an operator withdraws a published project through the impact preview, a stale preview is re-read, and the same project comes back as a draft", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const project = await seedProject(ledger, {
      name: "Школа ревматологии",
      stage: "running",
      results: [{ kind: "school", title: "Школа ревматологии" }],
      organisations: [{ name: "Клиника суставов", role: "clinic" }],
    });
    const orgTitle = `Клиника суставов ${ledger.run}`;
    const detailUrl = `${ADMIN_ORIGIN}/projects/${project.id}`;

    await page.goto(detailUrl);
    await expect(page.getByTestId("project-status")).toHaveText("Опубликован");
    await page.getByTestId("tab-publish").click();
    // A published project has no publish left — only the withdrawal.
    await expect(page.getByTestId("projects-publish")).toHaveCount(0);
    await expect(page.getByTestId("project-restore")).toHaveCount(0);

    // ── Reject 1: the operator reads the consequences and cancels ──────────
    await page.getByTestId("project-retire").click();
    const dialog = page.getByTestId("project-retire-dialog");
    await expect(dialog).toContainText("Снять проект с публикации?");
    await expect(dialog.getByText(/удал/i)).toHaveCount(0);
    const rows = page.getByTestId("project-retire-affected-row");
    // The project itself and its public organisation link.
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    await expect(rows.filter({ hasText: project.title }).first()).toBeVisible();
    await expect(rows.filter({ hasText: orgTitle })).toHaveCount(1);
    // Each row names its kind in the admin's own nouns, never the wire kind.
    await expect(
      rows.filter({ hasText: orgTitle }).getByText("Связь: проект — организация"),
    ).toBeVisible();
    await expect(dialog.getByText(/project|↔/i)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("project-status")).toHaveText("Опубликован");

    // ── Reject 2: another operator moves the world under an open preview ───
    await page.getByTestId("tab-publish").click();
    await evidenceShot(page, "publish-tab-published");
    await page.getByTestId("project-retire").click();
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    await evidenceShot(page, "retire-preview", { fullPage: false });

    const otherTab = await page.context().newPage();
    await otherTab.goto(detailUrl);
    await otherTab.getByTestId("tab-partners").click();
    const linkRow = otherTab
      .getByTestId("project-partners-panel")
      .locator('[data-testid^="project-partner-row-"]')
      .filter({ hasText: orgTitle });
    const rowId = (await linkRow.getAttribute("data-testid"))!.replace(
      "project-partner-row-",
      "",
    );
    await otherTab.getByTestId(`project-partner-retire-${rowId}`).click();
    await otherTab
      .getByTestId(`project-partner-retire-${rowId}-submit`)
      .click();
    await expect(otherTab.getByTestId("project-partners-notice")).toContainText(
      "Связь снята.",
    );
    // The restore preview of that link (a published project, a published
    // organisation) names the link's state the way the panel does: «Снята».
    await otherTab
      .getByTestId("project-partners-show-retired")
      .locator("xpath=ancestor::label[1]")
      .click();
    await otherTab.getByTestId(`project-partner-restore-${rowId}`).click();
    const restoreRow = otherTab.getByTestId(
      `project-partner-restore-${rowId}-affected-row`,
    );
    await expect(restoreRow).toContainText("Связь: проект — организация");
    await expect(restoreRow).toContainText("Снята");
    await expect(restoreRow).not.toContainText("с публикации");
    await otherTab.close();

    await page.getByTestId("project-retire-submit").click();
    await expect(
      page.getByTestId("project-retire-stale"),
      "a stale preview must be SHOWN, not retried",
    ).toContainText("список затронутых записей обновлён");
    // The dialog stayed open on the NEW preview: the link is gone from it.
    await expect(dialog).toBeVisible();
    await expect(rows).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByTestId("project-status")).toHaveText("Опубликован");
    await evidenceShot(page, "retire-stale", { fullPage: false });

    // ── Reject 3: another tab edits the project itself. The re-read preview
    // is about the edited row, so the next confirm goes through (#1295) ─────
    const editTab = await page.context().newPage();
    await editTab.goto(detailUrl);
    await editTab.getByTestId("project-title").fill(`Правка ${ledger.run}`);
    await editTab.getByTestId("submit-project").click();
    await expect(editTab.getByTestId("update-saved")).toBeVisible();
    await editTab.close();
    await page.getByTestId("project-retire-submit").click();
    await expect(rows.filter({ hasText: "Правка" })).toHaveCount(1);
    await expect(page.getByTestId("project-retire-stale")).toBeVisible();

    // ── Accept: the honest confirmation retires the same record ────────────
    await page.getByTestId("project-retire-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Проект снят с публикации.",
    );
    await expect(page.getByTestId("project-status")).toHaveText(
      "Снят с публикации",
    );
    expect(page.url()).toBe(detailUrl);
    await expect(page.getByTestId("project-retire")).toHaveCount(0);
    await evidenceShot(page, "publish-tab-retired");

    // ── Restore: the SAME project returns as a draft ───────────────────────
    await page.getByTestId("project-restore").click();
    const restoreDialog = page.getByTestId("project-restore-dialog");
    await expect(restoreDialog).toContainText("Вернуть проект в работу?");
    await expect(
      page.getByTestId("project-restore-affected-empty"),
    ).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("project-restore-submit").click();
    await expect(restoreDialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Проект возвращён в работу как черновик.",
    );
    await expect(page.getByTestId("project-status")).toHaveText("Черновик");
    await expect(page.getByTestId("projects-publish")).toBeVisible();
    expect(page.url()).toBe(detailUrl);

    // ── A never-published draft: withdrawing it changes no public page ─────
    await page.getByTestId("project-retire").click();
    await expect(dialog).toContainText("Проект сейчас не опубликован.");
    await expect(page.getByTestId("project-retire-affected-empty")).toBeVisible(
      { timeout: 20_000 },
    );
    await expect(dialog).not.toContainText("исчезнет с публичных страниц");
    await evidenceShot(page, "draft-retire-preview", { fullPage: false });
    await page.getByTestId("project-retire-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Черновик снят",
    );
    await expect(page.getByTestId("project-status")).toHaveText(
      "Снят с публикации",
    );

    // ── One lifecycle notice at a time: whichever control on the tab acts
    // next, its outcome replaces the previous action's notice ──────────────
    const restoreNotice = "Проект возвращён в работу как черновик.";
    await page.getByTestId("project-restore").click();
    await expect(
      page.getByTestId("project-restore-affected-empty"),
    ).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("project-restore-submit").click();
    await expect(restoreDialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      restoreNotice,
    );
    await expect(page.getByTestId("project-status")).toHaveText("Черновик");

    // A refused publish: its refusal is the one message on the tab.
    await page.getByTestId("projects-publish").click();
    await expect(page.getByTestId("publish-blocker-curator")).toBeVisible();
    await expect(
      page.getByTestId("transition-notice"),
      "the restore notice must not sit beside the publish refusal",
    ).toHaveCount(0);

    // A curator seated, the publish goes through: «опубликован» alone.
    await seatCurator(ledger, project.id);
    await page.getByTestId("projects-publish").click();
    await expect(page.getByTestId("publish-notice")).toContainText(
      "Проект опубликован.",
    );
    await expect(page.getByTestId("project-status")).toHaveText("Опубликован");
    await expect(page.getByTestId("publish-error")).toHaveCount(0);
    await expect(
      page.getByTestId("transition-notice"),
      "the restore notice must not outlive the publish that followed it",
    ).toHaveCount(0);

    // And back: a retire after the publish leaves only its own notice.
    await page.getByTestId("project-retire").click();
    await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("project-retire-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Проект снят с публикации.",
    );
    await expect(
      page.getByTestId("publish-notice"),
      "the publish notice must not outlive the retire that followed it",
    ).toHaveCount(0);
  });
});
