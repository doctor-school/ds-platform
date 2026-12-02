// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { STREAM_PROVIDERS } from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import { AID, fakeTransport, lesson, refusal, testStep } from "./__tests__/fixtures";

// 024 EARS-8 / EARS-18 — the editor picks a lesson test's kind on the
// composition screen: the exit test (the default) or the entry test; an edited
// test reads its stored kind back; a second entry test is refused in words.

const PROVIDERS = Object.fromEntries(STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`])) as Record<
  (typeof STREAM_PROVIDERS)[number],
  string
>;

function mount(transport = fakeTransport()) {
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
      courseHref="/learning/courses/c"
    />,
  );
  return transport;
}

const change = (label: string, value: string, root: HTMLElement = document.body) =>
  fireEvent.change(within(root).getByLabelText(label), { target: { value } });

describe("024 EARS-8/18 — the test kind on the composition screen", () => {
  it("EARS-18: a new test offers the exit test (default) and the entry test, and writes the entry kind when picked", async () => {
    const t = mount();
    await screen.findByLabelText("Тип шага");
    change("Тип шага", "test");
    const kind = screen.getByLabelText("Вид теста");
    expect(kind).toHaveValue("exit");
    expect(within(kind).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Итоговый тест",
      "Входной тест",
    ]);
    change("Вид теста", "entry");
    change("Название шага", "Входной тест урока");
    change("Длительность шага, мин", "10");
    change("Вопрос 1", "Норма PQ?");
    change("Вопрос 1, вариант 1", "300 мс");
    change("Вопрос 1, вариант 2", "120–200 мс");
    fireEvent.click(screen.getByLabelText("Вопрос 1, вариант 2 — верный"));
    fireEvent.click(screen.getByRole("button", { name: "Добавить шаг" }));
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "test",
          payload: expect.objectContaining({ kind: "entry" }),
        }),
      ),
    );
  });

  it("EARS-18: a stored entry test reads back as the entry test — in its row and in its edit form — and keeps it on save", async () => {
    const t = mount(
      fakeTransport({
        lesson: async () => lesson({ steps: [testStep({ position: 1, payload: { kind: "entry" } })] }),
      }),
    );
    const row = await screen.findByTestId("step-row-1");
    expect(row).toHaveTextContent("Входной тест");
    fireEvent.click(within(row).getByRole("button", { name: "Изменить вопросы шага 1" }));
    expect(within(row).getByLabelText("Вид теста")).toHaveValue("entry");
    fireEvent.click(within(row).getByRole("button", { name: "Сохранить вопросы" }));
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(1));
    expect(t.updateStep.mock.calls[0]![0]).toBe(AID.s3);
    expect(t.updateStep.mock.calls[0]![1]).toMatchObject({ payload: { kind: "entry" } });
  });

  it("EARS-18: an edited exit test can be made the entry test", async () => {
    const t = mount(fakeTransport({ lesson: async () => lesson({ steps: [testStep({ position: 1 })] }) }));
    const row = await screen.findByTestId("step-row-1");
    expect(row).toHaveTextContent("Итоговый тест");
    fireEvent.click(within(row).getByRole("button", { name: "Изменить вопросы шага 1" }));
    change("Вид теста", "entry", row);
    fireEvent.click(within(row).getByRole("button", { name: "Сохранить вопросы" }));
    await waitFor(() => expect(t.updateStep).toHaveBeenCalledTimes(1));
    expect(t.updateStep.mock.calls[0]![0]).toBe(AID.s3);
    expect(t.updateStep.mock.calls[0]![1]).toMatchObject({ payload: { kind: "entry" } });
  });

  it("EARS-18: a second entry test in the lesson is refused in words", async () => {
    mount(
      fakeTransport({
        createStep: async () => {
          throw refusal(
            "VALIDATION_FAILED",
            [{ path: "payload.kind", message: "the lesson already has an entry test" }],
            400,
          );
        },
      }),
    );
    await screen.findByLabelText("Тип шага");
    change("Тип шага", "test");
    change("Вид теста", "entry");
    change("Название шага", "Ещё один входной");
    change("Длительность шага, мин", "5");
    change("Вопрос 1", "Норма PQ?");
    change("Вопрос 1, вариант 1", "300 мс");
    change("Вопрос 1, вариант 2", "120–200 мс");
    fireEvent.click(screen.getByLabelText("Вопрос 1, вариант 2 — верный"));
    fireEvent.click(screen.getByRole("button", { name: "Добавить шаг" }));
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(
      "В уроке уже есть входной тест — второй сделайте итоговым.",
    );
  });
});
