// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  LEARNING_QUESTION_FORMATS,
  STREAM_PROVIDERS,
  type LearningLessonAdmin,
  type LearningTestQuestionAdmin,
} from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import {
  AID,
  fakeTransport,
  lesson,
  refusal,
  rules,
  testStep,
} from "./__tests__/fixtures";

// 024 EARS-20 / EARS-28 — the lesson's test-out test on the composition screen:
// authored by the test step's own question editor, in a section of its own,
// written and removed under the lesson's version, never among the steps.

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

const PQ: LearningTestQuestionAdmin = testStep().questions![0]!;
const MRI: LearningTestQuestionAdmin = {
  id: AID.q2,
  format: "image-choice",
  text: "Что на снимке?",
  context: null,
  correctiveText: null,
  correctiveStepId: null,
  options: [
    { id: AID.o3, text: "Мениск", correct: true },
    { id: AID.path, text: "Связка", correct: false },
  ],
  image: null,
};
const withTest = (
  questions = [PQ, MRI],
  over: Partial<LearningLessonAdmin> = {},
) => lesson({ testOut: { questions }, ...over });

function mount(over: Parameters<typeof fakeTransport>[0] = {}) {
  const transport = fakeTransport(over);
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
      rulesHref={(kind, id) => `/learning/rules/${kind}/${id}`}
    />,
  );
  return transport;
}

const section = () => screen.findByRole("region", { name: "Досрочная сдача" });
const change = (root: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(root).getByLabelText(label), { target: { value } });
const click = (root: HTMLElement, name: string) =>
  fireEvent.click(within(root).getByRole("button", { name }));

const allowed = (value: boolean) => async () =>
  rules({
    scopeKind: "lesson",
    scopeId: AID.lesson,
    effective: [
      { key: "test.threshold", value: 80, level: "platform", preset: null },
      { key: "testOut.allowed", value, level: "platform", preset: null },
    ],
  });

describe("024 EARS-20 — the test-out test on the composition screen", () => {
  it("024 EARS-20: a lesson without the test says what it does, and an added test is written under the lesson's version", async () => {
    const t = mount({
      setTestOut: vi.fn(async () => withTest([PQ], { version: 5 })),
    });
    const s = await section();
    expect(s).toHaveTextContent(
      "получает зачёт за урок и пропущенные шаги до него",
    );
    click(s, "Добавить тест");
    expect(within(s).queryByLabelText("Вид теста")).toBeNull();
    expect(
      within(within(s).getByLabelText("Вопрос 1: формат")).getAllByRole(
        "option",
      ),
    ).toHaveLength(LEARNING_QUESTION_FORMATS.length);
    change(s, "Вопрос 1", "Норма PQ?");
    change(s, "Вопрос 1, вариант 1", "300 мс");
    change(s, "Вопрос 1, вариант 2", "120–200 мс");
    fireEvent.click(within(s).getByLabelText("Вопрос 1, вариант 2 — верный"));
    change(
      s,
      "Вопрос 1: пояснение после ответа (необязательно)",
      "Смотрите начало урока.",
    );
    change(s, "Вопрос 1: разбор при ошибке", AID.s1);
    click(s, "Сохранить вопросы");
    await waitFor(() =>
      expect(t.setTestOut).toHaveBeenCalledWith(
        AID.lesson,
        {
          questions: [
            {
              text: "Норма PQ?",
              correctiveText: "Смотрите начало урока.",
              correctiveStepId: AID.s1,
              options: [
                { text: "300 мс", correct: false },
                { text: "120–200 мс", correct: true },
              ],
            },
          ],
        },
        4,
      ),
    );
    // Saved: the section reads the test back and the steps are the same two.
    expect(
      await within(await section()).findByText(/Нормальный интервал PQ\?/),
    ).toBeInTheDocument();
    expect(
      within(await section()).queryByRole("button", {
        name: "Сохранить вопросы",
      }),
    ).toBeNull();
    expect(screen.queryByTestId("step-row-3")).toBeNull();
    expect(t.createStep).not.toHaveBeenCalled();
  });

  it("024 EARS-20: a stored test opens in the editor, and its image is uploaded under the lesson's version", async () => {
    const t = mount({
      lesson: async () => withTest(),
      setQuestionMedia: vi.fn(async () =>
        withTest(
          [
            PQ,
            {
              ...MRI,
              image: { alt: "МРТ колена" },
            } as LearningTestQuestionAdmin,
          ],
          {
            version: 5,
          },
        ),
      ),
    });
    const s = await section();
    expect(s).toHaveTextContent("Вопросов: 2");
    const image = within(s).getByTestId("question-image-2");
    const file = new File(["png"], "mrt.png", { type: "image/png" });
    fireEvent.change(within(image).getByLabelText("Вопрос 2: картинка"), {
      target: { files: [file] },
    });
    change(image, "Вопрос 2: описание картинки", "МРТ колена");
    click(image, "Загрузить картинку к вопросу 2");
    await waitFor(() =>
      expect(t.setQuestionMedia).toHaveBeenCalledWith(
        AID.q2,
        file,
        "МРТ колена",
        4,
      ),
    );
    expect(
      await within(await section()).findByText(
        "Картинка загружена: МРТ колена",
      ),
    ).toBeInTheDocument();
    click(await section(), "Изменить вопросы досрочной сдачи");
    expect(within(await section()).getByLabelText("Вопрос 1")).toHaveValue(
      "Нормальный интервал PQ?",
    );
    expect(
      within(await section()).getByLabelText("Вопрос 2: формат"),
    ).toHaveValue("image-choice");
  });

  it("024 EARS-20: a refused save names the field in the section and keeps the draft", async () => {
    mount({
      lesson: async () => withTest([PQ]),
      setTestOut: async () => {
        throw refusal(
          "VALIDATION_FAILED",
          [{ path: "questions.0.options", message: "exactly one correct" }],
          400,
        );
      },
    });
    const s = await section();
    click(s, "Изменить вопросы досрочной сдачи");
    change(s, "Вопрос 1", "Черновик вопроса");
    click(s, "Сохранить вопросы");
    expect(await within(s).findByTestId("q-0-options-error")).toHaveTextContent(
      "ровно один верный",
    );
    expect(screen.getByTestId("write-refusal")).toHaveTextContent(
      "Вопрос 1: От 2 до 10 вариантов",
    );
    expect(within(s).getByLabelText("Вопрос 1")).toHaveValue(
      "Черновик вопроса",
    );
  });

  it("024 EARS-20: a save over another window's version shows the test that window saved", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(withTest([PQ]))
      .mockResolvedValue(
        withTest([{ ...PQ, id: AID.q3, text: "Вопрос другого окна" }], {
          version: 5,
        }),
      );
    mount({
      lesson: load,
      setTestOut: async () => {
        throw refusal("PRECONDITION_FAILED", [], 412);
      },
    });
    click(await section(), "Изменить вопросы досрочной сдачи");
    click(await section(), "Сохранить вопросы");
    expect(await screen.findByText(/Вопрос другого окна/)).toBeInTheDocument();
    expect(screen.getByTestId("write-refusal")).toHaveTextContent(
      "Урок изменили в другом окне",
    );
    expect(
      within(await section()).queryByRole("button", {
        name: "Сохранить вопросы",
      }),
    ).toBeNull();
  });

  it("024 EARS-20: the test is removed after a confirmation, under the lesson's version", async () => {
    const t = mount({ lesson: async () => withTest([PQ]) });
    click(await section(), "Удалить тест");
    const dialog = await screen.findByRole("alertdialog");
    click(dialog, "Отмена");
    expect(t.removeTestOut).not.toHaveBeenCalled();
    click(await section(), "Удалить тест");
    click(await screen.findByRole("alertdialog"), "Удалить тест");
    await waitFor(() =>
      expect(t.removeTestOut).toHaveBeenCalledWith(AID.lesson, 4),
    );
    expect(
      await within(await section()).findByRole("button", {
        name: "Добавить тест",
      }),
    ).toBeInTheDocument();
  });

  it("024 EARS-20: WHILE test-out is off at the lesson, the section says so and leads to the lesson's rules", async () => {
    mount({ lesson: async () => withTest([PQ]), rules: allowed(false) });
    const hint = await within(await section()).findByTestId("test-out-off");
    expect(hint).toHaveTextContent("Врач не увидит этот тест");
    expect(within(hint).getByRole("link")).toHaveAttribute(
      "href",
      `/learning/rules/lesson/${AID.lesson}`,
    );
  });

  it("024 EARS-20: WHILE test-out is on at the lesson, the section gives no such hint", async () => {
    mount({ lesson: async () => withTest([PQ]), rules: allowed(true) });
    expect(
      await within(await section()).findByText(/порог сдачи 80/),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("test-out-off")).toBeNull();
  });

  it("024 EARS-20: a publish refused on the test names the question in the section, in the list and in the open editor", async () => {
    mount({
      lesson: async () => withTest(),
      publishLesson: async () => {
        throw refusal("PUBLISH_REQUIREMENTS_NOT_MET", [
          { path: "testOut.questions.1.image", message: "upload the image" },
        ]);
      },
    });
    const s = await section();
    fireEvent.click(screen.getByRole("button", { name: "Опубликовать урок" }));
    const error = await within(s).findByTestId("q-1-image-error");
    expect(error).toHaveTextContent("Загрузите картинку с описанием");
    expect(error.closest("li")).toHaveTextContent("Что на снимке?");
    expect(screen.getByTestId("publish-refusal")).toHaveTextContent(
      "Досрочная сдача, вопрос 2: загрузите картинку с описанием.",
    );
    click(s, "Изменить вопросы досрочной сдачи");
    // A removed question moves the positions: the error would name another one.
    click(s, "Убрать вопрос 1");
    expect(within(s).queryByTestId("q-1-image-error")).toBeNull();
    expect(within(s).queryByTestId("q-0-image-error")).toBeNull();
  });

  it("024 EARS-20: a published lesson's test is read-only", async () => {
    mount({ lesson: async () => withTest([PQ], { state: "published" }) });
    const s = await section();
    expect(s).toHaveTextContent("Нормальный интервал PQ?");
    expect(within(s).queryAllByRole("button")).toHaveLength(0);
  });
});
