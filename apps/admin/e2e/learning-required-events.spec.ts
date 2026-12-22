import AxeBuilder from "@axe-core/playwright";
import {
  ADMIN_ORIGIN,
  addJourneyLessonEvent,
  adminCall,
  authorJourneyCourse,
  authorJourneyEvent,
  bootstrapAdminSession,
  bootstrapRulesEditorAccount,
  deleteJourneyAccounts,
  moveJourneyEvent,
  retireRequiredEventsCourse,
  signInAsAdmin,
  type JourneyCourse,
  type JourneyEvent,
} from "@ds/e2e/admin-events";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expectNoPageSideScroll } from "./support/admin-write";
import { setPalette } from "./support/evidence-shot";
import { searchRelationshipCombobox } from "./support/relationship-combobox";
import { signInDoctorOnAdminOrigin } from "./support/storefront-session";

/**
 * 024 V-36 (#4880), EARS-63, EARS-65 — the staff side of a required event, on
 * the REAL Refine → NestJS → Postgres path:
 *  - on a published lesson a requirement goes through the change dialog with
 *    the number of doctors it moves; «Сохранить заработанные зачёты» keeps a
 *    finished course finished, «Потребовать заново» takes it back;
 *  - a substitute is attached, refused WHILE the required event can still be
 *    attended, and detached; the event it stands for is not removed meanwhile;
 *  - a doctor's participation is marked by hand once, by the exact email;
 *  - a staff member without `learning_rules_editor` reads the requirements and
 *    changes none;
 *  - each state of an event nobody can attend is marked as needing action, with
 *    the way out the server allows; a lesson never published asks through the
 *    dialog without the choice about earned completions, and one hidden after
 *    its publish changes no requirement until it is published again.
 *
 * Each test authors its own course and events through the production admin API
 * and, at its end, unpublishes the course, hides the events (neither has a
 * delete) and deletes its accounts at the IdP. Every state is read at 1280 and
 * 390 px, light and dark: no side scroll, axe clean on the section or the open
 * dialog. Dev-stand-gated like every `apps/admin/e2e` flow spec
 * (`playwright.flows.config.ts`): E2E_ADMIN_URL, IDP_ISSUER, IDP_SERVICE_TOKEN,
 * IDP_PROJECT_ID; `E2E_SHOT_DIR` adds the pictures.
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const SECTION = 'section[aria-labelledby="lesson-events-heading"]';

test.use({ actionTimeout: 20_000 });

/** Both widths and palettes: nothing scrolls sideways, axe is clean on `target`, a picture when asked for. */
async function look(page: Page, name: string, target = SECTION) {
  for (const [size, tag] of [
    [PHONE, "390"],
    [DESKTOP, "1280"],
  ] as const) {
    await page.setViewportSize(size);
    for (const palette of ["dark", "light"] as const) {
      await setPalette(page, palette);
      await page.waitForFunction(() =>
        document
          .getAnimations()
          .every(
            (a) =>
              a.playState !== "running" ||
              a.effect?.getTiming().iterations === Infinity,
          ),
      );
      await expectNoPageSideScroll(page);
      const { violations } = await new AxeBuilder({ page })
        .include(target)
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(
        violations.map(
          (v) =>
            `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
        ),
        `${name} ${tag} ${palette}`,
      ).toEqual([]);
      if (!SHOT_DIR) continue;
      await mkdir(SHOT_DIR, { recursive: true });
      const path = join(SHOT_DIR, `v36-${name}-${tag}-${palette}.png`);
      if (target === SECTION) await page.locator(SECTION).screenshot({ path });
      else await page.screenshot({ path });
    }
  }
}

interface Desk {
  run: string;
  /** A `learning_rules_editor`, signed in. */
  editor: Page;
  /** A signed-in page of another account of this test. */
  signIn: (account: { email: string; password: string }) => Promise<Page>;
  /** Accounts and events this test takes away at its end. */
  emails: string[];
  events: JourneyEvent[];
  course?: JourneyCourse;
}

/** What the test made goes at its end, on a failure too. */
async function atTheDesk(browser: Browser, steps: (d: Desk) => Promise<void>) {
  const contexts: BrowserContext[] = [];
  const emails: string[] = [];
  let desk: Desk | undefined;
  const signIn: Desk["signIn"] = async (account) => {
    emails.push(account.email);
    const context = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: DESKTOP,
      locale: "ru-RU",
    });
    contexts.push(context);
    const page = await context.newPage();
    await signInAsAdmin(page, account);
    return page;
  };
  try {
    const editor = await signIn(
      await bootstrapRulesEditorAccount(ADMIN_ORIGIN),
    );
    desk = {
      run: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      editor,
      signIn,
      emails,
      events: [],
    };
    await steps(desk);
  } finally {
    if (desk)
      await retireRequiredEventsCourse(desk.editor, desk.course, desk.events);
    for (const context of contexts) await context.close();
    await deleteJourneyAccounts(emails);
  }
}

async function authorEvent(
  desk: Desk,
  input: Parameters<typeof authorJourneyEvent>[1],
): Promise<JourneyEvent> {
  const made = await authorJourneyEvent(desk.editor, {
    ...input,
    title: `${input.title} ${desk.run}`,
  });
  desk.events.push(made);
  return made;
}

/** The section «События урока» of a lesson, open on `page`. */
async function openSection(page: Page, lessonId: string) {
  await page.goto(`/learning/lessons/${lessonId}`);
  const section = page.getByRole("region", { name: "События урока" });
  await expect(section).toBeVisible();
  const row = (event: JourneyEvent): Locator =>
    section.getByRole("listitem").filter({
      has: page.getByText(new RegExp(`^\\d+ · ${event.title}$`)),
    });
  return {
    section,
    row,
    dialog: page.getByTestId("rule-change-dialog"),
    participation: (event: JourneyEvent) =>
      row(event).getByLabel(/^Участие в событии \d+$/),
    /** Chooses a value on the row and asks for it. */
    async set(event: JourneyEvent, value: string | { label: RegExp }) {
      const control = row(event).getByLabel(/^Участие в событии \d+$/);
      if (typeof value === "string") await control.selectOption(value);
      else
        await control.selectOption({
          label: (await control
            .getByRole("option", { name: value.label })
            .textContent())!,
        });
      await row(event)
        .getByRole("button", { name: /^Изменить участие/ })
        .click();
    },
    async pick(event: JourneyEvent) {
      const panel = await searchRelationshipCombobox(
        page,
        "lesson-event",
        event.title,
      );
      await panel
        .getByRole("option", { name: new RegExp(event.title) })
        .click();
    },
    add: section.getByRole("button", { name: "Добавить событие" }),
  };
}

/** Presses the dialog's confirmation and returns the body or query the save carried. */
async function confirm(page: Page, dialog: Locator): Promise<string> {
  const [request] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.method() !== "GET" &&
        /\/v1\/admin\/learning\/(lessons\/[^/]+\/events$|lesson-events\/)/.test(
          r.url().replace(/\?.*/, ""),
        ),
    ),
    dialog.getByRole("button", { name: "Применить изменение" }).click(),
  ]);
  expect((await request.response())!.status()).toBeLessThan(300);
  await expect(dialog).toHaveCount(0);
  return `${request.url()} ${request.postData() ?? ""}`;
}

interface PathRead {
  modules: { lessons: { steps: { id: string }[] }[] }[];
  document: { state: { status: string } };
}
const readPath = async (page: Page, course: JourneyCourse) =>
  (
    await adminCall<PathRead>(
      page,
      "GET",
      `/v1/learning/courses/${course.slug}/path`,
    )
  ).json;
/** The doctor's course is done: its document is open to them. */
const courseIsDone = (page: Page, course: JourneyCourse, done: boolean) =>
  expect
    .poll(
      async () =>
        (await readPath(page, course)).document.state.status === "done",
    )
    .toBe(done);

/** The signed-in doctor passes the one-question test of the course's first lesson. */
async function passFirstLesson(page: Page, course: JourneyCourse) {
  const step = (await readPath(page, course)).modules[0]!.lessons[0]!.steps[0]!;
  const read = await adminCall<{ body: { testId: string } }>(
    page,
    "GET",
    `/v1/me/learning/steps/${step.id}`,
  );
  const started = await adminCall<{
    attemptId: string;
    questions: { id: string; options: { id: string; text: string }[] }[];
  }>(page, "POST", `/v1/me/learning/tests/${read.json.body.testId}/attempts`);
  const question = started.json.questions[0]!;
  const result = await adminCall<{ passed: boolean }>(
    page,
    "POST",
    `/v1/me/learning/attempts/${started.json.attemptId}/submit`,
    {
      body: {
        answers: [
          {
            questionId: question.id,
            optionId: question.options.find((o) => o.text === "Лахмана")!.id,
          },
        ],
      },
    },
  );
  expect(result.json).toMatchObject({ passed: true });
}

async function reschedule(page: Page, event: JourneyEvent, startsInMs: number) {
  const path = `/v1/admin/events/${event.id}`;
  const { version } = (await adminCall(page, "GET", path)).json;
  const moved = await adminCall(page, "PATCH", path, {
    version,
    multipart: true,
    body: {
      startsAtMsk: new Date(Date.now() + startsInMs + 3 * HOUR_MS)
        .toISOString()
        .slice(0, 16),
    },
  });
  expect(moved.status, JSON.stringify(moved.json)).toBe(200);
}

test("024 V-36 EARS-63, EARS-65: on a published lesson a requirement changes through the dialog, a substitute is attached, refused and detached, a doctor is marked by hand once, and staff without the role change nothing", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  await atTheDesk(browser, async (desk) => {
    const { editor, run } = desk;
    const seminar = await authorEvent(desk, {
      title: "Семинар о колене",
    });
    const missed = await authorEvent(desk, {
      title:
        "Осмотр коленного сустава после травмы: очная отработка диагностических тестов для врачей первичного звена и приёмных отделений",
      startsInMs: -10 * DAY_MS,
    });
    const substitute = await authorEvent(desk, {
      title: "Повторная отработка тестов",
    });
    const course = (desk.course = await authorJourneyCourse(editor, {
      run,
      lessons: ["Осмотр"],
    }));
    const lesson = course.lessonIds[0]!;
    await addJourneyLessonEvent(editor, lesson, seminar, "optional");
    // The doctor's session stands beside the staff one: `editor` reads the
    // course as the doctor and the admin as the staff member.
    const doctor = await signInDoctorOnAdminOrigin(editor, "e2e-4880");
    desk.emails.push(doctor.email);
    await passFirstLesson(editor, course);
    await courseIsDone(editor, course, true);

    // ── Optional → required, through the dialog ────────────────────────────
    const s = await openSection(editor, lesson);
    const keep = s.dialog.getByLabel("Сохранить заработанные зачёты");
    const again = s.dialog.getByLabel("Потребовать заново");
    await expect(s.row(seminar)).toContainText("Участие по желанию");
    await s.set(seminar, "required");
    await expect(s.dialog).toContainText("Изменится статус у 1 врача.");
    await expect(s.dialog).toContainText(
      "Станут пройденными: 0 · перестанут быть пройденными: 1.",
    );
    await expect(keep).toBeChecked();
    await look(editor, "dialog-keep", '[data-testid="rule-change-dialog"]');
    // Cancelled: nothing is written.
    await s.dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(s.dialog).toHaveCount(0);
    await editor.reload();
    await expect(s.row(seminar)).toContainText("Участие по желанию");

    await s.set(seminar, "required");
    expect(await confirm(editor, s.dialog)).toContain(
      '"earnedProgress":"keep"',
    );
    await expect(s.row(seminar)).toContainText("Участие обязательно");
    await courseIsDone(editor, course, true);

    await s.set(seminar, "optional");
    await confirm(editor, s.dialog);
    await expect(s.row(seminar)).toContainText("Участие по желанию");
    await courseIsDone(editor, course, true);

    await s.set(seminar, "required");
    // The radio itself is visually hidden: a person presses its words.
    await s.dialog.getByText("Потребовать заново", { exact: true }).click();
    await expect(again).toBeChecked();
    await look(editor, "dialog-again", '[data-testid="rule-change-dialog"]');
    expect(await confirm(editor, s.dialog)).toContain(
      '"earnedProgress":"require-again"',
    );
    await expect(s.row(seminar)).toContainText("Участие обязательно");
    await courseIsDone(editor, course, false);
    // Doctors can attend it: nothing to act on, nothing to stand in for it.
    await expect(
      s.row(seminar).getByTestId("lesson-event-needs-action"),
    ).toHaveCount(0);
    await look(editor, "section-required");

    // ── The substitute ─────────────────────────────────────────────────────
    await s.pick(missed);
    const adding = s.section.getByLabel("Участие в новом событии");
    await adding.selectOption("required");
    await s.add.click();
    await confirm(editor, s.dialog);
    await expect(s.row(missed)).toContainText("Событие прошло.");

    await s
      .row(missed)
      .getByRole("button", { name: "Назначить другое событие" })
      .click();
    await expect(editor.locator("#lesson-event")).toBeFocused();
    await expect(adding.locator("option:checked")).toHaveText(
      new RegExp(`^Вместо события «${missed.title}»`),
    );
    await look(editor, "substitute-picker");
    await s.pick(substitute);

    // Refused: meanwhile the event was moved to a day ahead.
    await reschedule(editor, missed, 5 * DAY_MS);
    await s.add.click();
    await expect(
      editor.locator("#lesson-event-participation-error"),
    ).toHaveText(
      "В обязательном событии ещё можно участвовать — замену назначают, когда оно прошло или отменено.",
    );
    await expect(adding).toHaveAttribute("aria-invalid", "true");
    await expect(s.dialog).toHaveCount(0);
    await expect(s.section.getByRole("listitem")).toHaveCount(2);
    await look(editor, "substitute-refused");
    await reschedule(editor, missed, -10 * DAY_MS);

    // Attached.
    await s.add.click();
    await expect(keep).toBeChecked();
    await confirm(editor, s.dialog);
    await expect(s.row(substitute)).toContainText(
      `Назначено вместо события «${missed.title}»`,
    );
    await expect(
      s.section.getByTestId("lesson-event-needs-action"),
    ).toHaveCount(0);
    await look(editor, "substitute-attached");

    // The event it stands for neither goes nor becomes optional meanwhile.
    const stands =
      "Вместо этого события назначены другие — сначала открепите их.";
    await s
      .row(missed)
      .getByRole("button", { name: /^Убрать событие/ })
      .click();
    await expect(s.row(missed)).toContainText(stands);
    await expect(s.dialog).toHaveCount(0);
    await look(editor, "remove-refused");
    await editor.reload();
    await s.set(missed, "optional");
    await expect(s.row(missed)).toContainText(stands);
    await expect(s.dialog).toHaveCount(0);
    await expect(s.section.getByRole("listitem")).toHaveCount(3);

    // Detached: the event needs action again.
    await editor.reload();
    await s.set(substitute, "optional");
    await confirm(editor, s.dialog);
    await expect(s.row(substitute)).toContainText("Участие по желанию");
    await expect(s.row(missed)).toContainText("Событие прошло.");

    // ── The mark by hand ───────────────────────────────────────────────────
    const email = s
      .row(missed)
      .getByLabel("Отметить участие врача: почта его аккаунта");
    const open = s
      .row(missed)
      .getByRole("button", { name: "Отметить участие" });
    const markDialog = editor.getByTestId("lesson-event-mark-dialog");
    const mark = async (address: string) => {
      await email.fill(address);
      await open.click();
      await expect(markDialog).toContainText(
        `Врачу ${address} будет засчитано участие в событии «${missed.title}». Снять отметку нельзя.`,
      );
    };
    const apply = markDialog.getByRole("button", { name: "Отметить" });

    await mark(`nobody-${run}@ds.test`);
    await apply.click();
    await expect(s.row(missed)).toContainText(
      "Аккаунта с такой почтой нет — проверьте адрес.",
    );
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await look(editor, "mark-unknown");

    await mark(doctor.email);
    await look(
      editor,
      "mark-dialog",
      '[data-testid="lesson-event-mark-dialog"]',
    );
    await markDialog.getByRole("button", { name: "Отмена" }).click();
    await expect(s.row(missed).getByRole("status")).toBeEmpty();
    await mark(doctor.email);
    await apply.click();
    await expect(s.row(missed).getByRole("status")).toContainText(
      `Участие врача ${doctor.email} в событии «${missed.title}» отмечено.`,
    );
    await look(editor, "mark-recorded");
    await mark(doctor.email);
    await apply.click();
    await expect(s.row(missed).getByRole("status")).toContainText(
      `Участие врача ${doctor.email} в событии «${missed.title}» уже было отмечено вручную. Ничего не изменилось.`,
    );
    await look(editor, "mark-repeated");

    // ── Staff without the role ─────────────────────────────────────────────
    const staff = await desk.signIn(await bootstrapAdminSession(ADMIN_ORIGIN));
    const r = await openSection(staff, lesson);
    await expect(
      r.section.getByTestId("lesson-events-read-only"),
    ).toContainText(
      "Обязательные события курса, который уже публиковали, меняет только редактор правил обучения.",
    );
    await expect(r.row(missed)).toContainText("Событие прошло.");
    await expect(r.section.getByRole("combobox")).toHaveCount(1);
    await expect(r.section.getByLabel(/^Участие в /)).toHaveCount(0);
    await expect(
      r.section.getByRole("button", {
        name: /Отметить участие|Назначить другое/,
      }),
    ).toHaveCount(0);
    for (const event of [seminar, missed])
      await expect(
        r.row(event).getByRole("button", { name: /^Убрать событие/ }),
      ).toBeDisabled();
    await look(staff, "read-only");
    // An optional event is still theirs: taken off and put back with no dialog.
    await r
      .row(substitute)
      .getByRole("button", { name: /^Убрать событие/ })
      .click();
    await expect(r.section.getByRole("listitem")).toHaveCount(2);
    await r.pick(substitute);
    await r.add.click();
    await expect(r.row(substitute)).toContainText("Участие по желанию");
    await expect(r.dialog).toHaveCount(0);

    // ── A required event leaves through the dialog once nothing stands for it ──
    await editor.reload();
    await s
      .row(missed)
      .getByRole("button", { name: /^Убрать событие/ })
      .click();
    expect(await confirm(editor, s.dialog)).toContain("keep");
    await expect(s.section.getByRole("listitem")).toHaveCount(2);
  });
});

test("024 V-36 EARS-65: each required event nobody can attend needs action with its reason and way out, a lesson never published asks without the choice about earned completions, and a hidden one changes no requirement", async ({
  browser,
}) => {
  test.setTimeout(480_000);
  await atTheDesk(browser, async (desk) => {
    const { editor, run } = desk;
    const passed = await authorEvent(desk, {
      title: "Прошедший семинар",
      startsInMs: -10 * DAY_MS,
    });
    const ended = await authorEvent(desk, {
      title: "Завершённый эфир",
      startsInMs: -2 * DAY_MS,
      state: "ended",
    });
    const cancelled = await authorEvent(desk, { title: "Отменённый разбор" });
    const draft = await authorEvent(desk, {
      title: "Семинар в подготовке",
      state: "draft",
    });
    const hidden = await authorEvent(desk, {
      title: "Скрытая встреча",
      startsInMs: -3 * DAY_MS,
      state: "ended",
    });
    const onAir = await authorEvent(desk, {
      title: "Незакрытый эфир",
      startsInMs: -7 * HOUR_MS,
      state: "live",
    });
    const experts = await authorEvent(desk, { title: "Встреча экспертов" });
    const ahead = await authorEvent(desk, { title: "Будущий семинар" });
    const extra = await authorEvent(desk, { title: "Разбор по желанию" });
    const course = (desk.course = await authorJourneyCourse(editor, {
      run,
      lessons: ["Осмотр", "Реабилитация"],
      drafts: 1,
    }));
    const [published, unpublished] = course.lessonIds as [string, string];
    for (const event of [
      passed,
      ended,
      cancelled,
      draft,
      hidden,
      onAir,
      experts,
      ahead,
    ])
      await addJourneyLessonEvent(editor, published, event);
    // What became of three of them after they had stood in the lesson.
    await moveJourneyEvent(editor, cancelled.id, ["cancel"]);
    await moveJourneyEvent(editor, hidden.id, ["hide"]);
    const path = `/v1/admin/events/${experts.id}`;
    const { version } = (await adminCall(editor, "GET", path)).json;
    const narrowed = await adminCall(editor, "PATCH", path, {
      version,
      multipart: true,
      body: { audience: "experts" },
    });
    expect(narrowed.status, JSON.stringify(narrowed.json)).toBe(200);

    const s = await openSection(editor, published);
    for (const [event, reason, substituteAllowed] of [
      [passed, "Событие прошло.", true],
      [ended, "Событие прошло.", true],
      [cancelled, "Событие отменено, другого вместо него нет.", true],
      [draft, "Событие не опубликовано. Опубликуйте его.", false],
      [hidden, "Событие скрыто.", true],
      [
        onAir,
        "Событие должно было закончиться, но всё ещё в эфире. Завершите его.",
        false,
      ],
      [experts, "Событие только для экспертов.", true],
    ] as const) {
      const action = s.row(event).getByTestId("lesson-event-needs-action");
      await expect(action, event.title).toContainText(
        "Врачам, которые не участвовали, сейчас не в чем участвовать.",
      );
      await expect(action, event.title).toContainText(reason);
      await expect(
        action.getByRole("button", { name: "Отметить участие" }),
      ).toBeVisible();
      const other = action.getByRole("button", {
        name: "Назначить другое событие",
      });
      await expect(other, event.title).toHaveCount(substituteAllowed ? 1 : 0);
      if (!substituteAllowed) continue;
      await other.click();
      await expect(editor.locator("#lesson-event")).toBeFocused();
      await expect(
        s.section
          .getByLabel("Участие в новом событии")
          .locator("option:checked"),
      ).toHaveText(new RegExp(`^Вместо события «${event.title}»`));
    }
    await expect(
      s.row(ahead).getByTestId("lesson-event-needs-action"),
    ).toHaveCount(0);
    await look(editor, "needs-action");

    // ── A lesson never published: the dialog, without the choice ────────────
    await addJourneyLessonEvent(editor, unpublished, ahead, "optional");
    const d = await openSection(editor, unpublished);
    await expect(editor.getByTestId("lesson-state")).toHaveText("Черновик");
    await d.set(ahead, "required");
    await expect(d.dialog).toContainText("Статус врачей не изменится.");
    await expect(d.dialog).toContainText(
      "Обязательные события урока начнут действовать после его публикации. Врачи, которые к этому времени завершили курс, сохранят завершение.",
    );
    await expect(d.dialog.getByRole("radio")).toHaveCount(0);
    await look(
      editor,
      "dialog-unpublished",
      '[data-testid="rule-change-dialog"]',
    );
    expect(await confirm(editor, d.dialog)).toContain(
      '"earnedProgress":"keep"',
    );
    await expect(d.row(ahead)).toContainText("Участие обязательно");

    // ── The same lesson, published and hidden again: nothing it requires changes ──
    const lesson = `/v1/admin/learning/lessons/${unpublished}`;
    const move = async (verb: "publish" | "unpublish") => {
      const { version: current } = (await adminCall(editor, "GET", lesson))
        .json;
      const moved = await adminCall(editor, "POST", `${lesson}/${verb}`, {
        version: current,
      });
      expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    };
    const held =
      "Урок снят с публикации. Опубликуйте его, чтобы изменить обязательные события.";
    await move("publish");
    const h = await openSection(editor, unpublished);
    await expect(editor.getByTestId("lesson-state")).toHaveText("Опубликован");
    await expect(h.section.getByText(held)).toHaveCount(0);
    // Hidden behind the open page: the server refuses, on the control.
    await move("unpublish");
    await h.set(ahead, "optional");
    await expect(h.participation(ahead)).toHaveAccessibleDescription(held);
    await expect(h.dialog).toHaveCount(0);

    await openSection(editor, unpublished);
    await expect(editor.getByTestId("lesson-state")).toHaveText("Черновик");
    await expect(h.section.getByText(held)).toHaveCount(1);
    await expect(h.participation(ahead)).toHaveValue("required");
    await expect(h.participation(ahead)).toBeDisabled();
    await expect(
      h.row(ahead).getByRole("button", { name: /^Убрать событие/ }),
    ).toBeDisabled();
    await expect(
      h.section.getByLabel("Участие в новом событии"),
    ).toBeDisabled();
    // An optional event is added and taken off all the same.
    await h.pick(extra);
    await h.add.click();
    await expect(h.row(extra)).toContainText("Участие по желанию");
    await expect(h.participation(extra)).toBeDisabled();
    await look(editor, "hidden-lesson");
    await h
      .row(extra)
      .getByRole("button", { name: /^Убрать событие/ })
      .click();
    await expect(h.row(extra)).toHaveCount(0);
    await expect(h.row(ahead)).toContainText("Участие обязательно");
  });
});
