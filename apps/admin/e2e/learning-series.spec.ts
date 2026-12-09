import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import { adminWrite, expectNoPageSideScroll } from "./support/admin-write";
import { evidenceShot } from "./support/evidence-shot";
import { EXPERT_PORTRAIT_PNG_BASE64 } from "@ds/e2e/expert-portrait";

interface Expert {
  id: string;
  name: string;
  slug: string;
}

/**
 * 024 V-20 (#4517) — the `interactive-series` editor on the REAL Refine →
 * NestJS → Postgres path (EARS-35, EARS-36, EARS-42): a staff member composes a
 * series step — heading, prompt, two options each with an expert picked from
 * the 012 registry — then the intro's and each branch's source; cannot add a
 * fifth option or remove one below two; is refused publish while an option's
 * expert has no photo, with that option named; picks an expert with a photo and
 * publishes; can no longer remove (or add) an option of the published series;
 * and the preview renders the doctor's in-step presentation.
 *
 * The school, course, module, lesson, the exit test and the three registry
 * experts are authored through the admin API — no fixture SQL. Dev-stand-gated
 * like every `apps/admin/e2e` flow spec: run with
 * `--config=playwright.flows.config.ts` against a booted admin + api.
 * `E2E_SHOT_DIR` opts into the captures the PR body cites. On a slot (S6 of the
 * key-journey register) the `live/admin/event-lifecycle` leg runs it signed in
 * as the stage agent admin (`E2E_STAGE_ADMIN_EMAIL`).
 */
/** A slot run signs in as the stage agent admin; its reports are published. */
const STAGE_ADMIN = process.env.E2E_STAGE_ADMIN_EMAIL
  ? {
      email: process.env.E2E_STAGE_ADMIN_EMAIL,
      password: process.env.DS_STAGE_AGENT_ADMIN_PASSWORD ?? "",
      totpSecret: process.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET ?? "",
    }
  : undefined;
if (STAGE_ADMIN) test.use({ trace: "off", screenshot: "off", video: "off" });

const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const RUN = Date.now().toString(36);
/** A valid 32-hex RuTube video id (the 006 embed reference). */
const REF = "0123456789abcdef0123456789abcdef";
async function shots(page: Page, name: string): Promise<void> {
  await page.setViewportSize(NARROW);
  await expectNoPageSideScroll(page);
  await page.setViewportSize(WIDE);
  await evidenceShot(page, `admin-${name}`);
}

/**
 * A published 012 registry expert; `photo` sends the canonical multipart
 * create (one `payload` part and one `photo` part).
 */
async function publishedExpert(
  page: Page,
  person: { familyName: string; givenName: string; patronymic: string },
  photo: boolean,
): Promise<Expert> {
  const created = await page.evaluate(
    async ({ person, photo, png }) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const headers: Record<string, string> = {
        accept: "application/json",
        "x-ds-admin-csrf": decodeURIComponent(csrf),
        "idempotency-key": crypto.randomUUID(),
      };
      const payload = {
        ...person,
        professionalRole: "Травматолог-ортопед",
        // a published registry expert requires these three (012)
        credentials: "к.м.н.",
        affiliation: "ГКБ № 1",
        bio: "Травматолог-ортопед, спортивная травма.",
      };
      let body: BodyInit;
      if (photo) {
        const form = new FormData();
        form.append("payload", JSON.stringify(payload));
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        form.append("photo", new Blob([bytes], { type: "image/png" }), "photo.png");
        body = form;
      } else {
        headers["content-type"] = "application/json";
        body = JSON.stringify(payload);
      }
      const res = await fetch("/v1/admin/experts", {
        method: "POST",
        credentials: "include",
        headers,
        body,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
    { person, photo, png: EXPERT_PORTRAIT_PNG_BASE64 },
  );
  expect(created.status, JSON.stringify(created.json)).toBe(201);
  const expert = created.json as { id: string; version: number; name: string; slug: string };
  await adminWrite(page, {
    path: `/v1/admin/experts/${expert.id}/publish`,
    version: expert.version,
  });
  return { id: expert.id, name: expert.name, slug: expert.slug };
}

/** School → course → module → lesson with an exit test, through the admin API. */
async function authorLesson(page: Page): Promise<string> {
  const direction = await adminWrite(page, {
    path: "/v1/admin/directions",
    payload: { title: `Ортопедия ${RUN}` },
  });
  const lead = await adminWrite(page, {
    path: "/v1/admin/experts",
    payload: { familyName: `Белова${RUN}`, givenName: "Анна", professionalRole: "Ортопед" },
  });
  const project = await adminWrite(page, {
    path: "/v1/admin/projects",
    payload: { title: `Школа ортопедии ${RUN}`, stage: "running", defaultAudience: "doctors" },
  });
  const school = await adminWrite(page, {
    path: "/v1/admin/learning/schools",
    payload: {
      directionId: direction.id,
      leadExpertId: lead.id,
      projectId: project.id,
      slug: `ortho-${RUN}`,
      title: "Школа ортопедии",
    },
  });
  const course = await adminWrite(page, {
    path: "/v1/admin/learning/courses",
    payload: { schoolId: school.id, projectId: project.id, slug: `pks-${RUN}`, title: "Спортивная травма колена" },
  });
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId: course.id, title: "Связки" },
  });
  const lesson = await adminWrite(page, {
    path: "/v1/admin/learning/lessons",
    payload: { moduleId: module.id, projectId: project.id, title: "Разрыв ПКС" },
  });
  const opt = (text: string, correct: boolean) => ({ text, correct });
  await adminWrite(page, {
    path: "/v1/admin/learning/steps",
    payload: {
      lessonId: lesson.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 2,
      payload: {
        kind: "exit",
        questions: [{ text: "Что первично при частичном разрыве?", options: [opt("Стабильность", true), opt("Боль", false)] }],
      },
    },
  });
  return lesson.id;
}

/** Pick an expert in an option's registry picker through its server search. */
async function pickExpert(root: Locator, page: Page, n: number, expert: Expert) {
  await root.getByRole("combobox", { name: `Эксперт варианта ${n}` }).click();
  // The registry search also matches the slug, derived from the run-scoped
  // name; the option is picked by its id (cmdk's `data-value`), its name shown.
  await page.getByPlaceholder("Фамилия или имя").fill(expert.slug);
  await page.locator(`[role="option"][data-value="${expert.id}"]`).filter({ hasText: expert.name }).click();
}

/** A part's 006 source with its media length. */
async function setPartSource(part: Locator, sec: number) {
  await part.getByLabel("Ссылка или идентификатор видео").fill(REF);
  await part.getByLabel("Длина видео, секунд").fill(String(sec));
  await part.getByRole("button", { name: "Сохранить источник" }).click();
  await expect(part).toContainText(`${REF}, ${sec} с`);
}

test("024 V-20 — a staff member composes an interactive series, is refused publish for an expert without a photo, then publishes it", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await signInAsAdmin(page, STAGE_ADMIN);
  await page.goto("/learning");
  const lessonId = await authorLesson(page);
  // The run lives in each name: the registry derives the slug from it and
  // gives up after its retained collision sequence on the persistent stage DB.
  const withPhoto = await publishedExpert(page, { familyName: `Кривов${RUN}`, givenName: "Михаил", patronymic: "Маркович" }, true);
  const noPhoto = await publishedExpert(page, { familyName: `Гаев${RUN}`, givenName: "Тимур", patronymic: "Георгиевич" }, false);
  const another = await publishedExpert(page, { familyName: `Орлова${RUN}`, givenName: "Анна", patronymic: "Сергеевна" }, true);

  await page.goto(`/learning/lessons/${lessonId}`);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");

  // Compose: heading, prompt, two options with registry experts.
  const form = page.getByTestId("add-step-form");
  await form.getByLabel("Тип шага").selectOption("interactive-series");
  await form.getByLabel("Название шага").fill("Частичный разрыв ПКС: две тактики");
  await form.getByLabel("Длительность шага, мин").fill("14");
  await form.getByLabel("Заголовок выбора").fill("Кто прав?");
  await form.getByLabel("Строка подсказки").fill("Два врача — две тактики. Выберите подход.");
  await pickExpert(form, page, 1, withPhoto);
  await form.getByLabel("Подход варианта 1").fill("Стандартный подход");
  await pickExpert(form, page, 2, noPhoto);
  await form.getByLabel("Подход варианта 2").fill("Регенеративный подход");

  // The bounds: two options cannot lose one; four cannot gain a fifth.
  await expect(form.getByRole("button", { name: "Удалить вариант 2" })).toBeDisabled();
  await expect(form).toContainText("В серии не меньше двух вариантов.");
  await form.getByRole("button", { name: "Добавить вариант" }).click();
  await form.getByRole("button", { name: "Добавить вариант" }).click();
  await expect(form.getByRole("button", { name: "Добавить вариант" })).toBeDisabled();
  await expect(form).toContainText("В серии не больше четырёх вариантов.");
  await form.getByRole("button", { name: "Удалить вариант 4" }).click();
  await form.getByRole("button", { name: "Удалить вариант 3" }).click();
  await form.getByRole("button", { name: "Добавить шаг" }).click();

  const series = page.getByTestId("step-row-2");
  await expect(series).toContainText("Частичный разрыв ПКС: две тактики");
  const editor = series.locator('[data-testid^="series-editor-"]');
  await expect(editor.getByTestId("series-option-1").getByTestId("series-expert")).toContainText(withPhoto.name);
  await expect(editor.getByTestId("series-option-2")).toContainText("Нет фото в реестре");

  // Every part's source and length, set after the save.
  await setPartSource(editor.getByTestId("series-part-intro"), 130);
  await setPartSource(editor.getByTestId("series-part-1"), 360);
  await setPartSource(editor.getByTestId("series-part-2"), 420);
  await shots(page, "learning-series-editor");

  // Reject: the expert without a photo is named; nothing is published.
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  const refusal = page.getByTestId("publish-refusal");
  await expect(refusal.getByRole("listitem")).toContainText([
    "Шаг 2 «Частичный разрыв ПКС: две тактики», вариант 2: у эксперта нет фото в реестре — добавьте его в карточке эксперта.",
  ]);
  await expect(page.getByTestId("lesson-state")).toHaveText("Черновик");
  await shots(page, "learning-series-publish-refused");

  // Accept: an expert with a photo, saved, then the lesson publishes.
  await pickExpert(editor, page, 2, another);
  await editor.getByRole("button", { name: "Сохранить серию" }).click();
  await expect(editor.getByTestId("series-option-2").getByTestId("series-expert")).toContainText(another.name);
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByTestId("lesson-state")).toHaveText("Опубликован");

  // Published: no option can be removed or added, with the reason shown.
  const live = page.getByTestId("step-row-2").locator('[data-testid^="series-editor-"]');
  await expect(live.getByRole("button", { name: "Удалить вариант 1" })).toBeDisabled();
  await expect(live.getByRole("button", { name: "Удалить вариант 2" })).toBeDisabled();
  await expect(live.getByRole("button", { name: "Добавить вариант" })).toBeDisabled();
  await expect(live).toContainText("Урок опубликован: варианты серии нельзя удалить или добавить");

  // The preview is the doctor's in-step presentation.
  await live.getByRole("button", { name: "Предпросмотр" }).click();
  const preview = live.getByTestId("series-preview");
  await expect(preview).toContainText(`${withPhoto.name} — стандартный подход`);
  await expect(preview).toContainText(`${another.name} — регенеративный подход`);
  await shots(page, "learning-series-published-preview");
});
