import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_ORIGIN,
  bootstrapAdminSession,
  bootstrapDoctorSession,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { evidenceShot } from "./support/evidence-shot";
import {
  linkExpertToProject,
  newLedger,
  portal,
  removeSeed,
  seedColumn,
  seedExpert,
  seedProject,
  seedSeriesLesson,
  seedSpeakerEvent,
} from "./support/project-page";
import { visible } from "./support/visible";

/**
 * 012 EARS-19/20/23 — real Refine → NestJS → Postgres expert authoring, plus the
 * block-tier expert LIST (#1297): instant search and facets, a removable applied
 * chip with one «Сбросить всё», and a pager whose non-actionable control is
 * disabled rather than dead.
 * Manual dev-stand flow; no mocked directory or mutation response is used.
 */

const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

async function openExpertCreate(page: Page): Promise<void> {
  await page.goto("/experts/create");
  await page.waitForURL(/\/experts\/create$/);
  await expect(
    page.getByRole("combobox", { name: "Пользователь" }),
  ).toBeEnabled({ timeout: 20_000 });
}

async function selectUser(page: Page, identifier: string): Promise<void> {
  await page.getByRole("combobox", { name: "Пользователь" }).click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Поиск пользователя" })
    .fill(identifier);
  await page.getByText(identifier, { exact: true }).click();
}

async function fillRequiredNames(
  page: Page,
  familyName: string,
  givenName = "Иван",
  patronymic = "Сергеевич",
): Promise<void> {
  await page.getByTestId("expert-family-name").fill(familyName);
  await page.getByTestId("expert-given-name").fill(givenName);
  await page.getByTestId("expert-patronymic").fill(patronymic);
}

test.describe.configure({ mode: "serial" });

test.describe("012 EARS-19/20 — Expert authoring", () => {
  test("EARS-20: name validation, Latin edits and photo rejection remain enforced", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openExpertCreate(page);

    // Reject every changed free-text kind: both required boxes and the shared
    // 80-character name-part bound render RU inline before a request leaves.
    await page.getByTestId("submit-expert").click();
    await expect(page.getByText("Обязательное поле.")).toHaveCount(2);
    await fillRequiredNames(
      page,
      "Я".repeat(81),
      "И".repeat(81),
      "О".repeat(81),
    );
    await page.getByTestId("submit-expert").click();
    await expect(
      page.getByText("Слишком длинное значение — сократите текст."),
    ).toHaveCount(3);

    // Accept Cyrillic names (no mask), optional patronymic, and a standalone
    // Expert: the closed User selector remains deliberately empty.
    const familyName = `Петров-${Date.now()}`;
    await fillRequiredNames(page, familyName, "Иван", "Сергеевич");
    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });

    // Latin is equally valid free name text, and the retained MediaDropzone still
    // rejects a non-image in the browser.
    await page.getByTestId("expert-family-name").fill("Petrov-Smirnov");
    await page.getByTestId("submit-expert").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.setInputFiles("#photo", {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    await expect(page.getByTestId("expert-photo-error")).toBeVisible();
    await page.setInputFiles("#photo", {
      name: "photo.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });
    await expect(page.getByAltText("Фото эксперта")).toBeVisible();
  });

  test("EARS-23: the expert list applies search and facets instantly, and one control undoes them", async ({
    page,
  }) => {
    await signInAsAdmin(page);

    // A row the search can actually find — created through the real form, so
    // this asserts the list against a record the API just produced.
    await openExpertCreate(page);
    const familyName = `Списочный-${Date.now()}`;
    await fillRequiredNames(page, familyName);
    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });

    // ── Reach the list through the chrome, not by typing a URL ─────────────
    await page.getByTestId("nav-experts").click();
    await page.waitForURL(/\/experts$/, { timeout: 20_000 });
    await expect(page.getByTestId("experts-filters")).toBeVisible();
    // The retired-rows toggle is OFF by default (Stage-A answer 4).
    await expect(page.getByTestId("experts-include-retired")).not.toBeChecked();
    // EARS-16: single-action list ⇒ the ROW is the action, so no «Действия».
    await expect(
      page.getByRole("columnheader", { name: "Действия" }),
    ).toHaveCount(0);

    // ── EARS-23: typing IS the gesture — no Enter, no «Применить» ──────────
    await page.getByRole("searchbox", { name: "Поиск" }).fill(familyName);
    await expect(
      page.getByRole("button", { name: "Применить", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByTestId("experts-table")).toContainText(familyName);
    await expect(page.getByText("Выбрано:", { exact: false })).toBeVisible();
    await expect(page.getByTestId("experts-total")).toBeVisible();

    // ── EARS-23: the state facet applies on change, not on submit ──────────
    await page.getByTestId("experts-status").selectOption("published");
    // The draft just created leaves the result set the moment the facet moves.
    await expect(page.getByTestId("experts-table")).not.toContainText(
      familyName,
    );

    // ── EARS-23: ONE control clears the whole applied set ─────────────────
    // Exactly one in the toolbar. (The empty state, when the facet leaves no
    // rows, offers the same reset as its own way out — that is the way OUT of
    // an empty result, not a second toolbar control.)
    const expertsResetAll = page
      .getByTestId("experts-filters")
      .getByRole("button", { name: "Сбросить всё" });
    await expect(expertsResetAll).toHaveCount(1);
    await expertsResetAll.click();
    await expect(page.getByText("Выбрано:", { exact: false })).toHaveCount(0);
    await expect(page.getByRole("searchbox", { name: "Поиск" })).toHaveValue(
      "",
    );
    await expect(page.getByTestId("experts-status")).toHaveValue("");

    // ── EARS-23: no dead-end pager ─────────────────────────────────────────
    // The DS `Pagination` block omits «Назад» on the first page and the whole
    // pager while there is a single page, rather than rendering a focusable
    // control that does nothing.
    await expect(
      page.getByRole("button", { name: "Назад", exact: true }),
    ).toHaveCount(0);

    // ── EARS-16: the whole ROW opens the record ───────────────────────────
    await page.getByRole("searchbox", { name: "Поиск" }).fill(familyName);
    await visible(
      page.getByTestId("experts-table").getByText(familyName, { exact: false }),
    ).click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await expect(page.getByTestId("expert-heading")).toContainText(familyName);
  });

  test("EARS-19: an existing User links explicitly, duplicate ownership returns RU 409, and unlink persists", async ({
    page,
    context,
  }) => {
    const candidate = await bootstrapDoctorSession(ADMIN_ORIGIN);
    const admin = await bootstrapAdminSession(ADMIN_ORIGIN);
    await signInAsAdmin(page, admin);

    // Closing an already-empty server-backed selector repeats the empty query.
    // It must remain the settled no-User value instead of entering a loading
    // state that no changed query can complete (#1626).
    await openExpertCreate(page);
    const emptyUserSelector = page.getByRole("combobox", {
      name: "Пользователь",
    });
    await emptyUserSelector.click();
    await page.keyboard.press("Escape");
    await expect(emptyUserSelector).toContainText("Без учётной записи");
    await expect(emptyUserSelector).toBeEnabled();

    // Open two forms before either mutation: both receive the same eligible User.
    // The second becomes intentionally stale after the first link and exercises
    // the real transaction-level duplicate-owner refusal.
    const stalePage = await context.newPage();
    await openExpertCreate(stalePage);

    await fillRequiredNames(page, `Связанный-${Date.now()}`);
    await selectUser(page, candidate.email);
    await expect(page.getByTestId("expert-user-unlink")).toBeVisible();
    await fillRequiredNames(
      stalePage,
      `Конфликт-${Date.now()}`,
      "Мария",
      "Ивановна",
    );
    await selectUser(stalePage, candidate.email);

    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await stalePage.getByTestId("submit-expert").click();
    await expect(stalePage.getByTestId("create-error")).toContainText(
      "Этот пользователь уже связан с другим экспертом. Ничего не изменилось — обновите страницу и выберите другого.",
    );
    await expect(stalePage).toHaveURL(/\/experts\/create$/);

    await page.getByTestId("expert-user-unlink").click();
    await expect(page.getByTestId("expert-user-unlink")).toHaveCount(0);
    await page.getByTestId("submit-expert").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Пользователь" }),
    ).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByTestId("expert-user-unlink")).toHaveCount(0);
  });

  test("EARS-23: the operator explicitly loads page 2 and selects its eligible User", async ({
    page,
  }) => {
    const searchPrefix = `page-${Date.now()}`;
    const candidates = await Promise.all(
      Array.from({ length: 26 }, () =>
        bootstrapDoctorSession(ADMIN_ORIGIN, searchPrefix),
      ),
    );
    const candidateEmails = candidates.map((candidate) => candidate.email);
    await signInAsAdmin(page);
    await openExpertCreate(page);

    const selector = page.getByRole("combobox", { name: "Пользователь" });
    await selector.click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("combobox", { name: "Поиск пользователя" })
      .fill(searchPrefix);
    const loadMore = page.getByRole("button", {
      name: "Загрузить ещё пользователей",
    });
    await expect(loadMore).toBeVisible({ timeout: 20_000 });

    // The page-2 candidate is READ OFF page 1 rather than predicted from a
    // client-side sort (#1669). The picker orders by `displayName → identifier →
    // id` under the database's own collation; the spec used to guess the last
    // row by `Array.sort(localeCompare)`, which disagrees with that collation on
    // the hyphens these generated addresses are full of, so the "candidate" it
    // named was frequently already on page 1 and the assertion that it appears
    // after «Загрузить ещё» could never pass. Whichever seeded address page 1
    // did NOT render is, by definition, behind the pagination — that is the
    // subject, and it is exact regardless of how the server sorts.
    const pageOneRendering = await dialog.innerText();
    const pageTwoCandidate = candidateEmails.find(
      (email) => !pageOneRendering.includes(email),
    );
    if (!pageTwoCandidate) {
      throw new Error(
        "every seeded candidate rendered on page 1 — the seed no longer exceeds one picker page",
      );
    }
    await expect(page.getByText(pageTwoCandidate, { exact: true })).toHaveCount(
      0,
    );

    await loadMore.click();
    await expect(
      page.getByText(pageTwoCandidate, { exact: true }),
    ).toBeVisible();
    await page.getByText(pageTwoCandidate, { exact: true }).click();
    await expect(page.getByTestId("expert-user-unlink")).toBeVisible();
    await expect(selector).toContainText(pageTwoCandidate);

    await fillRequiredNames(page, `Страница-${Date.now()}`);
    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: /Пользователь/ }),
    ).toContainText(pageTwoCandidate, { timeout: 20_000 });
  });

  /**
   * 012 EARS-5 (#1287), expert half — the REFUSE-then-accept arc, which is the
   * one an operator actually meets: a card is created from names alone, and a
   * published expert needs the position or the regalia too (#4798).
   *
   * The refusal leg is the point of this spec. The server answers
   * `PUBLISH_REQUIREMENTS_NOT_MET`, and what must reach the screen is the RU
   * item NAMING the one gap and the way to its field — never the wire code,
   * never an optional field, and never the generic «проверьте поля». The card
   * must still be a draft afterwards: a refused publish changes nothing. The
   * same rule then refuses a save of the published card, at the same field, and
   * lets a photo through while the workplace and the biography are empty.
   */
  test("012 EARS-5: an incomplete expert is refused with the RU sentence naming what is missing, and publishes once it is complete", async ({
    page,
  }) => {
    await signInAsAdmin(page);

    // ── A card with names and nothing else: valid to CREATE, not to publish ──
    const familyName = `Публикационов-${Date.now()}`;
    await openExpertCreate(page);
    await fillRequiredNames(page, familyName);
    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const detailUrl = page.url();
    await expect(page.getByTestId("expert-status")).toHaveText("Черновик");

    // ── Refuse: the sentence names the fields, and the state does not move ───
    await page.getByTestId("tab-publish").click();
    await expect(page.getByTestId("experts-publish")).toBeVisible();
    await page.getByTestId("experts-publish").click();
    const refusal = page.getByTestId("publish-error");
    await expect(refusal).toBeVisible();
    await expect(
      page.getByTestId("publish-blockers").locator("li"),
    ).toHaveCount(1);
    await expect(refusal).toContainText("Должность или регалии");
    await expect(refusal).not.toContainText(/место работы|биографи/iu);
    // No wire code ever reaches the operator.
    await expect(refusal).not.toContainText("PUBLISH_REQUIREMENTS_NOT_MET");
    // Nothing changed: still a draft, still offering the same command.
    await expect(page.getByTestId("expert-status")).toHaveText("Черновик");
    await expect(page.getByTestId("experts-publish")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("expert-status")).toHaveText("Черновик");

    // ── The refusal opens the form on the field it names ─────────────────────
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("experts-publish").click();
    await page.getByTestId("publish-blocker-professionalRole-open").click();
    const position = page.getByTestId("expert-professional-role");
    const eitherError = page.getByRole("alert").filter({
      hasText:
        "Для публикации заполните должность или регалии — хотя бы одно из двух.",
    });
    await expect(position).toHaveAttribute("aria-invalid", "true");
    await expect(eitherError).toBeVisible();
    await expect(position).toBeFocused();
    // The regalia answer the same gap, so typing them clears the mark.
    await page.getByTestId("expert-credentials").fill("К. м. н.");
    await expect(eitherError).toHaveCount(0);
    await page.getByTestId("expert-credentials").fill("");

    // ── The position alone is enough to publish ──────────────────────────────
    await position.fill("Кардиолог");
    await page.getByTestId("submit-expert").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();

    await page.getByTestId("tab-publish").click();
    await page.getByTestId("experts-publish").click();
    await expect(page.getByTestId("publish-notice")).toBeVisible();
    await expect(page.getByTestId("expert-status")).toHaveText("Опубликован");
    await expect(page.getByTestId("experts-publish")).toHaveCount(0);

    // ── A published card without workplace and biography accepts a photo ─────
    await page.getByTestId("tab-main").click();
    await page.setInputFiles("#photo", {
      name: "expert.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });
    await page.getByTestId("submit-expert").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await expect(page.getByAltText("Фото эксперта")).toBeVisible();

    // ── …and refuses to lose its only position, at that field ────────────────
    await position.fill("");
    await page.getByTestId("submit-expert").click();
    await expect(page.getByTestId("update-error")).toBeFocused();
    await expect(position).toHaveAttribute("aria-invalid", "true");
    await expect(eitherError).toBeVisible();
    await page.reload();
    await expect(position).toHaveValue("Кардиолог");
    // The SAME record: publishing does not re-create the card or move its address.
    expect(page.url()).toBe(detailUrl);
  });
});

/**
 * 012 EARS-13/14 (#1295, #1296), browser half — the expert leaves and re-enters
 * circulation from the «Публикация» tab through the §3.1 lifecycle-impact
 * preview, and the Academy event page stops naming the person. Every other
 * public read and every refusal code is proven in
 * `apps/api/test/taxonomy/expert-lifecycle.e2e-spec.ts`.
 */
test.describe("012 EARS-13/14 — expert retire / restore in the live admin", () => {
  const ledger = newLedger("1295");

  test.afterAll(async () => {
    await removeSeed(ledger);
  });

  test("012 EARS-13: an operator withdraws a published expert through the impact preview, a stale preview is re-read, and the same card comes back as a draft", async ({
    page,
  }) => {
    const expert = await seedExpert(ledger, "Снимаемая");
    const project = await seedProject(ledger, {
      name: "Школа ревматологии",
      stage: "running",
      results: [{ kind: "school", title: "Школа ревматологии" }],
    });
    await linkExpertToProject(expert.id, project.id, "member");
    const event = await seedSpeakerEvent(ledger, expert.id, "Разбор случая");
    const column = await seedColumn(ledger, expert.id, "Колонка о суставах");
    const lead = await seedExpert(ledger, "Ведущая");
    const lesson = await seedSeriesLesson(
      ledger,
      expert.id,
      lead.id,
      project.id,
      "Когда менять терапию",
    );
    const publicPage = `${portal()}/webinars/${event.slug}`;

    const visitor = await page.context().newPage();
    await visitor.goto(publicPage);
    await expect(visitor.getByText("Снимаемая").first()).toBeVisible();

    await signInAsAdmin(page);
    const detailUrl = `${ADMIN_ORIGIN}/experts/${expert.id}`;
    await page.goto(detailUrl);
    await expect(page.getByTestId("expert-status")).toHaveText("Опубликован");
    await page.getByTestId("tab-publish").click();
    await expect(page.getByTestId("expert-restore")).toHaveCount(0);
    await evidenceShot(page, "publish-tab-published");

    // ── Reject 1: the operator reads the consequences and cancels ──────────
    await page.getByTestId("expert-retire").click();
    const dialog = page.getByTestId("expert-retire-dialog");
    await expect(dialog).toContainText("Снять эксперта с публикации?");
    await expect(dialog.getByText(/удал/i)).toHaveCount(0);
    const rows = page.getByTestId("expert-retire-affected-row");
    // The person, the event page, the project with the role, the column
    // and the lesson whose series shows the person.
    await expect(rows).toHaveCount(5);
    await expect(rows.filter({ hasText: column.title })).toHaveCount(1);
    await expect(rows.filter({ hasText: lesson.title })).toContainText("Урок");
    await expect(rows.filter({ hasText: event.title })).toHaveCount(1);
    await expect(rows.filter({ hasText: project.title })).toContainText(
      "участник",
    );
    await expect(dialog.getByText(/expert|project|↔/i)).toHaveCount(0);
    // Events can run to dozens, so they close the list (012-design §3.1).
    await expect(rows.nth(1)).toContainText(project.title);
    await expect(rows.last()).toContainText(event.title);
    await evidenceShot(page, "retire-preview", {
      fullPage: false,
      // At phone width the list scrolls; the lesson is near its end.
      prepare: () =>
        rows.filter({ hasText: lesson.title }).scrollIntoViewIfNeeded(),
    });
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("expert-status")).toHaveText("Опубликован");

    // ── Reject 2: another tab edits the card under an open preview ─────────
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("expert-retire").click();
    await expect(rows).toHaveCount(5);
    const otherTab = await page.context().newPage();
    await otherTab.goto(detailUrl);
    await otherTab
      .getByTestId("expert-professional-role")
      .fill("Ревматолог, заведующая отделением");
    await otherTab.getByTestId("submit-expert").click();
    await expect(otherTab.getByTestId("update-saved")).toBeVisible();
    await otherTab.close();

    await page.getByTestId("expert-retire-submit").click();
    await expect(
      page.getByTestId("expert-retire-stale"),
      "a stale preview must be SHOWN, not retried",
    ).toContainText("список затронутых записей обновлён");
    await expect(dialog).toBeVisible();
    await expect(rows).toHaveCount(5);
    await expect(page.getByTestId("expert-status")).toHaveText("Опубликован");
    await evidenceShot(page, "retire-stale", { fullPage: false });

    // ── Accept: the re-read preview confirms against the edited card, which
    // is withdrawn, and the event page drops the person ────────────────────
    await page.getByTestId("expert-retire-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Эксперт снят с публикации.",
    );
    await expect(page.getByTestId("expert-status")).toHaveText(
      "Снят с публикации",
    );
    expect(page.url()).toBe(detailUrl);
    await expect(page.getByTestId("expert-retire")).toHaveCount(0);
    await evidenceShot(page, "publish-tab-retired");
    await visitor.reload();
    await expect(visitor.getByRole("heading", { level: 1 })).toContainText(
      event.title,
    );
    await expect(visitor.getByText("Снимаемая")).toHaveCount(0);
    await visitor.close();

    // ── Restore: the SAME card returns as a draft ──────────────────────────
    await page.getByTestId("expert-restore").click();
    const restoreDialog = page.getByTestId("expert-restore-dialog");
    await expect(restoreDialog).toContainText("Вернуть эксперта в работу?");
    await expect(
      page.getByTestId("expert-restore-affected-empty"),
    ).toBeVisible();
    await evidenceShot(page, "restore-preview", { fullPage: false });
    await page.getByTestId("expert-restore-submit").click();
    await expect(restoreDialog).toHaveCount(0);
    await expect(page.getByTestId("transition-notice")).toContainText(
      "Эксперт возвращён в работу как черновик.",
    );
    await expect(page.getByTestId("expert-status")).toHaveText("Черновик");
    expect(page.url()).toBe(detailUrl);
    await evidenceShot(page, "publish-tab-restored");

    // ── One notice at a time: a publish replaces the restore notice ────────
    await page.getByTestId("experts-publish").click();
    await expect(page.getByTestId("publish-notice")).toBeVisible();
    await expect(page.getByTestId("transition-notice")).toHaveCount(0);
  });

  test("012 EARS-13: a confirm on a card another tab has already withdrawn is refused at once, and the card then shows the state and the action the server has", async ({
    page,
  }) => {
    const expert = await seedExpert(ledger, "Двойная");
    await signInAsAdmin(page);
    const detailUrl = `${ADMIN_ORIGIN}/experts/${expert.id}`;
    const otherTab = await page.context().newPage();
    for (const tab of [page, otherTab]) {
      await tab.goto(detailUrl);
      await tab.getByTestId("tab-publish").click();
      await tab.getByTestId("expert-retire").click();
      await expect(tab.getByTestId("expert-retire-submit")).toBeEnabled();
    }
    await otherTab.getByTestId("expert-retire-submit").click();
    await expect(otherTab.getByTestId("transition-notice")).toBeVisible();
    await otherTab.close();

    let impactReads = 0;
    page.on("request", (request) => {
      if (request.url().includes("lifecycle-impact")) impactReads += 1;
    });
    await page.getByTestId("expert-retire-submit").click();
    await expect(page.getByTestId("transition-error")).toContainText(
      "Карточка эксперта уже в другом состоянии — ничего не изменилось.",
      { timeout: 2_000 },
    );
    await expect(page.getByTestId("expert-retire-dialog")).toHaveCount(0);
    expect(impactReads, "a refused re-read is never retried").toBe(1);

    // No page reload: the card is read again, so what it offers can be done.
    await expect(page.getByTestId("expert-status")).toHaveText(
      "Снят с публикации",
    );
    await expect(page.getByTestId("expert-retire")).toHaveCount(0);
    await expect(page.getByTestId("transition-error")).toBeVisible();
    await evidenceShot(page, "retire-other-tab");
    await page.getByTestId("expert-restore").click();
    await page.getByTestId("expert-restore-submit").click();
    await expect(page.getByTestId("expert-status")).toHaveText("Черновик");
    await expect(page.getByTestId("transition-error")).toHaveCount(0);

    // This draft has been on the site before, so its dialog must not say the
    // card was never published.
    await page.getByTestId("expert-retire").click();
    await expect(page.getByTestId("expert-retire-dialog")).toContainText(
      "Карточка сейчас не опубликована.",
    );
    await expect(page.getByTestId("expert-retire-submit")).toBeEnabled();
    await evidenceShot(page, "retire-draft-preview", { fullPage: false });
  });

  test("012 EARS-13: the sole curator of a published project is not withdrawn, and the refusal links the project", async ({
    page,
  }) => {
    const expert = await seedExpert(ledger, "Кураторова");
    const project = await seedProject(ledger, {
      name: "Клуб ревматологов",
      stage: "running",
      results: [{ kind: "club", title: "Клуб ревматологов" }],
    });
    await linkExpertToProject(expert.id, project.id, "curator");

    await signInAsAdmin(page);
    await page.goto(`/experts/${expert.id}`);
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("expert-retire").click();
    await expect(
      page
        .getByTestId("expert-retire-affected-row")
        .filter({ hasText: project.title }),
    ).toContainText("куратор");
    await page.getByTestId("expert-retire-submit").click();

    const refusal = page.getByTestId("transition-error");
    await expect(refusal).toContainText("единственный куратор");
    await expect(
      page.getByTestId("expert-curated-projects").getByRole("link"),
    ).toHaveText([project.title]);
    await expect(page.getByTestId("expert-status")).toHaveText("Опубликован");
    await evidenceShot(page, "retire-sole-curator");
    await refusal.getByRole("link", { name: project.title }).click();
    await expect(page.getByTestId("project-heading")).toHaveText(project.title);
  });

  test("012 EARS-14: a card whose content the editors removed is refused a restore with its own sentence", async ({
    page,
  }) => {
    const expert = await seedExpert(ledger, "Удалённая", {
      contentRemoved: true,
    });
    await signInAsAdmin(page);
    await page.goto(`/experts/${expert.id}`);
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("expert-restore").click();
    await page.getByTestId("expert-restore-submit").click();
    await expect(page.getByTestId("transition-error")).toContainText(
      "удалены редакцией",
    );
    await expect(page.getByTestId("expert-status")).toHaveText(
      "Снят с публикации",
    );
    await evidenceShot(page, "restore-content-removed");
  });
});
