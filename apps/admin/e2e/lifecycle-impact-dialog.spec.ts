import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { ADMIN_QUERY_MAX_RETRIES } from "../lib/admin-query-retry";
import { adminWrite } from "./support/admin-write";
import { evidenceShot } from "./support/evidence-shot";
import { searchRelationshipCombobox } from "./support/relationship-combobox";
import {
  newLedger,
  removeSeed,
  seedProject,
  type SeededProject,
  type SeedProject,
} from "./support/project-page";

/**
 * 012 EARS-13 (#4705, #4738), browser half — the shared retire / restore impact
 * preview (`components/lifecycle-impact-dialog.tsx`) on the running admin:
 *
 * - a long preview keeps its heading and its two actions in view while only the
 *   list between them scrolls, at both widths;
 * - retiring the «Инвестор проекта» link says the project page loses that
 *   organisation when the page really shows it, and that it is not shown there
 *   when it is not, without holding the operator up or moving the buttons;
 * - no dialog says a record leaves public pages it is not on, or that nothing
 *   changes publicly right after saying it does.
 *
 * The projects and organisations are a seed (`support/project-page.ts`, needs
 * `DATABASE_URL`) removed after the run; directions and event kinds go through
 * the admin's own commands and end retired. `E2E_SHOT_DIR` opts into renders.
 */

const LINKED_ORGANISATIONS = 45;
const INVESTOR_SENTENCE =
  "Эта организация показана на странице проекта как инвестор. После снятия связи её там не будет.";
const NOT_SHOWN_SENTENCE =
  "На странице проекта эта организация сейчас не показана как инвестор.";
const NOTHING_PUBLIC = "На публичных страницах ничего не изменится.";

const ledger = newLedger("4705");

test.afterAll(async () => {
  await removeSeed(ledger);
});

/** Open the «Организации» tab and the retire dialog of one linked organisation. */
async function openLinkRetire(
  page: Page,
  project: SeededProject,
  organisation: string,
): Promise<{
  dialog: Locator;
  submit: Locator;
  notice: Locator;
  notShown: Locator;
  place: Locator;
}> {
  await page.goto(`${ADMIN_ORIGIN}/projects/${project.id}`);
  await page.getByTestId("tab-partners").click();
  const row = page
    .getByTestId("project-partners-panel")
    .locator('[data-testid^="project-partner-row-"]')
    .filter({ hasText: organisation });
  const id = (await row.getAttribute("data-testid"))!.replace(
    "project-partner-row-",
    "",
  );
  await page.getByTestId(`project-partner-retire-${id}`).click();
  return {
    dialog: page.getByTestId(`project-partner-retire-${id}-dialog`),
    submit: page.getByTestId(`project-partner-retire-${id}-submit`),
    notice: page.getByTestId(`project-partner-investor-shown-${id}`),
    notShown: page.getByTestId(`project-partner-investor-not-shown-${id}`),
    place: page.getByTestId(`project-partner-investor-${id}`),
  };
}

/** WCAG 2 A/AA over the open dialog, in both palettes of the design system. */
async function expectNoAxeViolations(page: Page, testId: string) {
  for (const dark of [false, true]) {
    await page.evaluate(
      (on) => document.documentElement.classList.toggle("dark", on),
      dark,
    );
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== "running"),
    );
    const { violations } = await new AxeBuilder({ page })
      .include(`[data-testid="${testId}"]`)
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`),
      dark ? "axe, dark" : "axe, light",
    ).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

function openRetire(page: Page, record: string): Promise<Locator> {
  return openTransition(page, record, "retire");
}

async function openTransition(
  page: Page,
  record: string,
  transition: "retire" | "restore",
): Promise<Locator> {
  const id = `${record}-${transition}`;
  await page.getByTestId(id).click();
  await expect(page.getByTestId(`${id}-submit`)).toBeEnabled();
  return page.getByTestId(`${id}-dialog`);
}

test.describe("012 EARS-13 — the shared lifecycle-impact preview", () => {
  test("012 EARS-13: a long preview keeps the heading and both actions in view while the list scrolls", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const project = await seedProject(ledger, {
      name: "Школа кардиологии",
      stage: "running",
      results: [{ kind: "school", title: "Школа кардиологии" }],
      organisations: Array.from({ length: LINKED_ORGANISATIONS }, (_, i) => ({
        name: `Клиника сердца № ${i + 1}`,
        role: "clinic" as const,
      })),
    });
    await page.goto(`${ADMIN_ORIGIN}/projects/${project.id}`);
    await page.getByTestId("tab-publish").click();
    await expect(page.getByTestId("projects-publish-note")).toHaveText(
      "Проект опубликован и виден на публичных страницах.",
    );

    const rows = page.getByTestId("project-retire-affected-row");
    const submit = page.getByTestId("project-retire-submit");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const dialog = await openRetire(page, "project");
      await expect(rows).toHaveCount(LINKED_ORGANISATIONS + 1);
      const cancel = dialog.getByRole("button", { name: "Отмена" });
      const heading = dialog.getByRole("heading");
      const pinned = [heading, cancel, submit];
      // The whole list is not on screen, yet nothing has to be scrolled to act.
      await expect(rows.last()).not.toBeInViewport();
      for (const part of pinned)
        await expect(part).toBeInViewport({ ratio: 1 });
      await expectNoAxeViolations(page, "project-retire-dialog");
      const before = await submit.boundingBox();

      // The keyboard reaches the list and scrolls it under the same actions.
      await page.getByTestId("project-retire-body").focus();
      await page.keyboard.press("End");
      // Sub-pixel rounding keeps a fully scrolled row a hair under 1.
      await expect(rows.last()).toBeInViewport({ ratio: 0.99 });
      for (const part of pinned)
        await expect(part).toBeInViewport({ ratio: 1 });
      expect(await submit.boundingBox()).toEqual(before);

      // Reject: «Отмена» changes nothing.
      await cancel.click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("project-status")).toHaveText(
        "Опубликован",
      );
    }

    // Accept: the same dialog, confirmed without touching the list.
    await openRetire(page, "project");
    await evidenceShot(page, "impact-long", { fullPage: false });
    await submit.click();
    await expect(page.getByTestId("project-status")).toHaveText(
      "Снят с публикации",
    );
  });

  test("030 EARS-15: retiring the investor link says the project page loses it, without delaying or moving the actions", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const project = await seedProject(ledger, {
      name: "Школа ревматологии",
      stage: "running",
      results: [{ kind: "school", title: "Школа ревматологии" }],
      organisations: [
        { name: "Фармаком", role: "investor" },
        { name: "Клиника суставов", role: "clinic" },
      ],
    });

    // The visibility reads are held: the operator can already act.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const reads = /\/v1\/admin\/organisations\/[0-9a-f-]{36}$/u;
    await page.route(reads, async (route) => {
      await held;
      await route.continue();
    });
    const investor = await openLinkRetire(page, project, "Фармаком");
    await expect(investor.submit).toBeEnabled();
    await expect(investor.notice).toBeHidden();
    await expect(investor.notShown).toBeHidden();
    // A live region from the start, so the sentence is announced when it comes.
    await expect(investor.place).toHaveAttribute("aria-live", "polite");
    await expect(investor.place).toHaveAttribute("aria-busy", "true");
    const before = await investor.submit.boundingBox();
    release();
    await expect(investor.notice).toBeVisible();
    await expect(investor.notice).toHaveText(INVESTOR_SENTENCE);
    await expect(investor.notShown).toBeHidden();
    expect(await investor.submit.boundingBox()).toEqual(before);
    await expect(
      investor.dialog.getByText("Связь: проект — организация"),
    ).toBeVisible();
    await evidenceShot(page, "impact-investor", { fullPage: false });
    await investor.dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(investor.dialog).toHaveCount(0);

    // A read that fails makes no claim and does not block the operator.
    await page.unroute(reads);
    let refusals = 0;
    await page.route(reads, (route) => {
      refusals += 1;
      return route.fulfill({ status: 500, json: { code: "INTERNAL" } });
    });
    const failed = await openLinkRetire(page, project, "Фармаком");
    await expect(failed.submit).toBeEnabled();
    // The first read and every retry are refused, and the dialog has settled on
    // the failure: no read is running any more.
    await expect
      .poll(() => refusals, { timeout: 20_000 })
      .toBe(1 + ADMIN_QUERY_MAX_RETRIES);
    await expect(failed.place).toHaveAttribute("aria-busy", "false");
    await expect(failed.notice).toBeHidden();
    await expect(failed.notShown).toBeHidden();
    await page.unroute(reads);

    // Any other link of the project never carries the sentence.
    const clinic = await openLinkRetire(page, project, "Клиника суставов");
    await expect(clinic.submit).toBeEnabled();
    await expect(clinic.notice).toHaveCount(0);
    await expect(clinic.notShown).toHaveCount(0);
    await clinic.dialog.getByRole("button", { name: "Отмена" }).click();

    const confirmed = await openLinkRetire(page, project, "Фармаком");
    await expect(confirmed.notice).toBeVisible();
    await confirmed.submit.click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Связь снята.",
    );
  });

  test("030 EARS-15: an investor the project page does not show is said not to be shown, whatever hides it", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const results = [{ kind: "school" as const, title: "Школа неврологии" }];
    const cases: {
      shot: string;
      project: Partial<SeedProject>;
      organisation: Partial<NonNullable<SeedProject["organisations"]>[number]>;
      listsTheLink: boolean;
    }[] = [
      {
        shot: "name-hidden",
        project: {},
        organisation: { nameVisible: false },
        listsTheLink: true,
      },
      {
        shot: "no-results",
        project: { results: [] },
        organisation: {},
        listsTheLink: true,
      },
      {
        shot: "draft-project",
        project: { status: "draft" },
        organisation: {},
        listsTheLink: false,
      },
      {
        shot: "draft-organisation",
        project: {},
        organisation: { status: "draft" },
        listsTheLink: false,
      },
    ];
    for (const each of cases) {
      const project = await seedProject(ledger, {
        name: "Школа неврологии",
        stage: "running",
        results,
        ...each.project,
        organisations: [
          { name: "Нейрофарм", role: "investor", ...each.organisation },
        ],
      });
      const investor = await openLinkRetire(page, project, "Нейрофарм");
      await expect(investor.notShown, each.shot).toBeVisible();
      await expect(investor.notShown).toHaveText(NOT_SHOWN_SENTENCE);
      await expect(investor.notice).toBeHidden();
      await expect(investor.submit).toBeEnabled();
      await expect(
        investor.dialog.getByText(NOTHING_PUBLIC),
        each.shot,
      ).toHaveCount(each.listsTheLink ? 0 : 1);
      await evidenceShot(page, `impact-investor-${each.shot}`, {
        fullPage: false,
      });
    }
  });

  test("030 EARS-17: a published project without results is not said to leave public pages", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const project = await seedProject(ledger, {
      name: "Школа гастроэнтерологии",
      stage: "running",
      results: [],
      organisations: [{ name: "Клиника желудка", role: "clinic" }],
    });
    await page.goto(`${ADMIN_ORIGIN}/projects/${project.id}`);
    await page.getByTestId("tab-publish").click();

    await evidenceShot(page, "project-publish-no-results");
    // #4751 — the tab itself does not claim it is on the site either.
    const note = page.getByTestId("projects-publish-note");
    await expect(note).toHaveText(
      "Проект опубликован, но на сайте его нет: у него нет результатов. Добавьте результат на вкладке «Результаты» — и проект появится на публичных страницах.",
    );

    const dialog = await openRetire(page, "project");
    await evidenceShot(page, "impact-project-no-results", { fullPage: false });
    await expect(dialog).toContainText(
      "У проекта нет результатов, поэтому на публичных страницах его сейчас нет. Связи останутся в системе — проект можно будет вернуть.",
    );
    await expect(dialog).not.toContainText("исчезнет с публичных страниц");
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(page.getByTestId("project-status")).toHaveText("Опубликован");

    await openRetire(page, "project");
    await page.getByTestId("project-retire-submit").click();
    await expect(page.getByTestId("project-status")).toHaveText(
      "Снят с публикации",
    );
  });

  test("012 EARS-13: a draft direction is not said to leave public pages, and a published one without links does not contradict itself", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const created = await adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title: `Нефрология ${Date.now()}` },
    });
    await page.goto(`${ADMIN_ORIGIN}/directions/${created.id}`);
    await expect(page.getByTestId("direction-status")).toHaveText("Черновик");

    const draft = await openRetire(page, "direction");
    await evidenceShot(page, "impact-draft-direction", { fullPage: false });
    await expect(draft).toContainText(
      "Направление останется в системе вместе со своим адресом — его можно будет вернуть.",
    );
    await expect(draft).not.toContainText("исчезнет с публичных страниц");
    await expect(draft).toContainText(NOTHING_PUBLIC);
    await draft.getByRole("button", { name: "Отмена" }).click();
    await expect(page.getByTestId("direction-status")).toHaveText("Черновик");

    await page.getByTestId("direction-publish").click();
    await expect(page.getByTestId("direction-status")).toHaveText(
      "Опубликовано",
    );
    const published = await openRetire(page, "direction");
    await evidenceShot(page, "impact-empty-direction", { fullPage: false });
    await expect(published).toContainText("исчезнет с публичных страниц");
    await expect(published).toContainText(
      "Видимых на сайте связей с мероприятиями, специальностями, смежными направлениями и школами нет.",
    );
    await expect(published).not.toContainText(NOTHING_PUBLIC);
    await page.getByTestId("direction-retire-submit").click();
    await expect(page.getByTestId("direction-status")).toHaveText(
      "Снято с публикации",
    );
  });

  test("012 EARS-13: when another tab has already withdrawn the record, opening the dialog gives the state refusal, the page follows the server, and an unsaved edit stays", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const created = await adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title: `Гепатология ${stamp}` },
    });
    const url = `${ADMIN_ORIGIN}/directions/${created.id}`;
    await page.goto(url);
    await expect(page.getByTestId("direction-status")).toHaveText("Черновик");

    const otherTab = await page.context().newPage();
    await otherTab.goto(url);
    const renamed = `Гепатология и печень ${stamp}`;
    await otherTab.getByTestId("direction-title").fill(renamed);
    await otherTab.getByTestId("submit-direction").click();
    await expect(otherTab.getByTestId("update-saved")).toBeVisible();
    await openRetire(otherTab, "direction");
    await otherTab.getByTestId("direction-retire-submit").click();
    await expect(otherTab.getByTestId("transition-notice")).toBeVisible();

    // An untouched field follows the server, so a later save cannot undo the
    // other tab's rename.
    const refusal = page.getByTestId("transition-error");
    await page.getByTestId("direction-retire").click();
    await expect(refusal).toContainText("Направление уже в этом состоянии.", {
      timeout: 2_000,
    });
    await expect(page.getByTestId("direction-retire-dialog")).toHaveCount(0);
    await expect(page.getByTestId("direction-status")).toHaveText(
      "Снято с публикации",
    );
    await expect(page.getByTestId("direction-title")).toHaveValue(renamed);

    // The other way round, with an edit in progress: the edit stays.
    await openTransition(otherTab, "direction", "restore");
    await otherTab.getByTestId("direction-restore-submit").click();
    await expect(otherTab.getByTestId("direction-status")).toHaveText(
      "Черновик",
    );
    await otherTab.close();
    const edited = `Гепатология, правка ${stamp}`;
    await page.getByTestId("direction-title").fill(edited);
    await page.getByTestId("direction-restore").click();
    await expect(refusal).toBeVisible();
    await expect(page.getByTestId("direction-status")).toHaveText("Черновик");
    await expect(page.getByTestId("direction-title")).toHaveValue(edited);
    await page.getByTestId("submit-direction").click();
    await expect(page.getByTestId("update-saved")).toBeVisible();

    await openRetire(page, "direction");
    await page.getByTestId("direction-retire-submit").click();
    await expect(page.getByTestId("direction-status")).toHaveText(
      "Снято с публикации",
    );
  });

  test("012 EARS-13: retiring a published direction names its published school, and a school cannot then be created in it", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const run = Date.now().toString(36);
    const title = `Гепатология ${run}`;
    const direction = await adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title },
    });
    await adminWrite(page, {
      path: `/v1/admin/directions/${direction.id}/publish`,
      payload: {},
      version: direction.version,
    });
    const expert = await adminWrite(page, {
      path: "/v1/admin/experts",
      payload: {
        familyName: `Печёнкина${run}`,
        givenName: "Ирина",
        professionalRole: "Гепатолог",
        credentials: "д. м. н.",
        affiliation: "Академия Doctor.School",
        bio: "Ведёт школу гепатологии.",
      },
    });
    const project = await adminWrite(page, {
      path: "/v1/admin/projects",
      payload: {
        title: `Проект гепатологии ${run}`,
        stage: "running",
        defaultAudience: "doctors",
      },
    });
    const school = await adminWrite(page, {
      path: "/v1/admin/learning/schools",
      payload: {
        directionId: direction.id,
        leadExpertId: expert.id,
        projectId: project.id,
        title: `Школа гепатологии ${run}`,
        slug: `gepa-${run}`,
      },
    });
    await adminWrite(page, {
      path: `/v1/admin/learning/schools/${school.id}/publish`,
      version: school.version,
    });

    await page.goto(`${ADMIN_ORIGIN}/directions/${direction.id}`);
    const dialog = await openRetire(page, "direction");
    await evidenceShot(page, "impact-direction-school", { fullPage: false });
    await expect(dialog).toContainText(
      "в том числе со страниц своих школ и курсов",
    );
    const row = page.getByTestId("direction-retire-affected-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Школа");
    await expect(row).toContainText(`Школа гепатологии ${run}`);
    await expect(row).toContainText(`gepa-${run}`);
    await expect(row).toContainText("Опубликовано");
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(page.getByTestId("direction-status")).toHaveText(
      "Опубликовано",
    );

    // «Новая школа» is filled while the direction is still on offer; another
    // operator retires it before the form is sent.
    await page.goto(`${ADMIN_ORIGIN}/learning/schools/new`);
    for (const [trigger, query] of [
      ["school-direction", title],
      ["school-expert", `Печёнкина${run}`],
      ["school-project", `Проект гепатологии ${run}`],
    ] as const) {
      const panel = await searchRelationshipCombobox(page, trigger, query);
      await panel.getByText(query).first().click();
    }
    await page.getByLabel("Название школы").fill("Вторая школа");
    await page
      .getByLabel("Адрес школы (латиница, цифры и дефисы)")
      .fill(`gepa-2-${run}`);

    const other = await page.context().newPage();
    await other.goto(`${ADMIN_ORIGIN}/directions/${direction.id}`);
    await openRetire(other, "direction");
    await other.getByTestId("direction-retire-submit").click();
    await expect(other.getByTestId("direction-status")).toHaveText(
      "Снято с публикации",
    );
    await other.close();

    await page.getByRole("button", { name: "Создать школу" }).click();
    const refusal =
      "Направление снято с публикации — выберите другое или сначала верните его в работу.";
    await expect(page.getByTestId("school-direction-error")).toContainText(
      refusal,
    );
    await expect(page.getByTestId("write-refusal")).toContainText(refusal);
    await expect(page).toHaveURL(/\/learning\/schools\/new$/u);
    await evidenceShot(page, "school-new-direction-retired");

    // Another direction answers the field error, and the school is created.
    const otherTitle = `Гастроэнтерология ${run}`;
    await adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title: otherTitle },
    });
    const panel = await searchRelationshipCombobox(
      page,
      "school-direction",
      otherTitle,
    );
    await panel.getByText(otherTitle).first().click();
    await expect(page.getByTestId("school-direction-error")).toHaveCount(0);
    await page.getByRole("button", { name: "Создать школу" }).click();
    await expect(page).toHaveURL(/\/learning\/schools\/[0-9a-f-]{36}$/u);
  });

  test("012 EARS-28: the event kind dialog says what retiring really takes away, and nothing for a draft", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const created = await adminWrite(page, {
      path: "/v1/admin/event-kinds",
      payload: { title: `Вебинар ${Date.now()}`, allowedFormats: ["online"] },
    });
    await page.goto(`${ADMIN_ORIGIN}/event-kinds/${created.id}`);
    await expect(page.getByTestId("event-kind-status")).toHaveText("Черновик");

    const draft = await openRetire(page, "event-kind");
    await expectNoAxeViolations(page, "event-kind-retire-dialog");
    await evidenceShot(page, "impact-draft-kind", { fullPage: false });
    await expect(draft).toContainText(
      "Тип останется в системе — его можно будет вернуть.",
    );
    await expect(draft).not.toContainText("в форме мероприятия");
    await draft.getByRole("button", { name: "Отмена" }).click();
    await expect(page.getByTestId("event-kind-status")).toHaveText("Черновик");

    await page.getByTestId("event-kind-publish").click();
    await expect(page.getByTestId("event-kind-status")).toHaveText(
      "Опубликовано",
    );
    const published = await openRetire(page, "event-kind");
    await evidenceShot(page, "impact-kind", { fullPage: false });
    await expect(published).toContainText(
      "а в фильтрах витрин он останется, пока такие мероприятия там показаны.",
    );
    await page.getByTestId("event-kind-retire-submit").click();
    await expect(page.getByTestId("event-kind-status")).toHaveText(
      "Снято с публикации",
    );
  });
});
