import {
  chooseProjectDefaultAudience,
  chooseProjectStage,
} from "../support/event-classification";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PROJECT_DESCRIPTION_MAX } from "@ds/schemas";
import {
  bootstrapAdminSession,
  chooseEventClassification,
  createPublishedEvent,
  eventSlugFromRoster,
  fillDateTime,
  totpCode,
} from "@ds/e2e/admin-events";
import { registerDoctorThroughPlatform } from "../support/congress-roster";
import {
  congressAuthor,
  openOralIntake,
  sendOralSubmission,
} from "../support/congress-submissions";
import { selectRelationshipCombobox } from "../support/relationship-combobox";
import { removeTelegramPosts, seedTelegramPosts } from "../support/feed-posts";
import {
  removeVkSources,
  restoreVkCallsThisMonth,
  seedVkEntries,
  seedVkSource,
  setVkCallsThisMonth,
} from "../support/feed-vk";

/**
 * 007 EARS-11 — axe-core WCAG 2 A/AA scan of the admin event surface (the runtime
 * twin of the CI `playwright-axe` BLOCK gate, which scans the DS primitives via
 * the showcase; this retargets it onto the admin composition). Scanned in the
 * light theme — the only theme the wave-1 admin renders (no toggle, see THEMES).
 * Dev-stand-gated like the BDD suite — it provisions a real platform_admin
 * session. The settled token fact it guards: text on `bg-card` uses card-safe AA
 * tokens (`text-primary-action`), never `text-primary`.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
// The wave-1 admin app is LIGHT-ONLY: it wires no theme toggle, so `<html>` never
// gets `.dark` and the operator only ever sees the light theme — the only
// reachable state to scan here. The DS dark-theme tokens are already covered by
// the showcase `playwright-axe` BLOCK gate (both themes). A dark admin theme is a
// wave-2 affordance (add the toggle → re-enable `"dark"` here).
const THEMES = ["light"] as const;
const ORIGIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3200";

/**
 * Sign a freshly provisioned `platform_admin` all the way INTO admin.
 *
 * Since 011 that is two steps, not one: primary auth issues no session, and the
 * forced TOTP enrollment (EARS-4) is the only door onward. The helper therefore
 * walks the real gate — password, then the first code derived from the secret the
 * enrollment screen rendered — so the scanned event surfaces are reached the way
 * an operator reaches them, not through a back door that would let a broken gate
 * pass unnoticed.
 */
async function loginAsAdmin(page: Page): Promise<string> {
  const { email, password } = await bootstrapAdminSession(ORIGIN);
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await page.waitForTimeout(2500);
    await page.goto("/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByTestId("login-submit").click();
    try {
      await page.waitForURL(/\/mfa\/enroll/, { timeout: 8000 });
    } catch {
      /* role not yet projected — retry */
      continue;
    }
    const secret = (await page.getByTestId("mfa-secret").innerText()).trim();
    await page
      .getByTestId("mfa-enroll-form")
      .getByRole("textbox")
      .fill(totpCode(secret));
    await page.waitForURL(/\/events/, { timeout: 20_000 });
    return password;
  }
  throw new Error("admin login did not reach /events for the axe scan");
}

async function createEventForScan(page: Page): Promise<string> {
  await page.goto("/events/create");
  await page.locator("#title").fill("Axe-скан мероприятие");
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
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

/** A draft Expert with the structured identity required by 012 EARS-20. */
async function createExpertForScan(
  page: Page,
  familyName: string,
  givenName: string,
  patronymic: string,
): Promise<string> {
  await page.goto("/experts/create");
  await page.locator("#familyName").fill(familyName);
  await page.locator("#givenName").fill(givenName);
  await page.locator("#patronymic").fill(patronymic);
  await page.getByTestId("submit-expert").click();
  await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

/**
 * A curated direction, created through the real authoring screen.
 *
 * The taxonomy scans below need a direction that EXISTS: a link row (a
 * direction↔specialty pair, a direction↔direction edge) and an event's direction
 * panel all render their populated states only against one, and an empty list is
 * a different a11y surface from a populated one.
 */
async function createDirectionForScan(page: Page): Promise<string> {
  const title = `Axe-скан направление ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await page.goto("/directions/create");
  await page.getByTestId("direction-form").waitFor({ state: "visible" });
  await page.getByTestId("direction-title").fill(title);
  await page.getByTestId("submit-direction").click();
  await page.waitForURL(/\/directions\/[0-9a-f-]{36}$/);
  await page.getByTestId("direction-heading").waitFor({ state: "visible" });
  return title;
}

/**
 * A draft project through the real create form. A new project joins the display
 * order (030 EARS-5), so the order scan uses it both to have rows to move on any
 * database and, from a second tab, to make the screen's held order stale.
 */
async function createProjectForScan(page: Page, title: string): Promise<void> {
  await page.goto("/projects/create");
  await page.getByTestId("project-form").waitFor({ state: "visible" });
  await page.locator("#title").fill(title);
  await page.locator("#description").fill("Описание для скана порядка показа.");
  await chooseProjectDefaultAudience(page);
  await chooseProjectStage(page);
  await page.getByTestId("submit-project").click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
}

/**
 * Block until nothing on the page is still ANIMATING, so axe samples a settled
 * state rather than a frame of a transition.
 *
 * Why this belongs in every scan and is a root fix, not a mask. The DS controls
 * carry `transition-all`, and a filled `Button` fades through `disabled:opacity-40`
 * (`primitives/button.tsx` — RAISED_MOTION) whenever it flips `disabled → enabled`;
 * the Radix `Dialog` likewise fades its content in. axe EXEMPTS a disabled control
 * from `color-contrast`, so the first frames in which the rule applies at all are
 * the mid-fade ones — where a 40%-alpha `bg-primary-action` under white copy
 * genuinely misses AA. Every state this file scans right after an interaction
 * (the picker the moment a selection enables the submit, the impact dialog the
 * moment its loaded preview enables the confirm) lands inside exactly that window,
 * which is why the violation appeared only in full-suite ordering and never in
 * isolation. The settled controls are the certified `bg-primary-action` /
 * `text-primary-foreground` pair the showcase gate already holds at AA. CSS
 * transitions surface as `Animation` objects, so this waits on the real end
 * condition instead of a fixed sleep; an intentionally looping animation is
 * treated as settled, since it never ends.
 */
async function settle(page: Page) {
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every(
          (a) =>
            a.playState !== "running" ||
            a.effect?.getTiming().iterations === Infinity,
        ),
    undefined,
    { timeout: 5000 },
  );
}

async function scan(page: Page, theme: (typeof THEMES)[number]) {
  await page.locator("main, form, body").first().waitFor({ state: "visible" });
  await settle(page);
  // Light is the only reachable admin theme (see THEMES) — ensure no stray `.dark`.
  void theme;
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target).flat(),
  }));
  expect(summary, `axe violations on ${page.url()} (${theme})`).toEqual([]);
}

test.describe.configure({ mode: "serial" });

test.describe("007 EARS-11 axe-core a11y scan of the admin event surface", () => {
  test("the login screen passes WCAG 2 A/AA (light)", async ({ page }) => {
    await page.goto("/login");
    for (const theme of THEMES) await scan(page, theme);
  });

  // The 011 MFA screens' scan lives in `mfa-a11y.e2e.spec.ts`, with the i18n half
  // of EARS-12 it fails together with — this file is the 007 event surface.

  test("the event list + create + edit surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/events");
    for (const theme of THEMES) await scan(page, theme);

    // 007 EARS-14: the list with every facet applied as a chip, and the period
    // refusal of a «по» before the «с».
    await page.goto(
      "/events?q=a&state=published&startsFrom=2027-01-01&sort=title&dir=asc",
    );
    await page.getByTestId("events-period-to").fill("2026-12-01");
    await expect(page.getByTestId("events-period-inverted")).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    const id = await createEventForScan(page);
    await page.goto("/events/create");
    for (const theme of THEMES) await scan(page, theme);

    await page.goto(`/events/${id}`);
    await page.getByTestId("event-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 007 EARS-18 (#4428): the cancel confirm brings a required select and a
  // counted textarea into the lifecycle card, and the cancelled page a read-only
  // cancellation panel — each scanned as its own state.
  test("007 EARS-18: the cancel confirm and the cancelled event page pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const id = await createEventForScan(page);
    await page.goto(`/events/${id}`);
    await page.getByTestId("action-cancel").click();
    const confirm = page.getByTestId("transition-confirm");
    await expect(confirm.getByTestId("cancel-reason")).toBeVisible();
    await confirm.getByTestId("cancel-public-text").fill("Эфир переносится.");
    for (const theme of THEMES) await scan(page, theme);

    await confirm.getByTestId("cancel-reason").selectOption("moved");
    await confirm.getByTestId("transition-confirm-submit").click();
    await expect(page.getByTestId("event-cancellation-reason")).toBeVisible({
      timeout: 20_000,
    });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 012 EARS-1 (#1283) — the taxonomy surfaces added by the project vertical: the
  // shared admin list shell (search box, state select, retired toggle, pagination)
  // and the tabbed detail with the character counter and the media dropzone. They
  // introduce four control classes the event surfaces never had, so they get their
  // own scan rather than inheriting a green from the event pages.
  test("the project list + create + detail surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/projects");
    await page.getByTestId("projects-filters").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/projects/create");
    await page.getByTestId("project-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The OVER-LIMIT counter is its own colour state (destructive small text), so
    // it is scanned explicitly rather than inherited from the resting form: the
    // showcase `playwright-axe` gate caught a real `color-contrast` failure there,
    // and a suite that only ever renders the muted counter would not have.
    await page
      .locator("#description")
      .fill("х".repeat(PROJECT_DESCRIPTION_MAX + 5));
    await expect(
      page.getByText("превышено на", { exact: false }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A real created row, so the detail scan covers the tab bar, the populated
    // counter and the dropzone's filled state — not just an empty form.
    await page.locator("#title").fill(`Axe-скан проект ${Date.now()}`);
    await page.locator("#description").fill("");
    await page.locator("#description").fill("Описание для скана доступности.");
    await chooseProjectDefaultAudience(page);
    await chooseProjectStage(page);
    await page.getByTestId("submit-project").click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
    await page.getByTestId("project-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 030 EARS-20 (#3503) — the project container: the «Стадия» radio group with
  // «Что происходит сейчас» and its field-addressed refusal, the «Результаты»
  // repeatable rows (select, move / remove controls, refused row fields), and
  // the publish refusal listing each missing item as a control.
  test("030 EARS-20: the project form, results tab and publish refusal pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/projects/create");
    await page.getByTestId("project-form").waitFor({ state: "visible" });
    await page.locator("#title").fill(`Axe-скан контейнер ${Date.now()}`);
    await page.locator("#description").fill("Описание для скана доступности.");
    await chooseProjectDefaultAudience(page);
    // «Скоро» is the default: an empty stage note is refused on its field.
    await page.getByTestId("submit-project").click();
    await page
      .locator('[data-testid="project-stage-note"][aria-invalid="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("project-stage-note").fill("Набираем экспертов");
    await page.getByTestId("submit-project").click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);

    await page.getByTestId("tab-results").click();
    await page.getByTestId("results-empty").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.getByTestId("result-add").click();
    await page.getByTestId("result-add").click();
    await page.getByTestId("result-url-0").fill("doctor.school");
    await page.getByTestId("results-save").click();
    await page
      .locator('[data-testid="result-kind-0"][aria-invalid="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("tab-publish").click();
    await page.getByTestId("projects-publish").click();
    await page.getByTestId("publish-blockers").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 030 EARS-20 (#3503) — «Виды результатов»: the book, its add form with the
  // field-addressed duplicate refusal, and a record with its lifecycle bar.
  test("030 EARS-20: the output-kind list + add + record surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/project-output-kinds");
    await page
      .getByTestId("project-output-kinds-table")
      .getByRole("link", { name: "Школа", exact: true })
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/project-output-kinds/create");
    await page.getByTestId("output-kind-form").waitFor({ state: "visible" });
    await page.getByTestId("output-kind-title").fill("школа");
    await page.getByTestId("submit-output-kind").click();
    await page
      .locator('[data-testid="output-kind-title"][aria-invalid="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/project-output-kinds");
    await page
      .getByTestId("project-output-kinds-table")
      .getByRole("link", { name: "Школа", exact: true })
      .click();
    await page.waitForURL(/\/project-output-kinds\/[0-9a-f-]{36}$/);
    await page
      .getByTestId("output-kind-lifecycle")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 030 EARS-5 (#3504) — «Порядок показа»: the whole-list table with per-row
  // «Выше» / «Ниже» buttons (their row-naming `aria-label`s and disabled ends),
  // the unsaved hint, the success notice and the stale-save refusal with
  // «Обновить» — two Alert colour states no other project surface renders.
  test("030 EARS-5: the project order list, unsaved, saved and stale states pass WCAG 2 A/AA (light)", async ({
    page,
    context,
  }) => {
    await loginAsAdmin(page);
    // Two fresh projects, so the list has rows to move on any database.
    const stamp = Date.now();
    for (const suffix of ["A", "B"]) {
      await createProjectForScan(page, `Axe-скан порядок ${suffix} ${stamp}`);
    }

    await page.goto("/projects/order");
    const save = page.getByTestId("project-order-save");
    await save.waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page
      .locator('[data-testid^="project-order-down-"]:visible')
      .first()
      .click();
    await page
      .getByTestId("project-order-unsaved")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await save.click();
    await page.getByTestId("project-order-saved").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // A project created in another tab joins the order: the next save is stale.
    await page
      .locator('[data-testid^="project-order-down-"]:visible')
      .first()
      .click();
    const other = await context.newPage();
    await createProjectForScan(other, `Axe-скан порядок В ${stamp}`);
    await other.close();
    await save.click();
    await page.getByTestId("project-order-stale").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 012 EARS-20 (#1606) — the expert vertical. It reuses the shared list shell and
  // the dropzone the project scan already covers, but it adds one control class no
  // other admin surface renders: the initials AVATAR (a `primary-action` fill with
  // `primary-foreground` text, carrying an `aria-label` as its only accessible
  // name). A contrast or naming regression there would pass every existing scan,
  // so the expert surfaces get their own.
  test("the expert list + create + detail surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/experts");
    await page.getByTestId("experts-filters").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/experts/create");
    await page.getByTestId("expert-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // A real created row, so the detail scan covers the tab bar, the populated
    // counters and — the point of this test — the rendered initials avatar.
    await page.locator("#familyName").fill(`Аксёнов-${Date.now()}`);
    await page.locator("#givenName").fill("Пётр");
    await page.locator("#patronymic").fill("Ильич");
    await page.locator("#professionalRole").fill("Кардиолог");
    await page.locator("#bio").fill("Биография для скана доступности.");
    await page.getByTestId("submit-expert").click();
    await page.waitForURL(/\/experts\/[0-9a-f-]{36}$/);
    await page.getByTestId("expert-form").waitFor({ state: "visible" });
    await page.getByTestId("expert-initials").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 012 EARS-4 (#1286) — the partner vertical. It introduces no new element CLASS
  // (no initials avatar, no character counter), but it does introduce two resting
  // states no other admin surface renders: a media dropzone with NO fallback
  // affordance behind it (an empty logo slot stays empty, §5.2), and a URL field
  // whose reject state is a `pattern` message rather than a length one. Both are
  // colour/naming states an existing green certifies nothing about, so the partner
  // surfaces are enumerated the way the project (#1283) and expert (#1284) scans
  // are rather than inheriting theirs.
  //
  // 032 EARS-14 (#3492) — the vertical is now the organisation registry: its form
  // adds a description counter, the role checkboxes and the two display rules,
  // and the role book is a list + add/rename form of its own, so each is scanned
  // (with the refused role title — a server-addressed field error — as a state).
  test("032 EARS-14: the organisation list + create + detail surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/organisations");
    await page
      .getByTestId("organisations-filters")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/organisations/create");
    await page.getByTestId("organisation-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The REJECTED website field — a destructive inline message plus the field's
    // invalid border, its own colour state and its own accessible-name wiring.
    await page.getByTestId("organisation-website-url").fill("example.com");
    await page.getByTestId("submit-organisation").click();
    await expect(page.getByTestId("organisation-form")).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A real created row, so the detail scan covers the tab bar and the dropzone's
    // EMPTY slot — the state that has no avatar behind it.
    await page
      .getByTestId("organisation-website-url")
      .fill("https://example.com");
    const organisation = `Axe-скан организация ${Date.now()}`;
    await page.getByTestId("organisation-title").fill(organisation);
    await page
      .getByTestId("organisation-role-investor")
      .locator("xpath=ancestor::label[1]")
      .click();
    await page.getByTestId("submit-organisation").click();
    await page.waitForURL(/\/organisations\/[0-9a-f-]{36}$/);
    await page.getByTestId("organisation-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // 032 EARS-6/EARS-7 (#3493) — «Публикация» of a published organisation and
    // its open impact dialog, with the row of its own page.
    await page.getByTestId("tab-publish").click();
    await page.getByTestId("organisations-publish").click();
    await page.getByTestId("publish-notice").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.getByTestId("organisation-retire").click();
    await page
      .getByTestId("organisation-retire-affected-row")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.keyboard.press("Escape");

    // 032 EARS-9/EARS-10 (#3495) — the filtered list with its chips, and the
    // create form with the duplicate hint of the organisation above.
    await page.goto("/organisations");
    await page
      .getByTestId("organisations-role-filter")
      .selectOption({ label: "Инвестор" });
    await expect(
      page.getByRole("button", { name: "Убрать фильтр: Инвестор" }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);
    await page.goto("/organisations/create");
    await page.getByTestId("organisation-title").fill(organisation);
    await page.getByTestId("organisation-title").press("Tab");
    await page
      .getByTestId("organisation-duplicate-hint")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 048 (#3512) — «Материалы»: the list with its kind facet, the full-page form
  // with the radio kind, the two server-backed comboboxes and the rich-text
  // editor; the refused column (an error at «Эксперт»), the publish refusal at
  // «Текст» and the unpublish confirmation are each scanned as their own state.
  test("048 EARS-7: the material list + form + lifecycle surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/materials");
    await page.getByTestId("materials-filters").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/materials/create");
    await page.getByTestId("material-form").waitFor({ state: "visible" });
    await page
      .getByTestId("material-body")
      .locator('[contenteditable="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The refused column: the field error at «Эксперт».
    await page
      .getByTestId("material-kind-column")
      .locator("xpath=ancestor::label[1]")
      .click();
    await page.getByTestId("material-title").fill(`Axe-скан ${Date.now()}`);
    await page.getByTestId("submit-material").click();
    await expect(
      page.getByText("Выберите эксперта — колонка выходит от его имени."),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A saved draft with no text: the publish refusal at «Текст».
    await page
      .getByTestId("material-kind-news")
      .locator("xpath=ancestor::label[1]")
      .click();
    await page.getByTestId("submit-material").click();
    await page.waitForURL(/\/materials\/[0-9a-f-]{36}$/);
    await page.getByTestId("material-publish").click();
    await expect(page.getByTestId("material-body-error")).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // Published, then the unpublish confirmation open.
    const editor = page
      .getByTestId("material-body")
      .locator('[contenteditable="true"]');
    await editor.click();
    await page.keyboard.type("Текст для скана.");
    await page.getByTestId("submit-material").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();
    await page.getByTestId("material-publish").click();
    await expect(page.getByTestId("material-status")).toHaveText("Опубликован");
    await page.getByTestId("material-unpublish").click();
    await expect(page.getByTestId("material-unpublish-confirm")).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);
  });

  // 048 (#3993) — «Источники»: the list with its row actions, the add form
  // with the field-addressed refusal, the «Изменить адрес» dialog and the
  // «Выключить» confirmation are each scanned as their own state.
  test("048 EARS-20: the source list + add form + edit and switch-off dialogs pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const address = `axe_${Date.now().toString(36)}`;
    await page.goto("/materials/sources/create");
    await page.getByTestId("feed-source-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("feed-source-address").fill("t.me/+AbCdEfGhIjK");
    await page.getByTestId("submit-feed-source").click();
    await page
      .locator('[data-testid="feed-source-address"][aria-invalid="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("feed-source-address").fill(`t.me/${address}`);
    await page.getByTestId("submit-feed-source").click();
    await page.waitForURL(/\/materials\/sources$/);
    await page
      .getByTestId(`feed-source-row-${address}`)
      .filter({ visible: true })
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page
      .getByTestId(`feed-source-edit-${address}`)
      .filter({ visible: true })
      .click();
    await page
      .getByTestId("feed-source-edit-dialog")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.keyboard.press("Escape");
    await page
      .getByTestId("feed-source-edit-dialog")
      .waitFor({ state: "hidden" });

    await page
      .getByTestId(`feed-source-disable-${address}`)
      .filter({ visible: true })
      .click();
    await page
      .getByTestId("feed-source-disable-dialog")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 048 (#3996) — «Публикации»: the post list with its states and the
  // «Скрыть из ленты» confirmation, each scanned as its own state.
  test("048 EARS-32: the posts list + hide confirmation pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const address = `axe_posts_${Date.now().toString(36)}`;
    await page.goto("/materials/sources/create");
    await page.getByTestId("feed-source-address").fill(`t.me/${address}`);
    await page.getByTestId("submit-feed-source").click();
    await page.waitForURL(/\/materials\/sources$/);
    const posts = await seedTelegramPosts(address, [
      [1, "Пост в ленте", "2026-11-10T09:00:00Z"],
      [2, "Скрытый пост", "2026-11-11T09:00:00Z"],
    ]);
    try {
      await page
        .getByTestId(`feed-source-posts-${address}`)
        .filter({ visible: true })
        .click();
      await page.waitForURL(/\/materials\/sources\/[0-9a-f-]{36}$/);
      const hiddenPost = posts[1]!;
      await page
        .getByTestId(`feed-post-hide-${hiddenPost.id}`)
        .filter({ visible: true })
        .click();
      await page
        .getByTestId("feed-post-hide-dialog")
        .waitFor({ state: "visible" });
      for (const theme of THEMES) await scan(page, theme);
      await page.getByTestId("feed-post-hide-confirm").click();
      await page
        .getByTestId(`feed-post-unhide-${hiddenPost.id}`)
        .filter({ visible: true })
        .waitFor({ state: "visible" });
      for (const theme of THEMES) await scan(page, theme);
    } finally {
      await removeTelegramPosts(posts.map((p) => p.id));
    }
  });

  // 048 slice 3 (#4004) — VK on «Источники» (the VK add form, a failing VK
  // source and the month’s call line in its warning state) and «Публикации»
  // of a VK source (a video, a removed post, the VK note).
  test("048 EARS-52: the VK add form, the VK source list and the VK posts list pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const address = `axe.vk.${Date.now().toString(36)}`;
    const callsBefore = await setVkCallsThisMonth(8000);
    try {
      await page.goto("/materials/sources/create");
      await page.getByTestId("feed-source-platform").selectOption("vk");
      await page.getByTestId("feed-source-address").fill("vk.com/wall-1_2");
      await page.getByTestId("submit-feed-source").click();
      await page
        .locator('[data-testid="feed-source-address"][aria-invalid="true"]')
        .waitFor({ state: "visible" });
      for (const theme of THEMES) await scan(page, theme);

      const source = await seedVkSource(address, {
        reason: "VK не присылает новые записи",
      });
      await seedVkEntries(source, [
        {
          kind: "post",
          objectId: 1,
          text: "Пост в ленте",
          at: "2026-11-10T09:00:00Z",
        },
        {
          kind: "post",
          objectId: 2,
          text: "Удалённый пост",
          at: "2026-11-11T09:00:00Z",
          removed: true,
        },
        {
          kind: "video",
          objectId: 3,
          text: "Видео",
          at: "2026-11-12T09:00:00Z",
        },
      ]);
      await page.goto("/materials/sources");
      await page
        .getByTestId("feed-sources-vk-calls")
        .waitFor({ state: "visible" });
      await page
        .getByTestId(`feed-source-row-${address}`)
        .filter({ visible: true })
        .waitFor({ state: "visible" });
      for (const theme of THEMES) await scan(page, theme);

      await page.goto(`/materials/sources/${source.id}`);
      await page
        .getByText("Удалён в VK", { exact: true })
        .filter({ visible: true })
        .waitFor({ state: "visible" });
      for (const theme of THEMES) await scan(page, theme);
    } finally {
      await removeVkSources([address]);
      await restoreVkCallsThisMonth(callsBefore);
    }
  });

  test("032 EARS-14: the organisation-role list + add + rename surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/organisation-roles");
    await page
      .getByTestId("organisation-roles-table")
      .getByRole("link", { name: "Инвестор", exact: true })
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/organisation-roles/create");
    await page
      .getByTestId("organisation-role-form")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The server-refused duplicate title — the field-addressed error state.
    await page.getByTestId("organisation-role-title").fill("Инвестор");
    await page.getByTestId("submit-organisation-role").click();
    await page
      .locator('[data-testid="organisation-role-title"][aria-invalid="true"]')
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/organisation-roles");
    await page
      .getByTestId("organisation-roles-table")
      .getByRole("link", { name: "Инвестор", exact: true })
      .click();
    await page.waitForURL(/\/organisation-roles\/[0-9a-f-]{36}$/);
    await page
      .getByTestId("organisation-role-form")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // 032 EARS-4 (#3493) — the refused retire of a held role: the sentence and
    // the links to its holders.
    await page.getByTestId("organisation-role-retire").click();
    await page
      .getByTestId("organisation-role-refused-holders")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 014 EARS-1/EARS-2 (#1339) — the «Записи» tab and the modal element class it
  // introduces. The OPEN modal is scanned explicitly, not just the tab behind it:
  // a dialog is a different a11y surface from the page (its own name, its own
  // description, a focus trap and a scrim over everything else), and a suite that
  // only ever scanned the closed trigger would certify nothing about it.
  test("the recordings tab and its modal confirmation pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const id = await createEventForScan(page);

    await page.goto(`/events/${id}`);
    await page.getByTestId("tab-recordings").click();
    await page.getByTestId("recordings-panel").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The attach `Dialog` — a form inside a modal, with the walk-away × affordance.
    await page.getByTestId("recording-attach-edited").click();
    await page
      .getByTestId("recording-attach-edited-form")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.keyboard.press("Escape");

    // A row plus its `AlertDialog` confirmation — the must-be-answered variant,
    // whose action pair is the raised-button contract on the card surface.
    await page.getByTestId("recording-attach-edited").click();
    await page
      .getByTestId("recording-attach-edited-provider")
      .selectOption("rutube");
    await page
      .getByTestId("recording-attach-edited-embed-ref")
      .fill("a1b2c3d4e5f60718293a4b5c6d7e8f90");
    await page.getByTestId("recording-attach-edited-submit").click();
    await page
      .getByTestId("recording-status-edited")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("recording-edited-retire").click();
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 012 EARS-7 (#1289) — the «Эксперты» tab of the event detail. It reuses the
  // recordings tab's modal classes but adds three states no scanned surface holds:
  // a searchable `Combobox` whose query lives inside its open panel, a link
  // row whose two `Badge`s carry status and legacy-match state as colour-plus-text,
  // and a form REJECTED inside an open modal — an invalid control and its message
  // living under a focus trap, which the closed-dialog scans certify nothing about.
  test("the event↔expert link tab, its dialog and its confirmations pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const eventId = await createEventForScan(page);
    const familyName = `Аксёнов-${Date.now()}`;
    const givenName = "Пётр";
    const patronymic = "Ильич";
    const expertName = `${familyName} ${givenName} ${patronymic}`;
    await createExpertForScan(page, familyName, givenName, patronymic);

    // The EMPTY tab first — «пока не привязан ни один эксперт» plus the retired
    // toggle is a resting state a populated panel would hide.
    await page.goto(`/events/${eventId}`);
    await page.getByTestId("tab-experts").click();
    await page.getByTestId("event-experts-panel").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The add `Dialog` — the searchable combobox, the closed «Роль» select, the
    // optional caption and slot boxes, and their hints (012 EARS-31).
    await page.getByTestId("event-expert-add").click();
    await page
      .getByTestId("event-expert-add-form")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The REJECTED form, still inside the modal — no role chosen and a bad slot.
    await page.getByTestId("event-expert-add-position").fill("не число");
    await page.getByTestId("event-expert-add-submit").click();
    await expect(page.getByTestId("event-expert-add-form")).toBeVisible();
    await expect(
      page.getByText("Выберите роль: докладчик или модератор."),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A real link, so the row's badges and its action pair are scanned as state,
    // not as an empty-list placeholder.
    await selectRelationshipCombobox(
      page,
      "event-expert-combobox",
      familyName,
      expertName,
    );
    await page
      .getByTestId("event-expert-add-program-role")
      .selectOption("moderator");
    await page
      .getByTestId("event-expert-add-role")
      .fill("Заведующий кафедрой кардиологии");
    await page.getByTestId("event-expert-add-position").fill("1");
    await page.getByTestId("event-expert-add-submit").click();
    await page
      .getByTestId("event-experts-active")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The retire `AlertDialog` — the must-be-answered variant on this surface.
    await page
      .locator('[data-testid^="event-expert-"][data-testid$="-retire"]')
      .click();
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 012 EARS-6 (#1288) — the event↔project relationship editor. It introduces one
  // element class no other admin surface renders: the §3.1 preview→confirm
  // `Dialog`, whose body is a LIST of affected rows, each carrying two `Badge`s
  // (kind + status) — a naming/contrast surface the recordings `AlertDialog`
  // (a sentence and an action pair, no list) certifies nothing about. Its resting
  // searchable `Combobox` plus its «no options» hint, its danger
  // command `Alert` and the read-only project-side view are enumerated for the
  // same reason the partner (#1286) scan enumerates its own states.
  test("the event-project relationship editor and its impact dialog pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);

    const stamp = Date.now();
    const projects: { title: string; url: string }[] = [];
    for (const suffix of ["A", "B"]) {
      await page.goto("/projects/create");
      await page.getByTestId("project-form").waitFor({ state: "visible" });
      await page.locator("#title").fill(`Axe-скан связи ${suffix} ${stamp}`);
      await page.locator("#description").fill("Описание для скана связей.");
      await chooseProjectDefaultAudience(page);
      await chooseProjectStage(page);
      await page.getByTestId("submit-project").click();
      await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
      projects.push({
        title: `Axe-скан связи ${suffix} ${stamp}`,
        url: page.url(),
      });
    }
    const eventId = await createEventForScan(page);

    // The RESTING tab: the empty list, the picker and the no-delete note.
    await page.goto(`/events/${eventId}`);
    await page.getByTestId("tab-projects").click();
    await page
      .getByTestId("event-projects-panel")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The picker NARROWED to one match and holding a selection — the state whose
    // accessible naming and selected value a resting empty control cannot show.
    await selectRelationshipCombobox(
      page,
      "event-project-link-combobox",
      projects[0].title,
      projects[0].title,
    );
    for (const theme of THEMES) await scan(page, theme);

    // A real linked row: the title/slug pair plus the status `Badge` and the
    // transition trigger, on the success-`Alert` surface.
    await page.getByTestId("event-project-link-submit").click();
    await page
      .getByTestId("event-projects-notice")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The OPEN impact dialog, on its LOADED preview — the point of this test. The
    // scan waits for the affected list rather than the dialog shell, so it never
    // certifies the loading placeholder in place of the rows.
    await page
      .locator('[data-testid^="event-project-retire-"]')
      .first()
      .click();
    await page
      .locator('[data-testid$="-impact"]')
      .first()
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.keyboard.press("Escape");

    // The REFUSED command — a danger `Alert` above the picker. The 409 is stubbed
    // at the transport because reaching it for real needs a second operator racing
    // this tab (`taxonomy-event-projects.spec.ts` drives that arc end-to-end); what
    // is under scan here is the rendered refusal's colour and naming, and the
    // stubbed envelope is byte-identical to the API's.
    await page.route("**/v1/admin/event-projects", async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 409,
        contentType: "application/problem+json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Conflict",
          status: 409,
          errorCode: "RELATIONSHIP_CONFLICT",
          traceId: "axe-scan",
        }),
      });
    });
    await selectRelationshipCombobox(
      page,
      "event-project-link-combobox",
      projects[1].title,
      projects[1].title,
    );
    await page.getByTestId("event-project-link-submit").click();
    await page
      .getByTestId("event-projects-command-error")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
    await page.unroute("**/v1/admin/event-projects");

    // The retired section revealed by the `Switch` — its own resting state.
    // The DS `Switch` input is `sr-only` behind its painted track: a user clicks
    // the wrapping label, and `.check()` on the input is intercepted by the track.
    await page
      .getByTestId("event-projects-show-retired")
      .locator("xpath=ancestor::label[1]")
      .click();
    await page
      .getByTestId("event-projects-retired")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The project side: the same list and authoring form from the reverse endpoint.
    await page.goto(projects[0].url);
    await page.getByTestId("tab-events").click();
    await page
      .getByTestId("event-projects-panel")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // ── 012 EARS-3 / 017 EARS-16…19 — the taxonomy surfaces (#1647) ─────────
  // These four routes shipped with a browser FLOW spec each and no axe scan at
  // all: `taxonomy-{directions,direction-specialties,direction-adjacency,
  // specialties}.spec.ts` drive the behaviour, and behaviour green certifies
  // nothing about contrast, accessible naming or landmark structure. They are
  // enumerated here for the same reason the partner (#1286) and event↔project
  // (#1288) scans are: each renders a state no already-scanned surface holds —
  // the block-tier list bar with its applied-filter chip, a native `select` pair
  // as the only authoring control, the explaining KIND combobox with its open
  // panel, and a deliberately read-only book with no create affordance.
  //
  // «event-directions» gets no test of its own on purpose: it is not a route. The
  // directions surface is the `tab-directions` panel of `/events/[id]`
  // (`taxonomy-event-directions.spec.ts`), so it is scanned as a tab state of the
  // event detail — scanning a URL that does not exist would certify nothing.

  test("the direction list + create + rejected + detail surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/directions");
    await page.getByTestId("directions-filters").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/directions/create");
    await page.getByTestId("direction-form").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The REJECTED form — a destructive inline message plus the field's invalid
    // border, its own colour state and its own accessible-name wiring. The
    // client refuses an over-long title without a round-trip (EARS-16), so this
    // state is reachable with no server dependency.
    await page.getByTestId("direction-title").fill("х".repeat(121));
    await page.getByTestId("submit-direction").click();
    await expect(
      page.getByText("Слишком длинное значение", { exact: false }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A real created row, so the detail scan covers the tab bar and the status
    // badge rather than an empty form.
    await page
      .getByTestId("direction-title")
      .fill(`Axe-скан направление ${Date.now()}`);
    await page.getByTestId("submit-direction").click();
    await page.waitForURL(/\/directions\/[0-9a-f-]{36}$/);
    await page.getByTestId("direction-heading").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The list holding an APPLIED search — the removable «Выбрано:» chip is a
    // colour-plus-text state the resting bar does not render.
    await page.getByTestId("back-to-list").click();
    await page.waitForURL(/\/directions$/);
    await page.getByRole("searchbox", { name: "Поиск" }).fill("Axe-скан");
    await expect(page.getByText("Выбрано:", { exact: false })).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);
  });

  test("the direction↔specialty list + create + detail surfaces pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const directionTitle = await createDirectionForScan(page);

    await page.goto("/direction-specialties");
    await page
      .getByTestId("direction-specialties-filters")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/direction-specialties/create");
    await page
      .getByTestId("submit-direction-specialty")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // BOTH selects rejected at once — two inline messages under two native
    // controls, the state an operator meets before they have chosen anything.
    await page.getByTestId("submit-direction-specialty").click();
    await expect(
      page.getByText("Выберите направление из списка.", { exact: false }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // A real link, so the detail scan covers the resolved pair and its status
    // badge. The specialty is picked positionally: the nomenclature is the
    // seed's to decide, and naming one here would assert the seed, not the screen.
    await page
      .getByTestId("direction-specialty-direction")
      .selectOption({ label: directionTitle });
    await page
      .getByTestId("direction-specialty-specialty")
      .selectOption({ index: 1 });
    await page.getByTestId("submit-direction-specialty").click();
    await page.waitForURL(/\/direction-specialties\/[0-9a-f-]{36}$/);
    await page
      .getByTestId("direction-specialty-status")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  test("the direction-adjacency list, its kind combobox and its detail pass WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const source = await createDirectionForScan(page);
    const target = await createDirectionForScan(page);

    await page.goto("/direction-adjacency");
    await page
      .getByTestId("direction-adjacency-filters")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.goto("/direction-adjacency/create");
    await page
      .getByTestId("submit-direction-adjacency")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    // The OPEN kind panel — the point of this test. «Вид связи» is a combobox
    // rather than a native select precisely because each member carries an
    // explanation, so the panel is a listbox of two-line options with its own
    // naming and its own contrast; a closed trigger certifies none of it.
    await page
      .getByTestId("direction-adjacency-direction")
      .selectOption({ label: source });
    await page
      .getByTestId("direction-adjacency-adjacent")
      .selectOption({ label: source });
    await page.locator("#kind").click();
    await expect(
      page.getByText("Более узкая область внутри направления", {
        exact: false,
      }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);
    await page
      .getByRole("option", { name: "Смежное направление", exact: false })
      .click();

    // The REFUSED self-edge — a server-refused command rendered as an inline
    // danger message, a different surface from the client-side reject above.
    await page.getByTestId("submit-direction-adjacency").click();
    await expect(
      page.getByText("Направление не бывает смежным самому себе", {
        exact: false,
      }),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    await page
      .getByTestId("direction-adjacency-adjacent")
      .selectOption({ label: target });
    await page.getByTestId("submit-direction-adjacency").click();
    await page.waitForURL(/\/direction-adjacency\/[0-9a-f-]{36}$/);
    await page
      .getByTestId("direction-adjacency-status")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  test("the specialty book passes WCAG 2 A/AA (light)", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/specialties");
    await page.getByTestId("specialties-table").waitFor({ state: "visible" });
    // The book's own notice is part of what is scanned: it is the surface that
    // TELLS the operator the nomenclature is read-only, so its contrast and its
    // reading order are the whole affordance.
    await page.getByTestId("specialties-notice").waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  test("the event directions tab passes WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const id = await createEventForScan(page);

    await page.goto(`/events/${id}`);
    await page.getByTestId("tab-directions").click();
    await page
      .getByTestId("event-directions-panel")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);
  });

  // 044 EARS-21 (#2315) — the congress roster on the shared list shell, scanned
  // with a real row so the seven-column table (EARS-37) and its record column
  // are covered, then with the participant card open over it (EARS-36).
  test("the congress roster passes WCAG 2 A/AA (light)", async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    await loginAsAdmin(page);
    const id = await createPublishedEvent(
      page,
      `Axe-скан реестр ${Date.now()}`,
    );
    const slug = await eventSlugFromRoster(page, id);
    await registerDoctorThroughPlatform(
      browser,
      slug,
      "Аксенова Мария Петровна",
    );

    await page.goto(`/events/${id}/roster`);
    await expect(page.getByTestId("roster-total")).toHaveText("Найдено: 1");
    for (const theme of THEMES) await scan(page, theme);

    // 044 EARS-36 / V-14 — the same roster with the participant card open in
    // the side panel over it (the non-modal inspector at this width).
    await page
      .getByTestId("roster-table")
      .getByRole("button", { name: "Аксенова Мария Петровна" })
      .click();
    await expect(page).toHaveURL(/[?&]registration=[0-9a-f-]{36}/);
    await expect(
      page
        .getByTestId("participant-card-panel")
        .getByTestId("participant-card-fullName"),
    ).toHaveText("Аксенова Мария Петровна");
    for (const theme of THEMES) await scan(page, theme);
  });

  // 046 EARS-2 (#2432) / V-18 — the congress intake settings screen, scanned
  // on the product defaults and again with a server refusal on a field, so
  // the info notice, the invalid date input and its error text are covered.
  test("046 EARS-2: the congress intake settings screen passes WCAG 2 A/AA (light)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const id = await createEventForScan(page);

    await page.goto(`/events/${id}/congress-intake`);
    await page
      .getByTestId("congress-intake-defaults")
      .waitFor({ state: "visible" });
    for (const theme of THEMES) await scan(page, theme);

    await page.getByTestId("intake-oral-opensOn").fill("2027-02-10");
    await page.getByTestId("intake-oral-lastDay").fill("2027-02-01");
    await page.getByTestId("intake-save").click();
    await expect(page.getByTestId("intake-oral-lastDay")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    for (const theme of THEMES) await scan(page, theme);
  });

  // 046 EARS-27/28/35 (#2437) — the submissions registry with a real row, then
  // the card open over it with the «Решение» block, then the same card on
  // `needs_revision` with the administrator's extension field.
  test("046 EARS-27: the congress submissions registry and its card pass WCAG 2 A/AA (light)", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    await loginAsAdmin(page);
    const id = await createPublishedEvent(
      page,
      `Axe-скан заявки ${Date.now()}`,
    );
    await openOralIntake(page, id);
    const slug = await eventSlugFromRoster(page, id);
    const author = await congressAuthor(
      browser,
      slug,
      "Аксенова Мария Петровна",
    );
    const title = `Axe-тема ${Date.now()}`;
    try {
      await sendOralSubmission(author, id, title);
    } finally {
      await author.context.close();
    }

    await page.goto(`/events/${id}/submissions`);
    await expect(page.getByTestId("submissions-total")).toHaveText(
      "Найдено: 1",
    );
    for (const theme of THEMES) await scan(page, theme);

    await page
      .getByTestId("submissions-table")
      .getByRole("button", { name: title })
      .click();
    await expect(page).toHaveURL(/[?&]submission=[0-9a-f-]{36}/);
    await expect(page.getByTestId("submission-card-title")).toHaveText(title);
    for (const theme of THEMES) await scan(page, theme);

    await page
      .getByTestId("submission-decision-status")
      .selectOption("needs_revision");
    await page
      .getByTestId("submission-decision-comment")
      .fill("Добавьте данные о наблюдении.");
    await page.getByTestId("submission-decision-submit").click();
    await expect(page.getByTestId("submission-extension")).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);

    // The collapsed status history, opened: its timeline is scanned too.
    await page
      .getByTestId("submission-card-history")
      .locator("summary")
      .click();
    await expect(
      page.getByTestId("submission-card-history-entry").first(),
    ).toBeVisible();
    for (const theme of THEMES) await scan(page, theme);
  });
});
