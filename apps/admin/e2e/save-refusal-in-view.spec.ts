import { expect, test, type Locator, type Page } from "@playwright/test";
import { createDraftEvent, signInAsAdmin } from "@ds/e2e/admin-events";
import { adminWrite, type Written } from "./support/admin-write";
import {
  expertNamesLoaded,
  linkExpert,
  openExpertsTab,
  seedExpert,
} from "./support/event-experts";
import { evidenceShot } from "./support/evidence-shot";

/**
 * #4718 — a refused save is seen from where «Сохранить» was pressed.
 *
 * The refusal banner of an admin form is drawn above it and the button is at
 * its bottom, so on a long form the banner used to appear out of view. The
 * expert edit form carries the proof: a real version conflict (the same row
 * saved elsewhere), refused twice, then the accept path; and two refusals the
 * browser makes itself — an empty required field and a file that is not an
 * image. Assertions are the viewport and the focus, never the wording.
 *
 * Runs in CI in the Admin flows tier and authors its own expert. Locally:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/save-refusal-in-view.spec.ts
 */
const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
] as const;

/** «Сохранить» as the operator reaches it: scrolled to the end of the form. */
async function pressSave(page: Page): Promise<void> {
  const save = page.getByTestId("submit-expert");
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
}

async function expectInViewAndFocused(problem: Locator): Promise<void> {
  await expect(problem).toBeVisible();
  await expect(problem).toBeInViewport({ ratio: 1 });
  await expect(problem).toBeFocused();
}

test("#4718 a refused expert save puts its reason in view and in focus", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signInAsAdmin(page);

  for (const viewport of WIDTHS) {
    await test.step(`${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      const run = Date.now().toString(36);
      const expert = await adminWrite(page, {
        path: "/v1/admin/experts",
        payload: { familyName: `Конфликтова${run}`, givenName: "Анна" },
      });
      await page.goto(`/experts/${expert.id}`);
      await expect(page.getByTestId("expert-family-name")).toHaveValue(
        `Конфликтова${run}`,
      );

      // The same row saved elsewhere: this page then holds a stale version.
      const savedElsewhere = (version: number) =>
        adminWrite(page, {
          path: `/v1/admin/experts/${expert.id}`,
          method: "PATCH",
          payload: { affiliation: `Другая вкладка ${version}` },
          version,
        });
      const refusal = page.getByTestId("update-error");

      await savedElsewhere(expert.version);
      await page.getByTestId("expert-professional-role").fill("Кардиолог");
      // A refused save makes the page read the row again, so it knows the
      // current version; the next conflict has to come after that read.
      const readAgain = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).pathname === `/v1/admin/experts/${expert.id}`,
      );
      await pressSave(page);
      await expectInViewAndFocused(refusal);
      const current = (await (await readAgain).json()) as { version: number };

      // Refused again: the banner comes back to the operator, not only once.
      await savedElsewhere(current.version);
      await pressSave(page);
      await expectInViewAndFocused(refusal);

      // Refused by the browser: an empty required field at the top of the form.
      await page.reload();
      const familyName = page.getByTestId("expert-family-name");
      await expect(familyName).toHaveValue(`Конфликтова${run}`);
      await familyName.fill("");
      await pressSave(page);
      await expectInViewAndFocused(familyName);
      await familyName.fill(`Конфликтова${run}`);

      // A file that is not an image: no field is invalid, the save still stops.
      await page.locator("#photo").setInputFiles({
        name: "photo.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("не изображение"),
      });
      const photoProblem = page.getByTestId("expert-photo-error");
      await expect(photoProblem).toBeVisible();
      await pressSave(page);
      await expectInViewAndFocused(photoProblem);

      // Accepted after a reload: the saved notice, no refusal.
      await page.reload();
      await expect(familyName).toHaveValue(`Конфликтова${run}`);
      await page.getByTestId("expert-professional-role").fill("Кардиолог");
      await pressSave(page);
      await expect(page.getByTestId("update-saved")).toBeAttached();
      await expect(refusal).toHaveCount(0);
    });
  }
});

/**
 * A picker that gives react-hook-form nothing to focus: on the direction
 * adjacency form the two selects are filled and only «Вид связи» is empty.
 */
test("#4718 a save refused over an empty picker alone puts the picker in view and in focus", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signInAsAdmin(page);
  const run = Date.now().toString(36);
  const direction = (title: string) =>
    adminWrite(page, {
      path: "/v1/admin/directions",
      payload: { title: `${title} ${run}` },
    });
  const from = await direction("Смежность А");
  const to = await direction("Смежность Б");

  for (const viewport of WIDTHS) {
    await test.step(`${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await page.goto("/direction-adjacency/create");
      await page
        .getByTestId("direction-adjacency-direction")
        .selectOption(from.id);
      await page
        .getByTestId("direction-adjacency-adjacent")
        .selectOption(to.id);
      await page.getByTestId("submit-direction-adjacency").click();
      await expectInViewAndFocused(page.locator("#kind"));
    });
  }
});

/**
 * #4753 — the refusal of a row command shows above the list, and the
 * closed dialog hands the focus back to its trigger a task later. So the check
 * waits for the dialog to be gone and for that task before it looks.
 */
async function expectHeldAfterClose(
  page: Page,
  dialog: Locator,
  target: Locator,
): Promise<void> {
  await expect(dialog).toHaveCount(0);
  await expect(target).toBeVisible();
  await page.evaluate(
    () => new Promise((resolve) => setTimeout(() => resolve(null), 200)),
  );
  await expectInViewAndFocused(target);
}

/** A width switch reflows the page, so the refusal is centred again for the shot. */
const shotOf = (refusal: Locator) => ({
  fullPage: false,
  desktopWidth: 1280,
  prepare: () =>
    refusal.evaluate((element) => element.scrollIntoView({ block: "center" })),
});

test("#4753 a save refused in a dialog of a long relationship list puts its reason in view and in focus", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page);
  const stamp = Date.now().toString(36);
  const eventId = await createDraftEvent(page, `Длинный состав ${stamp}`);
  const COUNT = 8;
  let last = { id: "", version: 0 };
  for (let position = 0; position < COUNT; position += 1) {
    const expert = await seedExpert(page, `Составов-${position}-${stamp}`);
    last = await linkExpert(page, eventId, expert.id, position);
  }
  const refusal = page.getByTestId("event-experts-command-error");
  const editId = `event-expert-edit-${last.id}`;
  const edit = page.getByTestId(editId);
  const editDialog = page.getByTestId(`${editId}-dialog`);
  const retireId = `event-expert-${last.id}-retire`;
  const retire = page.getByTestId(retireId);
  const retireDialog = page.getByTestId(`${retireId}-confirm`);

  /** The last row's position set to one another row holds: a real 409. */
  async function saveTakenPosition(): Promise<void> {
    await edit.click();
    await page.getByTestId(`${editId}-position`).fill("0");
    await page.getByTestId(`${editId}-submit`).click();
  }

  for (const viewport of WIDTHS) {
    await test.step(`${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await page.goto(`/events/${eventId}`);
      await openExpertsTab(page);
      await expertNamesLoaded(page);

      // #1978: a taken position keeps the dialog, its field in view and focused.
      const position = page.getByTestId(`${editId}-position`);
      await saveTakenPosition();
      await expect(position).toHaveAttribute("aria-invalid", "true");
      await expectInViewAndFocused(position);
      await page.getByTestId(`${editId}-submit`).click();
      await expectInViewAndFocused(position);

      // Walking away gives the focus back to the button that opened the dialog.
      await page.keyboard.press("Escape");
      await expectHeldAfterClose(page, editDialog, edit);

      // A row command closes its dialog and says the refusal in the banner above
      // the list: the link was edited elsewhere.
      await retire.click();
      last = await adminWrite(page, {
        path: `/v1/admin/event-experts/${last.id}`,
        method: "PATCH",
        payload: { role: `Правка ${viewport.width}` },
        version: last.version,
      });
      await page.getByTestId(`${retireId}-submit`).click();
      await expectHeldAfterClose(page, retireDialog, refusal);
      if (viewport.width === 1280) {
        await evidenceShot(page, "panel-refused", shotOf(refusal));
      }

      // The banner is still there: the next refusal brings it back all the same.
      await retire.click();
      await adminWrite(page, {
        path: `/v1/admin/event-experts/${last.id}`,
        method: "PATCH",
        payload: { role: `Правка ещё раз ${viewport.width}` },
        version: last.version,
      }).then((written) => (last = written));
      await page.getByTestId(`${retireId}-submit`).click();
      await expectHeldAfterClose(page, retireDialog, refusal);
    });
  }

  // Accepted: the notice, no refusal.
  await page.reload();
  await openExpertsTab(page);
  await edit.click();
  await page.getByTestId(`${editId}-position`).fill(String(COUNT + 10));
  await page.getByTestId(`${editId}-submit`).click();
  await expect(page.getByTestId("event-experts-notice")).toBeAttached();
  await expect(refusal).toHaveCount(0);
});

/** A school and a draft course in it, through the admin API. */
async function seedCourse(
  page: Page,
): Promise<{ projectId: string; school: Written; course: Written }> {
  const stamp = Date.now().toString(36);
  const direction = await adminWrite(page, {
    path: "/v1/admin/directions",
    payload: { title: `Кардиология ${stamp}` },
  });
  const expert = await seedExpert(page, `Школьнов-${stamp}`);
  const project = await adminWrite(page, {
    path: "/v1/admin/projects",
    payload: {
      title: `Школа кардиологии ${stamp}`,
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
      slug: `kardio-${stamp}`,
      title: `Школа кардиологии ${stamp}`,
      facts: [1, 2, 3, 4].map((no) => ({
        label: `${no}`,
        text: `факт номер ${no}`,
      })),
    },
  });
  const course = await adminWrite(page, {
    path: "/v1/admin/learning/courses",
    payload: {
      schoolId: school.id,
      projectId: project.id,
      slug: `ekg-${stamp}`,
      title: `ЭКГ ${stamp}`,
    },
  });
  return { projectId: project.id, school, course };
}

test("#4753 a refused save of a school and of a course puts its reason in view and in focus", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page);
  const { school, course } = await seedCourse(page);
  const refusal = page.getByTestId("write-refusal");
  const save = page.getByRole("button", { name: "Сохранить", exact: true });

  for (const [kind, id] of [
    ["school", school.id],
    ["course", course.id],
  ] as const) {
    const api = `/v1/admin/learning/${kind}s/${id}`;
    const isRead = (method: string, url: string) =>
      method === "GET" && new URL(url).pathname === api;
    for (const viewport of WIDTHS) {
      await test.step(`${kind} ${viewport.width}px`, async () => {
        await page.setViewportSize(viewport);
        const opened = page.waitForResponse((r) =>
          isRead(r.request().method(), r.url()),
        );
        await page.goto(`/learning/${kind}s/${id}`);
        let held = (await (await opened).json()) as { version: number };

        // Refused twice: each time the row was saved elsewhere meanwhile. The
        // refusal re-reads it, so the next conflict comes after that read.
        for (const turn of [1, 2]) {
          await adminWrite(page, {
            path: api,
            method: "PATCH",
            payload: {
              description: `Другая вкладка ${viewport.width}-${turn}`,
            },
            version: held.version,
          });
          const readAgain = page.waitForResponse((r) =>
            isRead(r.request().method(), r.url()),
          );
          await save.scrollIntoViewIfNeeded();
          await save.click();
          held = (await (await readAgain).json()) as { version: number };
          await expectInViewAndFocused(refusal);
        }
        if (kind === "school" && viewport.width === 1280) {
          await evidenceShot(page, "editor-refused", shotOf(refusal));
        }

        // Accepted: the saved notice, no refusal.
        await save.click();
        await expect(page.getByTestId("write-saved")).toBeAttached();
        await expect(refusal).toHaveCount(0);
      });
    }
  }
});

test("#4753 a refused save of a lesson and of its rules puts its reason in view and in focus", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page);
  const { projectId, course } = await seedCourse(page);
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId: course.id, title: "Ритм" },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: "Основы ЭКГ" },
  });
  const STEPS = 6;
  let last: Written = { id: "", version: 0 };
  for (let no = 1; no <= STEPS; no += 1) {
    last = await adminWrite(page, {
      path: "/v1/admin/learning/steps",
      payload: {
        lessonId: lesson.id,
        type: "download",
        title: `Памятка ${no}`,
        durationMin: 1,
        payload: { fileName: `pamyatka-${no}.pdf` },
      },
    });
  }
  const refusal = page.getByTestId("write-refusal");
  const lessonApi = `/v1/admin/learning/lessons/${lesson.id}`;
  const remove = page.getByRole("button", { name: `Удалить шаг ${STEPS}` });
  const threshold = page.getByTestId("setting-test.threshold");
  const mark = threshold.getByRole("spinbutton");
  const saveRules = page.getByRole("button", { name: "Сохранить правила" });

  for (const viewport of WIDTHS) {
    await test.step(`lesson ${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await page.goto(`/learning/lessons/${lesson.id}`);
      await expect(remove).toBeEnabled();
      // Refused twice: the last step was edited elsewhere meanwhile. The
      // refusal re-reads the lesson, so the next conflict comes after that read.
      for (const turn of [1, 2]) {
        last = await adminWrite(page, {
          path: `/v1/admin/learning/steps/${last.id}`,
          method: "PATCH",
          payload: { title: `Памятка ${viewport.width}-${turn}` },
          version: last.version,
        });
        const readAgain = page.waitForResponse(
          (r) =>
            r.request().method() === "GET" &&
            new URL(r.url()).pathname === lessonApi,
        );
        await remove.scrollIntoViewIfNeeded();
        await remove.click();
        await readAgain;
        // The re-read has redrawn the steps under the refusal.
        await expect(page.getByTestId(`step-row-${STEPS}`)).toContainText(
          `Памятка ${viewport.width}-${turn}`,
        );
        await expectInViewAndFocused(refusal);
      }
    });

    await test.step(`rules ${viewport.width}px`, async () => {
      await page.goto(`/learning/rules/lesson/${lesson.id}`);
      await threshold.getByRole("button", { name: /^Изменить/u }).click();
      await mark.fill("900");
      for (let turn = 1; turn <= 2; turn += 1) {
        const answered = page.waitForResponse(
          (r) => r.request().method() === "PUT",
        );
        await saveRules.scrollIntoViewIfNeeded();
        await saveRules.click();
        expect((await answered).ok()).toBe(false);
        await expectInViewAndFocused(refusal);
      }
      // Accepted: no refusal. Each width saves a mark of its own.
      await mark.fill(viewport.width === 1280 ? "60" : "70");
      await saveRules.click();
      await expect(threshold).toContainText("Задано здесь");
      await expect(saveRules).toBeDisabled();
      await expect(refusal).toHaveCount(0);
    });
  }

  // Accepted: the step is gone, no refusal.
  await page.goto(`/learning/lessons/${lesson.id}`);
  await remove.click();
  await expect(page.getByTestId(`step-row-${STEPS}`)).toHaveCount(0);
  await expect(refusal).toHaveCount(0);
});
