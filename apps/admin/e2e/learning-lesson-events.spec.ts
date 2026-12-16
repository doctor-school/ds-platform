import { expect, test, type Page } from "@playwright/test";
import {
  createDraftEvent,
  createPublishedEvent,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { adminWrite, expectNoPageSideScroll } from "./support/admin-write";
import { searchRelationshipCombobox } from "./support/relationship-combobox";

/**
 * 024 V-33 (#4839), EARS-57, EARS-61 — a staff member puts existing events into
 * a published and a draft lesson of a published course, on the REAL Refine →
 * NestJS → Postgres path: two events of one title are told apart in the picker
 * by date and state, both are added, reordered and one removed with no change
 * dialog; a draft event says that doctors do not see it and why; an event for
 * experts is refused on the field.
 *
 * The events come from the production event form, dated from the run's own
 * «now»; the course is created through the admin API. Dev-stand-gated like
 * every `apps/admin/e2e` flow spec (`playwright.flows.config.ts`).
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN = Date.now().toString(36);
const SEMINAR = `Осмотр коленного сустава ${RUN}`;
const EXPERTS = `Эфир для экспертов ${RUN}`;

const read = <T>(page: Page, path: string): Promise<T> =>
  page.evaluate(async (url) => {
    const res = await fetch(url, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return res.json();
  }, path);

/** A published course with one published and one draft lesson, through the admin API. */
async function authorCourse(
  page: Page,
): Promise<{ slug: string; published: string; draft: string }> {
  const direction = await adminWrite(page, {
    path: "/v1/admin/directions",
    payload: { title: `Ортопедия ${RUN}` },
  });
  const expert = await adminWrite(page, {
    path: "/v1/admin/experts",
    payload: {
      familyName: `Учебная${RUN}`,
      givenName: "Анна",
      professionalRole: "Ортопед",
      credentials: "к. м. н.",
      affiliation: "Академия Doctor.School",
      bio: "Ведёт школу ортопедии.",
    },
  });
  const project = await adminWrite(page, {
    path: "/v1/admin/projects",
    payload: {
      title: `Школа ортопедии ${RUN}`,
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
      slug: `school-events-${RUN}`,
      title: `Школа ортопедии ${RUN}`,
    },
  });
  const slug = `events-${RUN}`;
  const course = await adminWrite(page, {
    path: "/v1/admin/learning/courses",
    payload: {
      schoolId: school.id,
      projectId: project.id,
      slug,
      title: `Травма колена ${RUN}`,
    },
  });
  const module = await adminWrite(page, {
    path: "/v1/admin/learning/modules",
    payload: { courseId: course.id, title: "Колено" },
  });
  const lessonOf = (title: string) =>
    adminWrite(page, {
      path: "/v1/admin/learning/lessons",
      payload: { moduleId: module.id, projectId: project.id, title },
    });
  const published = await lessonOf("Осмотр");
  await adminWrite(page, {
    path: "/v1/admin/learning/steps",
    payload: {
      lessonId: published.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 3,
      payload: {
        kind: "exit",
        questions: [
          {
            text: "Какой тест первым?",
            options: [
              { text: "Лахмана", correct: true },
              { text: "Апли", correct: false },
            ],
          },
        ],
      },
    },
  });
  const version = async (path: string) =>
    (await read<{ version: number }>(page, path)).version;
  const lessonPath = `/v1/admin/learning/lessons/${published.id}`;
  await adminWrite(page, {
    path: `${lessonPath}/publish`,
    version: await version(lessonPath),
  });
  const presets = await read<{ data: { id: string; name: string }[] }>(
    page,
    "/v1/admin/learning/presets",
  );
  await adminWrite(page, {
    path: `/v1/admin/learning/rules/course/${course.id}/apply-preset`,
    payload: {
      presetId: presets.data.find((p) => p.name === "Открытый курс")!.id,
    },
    version: 0,
  });
  const coursePath = `/v1/admin/learning/courses/${course.id}`;
  await adminWrite(page, {
    path: `${coursePath}/publish`,
    version: await version(coursePath),
  });
  const draft = await lessonOf("Реабилитация");
  return { slug, published: published.id, draft: draft.id };
}

test("024 V-33 EARS-57, EARS-61: a staff member tells two events of one title apart, adds, reorders and removes them in a published and a draft lesson, and is refused an event for experts on the field", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInAsAdmin(page);
  await createPublishedEvent(page, SEMINAR, {
    audience: "doctors",
    startsInMs: 7 * DAY_MS,
  });
  await createDraftEvent(page, SEMINAR, {
    audience: "doctors",
    startsInMs: 14 * DAY_MS,
  });
  await createPublishedEvent(page, EXPERTS);
  const course = await authorCourse(page);

  const section = page.getByRole("region", { name: "События урока" });
  const rows = section.getByRole("listitem");
  const error = page.locator("#lesson-event-error");
  const pick = async (query: string, option: RegExp) => {
    const panel = await searchRelationshipCombobox(page, "lesson-event", query);
    await panel.getByRole("option", { name: option }).click();
  };
  const add = section.getByRole("button", { name: "Добавить событие" });
  // Every write is in effect at once: no dialog before it, none after.
  const noDialog = () =>
    expect(
      page.getByRole("alertdialog").or(page.getByRole("dialog")),
    ).toHaveCount(0);

  for (const [lesson, stateName] of [
    [course.published, "Опубликован"],
    [course.draft, "Черновик"],
  ] as const) {
    await page.goto(`/learning/lessons/${lesson}`);
    await expect(page.getByTestId("lesson-state")).toHaveText(stateName);
    await expect(section.getByText("В уроке пока нет событий.")).toBeVisible();

    // One title, two events: the date and the state tell them apart.
    const panel = await searchRelationshipCombobox(
      page,
      "lesson-event",
      SEMINAR,
    );
    const options = panel.getByRole("option");
    await expect(options).toHaveCount(2);
    const labels = await options.allTextContents();
    expect(new Set(labels.map((l) => /(\d[^·]*) МСК/u.exec(l)?.[1])).size).toBe(
      2,
    );
    expect(labels.filter((l) => l.includes("Опубликовано"))).toHaveLength(1);
    expect(labels.filter((l) => l.includes("Черновик"))).toHaveLength(1);

    await options.filter({ hasText: "Опубликовано" }).click();
    await add.click();
    await expect(rows).toHaveCount(1);
    await noDialog();
    await expect(rows.nth(0)).toContainText("Врачи видят событие.");
    await pick(SEMINAR, /Черновик/u);
    await add.click();
    await expect(rows).toHaveCount(2);
    await noDialog();
    await expect(rows.nth(1)).toContainText("Черновик");
    await expect(rows.nth(1)).toContainText(
      "Врачи не видят событие: событие не опубликовано.",
    );
    await expect(section.getByText("Участие по желанию")).toHaveCount(2);

    await section.getByRole("button", { name: "Поднять событие 2" }).click();
    await expect(rows.nth(0)).toContainText("Черновик");
    await expect(rows.nth(1)).toContainText("Опубликовано");
    await noDialog();

    // Reject: for experts only. The reason stands on the field, the lesson is as it was.
    await pick(EXPERTS, new RegExp(EXPERTS, "u"));
    await add.click();
    await expect(error).toHaveText(
      "Событие только для экспертов: врачам его показать нельзя.",
    );
    await expect(page.locator("#lesson-event")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(rows).toHaveCount(2);
    // Another choice takes the refusal off.
    await pick(SEMINAR, /Опубликовано/u);
    await expect(error).toHaveCount(0);

    await section
      .getByRole("button", { name: "Убрать событие 1 из урока" })
      .click();
    await expect(rows).toHaveCount(1);
    await noDialog();
    await page.reload();
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText("Опубликовано");
    await expect(page.getByTestId("lesson-state")).toHaveText(stateName);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoPageSideScroll(page);
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  // What doctors read: the published event in the published lesson, nothing of the draft ones.
  const path = await read<{
    modules: { lessons: { events: { card: { title: string } }[] }[] }[];
  }>(page, `/v1/learning/courses/${course.slug}/path`);
  expect(
    path.modules.flatMap((m) =>
      m.lessons.map((l) => l.events.map((e) => e.card.title)),
    ),
  ).toEqual([[SEMINAR]]);
});
