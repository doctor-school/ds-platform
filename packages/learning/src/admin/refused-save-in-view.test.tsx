// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CourseCompositionScreen } from "./course-composition";
import { LessonCompositionScreen } from "./lesson-composition";
import { RulesEditorScreen } from "./rules-editor";
import { SchoolEditorScreen } from "./school-editor";
import { AID, fakeTransport, refusal, rules } from "./__tests__/fixtures";

// #4753 — a refused save in a staff editor brings its reason into view and
// focuses it, every time; a failed load does not move the operator.

const scrollIntoView = vi.fn();
const native = Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView = scrollIntoView;
beforeEach(() => scrollIntoView.mockClear());
afterAll(() => {
  Element.prototype.scrollIntoView = native;
});

const STAFF = ["platform_admin", "learning_rules_editor"];
const refuse = async (): Promise<never> => {
  throw refusal("VALIDATION_FAILED", [{ path: "title", message: "no" }], 400);
};

const school = (over: Parameters<typeof fakeTransport>[0]) => (
  <SchoolEditorScreen
    schoolId={AID.school}
    transport={fakeTransport(over)}
    courseHref={(id) => `/c/${id}`}
  />
);
const course = (over: Parameters<typeof fakeTransport>[0]) => (
  <CourseCompositionScreen
    courseId={AID.course}
    transport={fakeTransport(over)}
    staffRoles={STAFF}
    lessonHref={(id) => `/l/${id}`}
  />
);
const lesson = (over: Parameters<typeof fakeTransport>[0]) => (
  <LessonCompositionScreen
    lessonId={AID.lesson}
    transport={fakeTransport(over)}
    providerLabels={{} as never}
    courseHref="/c/1"
  />
);
const rulesOf = (
  scopeKind: "module" | "platform",
  over: Parameters<typeof fakeTransport>[0],
) => (
  <RulesEditorScreen
    scopeKind={scopeKind}
    scopeId={scopeKind === "platform" ? "platform" : AID.module}
    transport={fakeTransport({
      rules: async () =>
        rules({
          scopeKind,
          scopeId: AID.module,
          effective: [
            { key: "order", value: "free", level: "course", preset: null },
          ],
        }),
      ...over,
    })}
    staffRoles={STAFF}
  />
);

const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const openPath = () => press("Изменить пресет «Путь (Duolingo)»");
const choosePreset = async () =>
  fireEvent.click(await screen.findByLabelText("Открытый курс"));
/** A changed setting, so the rules have something to save. */
const changeRule = () => press("Изменить: Порядок шагов");

async function expectRevealed(testId: string) {
  const reason = await screen.findByTestId(testId);
  await waitFor(() => expect(reason).toHaveFocus());
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(reason);
}

describe("#4753 a refused save brings its reason to the operator", () => {
  it.each([
    [
      "school editor",
      school({ updateSchool: refuse }),
      null,
      "Сохранить",
      "write-refusal",
    ],
    [
      "course editor",
      course({ updateCourse: refuse }),
      null,
      "Сохранить",
      "write-refusal",
    ],
    [
      "course's preset choice",
      course({ applyPreset: refuse }),
      choosePreset,
      "Применить пресет",
      "write-refusal",
    ],
    [
      "lesson editor",
      lesson({ removeStep: refuse }),
      null,
      "Удалить шаг 1",
      "write-refusal",
    ],
    [
      "lesson publish",
      lesson({
        publishLesson: async () => {
          throw refusal("PUBLISH_REQUIREMENTS_NOT_MET", [
            { path: "exitTest", message: "no" },
          ]);
        },
      }),
      null,
      "Опубликовать урок",
      "publish-refusal",
    ],
    [
      "rules editor",
      rulesOf("module", { setRules: refuse }),
      changeRule,
      "Сохранить правила",
      "write-refusal",
    ],
    [
      "preset contents",
      rulesOf("platform", { updatePreset: refuse }),
      openPath,
      "Сохранить пресет",
      "preset-refusal",
    ],
  ] as const)(
    "%s, twice in a row",
    async (_name, screenOf, prepare, button, testId) => {
      render(screenOf);
      await prepare?.();
      for (const turn of [1, 2]) {
        const save = await screen.findByRole("button", { name: button });
        await waitFor(() => expect(save).toBeEnabled());
        act(() => save.focus());
        fireEvent.click(save);
        await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(turn));
        await expectRevealed(testId);
      }
    },
  );

  it("rules editor: a save refused for its authority reveals the read-only note", async () => {
    render(
      rulesOf("module", {
        setRules: async () => {
          throw refusal("LEARNING_RULES_EDITOR_REQUIRED", [], 403);
        },
      }),
    );
    await changeRule();
    await press("Сохранить правила");
    await expectRevealed("rules-read-only");
  });

  it("a preset list that did not load moves nobody", async () => {
    render(course({ presets: refuse }));
    expect(await screen.findByTestId("preset-load-error")).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
  });
});
