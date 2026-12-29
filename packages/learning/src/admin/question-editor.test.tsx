// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LEARNING_QUESTION_FORMATS, STREAM_PROVIDERS } from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import {
  AID,
  COURSE_STEPS,
  fakeTransport,
  lesson,
  refusal,
  testStep,
} from "./__tests__/fixtures";

// 024 EARS-28 / EARS-32 (#4272 slice 2) — the test editor authors every
// question format: the format picker, the context line, the explanation and
// each format's own fields; the API's field errors land on their fields; an
// existing test is edited in place; an image-choice question takes its image
// after the save; a publish refused for a format the doctor storefront does
// not render yet says so.

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

function mount(transport = fakeTransport()) {
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
    />,
  );
  return transport;
}

// Looks a question's field up inside its own card: a label query over the whole
// screen costs jsdom enough to push the six-format test past its 5 s limit.
const cardOf = (label: string | RegExp): HTMLElement => {
  const no = typeof label === "string" && /^Вопрос (\d+)/.exec(label)?.[1];
  return no ? screen.getByTestId(`question-${no}`) : document.body;
};
const change = (
  label: string | RegExp,
  value: string,
  root: HTMLElement = cardOf(label),
) =>
  fireEvent.change(within(root).getByLabelText(label), { target: { value } });
const mark = (label: string) =>
  fireEvent.click(within(cardOf(label)).getByLabelText(label));
const click = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));

async function startTest() {
  await screen.findByLabelText("Тип шага");
  change("Тип шага", "test");
  change("Название шага", "Итоговый тест");
  change("Длительность шага, мин", "5");
}

describe("question editor", () => {
  it("024 EARS-32: the format picker offers the six formats in words", async () => {
    mount();
    await startTest();
    const select = screen.getByLabelText("Вопрос 1: формат");
    const options = within(select).getAllByRole("option") as HTMLOptionElement[];
    expect(options.map((o) => o.value)).toEqual([...LEARNING_QUESTION_FORMATS]);
    expect(options.map((o) => o.textContent)).toEqual([
      "Один верный ответ",
      "Несколько верных ответов",
      "Верно или неверно",
      "Расставить по порядку",
      "Сопоставить пары",
      "Выбор по картинке",
    ]);
  });

  it("024 EARS-28: adds a test of the six formats, each with its own fields, context and explanation", async () => {
    const t = mount();
    await startTest();
    // 1 — choice with context and explanation.
    change("Вопрос 1: контекст (необязательно)", "Пациент 34 лет");
    change("Вопрос 1", "Какой тест первым?");
    change("Вопрос 1: пояснение после ответа (необязательно)", "Лахман точнее.");
    change("Вопрос 1, вариант 1", "Лахмана");
    change("Вопрос 1, вариант 2", "Апли");
    mark("Вопрос 1, вариант 1 — верный");
    // 2 — multi: several correct.
    click("Добавить вопрос");
    change("Вопрос 2: формат", "multi");
    change("Вопрос 2", "Признаки разрыва?");
    change("Вопрос 2, вариант 1", "Гемартроз");
    change("Вопрос 2, вариант 2", "Щелчок");
    click("Добавить вариант к вопросу 2", screen.getByTestId("question-2"));
    change("Вопрос 2, вариант 3", "Лихорадка");
    mark("Вопрос 2, вариант 1 — верный");
    mark("Вопрос 2, вариант 2 — верный");
    // 3 — statement.
    click("Добавить вопрос");
    change("Вопрос 3: формат", "statement");
    change("Вопрос 3", "Лахман выполняют при 20–30°.");
    mark("Вопрос 3: верно");
    // 4 — order: three items, the last moved up.
    click("Добавить вопрос");
    change("Вопрос 4: формат", "order");
    change("Вопрос 4", "Этапы реабилитации");
    change("Вопрос 4, пункт 1", "Покой");
    change("Вопрос 4, пункт 2", "Сила");
    change("Вопрос 4, пункт 3", "Объём движений");
    click("Поднять пункт 3 вопроса 4", screen.getByTestId("question-4"));
    // 5 — match: three pairs.
    click("Добавить вопрос");
    change("Вопрос 5: формат", "match");
    change("Вопрос 5", "Тест и структура");
    change("Вопрос 5, пара 1 — слева", "Лахман");
    change("Вопрос 5, пара 1 — справа", "ПКС");
    change("Вопрос 5, пара 2 — слева", "Мак-Мюррей");
    change("Вопрос 5, пара 2 — справа", "Мениск");
    change("Вопрос 5, пара 3 — слева", "Вальгус-тест");
    change("Вопрос 5, пара 3 — справа", "МКС");
    // 6 — image-choice: the image comes after the save.
    click("Добавить вопрос");
    change("Вопрос 6: формат", "image-choice");
    expect(screen.getByTestId("question-6")).toHaveTextContent(
      "Картинку загрузите после сохранения теста",
    );
    change("Вопрос 6", "Что на снимке?");
    change("Вопрос 6, вариант 1", "Разрыв ПКС");
    change("Вопрос 6, вариант 2", "Норма");
    mark("Вопрос 6, вариант 1 — верный");
    click("Добавить шаг");
    await waitFor(() => expect(t.createStep).toHaveBeenCalledTimes(1));
    expect(t.createStep.mock.calls[0]![0].payload).toEqual({
      kind: "exit",
      questions: [
        {
          context: "Пациент 34 лет",
          text: "Какой тест первым?",
          correctiveText: "Лахман точнее.",
          options: [
            { text: "Лахмана", correct: true },
            { text: "Апли", correct: false },
          ],
        },
        {
          format: "multi",
          text: "Признаки разрыва?",
          options: [
            { text: "Гемартроз", correct: true },
            { text: "Щелчок", correct: true },
            { text: "Лихорадка", correct: false },
          ],
        },
        {
          format: "statement",
          text: "Лахман выполняют при 20–30°.",
          statementTrue: true,
        },
        {
          format: "order",
          text: "Этапы реабилитации",
          items: ["Покой", "Объём движений", "Сила"],
        },
        {
          format: "match",
          text: "Тест и структура",
          pairs: [
            { left: "Лахман", right: "ПКС" },
            { left: "Мак-Мюррей", right: "Мениск" },
            { left: "Вальгус-тест", right: "МКС" },
          ],
        },
        {
          format: "image-choice",
          text: "Что на снимке?",
          options: [
            { text: "Разрыв ПКС", correct: true },
            { text: "Норма", correct: false },
          ],
        },
      ],
    });
  });

  it("024 EARS-32: order keeps 3…10 items and match 3…10 pairs — removal stops at the floor, adding at the ceiling", async () => {
    mount();
    await startTest();
    change("Вопрос 1: формат", "order");
    const q = screen.getByTestId("question-1");
    expect(within(q).queryByRole("button", { name: /Убрать пункт/ })).toBeNull();
    for (let i = 0; i < 7; i++) click("Добавить пункт к вопросу 1", q);
    expect(within(q).getAllByLabelText(/^Вопрос 1, пункт \d+$/)).toHaveLength(10);
    expect(
      within(q).getByRole("button", { name: "Добавить пункт к вопросу 1" }),
    ).toBeDisabled();
    click("Убрать пункт 10 вопроса 1", q);
    expect(within(q).getAllByLabelText(/^Вопрос 1, пункт \d+$/)).toHaveLength(9);
    change("Вопрос 1: формат", "match");
    expect(within(q).getAllByLabelText(/^Вопрос 1, пара \d+ — слева$/)).toHaveLength(3);
    expect(within(q).queryByRole("button", { name: /Убрать пару/ })).toBeNull();
  });

  it("024 EARS-32: the API's field errors are shown on their fields in words, and a refused write keeps the form as it was", async () => {
    const t = mount(
      fakeTransport({
        createStep: async () => {
          throw refusal(
            "VALIDATION_FAILED",
            [
              { path: "payload.questions.0.items", message: "the items are distinct" },
              { path: "payload.questions.1.statementTrue", message: "Required" },
            ],
            400,
          );
        },
      }),
    );
    await startTest();
    change("Вопрос 1: формат", "order");
    change("Вопрос 1", "Этапы");
    change("Вопрос 1, пункт 1", "А");
    change("Вопрос 1, пункт 2", "А");
    change("Вопрос 1, пункт 3", "Б");
    click("Добавить вопрос");
    change("Вопрос 2: формат", "statement");
    change("Вопрос 2", "Утверждение");
    click("Добавить шаг");
    expect(await screen.findByTestId("q-0-items-error")).toHaveTextContent(
      "От 3 до 10 пунктов, без пустых и повторов",
    );
    expect(screen.getByTestId("q-1-statementTrue-error")).toHaveTextContent(
      "Отметьте, верно утверждение или нет",
    );
    expect(screen.getByTestId("write-refusal")).toHaveTextContent(
      "Вопрос 1: От 3 до 10 пунктов, без пустых и повторов",
    );
    expect(screen.getByLabelText("Вопрос 1, пункт 2")).toHaveValue("А");
    expect(t.lesson).toHaveBeenCalledTimes(1);
  });

  it("024 EARS-28: an existing test is edited in place — its questions, formats and the image question's id are written back under the step's version", async () => {
    const image = {
      id: AID.q2,
      format: "image-choice" as const,
      context: null,
      text: "Что на снимке?",
      correctiveText: "Видна линия разрыва.",
      correctiveStepId: null,
      options: [
        { id: AID.o1, text: "Разрыв", correct: true },
        { id: AID.o2, text: "Норма", correct: false },
      ],
      image: { alt: "МРТ колена" },
    };
    const t = mount(
      fakeTransport({
        lesson: async () =>
          lesson({
            steps: [
              testStep({
                questions: [
                  testStep().questions![0]!,
                  image,
                  {
                    id: AID.q3,
                    format: "order",
                    context: null,
                    text: "Порядок",
                    correctiveText: null,
                    correctiveStepId: null,
                    items: [
                      { id: AID.o1, text: "Раз" },
                      { id: AID.o2, text: "Два" },
                      { id: AID.o3, text: "Три" },
                    ],
                  },
                ],
              }),
            ],
          }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    change("Вопрос 3, пункт 1", "Первый", row);
    click("Сохранить вопросы", row);
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(1));
    expect(t.updateStep).toHaveBeenCalledWith(
      AID.s3,
      {
        payload: {
          kind: "exit",
          questions: [
            {
              text: "Нормальный интервал PQ?",
              options: [
                { text: "120–200 мс", correct: true },
                { text: "300 мс", correct: false },
              ],
            },
            {
              format: "image-choice",
              id: AID.q2,
              text: "Что на снимке?",
              correctiveText: "Видна линия разрыва.",
              options: [
                { text: "Разрыв", correct: true },
                { text: "Норма", correct: false },
              ],
            },
            { format: "order", text: "Порядок", items: ["Первый", "Два", "Три"] },
          ],
        },
      },
      1,
    );
  });

  it("024 EARS-32: a saved image-choice question shows «нужна картинка» until its image and alt text are uploaded under the test's version", async () => {
    const t = mount(
      fakeTransport({
        lesson: async () =>
          lesson({
            steps: [
              testStep({
                questions: [
                  {
                    id: AID.q2,
                    format: "image-choice",
                    context: null,
                    text: "Что на снимке?",
                    correctiveText: null,
                    correctiveStepId: null,
                    options: [
                      { id: AID.o1, text: "Разрыв", correct: true },
                      { id: AID.o2, text: "Норма", correct: false },
                    ],
                    image: null,
                  },
                ],
              }),
            ],
          }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    expect(within(row).getByTestId("question-image-1")).toHaveTextContent(
      "нужна картинка",
    );
    const upload = within(row).getByRole("button", {
      name: "Загрузить картинку к вопросу 1",
    });
    expect(upload).toBeDisabled();
    const file = new File([new Uint8Array([137, 80])], "knee.png", {
      type: "image/png",
    });
    fireEvent.change(within(row).getByLabelText("Вопрос 1: картинка"), {
      target: { files: [file] },
    });
    change("Вопрос 1: описание картинки", "МРТ колена", row);
    fireEvent.click(upload);
    await waitFor(() =>
      expect(t.setQuestionMedia).toHaveBeenCalledWith(
        AID.q2,
        file,
        "МРТ колена",
        1,
      ),
    );
  });

  it("024 EARS-28: a successful save closes the editor, shows the image form, and the next edit writes the saved question ids", async () => {
    const imageQ = (id: string) => ({
      id,
      format: "image-choice" as const,
      context: null,
      text: "Что на снимке?",
      correctiveText: null,
      correctiveStepId: null,
      options: [
        { id: AID.o1, text: "Разрыв", correct: true },
        { id: AID.o2, text: "Норма", correct: false },
      ],
      image: { alt: "МРТ колена" },
    });
    // The server rewrites every question row on a save: the reload names the
    // new ids (the image carried by the id written back) under a new version.
    let saved = 0;
    const t = mount(
      fakeTransport({
        lesson: async () =>
          lesson({
            steps: [
              testStep({
                version: 1 + saved,
                questions: [imageQ(saved === 0 ? AID.q2 : AID.q3)],
              }),
            ],
          }),
        updateStep: vi.fn(async () => {
          saved += 1;
          return testStep({ version: 1 + saved });
        }),
      }),
    );
    let row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    click("Сохранить вопросы", row);
    await waitFor(() =>
      expect(screen.queryByTestId(`edit-questions-${AID.s3}`)).toBeNull(),
    );
    row = screen.getByTestId("step-row-1");
    expect(within(row).getByTestId("question-image-1")).toHaveTextContent(
      "Картинка загружена: МРТ колена",
    );
    click("Изменить вопросы шага 1", row);
    click("Сохранить вопросы", row);
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(2));
    const second = (t.updateStep.mock.calls[1] as unknown[])[1] as {
      payload: { questions: { id?: string }[] };
    };
    expect(second.payload.questions[0]!.id).toBe(AID.q3);
  });

  it("024 EARS-28: a successful save closes the editor even when the reload answers the same step version", async () => {
    mount(
      fakeTransport({
        lesson: async () => lesson({ steps: [testStep()] }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    click("Сохранить вопросы", row);
    await waitFor(() =>
      expect(screen.queryByTestId(`edit-questions-${AID.s3}`)).toBeNull(),
    );
    expect(
      within(screen.getByTestId("step-row-1")).getByRole("button", {
        name: "Изменить вопросы шага 1",
      }),
    ).toBeEnabled();
  });

  it("024 EARS-28: removing or adding a question clears the refused write's field errors, which are keyed by question position", async () => {
    mount(
      fakeTransport({
        createStep: async () => {
          throw refusal(
            "VALIDATION_FAILED",
            [{ path: "payload.questions.1.statementTrue", message: "Required" }],
            400,
          );
        },
      }),
    );
    await startTest();
    change("Вопрос 1", "Первый");
    change("Вопрос 1, вариант 1", "А");
    change("Вопрос 1, вариант 2", "Б");
    click("Добавить вопрос");
    change("Вопрос 2: формат", "statement");
    change("Вопрос 2", "Утверждение");
    click("Добавить вопрос");
    change("Вопрос 3: формат", "statement");
    change("Вопрос 3", "Второе утверждение");
    click("Добавить шаг");
    expect(await screen.findByTestId("q-1-statementTrue-error")).toBeVisible();
    // The question that was third is now second: the error is not its.
    click("Убрать вопрос 1");
    expect(screen.getByLabelText("Вопрос 2")).toHaveValue("Второе утверждение");
    expect(screen.queryByTestId("q-1-statementTrue-error")).toBeNull();
    // Adding a question clears them too.
    click("Добавить шаг");
    expect(await screen.findByTestId("q-1-statementTrue-error")).toBeVisible();
    click("Добавить вопрос");
    expect(screen.queryByTestId("q-1-statementTrue-error")).toBeNull();
  });

  it("024 EARS-28: each question picks its corrective step among the course's steps by module and lesson, «Без разбора» first; the pick is written", async () => {
    const t = mount();
    await startTest();
    change("Вопрос 1", "Первый");
    change("Вопрос 1, вариант 1", "А");
    change("Вопрос 1, вариант 2", "Б");
    fireEvent.click(screen.getByLabelText("Вопрос 1, вариант 1 — верный"));
    const select = screen.getByLabelText("Вопрос 1: разбор при ошибке");
    const options = within(select).getAllByRole("option") as HTMLOptionElement[];
    expect(options.map((o) => [o.value, o.textContent])).toEqual([
      ["", "Без разбора"],
      [AID.s1, "Разбор ЭКГ"],
      [AID.s2, "Памятка"],
      [AID.s3, "Итоговый тест"],
      [AID.s4, "Блокады ножек"],
    ]);
    const groups = Array.from(select.querySelectorAll("optgroup")).map(
      (g) => g.label,
    );
    expect(groups).toEqual(["Ритм › Основы ЭКГ", "Ритм › Блокады"]);
    change("Вопрос 1: разбор при ошибке", AID.s4);
    click("Добавить вопрос");
    change("Вопрос 2", "Второй");
    change("Вопрос 2, вариант 1", "В");
    change("Вопрос 2, вариант 2", "Г");
    fireEvent.click(screen.getByLabelText("Вопрос 2, вариант 2 — верный"));
    click("Добавить шаг");
    await waitFor(() => expect(t.createStep).toHaveBeenCalledTimes(1));
    const written = t.createStep.mock.calls[0]![0].payload as {
      questions: Record<string, unknown>[];
    };
    expect(written.questions[0]!.correctiveStepId).toBe(AID.s4);
    expect(written.questions[1]).not.toHaveProperty("correctiveStepId");
  });

  it("024 EARS-28: an existing test's corrective step reads back into its picker, which does not offer the test itself, and is written again on save", async () => {
    const t = mount(
      fakeTransport({
        lesson: async () =>
          lesson({
            steps: [
              testStep({
                questions: [
                  { ...testStep().questions![0]!, correctiveStepId: AID.s4 },
                ],
              }),
            ],
          }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    const select = within(row).getByLabelText(
      "Вопрос 1: разбор при ошибке",
    ) as HTMLSelectElement;
    expect(select.value).toBe(AID.s4);
    const values = (
      within(select).getAllByRole("option") as HTMLOptionElement[]
    ).map((o) => o.value);
    expect(values).not.toContain(AID.s3);
    change("Вопрос 1: разбор при ошибке", AID.s1, row);
    click("Сохранить вопросы", row);
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(1));
    const body = (t.updateStep.mock.calls[0] as unknown[])[1] as {
      payload: { questions: Record<string, unknown>[] };
    };
    expect(body.payload.questions[0]!.correctiveStepId).toBe(AID.s1);
  });

  it("024 EARS-28: a stored corrective step the course no longer lists reads back as «Без разбора» and the save writes no corrective step", async () => {
    const gone = "20000000-0000-4000-8000-0000000000ff";
    const t = mount(
      fakeTransport({
        lesson: async () =>
          lesson({
            steps: [
              testStep({
                questions: [
                  { ...testStep().questions![0]!, correctiveStepId: gone },
                ],
              }),
            ],
          }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    const select = within(row).getByLabelText(
      "Вопрос 1: разбор при ошибке",
    ) as HTMLSelectElement;
    expect(select.value).toBe("");
    click("Сохранить вопросы", row);
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(1));
    const body = (t.updateStep.mock.calls[0] as unknown[])[1] as {
      payload: { questions: Record<string, unknown>[] };
    };
    expect(body.payload.questions[0]).not.toHaveProperty("correctiveStepId");
  });

  it("024 EARS-28: a save refused on the corrective step re-reads the course's steps, so the picker no longer lists a step that left the course", async () => {
    let reads = 0;
    mount(
      fakeTransport({
        lesson: async () => {
          reads += 1;
          return lesson({
            steps: [testStep()],
            ...(reads > 1
              ? { courseSteps: COURSE_STEPS.filter((s) => s.id !== AID.s4) }
              : {}),
          });
        },
        updateStep: async () => {
          throw refusal(
            "VALIDATION_FAILED",
            [
              {
                path: "payload.questions.0.correctiveStepId",
                message: "not a step of this course other than the test",
              },
            ],
            400,
          );
        },
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    click("Изменить вопросы шага 1", row);
    change("Вопрос 1: разбор при ошибке", AID.s4, row);
    click("Сохранить вопросы", row);
    await within(row).findByTestId("q-0-correctiveStepId-error");
    const select = within(row).getByLabelText(
      "Вопрос 1: разбор при ошибке",
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect(
        (within(select).getAllByRole("option") as HTMLOptionElement[]).map(
          (o) => o.value,
        ),
      ).not.toContain(AID.s4),
    );
    expect(select.value).toBe("");
    expect(reads).toBe(2);
  });

  it("024 EARS-28: a corrective step the API refuses shows its need on the picker", async () => {
    mount(
      fakeTransport({
        createStep: async () => {
          throw refusal(
            "VALIDATION_FAILED",
            [
              {
                path: "payload.questions.0.correctiveStepId",
                message: "not a step of this course other than the test",
              },
            ],
            400,
          );
        },
      }),
    );
    await startTest();
    change("Вопрос 1", "Первый");
    change("Вопрос 1, вариант 1", "А");
    change("Вопрос 1, вариант 2", "Б");
    change("Вопрос 1: разбор при ошибке", AID.s2);
    click("Добавить шаг");
    const error = await screen.findByTestId("q-0-correctiveStepId-error");
    expect(error).toHaveTextContent(
      "Разбор — шаг этого курса, кроме самого теста",
    );
    expect(screen.getByLabelText("Вопрос 1: разбор при ошибке")).toHaveAttribute(
      "aria-describedby",
      "q-0-correctiveStepId-error",
    );
  });

  it("024 EARS-4: a publish refused for a missing question image names the question", async () => {
    mount(
      fakeTransport({
        lesson: async () => lesson({ steps: [testStep()] }),
        publishLesson: async () => {
          throw refusal("PUBLISH_REQUIREMENTS_NOT_MET", [
            {
              path: "steps.0.payload.questions.2.image",
              message: "upload the question's image with its alt text",
            },
          ]);
        },
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Опубликовать урок" }),
    );
    const alert = await screen.findByTestId("publish-refusal");
    expect(
      within(alert).getAllByRole("listitem").map((li) => li.textContent),
    ).toEqual([
      "Шаг 1 «Итоговый тест», вопрос 3: загрузите картинку с описанием.",
    ]);
  });
});
