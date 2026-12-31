import { mkdir } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import {
  chooseEventClassification,
  fillDateTime,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { adminWrite } from "./support/admin-write";
import {
  expertNamesLoaded,
  linkExpert,
  openExpertsTab,
  seedExpert,
} from "./support/event-experts";
import {
  evidenceShot,
  setPalette as settlePalette,
} from "./support/evidence-shot";
import {
  searchRelationshipCombobox,
  selectRelationshipCombobox,
} from "./support/relationship-combobox";

/**
 * 012 EARS-7 (#1289), browser half — the REAL Refine → NestJS → Postgres path for
 * the event↔expert link editor.
 *
 * The API e2e suites (`apps/api/test/taxonomy/event-experts*.e2e-spec.ts`) prove
 * the contract against the API directly. This proves the operator-facing arc on
 * the running admin: sign in, open the «Эксперты» tab of a real event, link an
 * expert through the search-narrowed selector, watch the two server refusals that
 * only a second row can produce (an occupied slot and a duplicate pair) come back
 * as RU sentences, and retire/restore the link through the confirmations. The
 * reject branches for every field kind ride along and must surface RU inline
 * errors BEFORE any request leaves the browser.
 *
 * Dev-stand-gated + MANUAL like every other `apps/admin/e2e` flow spec — the
 * bootstrap provisions a real `platform_admin` against the stand's Zitadel and
 * throws when `IDP_*` is absent. Run against a booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3201 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     e2e/taxonomy-event-experts.spec.ts --config=playwright.flows.config.ts
 */

/**
 * `E2E_SHOT_DIR` opts into the approved-non-canvas `responsive-web` evidence
 * of 012 EARS-31 (`feature-012-event-expert-role-admin-v1`). An evidence run
 * goes on a fresh branch database, so it authors production-shaped names
 * without the uniqueness stamp an ordinary re-run needs.
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;

async function setPalette(page: Page, palette: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, palette);
  await page.waitForFunction((mode) => {
    const channels = getComputedStyle(document.body).backgroundColor.match(
      /[\d.]+/g,
    );
    if (!channels || channels.length < 3) return false;
    const [r, g, b] = channels.map(Number);
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    return mode === "dark" ? luminance < 128 : luminance >= 128;
  }, palette);
}

/** The four renders of one state: desktop/mobile × light/dark. */
async function shots(page: Page, name: string, both = true): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  const viewports = both
    ? ([
        ["desktop", { width: 1440, height: 900 }],
        ["mobile", { width: 390, height: 844 }],
      ] as const)
    : ([["desktop", { width: 1440, height: 900 }]] as const);
  for (const [device, size] of viewports) {
    await page.setViewportSize(size);
    for (const palette of ["light", "dark"] as const) {
      await setPalette(page, palette);
      await page.screenshot({
        path: path.join(SHOT_DIR, `${name}-${device}-${palette}.png`),
        fullPage: true,
        // A field just cleared of its error is still easing out of the error
        // tint; the capture records the settled state, not the transition.
        animations: "disabled",
      });
    }
  }
  await setPalette(page, "light");
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** The warnings «этого эксперта не видно на сайте» of the open panel. */
const warnings = (page: Page) =>
  page.locator('[data-testid^="event-expert-not-published-"]');

/** The link status badges: a retired link has one, an active link has none. */
const statusBadges = (page: Page) =>
  page.locator('[data-testid^="event-expert-status-"]');

/** A real event through the real 007 create form; returns its id. */
async function createEvent(page: Page, title: string): Promise<string> {
  await page.goto("/events/create");
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Кардиология");
  await fillDateTime(page.locator("#startsAt"), "2026-07-17T19:00");
  await page.locator("#durationMin").fill("90");
  await page.getByTestId("program-pdf").setInputFiles({
    name: "program.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF"),
  });
  await chooseEventClassification(page);
  await page.getByTestId("submit-event").click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  return page.url().split("/").pop()!;
}

/** A draft expert authored through the current structured-name form. */
async function createExpert(
  page: Page,
  familyName: string,
  givenName: string,
  patronymic: string,
): Promise<{ name: string; url: string }> {
  await page.goto("/experts/create");
  await page.getByTestId("expert-family-name").fill(familyName);
  await page.getByTestId("expert-given-name").fill(givenName);
  await page.getByTestId("expert-patronymic").fill(patronymic);
  await page.getByTestId("submit-expert").click();
  await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  return {
    name: `${familyName} ${givenName} ${patronymic}`,
    url: page.url(),
  };
}

/** Open the add dialog and choose an expert through the search-narrowed selector. */
async function openAddDialog(page: Page, expertName: string): Promise<void> {
  await page.getByTestId("event-expert-add").click();
  await page.getByTestId("event-expert-add-form").waitFor({ state: "visible" });
  // The narrowing runs on the API (`?q=`), not over a page held in the browser,
  // so the assertion is that the SERVER's answer reached the dropdown.
  await selectRelationshipCombobox(
    page,
    "event-expert-combobox",
    expertName.split(" ")[0]!,
    expertName,
  );
}

test.describe.configure({ mode: "serial" });

test.describe("012 EARS-7 — event↔expert links in the live admin", () => {
  test("EARS-22: an operator authors an event↔expert link from the expert endpoint through the same relationship panel", async ({
    page,
  }) => {
    await signInAsAdmin(page);

    const stamp = Date.now();
    const eventTitle = `Эфир для эксперта ${stamp}`;
    const expert = await createExpert(
      page,
      `Обратная-${stamp}`,
      "Связь",
      "Ильинична",
    );
    await createEvent(page, eventTitle);

    await page.goto(expert.url);
    await expect(
      page.getByTestId("tab-events"),
      "expert detail must expose the reverse Event↔Expert authoring surface",
    ).toBeVisible();
    await page.getByTestId("tab-events").click();
    await expect(page.getByTestId("event-experts-panel")).toBeVisible();
    await page.getByTestId("event-expert-add").click();
    await selectRelationshipCombobox(
      page,
      "event-expert-event-combobox",
      eventTitle,
      eventTitle,
    );
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("speaker");
    await page.getByTestId("event-expert-add-role").fill("Докладчик");
    await page.getByTestId("event-expert-add-position").fill("1");
    await page.getByTestId("event-expert-add-submit").click();

    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Эксперт привязан к мероприятию.",
    );
    await expect(page.getByTestId("event-experts-panel")).toContainText(
      eventTitle,
    );
    await expect(
      page.locator('[data-testid^="event-expert-program-role-"]'),
    ).toHaveText("Докладчик");
    // 012 EARS-32 — every row of the list is an active link: no status badge,
    // and the warning about the expert belongs to the event's tab only.
    await expect(statusBadges(page)).toHaveCount(0);
    await expect(warnings(page)).toHaveCount(0);
  });

  test("012 EARS-7: an operator links (EARS-31 role + caption), corrects, retires and restores an expert on a real event", async ({
    page,
  }) => {
    await signInAsAdmin(page);

    const stamp = Date.now();
    const tag = SHOT_DIR ? "" : `-${stamp}`;
    const firstExpert = await createExpert(
      page,
      `Смирнов${tag}`,
      "Павел",
      "Олегович",
    );
    const secondExpert = await createExpert(
      page,
      `Волкова${tag}`,
      "Ольга",
      "Николаевна",
    );
    const eventId = await createEvent(
      page,
      SHOT_DIR
        ? "Острый коронарный синдром: разбор клинических случаев"
        : `Кардиофорум ${stamp}`,
    );

    // ── Reach the editor through the chrome, on the event it belongs to ────
    await page.goto(`/events/${eventId}`);
    await page.getByTestId("tab-experts").click();
    await page.getByTestId("event-experts-panel").waitFor({ state: "visible" });
    await expect(page.getByTestId("event-experts-empty")).toBeVisible();
    // The retired rows stay hidden until asked for.
    await expect(
      page.getByTestId("event-experts-show-retired"),
    ).not.toBeChecked();

    // ── Reject branch: garbage never leaves the browser ────────────────────
    await page.getByTestId("event-expert-add").click();
    await page
      .getByTestId("event-expert-add-form")
      .waitFor({ state: "visible" });
    await page.getByTestId("event-expert-add-submit").click();
    // Nothing chosen, no role, no slot — three RU sentences, three fixes. The
    // programme role starts EMPTY (EARS-31): the operator must choose, and the
    // select offers exactly the closed pair — no free-text role exists.
    await expect(page.getByTestId("event-expert-add-program-role")).toHaveValue(
      "",
    );
    await expect(
      page.getByTestId("event-expert-add-program-role").locator("option"),
    ).toHaveText(["Выберите роль", "Докладчик", "Модератор"]);
    await expect(page.getByText("Выберите эксперта из списка.")).toBeVisible();
    await expect(
      page.getByText("Выберите роль: докладчик или модератор."),
    ).toBeVisible();
    await expect(
      page.getByTestId("event-expert-add-program-role"),
    ).toHaveAttribute("aria-invalid", "true");
    await shots(page, "admin-link-dialog-refused", false);
    await expect(
      page.getByText("Место — целое число от 0 до 32767."),
    ).toBeVisible();
    await expect(page.getByTestId("event-expert-add-form")).toBeVisible();

    // The optional caption over the 80-character bound is its own sentence.
    await page.getByTestId("event-expert-add-role").fill("х".repeat(81));
    await page.getByTestId("event-expert-add-position").fill("1");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(
      page.getByText("Слишком длинное значение", { exact: false }),
    ).toBeVisible();

    // The slot box is TEXT holding an integer: a word, a blank and an exponent
    // are one fix; over the cap is another. `Number(" ")` is 0 and `Number("1e3")`
    // is 1000, so both would otherwise pass as a slot nobody typed.
    await page.getByTestId("event-expert-add-role").fill("");
    for (const bad of ["не число", "   ", "1e3", "-1"]) {
      await page.getByTestId("event-expert-add-position").fill(bad);
      await page.getByTestId("event-expert-add-submit").click();
      await expect(
        page.getByText("Место — целое число от 0 до 32767."),
      ).toBeVisible();
    }
    await page.getByTestId("event-expert-add-position").fill("32768");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(
      page.getByText("Место не может быть больше 32767."),
    ).toBeVisible();
    await expect(page.getByTestId("event-expert-add-form")).toBeVisible();
    await page.keyboard.press("Escape");
    // Nothing was created by any refused submit.
    await expect(page.getByTestId("event-experts-empty")).toBeVisible();

    // ── Accept branch: the link is authored through the selector ───────────
    // Модератор with a caption above the name (EARS-31).
    await openAddDialog(page, firstExpert.name);
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("moderator");
    await page
      .getByTestId("event-expert-add-role")
      .fill("Заведующий кафедрой кардиологии");
    await page.getByTestId("event-expert-add-position").fill("1");
    await shots(page, "admin-link-dialog");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Эксперт привязан к мероприятию.",
    );
    const rows = page.getByTestId("event-experts-active").locator("section");
    const row = rows.filter({ hasText: firstExpert.name });
    await expect(rows).toHaveCount(1);
    await expect(
      row.locator('[data-testid^="event-expert-program-role-"]'),
    ).toHaveText("Модератор");
    await expect(row.locator('[data-testid^="event-expert-role-"]')).toHaveText(
      "Заведующий кафедрой кардиологии",
    );
    await expect(
      row.locator('[data-testid^="event-expert-status-"]'),
    ).toHaveCount(0);
    // 012 EARS-24 (#1607): after the cutover `event_experts` IS the single
    // source of an эфир's speakers — there is no legacy free-text list left to
    // map onto, so the row carries no mapping badge at all.
    await expect(row).not.toContainText("сопоставл");

    // ── Server refusal 1: the slot is taken (SPEAKER_POSITION_OCCUPIED) ────
    await openAddDialog(page, secondExpert.name);
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("speaker");
    await page.getByTestId("event-expert-add-position").fill("1");
    await page.getByTestId("event-expert-add-submit").click();
    // #1978: the refusal is said in the dialog, which stays open.
    await expect(page.getByTestId("event-expert-add-dialog")).toContainText(
      "Это место в списке спикеров уже занято",
    );
    await page.getByRole("button", { name: "Отмена" }).click();
    await expect(
      page.getByTestId("event-experts-active").locator("section"),
    ).toHaveCount(1);

    // ── Server refusal 2: the pair already exists (RELATIONSHIP_CONFLICT) ──
    await openAddDialog(page, firstExpert.name);
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("speaker");
    await page.getByTestId("event-expert-add-position").fill("2");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(page.getByTestId("event-expert-add-error")).toContainText(
      "Этот эксперт уже привязан к мероприятию",
    );
    await page.getByRole("button", { name: "Отмена" }).click();

    // Докладчик with NO caption: the caption is optional (EARS-31), and the
    // card shows the role with the caption labelled as not set.
    await openAddDialog(page, secondExpert.name);
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("speaker");
    await page.getByTestId("event-expert-add-position").fill("2");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Эксперт привязан к мероприятию.",
    );
    await expect(rows).toHaveCount(2);
    const secondRow = rows.filter({ hasText: secondExpert.name });
    await expect(
      secondRow.locator('[data-testid^="event-expert-program-role-"]'),
    ).toHaveText("Докладчик");
    await expect(
      secondRow.locator('[data-testid^="event-expert-role-"]'),
    ).toHaveText("—");
    await shots(page, "admin-link-list-roles");

    // ── Edit: the expert is a FACT; role, caption and slot are authored ────
    await row.locator('[data-testid^="event-expert-edit-"]').click();
    const editForm = page.locator('[data-testid$="-form"]').last();
    await editForm.waitFor({ state: "visible" });
    await expect(editForm).toContainText(firstExpert.name);
    await expect(
      page.getByText("Мероприятие и эксперта у существующей связи изменить", {
        exact: false,
      }),
    ).toBeVisible();
    // The edit opens on what is stored: Модератор and the caption.
    const editRole = editForm.locator('select[data-testid$="-program-role"]');
    const editCaption = editForm.locator('input[data-testid$="-role"]');
    await expect(editRole).toHaveValue("moderator");
    await expect(editCaption).toHaveValue("Заведующий кафедрой кардиологии");
    await shots(page, "admin-link-edit", false);
    await editRole.selectOption("speaker");
    await editCaption.fill("Профессор, д.м.н.");
    await editForm.locator('[data-testid$="-submit"]').click();
    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Изменения сохранены.",
    );
    await page.reload();
    await page.getByTestId("tab-experts").click();
    await expect(
      row.locator('[data-testid^="event-expert-program-role-"]'),
    ).toHaveText("Докладчик");
    await expect(row.locator('[data-testid^="event-expert-role-"]')).toHaveText(
      "Профессор, д.м.н.",
    );

    // ── Retire → restore round-trip, both behind an answered confirmation ──
    await row
      .locator('[data-testid^="event-expert-"][data-testid$="-retire"]')
      .click();
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
    await page
      .locator('[data-testid^="event-expert-"][data-testid$="-retire-submit"]')
      .click();
    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Связь отозвана.",
    );
    // The row leaves the active list but is NOT deleted — it is behind the toggle.
    await expect(rows).toHaveCount(1);
    await expect(row).toHaveCount(0);
    // The DS Switch keeps its input `sr-only` under the label that carries the
    // visible track, so a user's click lands on the LABEL — `check()` would aim
    // at the hidden input and be intercepted by the track it draws.
    const showRetired = page.getByTestId("event-experts-show-retired");
    await showRetired.locator("xpath=ancestor::label[1]").click();
    await expect(showRetired).toBeChecked();
    const retiredRow = page
      .getByTestId("event-experts-retired")
      .locator("section");
    await expect(retiredRow).toHaveCount(1);
    await expect(retiredRow).toContainText("Отозвана");

    await page
      .locator('[data-testid^="event-expert-"][data-testid$="-restore"]')
      .click();
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
    await page
      .locator('[data-testid^="event-expert-"][data-testid$="-restore-submit"]')
      .click();
    await expect(page.getByTestId("event-experts-notice")).toContainText(
      "Связь возвращена.",
    );
    await expect(rows).toHaveCount(2);
    await expect(
      row.locator('[data-testid^="event-expert-status-"]'),
    ).toHaveCount(0);
  });

  test("012 EARS-32: the tab warns at an unpublished expert with a link to the card and at no other row, the picker says it before linking, and the warning goes once the expert is published", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const eventId = await createEvent(page, `Тест метки эксперта ${stamp}`);
    const draft = await seedExpert(page, `Черновиков-${stamp}`);
    const live = await seedExpert(page, `Опубликованных-${stamp}`, {
      publish: true,
    });
    const withdrawn = await seedExpert(page, `Отозванных-${stamp}`);
    await linkExpert(page, eventId, live.id, 1);
    const link = await linkExpert(page, eventId, withdrawn.id, 2);
    await adminWrite(page, {
      path: `/v1/admin/event-experts/${link.id}/retire`,
      version: link.version,
    });

    await page.goto(`/events/${eventId}`);
    await openExpertsTab(page);
    const marks = warnings(page);
    const active = page.getByTestId("event-experts-active").locator("section");
    await expect(active).toHaveCount(1);

    // ── The picker says the state BEFORE linking, for the draft only ───────
    await page.getByTestId("event-expert-add").click();
    const published = await searchRelationshipCombobox(
      page,
      "event-expert-combobox",
      live.name.split(" ")[0]!,
    );
    await expect(
      published.getByRole("option", { name: live.name }),
    ).not.toContainText("Не на сайте");
    const panel = await searchRelationshipCombobox(
      page,
      "event-expert-combobox",
      draft.name.split(" ")[0]!,
    );
    const option = panel.getByRole("option", { name: draft.name });
    await expect(option).toContainText("Не на сайте");
    await evidenceShot(page, "expert-picker", {
      // The dialog remounts nothing on a width change, but the panel may close.
      prepare: async () => {
        await searchRelationshipCombobox(
          page,
          "event-expert-combobox",
          draft.name.split(" ")[0]!,
        );
        // The search is debounced: until it settles the previous list stands.
        await expect(panel.getByRole("option")).toHaveCount(1);
        await expect(option).toBeVisible();
      },
      fullPage: false,
      desktopWidth: 1280,
    });
    await option.click();
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("speaker");
    await page.getByTestId("event-expert-add-position").fill("3");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(active).toHaveCount(2);

    // ── The tab: the draft warns; the published and the retired do not ─────
    const draftRow = active.filter({ hasText: draft.name });
    await expect(marks).toHaveCount(1);
    const mark = draftRow.locator(
      '[data-testid^="event-expert-not-published-"]',
    );
    await expect(mark).toBeVisible();
    // Static page content: several such rows must not announce themselves.
    await expect(mark).toHaveAttribute("role", "note");
    await expect(
      mark.locator('[data-testid^="event-expert-card-link-"]'),
    ).toBeVisible();
    await expect(statusBadges(page)).toHaveCount(0);
    await page
      .getByTestId("event-experts-show-retired")
      .locator("xpath=ancestor::label[1]")
      .click();
    await expect(
      page.getByTestId("event-experts-retired").locator("section"),
    ).toHaveCount(1);
    await expect(marks).toHaveCount(1);
    await expect(statusBadges(page)).toHaveText(["Отозвана"]);
    await expertNamesLoaded(page);
    await evidenceShot(page, "experts-tab-marked", { desktopWidth: 1280 });
    // Reduced motion drops the colour fade a scan could otherwise catch midway.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const palette of ["light", "dark"] as const) {
      await settlePalette(page, palette);
      const { violations } = await new AxeBuilder({ page })
        .include('[data-testid="event-experts-panel"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`),
        `axe on the experts tab, ${palette}`,
      ).toEqual([]);
    }
    await settlePalette(page, "light");

    // ── The card, published there, and back: the mark is gone ──────────────
    await mark.locator('[data-testid^="event-expert-card-link-"]').click();
    await page.waitForURL(new RegExp(`/experts/${draft.id}$`));
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("experts-publish").click();
    await expect(page.getByTestId("publish-notice")).toBeVisible();
    await page.goBack();
    await page.waitForURL(new RegExp(`/events/${eventId}$`));
    await openExpertsTab(page);
    await expect(draftRow).toBeVisible();
    await expect(marks).toHaveCount(0);
    await expect(statusBadges(page)).toHaveCount(0);
    await expertNamesLoaded(page);
    await evidenceShot(page, "experts-tab-clear", { desktopWidth: 1280 });
  });

  test("012 EARS-32: an expert published in another browser tab loses the warning when the operator returns to this one", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const eventId = await createEvent(page, `Тест возврата ${stamp}`);
    const draft = await seedExpert(page, `Возвратов-${stamp}`);
    await linkExpert(page, eventId, draft.id, 1);
    await openExpertsTab(page);
    const marks = warnings(page);
    await expect(marks).toHaveCount(1);

    await adminWrite(page, {
      path: `/v1/admin/experts/${draft.id}/publish`,
      version: draft.version,
    });
    // What the browser fires when the operator comes back to this tab.
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(marks).toHaveCount(0);
  });

  test("012 EARS-7: a failed collection read shall render the RU error state, never a white screen (#1590)", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const eventId = await createEvent(
      page,
      `Эксперты — сбой чтения ${Date.now()}`,
    );

    // Fault injection at the transport: the failure under test is the BROWSER's
    // rendering of a read that has no answer. Refine's `result.data` substitutes
    // a frozen `{}` there, so a presence check against it reads "loaded" and the
    // panel then trips over `list.data` — the white screen of #1590 (the same
    // defect as #1428). Only the query's own `data` distinguishes the two states.
    await page.route("**/v1/admin/event-experts?**", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "injected read failure" }),
      });
    });

    await page.goto(`/events/${eventId}`);
    await page.getByTestId("tab-experts").click();
    await expect(page.getByTestId("event-experts-error")).toContainText(
      "Не удалось загрузить экспертов мероприятия.",
    );
    // The panel body never rendered, and the tab is still a live screen rather
    // than a blank document — an operator can read WHY and retry.
    await expect(page.getByTestId("event-experts-panel")).toHaveCount(0);
    await expect(page.getByTestId("tab-experts")).toBeVisible();
  });
});
