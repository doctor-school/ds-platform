import { expect, test, type Page } from "@playwright/test";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { adminWrite, expectNoPageSideScroll } from "./support/admin-write";
import { evidenceShot } from "./support/evidence-shot";
import { signInDoctorOnAdminOrigin } from "./support/storefront-session";
import { selectRelationshipCombobox } from "./support/relationship-combobox";

/**
 * 024 EARS-28 / EARS-29 slice 1 (#4011) — the «Обучение» section on the REAL
 * Refine → NestJS → Postgres path: the course list, a module and a lesson added
 * on the course screen, the lesson composed of a video (provider source), a
 * download (uploaded file) and the exit test, the publish refused with every
 * missing item named in words and then accepted, and the «Путь (Duolingo)»
 * preset applied on the course.
 *
 * The school and the course are created through the admin API, over the
 * direction, expert and project the admin API authors here — no fixture SQL;
 * the 023 structure editor screens have their own journey
 * (`learning-structure-editor.spec.ts`).
 *
 * Dev-stand-gated like every `apps/admin/e2e` flow spec: run with
 * `--config=playwright.flows.config.ts` against a booted admin + api.
 * `E2E_SHOT_DIR` opts into the captures the PR body cites.
 */
const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };

const RUN = Date.now().toString(36);
const COURSE_SLUG = `ekg-${RUN}`;
const COURSE_TITLE = `ЭКГ с нуля ${RUN}`;
const MODULE_TITLE = "Ритм";
const LESSON_TITLE = "Основы ЭКГ";
/** A minimal PDF the 012 media contract accepts for a download step. */
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

async function shots(page: Page, name: string): Promise<void> {
  // The phone width never side-scrolls, with or without captures.
  await page.setViewportSize(NARROW);
  await expectNoPageSideScroll(page);
  await page.setViewportSize(WIDE);
  // Captures at both widths and both palettes: the admin's dark palette is the
  // `.dark` token block on the document root, not `prefers-color-scheme`.
  await evidenceShot(page, `admin-${name}`);
}

/**
 * A raw admin write whose refusal the journey asserts (`adminWrite` expects a
 * success): the same CSRF + `Idempotency-Key` envelope, `If-Match` from the
 * row's version.
 */
async function adminRefusal(
  page: Page,
  input: { method: "POST" | "PUT"; path: string; payload: unknown; version?: number },
): Promise<{ status: number; errorCode?: string; paths: string[] }> {
  return page.evaluate(async ({ method, path, payload, version }) => {
    const csrf =
      document.cookie
        .split("; ")
        .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
        ?.split("=")[1] ?? "";
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
      "x-ds-admin-csrf": decodeURIComponent(csrf),
      "idempotency-key": crypto.randomUUID(),
    };
    if (version !== undefined) headers["if-match"] = `W/"${version}"`;
    const res = await fetch(path, {
      method,
      credentials: "include",
      headers,
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => null)) as {
      errorCode?: string;
      errors?: { path: string }[];
    } | null;
    return {
      status: res.status,
      errorCode: json?.errorCode,
      paths: (json?.errors ?? []).map((e) => e.path),
    };
  }, input);
}

/** The lesson as the admin API holds it (step ids and versions). */
async function adminLesson(
  page: Page,
  lessonId: string,
): Promise<{ steps: { id: string; version: number }[] }> {
  return page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/learning/lessons/${id}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return res.json();
  }, lessonId);
}

/** Direction, expert, project, school and course through the admin API. */
async function authorCourse(
  page: Page,
  run = RUN,
): Promise<{ courseId: string; projectId: string }> {
  const direction = await adminWrite(page, {
    path: "/v1/admin/directions",
    payload: { title: `Кардиология ${run}` },
  });
  const expert = await adminWrite(page, {
    path: "/v1/admin/experts",
    payload: {
      familyName: `Учебная${run}`,
      givenName: "Анна",
      professionalRole: "Кардиолог",
      credentials: "к. м. н.",
      affiliation: "Академия Doctor.School",
      bio: "Ведёт школу ЭКГ.",
    },
  });
  const project = await adminWrite(page, {
    path: "/v1/admin/projects",
    payload: {
      title: `Школа ЭКГ ${run}`,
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
      slug: `school-${run}`,
      title: `Школа ЭКГ ${run}`,
    },
  });
  const course = await adminWrite(page, {
    path: "/v1/admin/learning/courses",
    payload: {
      schoolId: school.id,
      projectId: project.id,
      slug: `ekg-${run}`,
      title: `ЭКГ с нуля ${run}`,
    },
  });
  return { courseId: course.id, projectId: project.id };
}

test("024 EARS-28 / EARS-29 — a staff member composes a lesson, publishes it and applies a preset", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const { courseId } = await authorCourse(page);

  // The section and its course list.
  await page.goto("/");
  await page.getByTestId("nav-learning").click();
  await expect(page).toHaveURL(/\/learning$/u);
  // The shared stand holds many courses: find this run's by its address.
  const search = page.getByRole("searchbox", { name: "Поиск курса" });
  await search.fill(COURSE_SLUG);
  await search.press("Enter");
  await expect(page.getByTestId("learning-courses-total")).toHaveText(
    "Найдено: 1",
  );
  // The list draws a table and, at a phone width, cards: the visible one counts.
  const row = page
    .getByTestId(`learning-course-row-${COURSE_SLUG}`)
    .filter({ visible: true });
  await expect(row).toHaveText(COURSE_TITLE);
  await expect(
    page
      .getByTestId(`learning-course-state-${COURSE_SLUG}`)
      .filter({ visible: true }),
  ).toHaveText("Черновик");
  await shots(page, "learning-list");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/learning/courses/${courseId}$`, "u"));

  // A module, then a lesson in it.
  await expect(
    page.getByRole("heading", { level: 1, name: COURSE_TITLE }),
  ).toBeVisible();
  await page.getByLabel("Название модуля").fill(MODULE_TITLE);
  await page.getByRole("button", { name: "Добавить модуль" }).click();
  const module = page.getByTestId("module-1");
  await expect(
    module.getByRole("heading", { name: `Модуль 1. ${MODULE_TITLE}` }),
  ).toBeVisible();
  await module.getByLabel("Название урока").fill(LESSON_TITLE);
  await module.getByLabel("Описание").fill("Зубцы, интервалы и ритм.");
  await module.getByLabel("Анонс").fill("Пять признаков синусового ритма.");
  await module.getByRole("button", { name: "Добавить урок" }).click();
  const lessonLink = module.getByRole("link", {
    name: new RegExp(`Урок 1\\. ${LESSON_TITLE}`, "u"),
  });
  await expect(lessonLink).toBeVisible();
  await lessonLink.click();
  await expect(page).toHaveURL(/\/learning\/lessons\/[0-9a-f-]{36}$/u);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");

  // A video and a download, each without its media yet.
  const form = page.getByTestId("add-step-form");
  await form.getByLabel("Тип шага").selectOption("video");
  await form.getByLabel("Название шага").fill("Ритм сердца");
  await form.getByLabel("Длительность шага, мин").fill("8");
  await form.getByLabel("Длина видео, секунд").fill("420");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(page.getByTestId("step-row-1")).toContainText("Ритм сердца");
  await form.getByLabel("Тип шага").selectOption("download");
  await form.getByLabel("Название шага").fill("Памятка");
  await form.getByLabel("Длительность шага, мин").fill("2");
  await form.getByLabel("Имя файла у врача").fill("pamyatka.pdf");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(page.getByTestId("step-row-2")).toContainText("Памятка");

  // Reject: the publish names every missing item and changes nothing.
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  const refusal = page.getByTestId("publish-refusal");
  await expect(refusal).toContainText("Урок пока нельзя опубликовать");
  await expect(refusal.getByRole("listitem")).toContainText([
    "Шаг 1 «Ритм сердца»: укажите площадку и ссылку на видео.",
    "Шаг 2 «Памятка»: загрузите файл.",
  ]);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");
  await shots(page, "lesson-publish-refused");

  // The missing items: the video's source, the file, the exit test.
  const video = page.getByTestId("step-row-1");
  // EARS-10: the picker offers only providers whose player reports a position
  // and names the one it leaves out; the API refuses that provider too.
  const providers = await video
    .getByLabel("Площадка")
    .locator("option")
    .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  expect(providers).not.toContain("cdnvideo");
  await expect(video).toContainText(
    "для шагов недоступна: её плеер не сообщает, сколько видео просмотрено.",
  );
  const lessonId = page.url().split("/").pop()!;
  const draft = await adminLesson(page, lessonId);
  const cdn = await adminRefusal(page, {
    method: "PUT",
    path: `/v1/admin/learning/steps/${draft.steps[0]!.id}/source`,
    payload: {
      provider: "cdnvideo",
      embedRef:
        "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=kcta544ubo&plid=c263cdf6-253e-400b-a008-d1775d3ee190",
    },
    version: draft.steps[0]!.version,
  });
  expect(cdn).toEqual({
    status: 400,
    errorCode: "VALIDATION_FAILED",
    paths: ["provider"],
  });
  await shots(page, "step-video-provider-hint");
  await video.getByLabel("Площадка").selectOption("youtube");
  await video.getByLabel("Ссылка или идентификатор видео").fill("dQw4w9WgXcQ");
  await video.getByRole("button", { name: "Сохранить источник" }).click();
  await expect(video).toContainText("Источник: YouTube · dQw4w9WgXcQ");
  const download = page.getByTestId("step-row-2");
  await download.getByLabel("Файл").setInputFiles({
    name: "pamyatka.pdf",
    mimeType: "application/pdf",
    buffer: PDF,
  });
  await download.getByRole("button", { name: "Загрузить файл" }).click();
  await expect(download).toContainText("Файл загружен: application/pdf");
  await form.getByLabel("Тип шага").selectOption("test");
  await form.getByLabel("Название шага").fill("Итоговый тест");
  await form.getByLabel("Длительность шага, мин").fill("5");
  await form.getByLabel("Вопрос 1", { exact: true }).fill("Норма интервала PQ?");
  await form.getByLabel("Вопрос 1, вариант 1", { exact: true }).fill("300 мс");
  await form.getByLabel("Вопрос 1, вариант 2", { exact: true }).fill("120–200 мс");
  // The DS radio is a visually hidden input inside its label: click the label.
  const correct = form.getByLabel("Вопрос 1, вариант 2 — верный");
  await correct.locator("xpath=ancestor::label[1]").click();
  await expect(correct).toBeChecked();
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(page.getByTestId("step-row-3")).toContainText("Итоговый тест");

  // Accept: the lesson is published.
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");
  await expect(page.getByTestId("publish-refusal")).toHaveCount(0);
  // A published lesson is read-only (EARS-4): no add form, no step controls,
  // the reason in words, and the API refuses a step write.
  await expect(page.getByTestId("lesson-read-only")).toContainText(
    "Урок опубликован, его шаги не меняются. Чтобы изменить шаги, снимите урок с публикации.",
  );
  await expect(page.getByTestId("add-step-form")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Сохранить источник" })).toHaveCount(0);
  await shots(page, "lesson-published");
  const added = await adminRefusal(page, {
    method: "POST",
    path: "/v1/admin/learning/steps",
    payload: { lessonId, type: "download", title: "Ещё памятка", durationMin: 1, payload: { fileName: "x.pdf" } },
  });
  expect(added.status).toBe(409);
  expect(added.errorCode).toBe("INVALID_TRANSITION");
  await expect(page.getByTestId("step-row-4")).toHaveCount(0);

  // «Снять с публикации» returns it to a draft whose steps can change again,
  // then the lesson is published once more for the course.
  await page.getByRole("button", { name: "Снять с публикации" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");
  await expect(page.getByTestId("lesson-read-only")).toHaveCount(0);
  await expect(page.getByTestId("add-step-form")).toBeVisible();
  await shots(page, "lesson-unpublished");
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");

  // The course's preset.
  await page.goto(`/learning/courses/${courseId}`);
  const panel = page.getByTestId("preset-panel");
  const preset = panel.getByLabel("Путь (Duolingo)");
  await preset.locator("xpath=ancestor::label[1]").click();
  await expect(preset).toBeChecked();
  await panel.getByRole("button", { name: "Применить пресет" }).click();
  await expect(panel.getByRole("status")).toContainText(
    "Пресет «Путь (Duolingo)» применён к курсу.",
  );
  await expect(panel.getByText("Применён: Путь (Duolingo)")).toBeVisible();
  await shots(page, "course-preset-applied");

  // Reopened, the picker starts on the applied preset, not on the first one.
  await page.reload();
  await expect(panel.getByText("Применён: Путь (Duolingo)")).toBeVisible();
  await expect(panel.getByLabel("Путь (Duolingo)")).toBeChecked();
  await expect(panel.getByLabel("ДПО / аккредитация")).not.toBeChecked();
});

/** A 1×1 PNG the question-image rule accepts. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("024 EARS-28 / EARS-32 / EARS-4 — a staff member authors a test of the six question formats, uploads the question images and publishes, refused while an image-choice question has no image", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const run = `${RUN}f`;
  const { courseId, projectId } = await authorCourse(page, run);
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId, title: "Колено" },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: "Травма колена" },
  });
  await page.goto(`/learning/lessons/${lesson.id}`);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");

  // The DS radio / checkbox is a visually hidden input inside its label.
  const tick = (root: ReturnType<Page["getByTestId"]>, label: string) =>
    root.getByLabel(label, { exact: true }).locator("xpath=ancestor::label[1]").click();
  const form = page.getByTestId("add-step-form");
  await form.getByLabel("Тип шага").selectOption("test");
  await form.getByLabel("Название шага").fill("Итоговый тест");
  await form.getByLabel("Длительность шага, мин").fill("6");
  // 1 — choice, with the context line and the explanation.
  await form.getByLabel("Вопрос 1: контекст (необязательно)").fill("Пациент 34 лет, травма колена");
  await form.getByLabel("Вопрос 1", { exact: true }).fill("Какой тест первым?");
  await form.getByLabel("Вопрос 1, вариант 1", { exact: true }).fill("Лахмана");
  await form.getByLabel("Вопрос 1, вариант 2", { exact: true }).fill("Апли");
  await tick(form, "Вопрос 1, вариант 1 — верный");
  await form
    .getByLabel("Вопрос 1: пояснение после ответа (необязательно)")
    .fill("Тест Лахмана чувствительнее.");
  // 2 — multi.
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 2: формат").selectOption("multi");
  await form.getByLabel("Вопрос 2", { exact: true }).fill("Признаки разрыва ПКС?");
  await form.getByLabel("Вопрос 2, вариант 1", { exact: true }).fill("Гемартроз");
  await form.getByLabel("Вопрос 2, вариант 2", { exact: true }).fill("Щелчок");
  await tick(form, "Вопрос 2, вариант 1 — верный");
  await tick(form, "Вопрос 2, вариант 2 — верный");
  // 3 — statement.
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 3: формат").selectOption("statement");
  await form.getByLabel("Вопрос 3", { exact: true }).fill("Лахман выполняют при 20–30°.");
  await tick(form, "Вопрос 3: верно");
  // 4 — order, its items given with a repeat first (the reject path below).
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 4: формат").selectOption("order");
  await form.getByLabel("Вопрос 4", { exact: true }).fill("Этапы реабилитации");
  await form.getByLabel("Вопрос 4, пункт 1", { exact: true }).fill("Покой");
  await form.getByLabel("Вопрос 4, пункт 2", { exact: true }).fill("Покой");
  await form.getByLabel("Вопрос 4, пункт 3", { exact: true }).fill("Сила");
  // 5 — match.
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 5: формат").selectOption("match");
  await form.getByLabel("Вопрос 5", { exact: true }).fill("Тест и структура");
  await form.getByLabel("Вопрос 5, пара 1 — слева").fill("Лахман");
  await form.getByLabel("Вопрос 5, пара 1 — справа").fill("ПКС");
  await form.getByLabel("Вопрос 5, пара 2 — слева").fill("Мак-Мюррей");
  await form.getByLabel("Вопрос 5, пара 2 — справа").fill("Мениск");
  await form.getByLabel("Вопрос 5, пара 3 — слева").fill("Якоби");
  await form.getByLabel("Вопрос 5, пара 3 — справа").fill("ЗКС");
  // 6 — image-choice: the image comes after the save.
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 6: формат").selectOption("image-choice");
  await expect(form.getByTestId("question-6")).toContainText(
    "Картинку загрузите после сохранения теста",
  );
  await form.getByLabel("Вопрос 6", { exact: true }).fill("Что на снимке?");
  await form.getByLabel("Вопрос 6, вариант 1", { exact: true }).fill("Разрыв ПКС");
  await form.getByLabel("Вопрос 6, вариант 2", { exact: true }).fill("Норма");
  await tick(form, "Вопрос 6, вариант 1 — верный");

  // Reject: the repeated item is refused on its field; nothing is added.
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(form.getByTestId("q-3-items-error")).toHaveText(
    "От 3 до 10 пунктов, без пустых и повторов",
  );
  await expect(page.getByTestId("write-refusal")).toContainText("Вопрос 4:");
  await expect(page.getByTestId("step-row-1")).toHaveCount(0);
  await shots(page, "question-formats-field-error");

  // Accept: the item fixed, the test is saved with the six formats.
  await form.getByLabel("Вопрос 4, пункт 2", { exact: true }).fill("Объём движений");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  const step = page.getByTestId("step-row-1");
  await expect(step).toContainText("Итоговый тест");
  await expect(step).toContainText("Вопрос 4 · Расставить по порядку · Этапы реабилитации");
  await expect(step.getByTestId("question-image-6")).toContainText("нужна картинка");
  const saved = await adminLesson(page, lesson.id);
  expect(saved.steps).toHaveLength(1);

  // The question image with its alt text.
  await step.getByLabel("Вопрос 6: картинка").setInputFiles({
    name: "knee.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await step.getByLabel("Вопрос 6: описание картинки").fill("МРТ коленного сустава");
  await step.getByRole("button", { name: "Загрузить картинку к вопросу 6" }).click();
  await expect(step.getByTestId("question-image-6")).toContainText(
    "Картинка загружена: МРТ коленного сустава",
  );
  await shots(page, "question-formats-saved");

  // Edit in place: a seventh question, an image-choice, added through the edit
  // path. A successful save closes the editor and shows the image forms.
  const editor = step.locator('[data-testid^="edit-questions-"]');
  await step.getByRole("button", { name: "Изменить вопросы шага 1" }).click();
  await expect(step.getByLabel("Вопрос 4, пункт 2", { exact: true })).toHaveValue(
    "Объём движений",
  );
  await step.getByRole("button", { name: "Добавить вопрос" }).click();
  await step.getByLabel("Вопрос 7: формат").selectOption("image-choice");
  await step.getByLabel("Вопрос 7", { exact: true }).fill("Что на втором снимке?");
  await step.getByLabel("Вопрос 7, вариант 1", { exact: true }).fill("Мениск");
  await step.getByLabel("Вопрос 7, вариант 2", { exact: true }).fill("Норма");
  await tick(step, "Вопрос 7, вариант 1 — верный");
  await step.getByRole("button", { name: "Сохранить вопросы" }).click();
  await expect(editor).toHaveCount(0);
  await expect(
    step.getByRole("button", { name: "Изменить вопросы шага 1" }),
  ).toBeVisible();
  await expect(step).toContainText("Вопросов: 7");
  await expect(step.getByTestId("question-image-6")).toContainText(
    "Картинка загружена: МРТ коленного сустава",
  );
  await expect(step.getByTestId("question-image-7")).toContainText("нужна картинка");
  await shots(page, "question-formats-edited");

  // Reject: the publish names the image-choice question still without its image.
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  const refusal = page.getByTestId("publish-refusal");
  await expect(refusal.getByRole("listitem")).toHaveText([
    "Шаг 1 «Итоговый тест», вопрос 7: загрузите картинку с описанием.",
  ]);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");
  await shots(page, "question-formats-publish-refused");
  await step.getByLabel("Вопрос 7: картинка").setInputFiles({
    name: "knee-2.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await step.getByLabel("Вопрос 7: описание картинки").fill("МРТ мениска");
  await step.getByRole("button", { name: "Загрузить картинку к вопросу 7" }).click();
  await expect(step.getByTestId("question-image-7")).toContainText(
    "Картинка загружена: МРТ мениска",
  );

  // A second save of the same questions keeps both images: the editor re-read
  // the saved questions, so it writes their live ids back.
  await step.getByRole("button", { name: "Изменить вопросы шага 1" }).click();
  await step.getByRole("button", { name: "Сохранить вопросы" }).click();
  await expect(editor).toHaveCount(0);
  await expect(step.getByTestId("question-image-6")).toContainText(
    "Картинка загружена: МРТ коленного сустава",
  );
  await expect(step.getByTestId("question-image-7")).toContainText(
    "Картинка загружена: МРТ мениска",
  );
  // Accept: every format, each image in place — the lesson publishes.
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");
});

/** Remove a step through the admin API (its row's version as `If-Match`). */
async function removeStep(page: Page, stepId: string, version: number) {
  const status = await page.evaluate(
    async ({ stepId, version }) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const res = await fetch(`/v1/admin/learning/steps/${stepId}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          accept: "application/json",
          "x-ds-admin-csrf": decodeURIComponent(csrf),
          "idempotency-key": crypto.randomUUID(),
          "if-match": `W/"${version}"`,
        },
      });
      return res.status;
    },
    { stepId, version },
  );
  expect(status).toBe(200);
}

test("024 EARS-28 / EARS-19 — a staff member picks each question's corrective step among the course's steps, is refused a step that left the course, and reads the pick back on edit", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const run = `${RUN}c`;
  const { courseId, projectId } = await authorCourse(page, run);
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId, title: "Колено" },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: "Травма колена" },
  });
  const rehab = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: "Реабилитация" },
  });
  const video = (lessonId: string, title: string) =>
    adminWrite(page, {
      path: "/v1/admin/learning/steps",
      payload: { lessonId, type: "video", title, durationMin: 4, payload: { durationSec: 240 } },
    });
  const lachman = await video(lesson.id, "Разбор: тест Лахмана");
  const bracing = await video(rehab.id, "Ортез после травмы");
  const squats = await video(rehab.id, "Приседания у стены");
  // A step of another course is refused through the API on its field.
  const other = await authorCourse(page, `${run}o`);
  const otherModule = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId: other.courseId, title: "Чужой модуль" },
  });
  const otherLesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: otherModule.id, projectId: other.projectId, title: "Чужой урок" },
  });
  const foreign = await video(otherLesson.id, "Чужое видео");
  const opt = (text: string, correct: boolean) => ({ text, correct });
  const crossCourse = await adminRefusal(page, {
    method: "POST",
    path: "/v1/admin/learning/steps",
    payload: {
      lessonId: lesson.id,
      type: "test",
      title: "Тест",
      durationMin: 1,
      payload: {
        kind: "exit",
        questions: [{ text: "Вопрос", options: [opt("А", true), opt("Б", false)], correctiveStepId: foreign.id }],
      },
    },
  });
  expect(crossCourse).toEqual({
    status: 400,
    errorCode: "VALIDATION_FAILED",
    paths: ["payload.questions.0.correctiveStepId"],
  });

  await page.goto(`/learning/lessons/${lesson.id}`);
  await expect(page.getByTestId("step-row-1")).toContainText("Разбор: тест Лахмана");
  const tick = (root: ReturnType<Page["getByTestId"]>, label: string) =>
    root.getByLabel(label, { exact: true }).locator("xpath=ancestor::label[1]").click();
  const form = page.getByTestId("add-step-form");
  await form.getByLabel("Тип шага").selectOption("test");
  await form.getByLabel("Название шага").fill("Итоговый тест");
  await form.getByLabel("Длительность шага, мин").fill("4");
  await form.getByLabel("Вопрос 1", { exact: true }).fill("Какой тест первым?");
  await form.getByLabel("Вопрос 1, вариант 1", { exact: true }).fill("Лахмана");
  await form.getByLabel("Вопрос 1, вариант 2", { exact: true }).fill("Апли");
  await tick(form, "Вопрос 1, вариант 1 — верный");
  // The picker: «Без разбора» first, then the course's steps by module › lesson.
  const picker1 = form.getByLabel("Вопрос 1: разбор при ошибке");
  await expect(picker1).toHaveValue("");
  expect(
    await picker1.locator("optgroup").evaluateAll((gs) => gs.map((g) => (g as HTMLOptGroupElement).label)),
  ).toEqual(["Колено › Травма колена", "Колено › Реабилитация"]);
  await expect(picker1.locator("option")).toHaveText([
    "Без разбора",
    "Разбор: тест Лахмана",
    "Ортез после травмы",
    "Приседания у стены",
  ]);
  await picker1.selectOption(lachman.id);
  await form.getByRole("button", { name: "Добавить вопрос" }).click();
  await form.getByLabel("Вопрос 2: формат").selectOption("statement");
  await form.getByLabel("Вопрос 2", { exact: true }).fill("Ортез носят первые две недели.");
  await tick(form, "Вопрос 2: верно");
  await form.getByLabel("Вопрос 2: разбор при ошибке").selectOption(bracing.id);
  await shots(page, "corrective-step-picker");

  // Reject: the step picked for question 2 leaves the course before the save —
  // refused on the picker, nothing added.
  await removeStep(page, bracing.id, bracing.version);
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(form.getByTestId("q-1-correctiveStepId-error")).toHaveText(
    "Разбор — шаг этого курса, кроме самого теста",
  );
  await expect(form.getByLabel("Вопрос 2: разбор при ошибке")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByTestId("step-row-2")).toHaveCount(0);
  await shots(page, "corrective-step-refused");

  // Accept: another step of the course picked, the test is saved.
  await form.getByLabel("Вопрос 2: разбор при ошибке").selectOption(squats.id);
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  const step = page.getByTestId("step-row-2");
  await expect(step).toContainText("Итоговый тест");
  const saved = (await adminLesson(page, lesson.id)) as unknown as {
    steps: { questions: { correctiveStepId: string | null }[] | null }[];
  };
  expect(saved.steps[1]!.questions!.map((q) => q.correctiveStepId)).toEqual([lachman.id, squats.id]);

  // Edit: the picks read back; the removed step and the test itself are not offered.
  await step.getByRole("button", { name: "Изменить вопросы шага 2" }).click();
  await expect(step.getByLabel("Вопрос 1: разбор при ошибке")).toHaveValue(lachman.id);
  await expect(step.getByLabel("Вопрос 2: разбор при ошибке")).toHaveValue(squats.id);
  await expect(step.getByLabel("Вопрос 1: разбор при ошибке").locator("option")).toHaveText([
    "Без разбора",
    "Разбор: тест Лахмана",
    "Приседания у стены",
  ]);
  await step.getByLabel("Вопрос 1: разбор при ошибке").selectOption("");
  await shots(page, "corrective-step-edit");
  await step.getByRole("button", { name: "Сохранить вопросы" }).click();
  await expect(step.locator('[data-testid^="edit-questions-"]')).toHaveCount(0);
  const edited = (await adminLesson(page, lesson.id)) as unknown as {
    steps: { questions: { correctiveStepId: string | null }[] | null }[];
  };
  expect(edited.steps[1]!.questions!.map((q) => q.correctiveStepId)).toEqual([null, squats.id]);
});

test("024 EARS-8 / EARS-18 — a staff member makes a lesson's entry test, reads its kind back on edit and is refused a second one", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const run = `${RUN}e`;
  const { courseId, projectId } = await authorCourse(page, run);
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId, title: "Колено" },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: "Травма колена" },
  });
  await adminWrite(page, {
    path: "/v1/admin/learning/steps",
    payload: { lessonId: lesson.id, type: "video", title: "Разбор травмы", durationMin: 4, payload: { durationSec: 240 } },
  });

  await page.goto(`/learning/lessons/${lesson.id}`);
  await expect(page.getByTestId("step-row-1")).toContainText("Разбор травмы");
  const tick = (root: ReturnType<Page["getByTestId"]>, label: string) =>
    root.getByLabel(label, { exact: true }).locator("xpath=ancestor::label[1]").click();
  const form = page.getByTestId("add-step-form");
  const addTest = async (title: string, kind: "entry" | "exit") => {
    await form.getByLabel("Тип шага").selectOption("test");
    const picker = form.getByLabel("Вид теста");
    // The exit test is the default; the entry test is the other choice.
    await expect(picker).toHaveValue("exit");
    await expect(picker.locator("option")).toHaveText(["Итоговый тест", "Входной тест"]);
    await picker.selectOption(kind);
    await form.getByLabel("Название шага").fill(title);
    await form.getByLabel("Длительность шага, мин").fill("10");
    await form.getByLabel("Вопрос 1", { exact: true }).fill("С чего начать осмотр?");
    await form.getByLabel("Вопрос 1, вариант 1", { exact: true }).fill("С теста Лахмана");
    await form.getByLabel("Вопрос 1, вариант 2", { exact: true }).fill("С МРТ");
    await tick(form, "Вопрос 1, вариант 1 — верный");
  };

  // Accept: the entry test is written as `kind: entry` and named so in its row.
  await addTest("Входной тест урока", "entry");
  await shots(page, "test-kind-entry-picked");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  const entry = page.getByTestId("step-row-2");
  await expect(entry).toContainText("Входной тест · Входной тест урока");
  const saved = (await adminLesson(page, lesson.id)) as unknown as {
    steps: { payload: { kind?: string } }[];
  };
  expect(saved.steps[1]!.payload.kind).toBe("entry");

  // Edit: the stored kind reads back and stays on save.
  await entry.getByRole("button", { name: "Изменить вопросы шага 2" }).click();
  await expect(entry.getByLabel("Вид теста")).toHaveValue("entry");
  await shots(page, "test-kind-edit");
  await entry.getByRole("button", { name: "Сохранить вопросы" }).click();
  await expect(entry.locator('[data-testid^="edit-questions-"]')).toHaveCount(0);
  const edited = (await adminLesson(page, lesson.id)) as unknown as {
    steps: { payload: { kind?: string } }[];
  };
  expect(edited.steps[1]!.payload.kind).toBe("entry");

  // Reject: a second entry test in the lesson is refused in words, nothing added.
  await addTest("Ещё один входной", "entry");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(page.getByTestId("write-refusal")).toContainText(
    "В уроке уже есть входной тест — второй сделайте итоговым.",
  );
  await expect(page.getByTestId("step-row-3")).toHaveCount(0);
  await shots(page, "test-kind-second-entry-refused");

  // The same test as the exit test is accepted.
  await form.getByLabel("Вид теста").selectOption("exit");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  await expect(page.getByTestId("step-row-3")).toContainText("Итоговый тест · Ещё один входной");
});

/** The first page of the lesson's feedback as the staff endpoint answers it. */
async function staffFeedback(page: Page, lessonId: string): Promise<string> {
  return page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/learning/lessons/${id}/feedback`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return res.text();
  }, lessonId);
}

test("024 EARS-28 / EARS-23 — a staff member marks a download as a partner's, is refused an organisation the registry does not hold, and reads the doctors' feedback without the doctors", async ({
  page,
  browser,
}) => {
  const run = `p${RUN}`;
  const PARTNER = `Партнёр памяток ${run}`;
  const FIRST = "Памятка полезная.";
  const LAST = `Первая строка отзыва\n\n<b>не разметка</b> ${"оченьдлинноеслово".repeat(20)}`;
  const PER_PAGE = 20;
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const { courseId, projectId } = await authorCourse(page, run);
  await adminWrite(page, {
    path: "/v1/admin/organisations",
    payload: { title: PARTNER },
  });
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId, title: MODULE_TITLE },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: LESSON_TITLE },
  });
  await page.goto(`/learning/lessons/${lesson.id}`);
  const feedback = page.getByTestId("lesson-feedback");
  await expect(feedback.getByText("Отзывов пока нет")).toBeVisible();

  // The picker shows only for a type that may carry a partner.
  const form = page.getByTestId("add-step-form");
  await form.getByLabel("Тип шага").selectOption("video");
  await expect(form.getByLabel("Партнёр материала")).toHaveCount(0);
  await form.getByLabel("Тип шага").selectOption("download");
  await form.getByLabel("Название шага").fill("Памятка");
  await form.getByLabel("Длительность шага, мин").fill("2");
  await form.getByLabel("Имя файла у врача").fill("pamyatka.pdf");
  await selectRelationshipCombobox(page, "new-step-partner", PARTNER, PARTNER);

  // Reject: the registry has no delete, so the request leaves the browser with
  // an id the registry does not hold; the API's own refusal comes back.
  await page.route("**/v1/admin/learning/steps", (route) =>
    route.continue({
      postData: JSON.stringify({
        ...(route.request().postDataJSON() as object),
        partnerOrganisationId: crypto.randomUUID(),
      }),
    }),
  );
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  const field = form.getByLabel("Партнёр материала");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(
    "Такой организации нет в реестре — выберите другую.",
  );
  await expect(page.getByTestId("step-row-1")).toHaveCount(0);
  await expect(form.getByLabel("Название шага")).toHaveValue("Памятка");
  await shots(page, "step-partner-refused");

  // Accept: the same form saves with the picked partner.
  await page.unroute("**/v1/admin/learning/steps");
  await form.getByRole("button", { name: "Добавить шаг" }).click();
  const step = page.getByTestId("step-row-1");
  await expect(step.getByLabel("Партнёр материала")).toContainText(PARTNER);
  await expect(page.getByTestId("write-refusal")).toHaveCount(0);
  await page.reload();
  await expect(step.getByLabel("Партнёр материала")).toContainText(PARTNER);

  // Removed and set again on the stored step.
  const save = step.getByRole("button", { name: "Сохранить партнёра" });
  // The row re-mounts on the saved version, so each saved state is read back
  // on a fresh page: what shows is what the server holds.
  const saved = async () => {
    const answered = page.waitForResponse(
      (res) =>
        res.request().method() === "PATCH" &&
        res.url().includes("/v1/admin/learning/steps/"),
    );
    await save.click();
    expect((await answered).status()).toBe(200);
    await page.reload();
    await expect(save).toBeDisabled();
  };
  await expect(save).toBeDisabled();
  await step.getByRole("button", { name: "Убрать партнёра" }).click();
  await saved();
  await expect(step.getByLabel("Партнёр материала")).toContainText(
    "Без партнёра",
  );
  const stepId = (await adminLesson(page, lesson.id)).steps[0]!.id;
  await selectRelationshipCombobox(
    page,
    `step-${stepId}-partner`,
    PARTNER,
    PARTNER,
  );
  await saved();
  await expect(step.getByLabel("Партнёр материала")).toContainText(PARTNER);
  await shots(page, "step-partner");

  // The file and the exit test, then the lesson and the course are published.
  await step.getByLabel("Файл").setInputFiles({
    name: "pamyatka.pdf",
    mimeType: "application/pdf",
    buffer: PDF,
  });
  await step.getByRole("button", { name: "Загрузить файл" }).click();
  await expect(step).toContainText("Файл загружен: application/pdf");
  await adminWrite(page, {
    path: "/v1/admin/learning/steps",
    payload: {
      lessonId: lesson.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 3,
      payload: {
        kind: "exit",
        questions: [
          {
            text: "Норма интервала PQ?",
            options: [
              { text: "120–200 мс", correct: true },
              { text: "300 мс", correct: false },
            ],
          },
        ],
      },
    },
  });
  await page.reload();
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");
  await expect(step).toContainText("Партнёрский материал");
  const courseVersion = await page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/learning/courses/${id}`, {
      credentials: "include",
    });
    return ((await res.json()) as { version: number }).version;
  }, courseId);
  await adminWrite(page, {
    path: `/v1/admin/learning/courses/${courseId}/publish`,
    version: courseVersion,
  });

  // Doctors send one more than a page through the real doctor endpoint, each up
  // to the ten a day a doctor may send on a step.
  const PER_DOCTOR = 10;
  const doctors: string[] = [];
  const texts = [
    FIRST,
    ...Array.from({ length: PER_PAGE - 1 }, (_, i) => `Отзыв номер ${i + 2}.`),
    LAST,
  ];
  for (let sent = 0; sent < texts.length; sent += PER_DOCTOR) {
    const context = await browser.newContext({ baseURL: ADMIN_ORIGIN });
    const doctorPage = await context.newPage();
    await doctorPage.goto("/login");
    const { email } = await signInDoctorOnAdminOrigin(
      doctorPage,
      `feedback-doctor-${sent}`,
    );
    doctors.push(email);
    for (const text of texts.slice(sent, sent + PER_DOCTOR)) {
      const status = await doctorPage.evaluate(
        async ({ id, body }) => {
          const res = await fetch(`/v1/me/learning/steps/${id}/feedback`, {
            method: "POST",
            credentials: "include",
            headers: {
              "content-type": "application/json",
              "idempotency-key": crypto.randomUUID(),
            },
            body: JSON.stringify({ text: body }),
          });
          return res.status;
        },
        { id: stepId, body: text },
      );
      expect(status).toBe(201);
    }
    await context.close();
  }

  // Newest first, a page at a time, the text as written, the doctor absent.
  await page.reload();
  const items = feedback.getByTestId("lesson-feedback-item");
  await expect(items).toHaveCount(PER_PAGE);
  await expect(
    feedback.getByText(`Всего отзывов: ${PER_PAGE + 1}`),
  ).toBeVisible();
  await expect(items.first()).toContainText("Памятка");
  expect(
    await items.first().getByTestId("lesson-feedback-text").textContent(),
  ).toBe(LAST);
  await shots(page, "lesson-feedback");
  await feedback.getByRole("button", { name: "Страница 2" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(FIRST);
  const body = await staffFeedback(page, lesson.id);
  for (const email of doctors) {
    await expect(feedback).not.toContainText(email);
    expect(body).not.toContain(email);
  }
  expect(Object.keys((JSON.parse(body) as { data: object[] }).data[0]!)).toEqual(
    ["id", "stepTitle", "text", "at"],
  );
});

/** A silent MP3 the browser reads the length of: 128 kbit/s MPEG-1 Layer III frames of 1152 samples. */
function silentMp3(seconds: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xff_fb_90_00);
  return Buffer.concat(
    Array.from({ length: Math.ceil((seconds * 44_100) / 1152) }, () => frame),
  );
}

test("024 EARS-28 / EARS-2 — a staff member composes cards, a clinical case and a companion podcast, each refused on its field before it is saved, a save over another window's change only after its warning, and a doctor reads them in the published lesson", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const run = `c${RUN}`;
  const captured = async (name: string) => {
    await page.setViewportSize(NARROW);
    await expectNoPageSideScroll(page);
    await page.setViewportSize(WIDE);
    await evidenceShot(page, `steps-admin-${name}`, {
      widths: [
        ["1280", 1280],
        ["390", 390],
      ],
    });
  };
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page);
  await page.goto("/learning");
  const { courseId, projectId } = await authorCourse(page, run);
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId, title: MODULE_TITLE },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId, title: LESSON_TITLE },
  });
  await page.goto(`/learning/lessons/${lesson.id}`);
  const form = page.getByTestId("add-step-form");
  const refusal = page.getByTestId("write-refusal");
  const add = form.getByRole("button", { name: "Добавить шаг" });
  const start = async (type: string, title: string) => {
    await form.getByLabel("Тип шага").selectOption(type);
    await form.getByLabel("Название шага").fill(title);
    await form.getByLabel("Длительность шага, мин").fill("5");
  };

  // The design system's checkbox is drawn over its input: staff press the label.
  const mark = async (label: string, checked: boolean) => {
    await form.getByText(label, { exact: true }).click();
    await expect(form.getByLabel(label)).toBeChecked({ checked });
  };

  // Cards. Reject: a text over the limit names the card and keeps the form.
  await start("microlearning", "Зубцы ЭКГ");
  await form.getByLabel("Карточка 1: заголовок").fill("Зубец P");
  await form.getByLabel("Карточка 1: текст").fill("я".repeat(2001));
  await form.getByRole("button", { name: "Добавить карточку" }).click();
  await form.getByLabel("Карточка 2: заголовок").fill("Комплекс QRS");
  await form.getByLabel("Карточка 2: текст").fill("Возбуждение желудочков.");
  await add.click();
  await expect(refusal).toContainText("Карточка 1: текст");
  await expect(form.getByLabel("Карточка 1: текст")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(form.getByLabel("Карточка 2: заголовок")).toHaveValue(
    "Комплекс QRS",
  );
  await captured("cards-refused");
  // Accept: reordered and saved.
  await form.getByLabel("Карточка 1: текст").fill("Возбуждение предсердий.");
  await form.getByRole("button", { name: "Поднять карточку 2" }).click();
  await add.click();
  const cards = page.getByTestId("step-row-1");
  await expect(cards.getByTestId("step-size")).toHaveText("2 карточки");
  await expect(cards.getByLabel("Карточка 1: заголовок")).toHaveValue(
    "Комплекс QRS",
  );

  // An illustration. Reject: bytes that are no image; accept: a PNG with its
  // alt text, while an unsaved edit of the other card stays in the form.
  const picture = cards.getByTestId("card-image-1");
  const alt = picture.getByLabel("Карточка 1: описание картинки");
  const pickPicture = (mimeType: string, name: string) =>
    picture
      .getByLabel("Карточка 1: картинка (необязательно)")
      .setInputFiles({ name, mimeType, buffer: PNG });
  await cards.getByLabel("Карточка 2: заголовок").fill("Зубец P, правка");
  await pickPicture("image/gif", "qrs.gif");
  await expect(
    picture.getByRole("button", { name: "Загрузить картинку карточки 1" }),
  ).toBeDisabled();
  await alt.fill("Схема комплекса QRS");
  await picture
    .getByRole("button", { name: "Загрузить картинку карточки 1" })
    .click();
  await expect(picture).toContainText("Нужна картинка PNG, JPEG или WebP");
  await pickPicture("image/png", "qrs.png");
  await picture
    .getByRole("button", { name: "Загрузить картинку карточки 1" })
    .click();
  await expect(picture).toContainText("Картинка: Схема комплекса QRS");
  await expect(cards.getByLabel("Карточка 2: заголовок")).toHaveValue(
    "Зубец P, правка",
  );
  await cards.getByRole("button", { name: "Сохранить карточки" }).click();
  await expect(cards.getByText("Есть несохранённые изменения.")).toHaveCount(0);
  await page.reload();
  await expect(cards.getByLabel("Карточка 2: заголовок")).toHaveValue(
    "Зубец P, правка",
  );
  await expect(picture).toContainText("Картинка: Схема комплекса QRS");
  // Replaced, then taken off and put back: the illustration is optional.
  await pickPicture("image/png", "qrs-2.png");
  await alt.fill("Комплекс QRS крупно");
  await picture
    .getByRole("button", { name: "Заменить картинку карточки 1" })
    .click();
  await expect(picture).toContainText("Картинка: Комплекс QRS крупно");
  await picture
    .getByRole("button", { name: "Убрать картинку карточки 1" })
    .click();
  await expect(picture).toContainText("Без картинки");
  await pickPicture("image/png", "qrs.png");
  await alt.fill("Схема комплекса QRS");
  await picture
    .getByRole("button", { name: "Загрузить картинку карточки 1" })
    .click();
  await expect(picture).toContainText("Картинка: Схема комплекса QRS");
  await cards.getByRole("button", { name: "Предпросмотр" }).click();
  await expect(cards.getByText("Карточка 1 из 2")).toBeVisible();
  await captured("cards");
  await cards.getByRole("button", { name: "Скрыть предпросмотр" }).click();

  // Two windows. A save over a version this one has not read is refused, the
  // draft stays and its form says what the next save replaces.
  const other = await page.context().newPage();
  await other.goto(`/learning/lessons/${lesson.id}`);
  const otherCards = other.getByTestId("step-row-1");
  const saveIn = async (row: typeof cards, text: string) => {
    await row.getByLabel("Карточка 2: текст").fill(text);
    await row.getByRole("button", { name: "Сохранить карточки" }).click();
  };
  const stale = cards.getByTestId("draft-stale");
  const unsaved = cards.getByText("Есть несохранённые изменения.");
  await saveIn(otherCards, "Текст другого окна.");
  await expect(
    otherCards.getByText("Есть несохранённые изменения."),
  ).toHaveCount(0);
  await saveIn(cards, "Текст этого окна.");
  await expect(refusal).toContainText("Этот шаг изменили в другом окне");
  await expect(stale).toContainText("она заменит изменение из другого окна");
  await expect(cards.getByLabel("Карточка 2: текст")).toHaveValue(
    "Текст этого окна.",
  );
  await captured("cards-stale");
  await other.reload();
  await expect(otherCards.getByLabel("Карточка 2: текст")).toHaveValue(
    "Текст другого окна.",
  );
  await cards.getByRole("button", { name: "Сохранить карточки" }).click();
  await expect(unsaved).toHaveCount(0);
  await expect(stale).toHaveCount(0);
  await other.reload();
  await expect(otherCards.getByLabel("Карточка 2: текст")).toHaveValue(
    "Текст этого окна.",
  );
  // The newer version read with another step's write: said at once, no save tried.
  await cards.getByLabel("Карточка 2: текст").fill("Черновик этого окна.");
  await saveIn(otherCards, "Возбуждение предсердий, вторая правка.");
  await expect(
    otherCards.getByText("Есть несохранённые изменения."),
  ).toHaveCount(0);
  await expect(stale).toHaveCount(0);

  // The case. Reject: an option of spaces; accept: the question and its review.
  await start("clinical-case", "Боль в груди");
  await form.getByLabel("Этап 1: текст").fill("Мужчина, 58 лет, боль в груди.");
  await mark("Этап 1: задать врачу вопрос", true);
  await expect(
    form.getByText("разбор ответа напишите в тексте следующего этапа"),
  ).toBeVisible();
  await form.getByLabel("Этап 1: вопрос").fill("Что сделаете первым?");
  await form.getByLabel("Этап 1, вариант 1").fill("Сниму ЭКГ");
  await form.getByLabel("Этап 1, вариант 2").fill("   ");
  await form.getByRole("button", { name: "Добавить этап" }).click();
  await form.getByLabel("Этап 2: текст").fill("Разбор: ЭКГ в первые 10 минут.");
  await add.click();
  await expect(refusal).toContainText("Этап 1, вариант 2");
  await expect(form.getByLabel("Этап 1, вариант 2")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await captured("case-refused");
  await form.getByLabel("Этап 1, вариант 2").fill("Отправлю домой");
  await add.click();
  const clinical = page.getByTestId("step-row-2");
  await expect(clinical.getByTestId("step-size")).toHaveText("2 этапа");
  await expect(stale).toContainText("она заменит изменение из другого окна");
  await expect(cards.getByLabel("Карточка 2: текст")).toHaveValue(
    "Черновик этого окна.",
  );
  await cards.getByRole("button", { name: "Вернуть сохранённое" }).click();
  await expect(cards.getByLabel("Карточка 2: текст")).toHaveValue(
    "Возбуждение предсердий, вторая правка.",
  );
  await expect(stale).toHaveCount(0);
  await other.close();
  await clinical.getByRole("button", { name: "Предпросмотр" }).click();
  await expect(clinical.getByText("Экран 1 из 2")).toBeVisible();
  await clinical.getByRole("button", { name: "Сниму ЭКГ" }).click();
  await clinical.getByRole("button", { name: "Следующий экран" }).click();
  await captured("case");

  // The podcast. Reject: a file that only calls itself MP3 — the step is
  // created, its file refused on the field; accept: a real one, its length read.
  await start("podcast", "Беседа о ЭКГ");
  await form.getByLabel("Аудиофайл").setInputFiles({
    name: "beseda.mp3",
    mimeType: "audio/mpeg",
    buffer: PDF,
  });
  await expect(form.getByText("Не удалось прочитать длину")).toBeVisible();
  await form.getByLabel("Длина записи, секунд").fill("60");
  await mark("Подкаст к уроку", true);
  await add.click();
  const podcast = page.getByTestId("step-row-3");
  await expect(refusal).toContainText("Аудиофайл: нужен файл MP3 или M4A");
  await expect(podcast).toContainText("Файл не загружен.");
  await expect(podcast.getByTestId("step-companion")).toBeVisible();
  await captured("podcast-refused");
  await podcast.getByLabel("Аудиофайл").setInputFiles({
    name: "beseda.mp3",
    mimeType: "audio/mpeg",
    buffer: silentMp3(10),
  });
  await expect(podcast.getByLabel("Длина записи, секунд")).toHaveValue(
    /^(9|10)$/u,
  );
  // The upload is held for a moment, so its progress is there to be seen.
  await page.route(/\/steps\/[^/]+\/media$/u, async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
  await podcast.getByRole("button", { name: "Сохранить подкаст" }).click();
  await expect(podcast.getByRole("progressbar")).toBeVisible();
  await expect(podcast).toContainText("Файл загружен: audio/mpeg");
  await expect(podcast.getByRole("progressbar")).toHaveCount(0);
  await expect(podcast.getByTestId("step-size")).toHaveText(/Запись: (9|10) с/u);
  await expect(podcast.getByTestId("draft-stale")).toHaveCount(0);
  await captured("podcast");

  // Reject: a second companion, on the mark; accept: the same form without it.
  await start("podcast", "Второй подкаст");
  await form.getByLabel("Длина записи, секунд").fill("30");
  await mark("Подкаст к уроку", true);
  await add.click();
  await expect(
    form.getByText("В уроке уже есть такой подкаст"),
  ).toBeVisible();
  await expect(page.getByTestId("step-row-4")).toHaveCount(0);
  await mark("Подкаст к уроку", false);
  await add.click();
  const second = page.getByTestId("step-row-4");
  await expect(second).toContainText("Второй подкаст");

  // A podcast without its file keeps the lesson a draft; removed, the lesson goes out.
  await adminWrite(page, {
    path: "/v1/admin/learning/steps",
    payload: {
      lessonId: lesson.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 3,
      payload: {
        kind: "exit",
        questions: [
          {
            text: "Норма интервала PQ?",
            options: [
              { text: "120–200 мс", correct: true },
              { text: "300 мс", correct: false },
            ],
          },
        ],
      },
    },
  });
  await page.reload();
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("publish-refusal")).toContainText(
    "Шаг 4 «Второй подкаст»: загрузите файл.",
  );
  await page.getByRole("button", { name: "Удалить шаг 4" }).click();
  await expect(page.getByTestId("step-row-5")).toHaveCount(0);
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");
  await expect(
    page.getByRole("button", { name: /Сохранить (карточки|случай|подкаст)/u }),
  ).toHaveCount(0);
  await expect(cards.getByTestId("step-size")).toHaveText("2 карточки");
  await captured("published");

  // The open preset, so the doctor reads every step without doing the one before.
  const openPreset = await page.evaluate(async () => {
    const res = await fetch("/v1/admin/learning/presets", {
      credentials: "include",
    });
    const { data } = (await res.json()) as {
      data: { id: string; name: string }[];
    };
    return data.find((p) => p.name === "Открытый курс")!.id;
  });
  await adminWrite(page, {
    path: `/v1/admin/learning/rules/course/${courseId}/apply-preset`,
    payload: { presetId: openPreset },
    version: 0,
  });
  const courseVersion = await page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/learning/courses/${id}`, {
      credentials: "include",
    });
    return ((await res.json()) as { version: number }).version;
  }, courseId);
  await adminWrite(page, {
    path: `/v1/admin/learning/courses/${courseId}/publish`,
    version: courseVersion,
  });

  // The doctor's own reads of the published steps.
  const stepIds = (await adminLesson(page, lesson.id)).steps
    .slice(0, 3)
    .map((s) => s.id);
  const context = await browser.newContext({ baseURL: ADMIN_ORIGIN });
  const doctorPage = await context.newPage();
  await doctorPage.goto("/login");
  await signInDoctorOnAdminOrigin(doctorPage, "content-steps-doctor");
  const bodies = await doctorPage.evaluate(
    (ids) =>
      Promise.all(
        ids.map(async (id) => {
          const res = await fetch(`/v1/me/learning/steps/${id}`, {
            credentials: "include",
          });
          return ((await res.json()) as { body: unknown }).body;
        }),
      ),
    stepIds,
  );
  await context.close();
  expect(bodies).toMatchObject([
    {
      type: "microlearning",
      cards: [
        { title: "Комплекс QRS", image: { alt: "Схема комплекса QRS" } },
        { title: "Зубец P, правка", image: null },
      ],
    },
    {
      type: "clinical-case",
      stages: [
        {
          question: {
            prompt: "Что сделаете первым?",
            options: [{ label: "Сниму ЭКГ" }, { label: "Отправлю домой" }],
          },
        },
        { text: "Разбор: ЭКГ в первые 10 минут.", question: null },
      ],
    },
    { type: "podcast", mediaUrl: expect.stringMatching(/^https?:/u) },
  ]);
});
