// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { STREAM_PROVIDERS, type LearningFeedbackAdmin } from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import type { PartnerField } from "./partner-field";
import {
  AID,
  downloadStep,
  fakeTransport,
  feedbackPage,
  lesson,
  refusal,
  videoStep,
} from "./__tests__/fixtures";

// 024 EARS-28 — a step's partner (the host's picker, on the types the catalog
// lets carry one) and the lesson's feedback list: newest first as the server
// pages it, the text as plain text, no word about who wrote it.

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

const ORG = "0190d7f0-0000-7000-8000-0000000000aa";
const ORG_2 = "0190d7f0-0000-7000-8000-0000000000bb";

/** The host's picker, reduced to a select over two organisations. */
const partnerField: PartnerField = ({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}) => (
  <div>
    <label htmlFor={id}>Партнёр материала</label>
    <select
      id={id}
      value={value ?? ""}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">Без партнёра</option>
      <option value={ORG}>Организация А</option>
      <option value={ORG_2}>Организация Б</option>
    </select>
  </div>
);

function mount(transport = fakeTransport(), withPicker = true) {
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
      {...(withPicker ? { partnerField } : {})}
    />,
  );
  return transport;
}

const row = (n: number) => screen.getByTestId(`step-row-${n}`);
const picker = (root: HTMLElement) =>
  within(root).getByLabelText("Партнёр материала");
const unknownPartner = () =>
  refusal(
    "VALIDATION_FAILED",
    [{ path: "partnerOrganisationId", message: "unknown organisation" }],
    400,
  );

async function fillDownload(): Promise<HTMLElement> {
  const form = await screen.findByTestId("add-step-form");
  const set = (label: string, value: string) =>
    fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  set("Тип шага", "download");
  set("Название шага", "Памятка");
  set("Длительность шага, мин", "3");
  set("Имя файла у врача", "p.pdf");
  return form;
}

describe("the partner of a step", () => {
  it("024 EARS-28: a new download step is saved with the picked partner, then the form starts without one", async () => {
    const t = mount();
    const form = await fillDownload();
    fireEvent.change(picker(form), { target: { value: ORG } });
    fireEvent.click(within(form).getByRole("button", { name: "Добавить шаг" }));
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "download",
          partnerOrganisationId: ORG,
        }),
      ),
    );
    await waitFor(() => expect(picker(form)).toHaveValue(""));
  });

  it("024 EARS-28: only the types that carry a partner show the picker, and a pick made before the type changed is not sent", async () => {
    const t = mount();
    const form = await fillDownload();
    fireEvent.change(picker(form), { target: { value: ORG } });
    fireEvent.change(within(form).getByLabelText("Тип шага"), {
      target: { value: "video" },
    });
    expect(within(form).queryByLabelText("Партнёр материала")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Длина видео, секунд"), {
      target: { value: "60" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Добавить шаг" }));
    await waitFor(() => expect(t.createStep).toHaveBeenCalled());
    expect(t.createStep.mock.calls[0]![0]).not.toHaveProperty(
      "partnerOrganisationId",
    );
    // The stored video step takes none either; the stored download does.
    expect(within(row(1)).queryByLabelText("Партнёр материала")).toBeNull();
    expect(picker(row(2))).toBeInTheDocument();
  });

  it("024 EARS-28: a refused partner is named on the new step's partner field and keeps the form", async () => {
    mount(
      fakeTransport({
        createStep: vi.fn(async () => {
          throw unknownPartner();
        }),
      }),
    );
    const form = await fillDownload();
    fireEvent.change(picker(form), { target: { value: ORG } });
    fireEvent.click(within(form).getByRole("button", { name: "Добавить шаг" }));
    await waitFor(() =>
      expect(picker(form)).toHaveAccessibleDescription(
        "Такой организации нет в реестре — выберите другую.",
      ),
    );
    expect(picker(form)).toHaveAttribute("aria-invalid", "true");
    expect(picker(form)).toHaveValue(ORG);
    expect(picker(row(2))).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.getByTestId("write-refusal")).toHaveTextContent(
      "Партнёр: Такой организации нет в реестре — выберите другую.",
    );
  });

  it("024 EARS-28: a stored download's partner is changed and removed under the step's version", async () => {
    const t = mount(
      fakeTransport({
        lesson: vi.fn(async () =>
          lesson({
            steps: [
              videoStep(),
              downloadStep({ partnerOrganisationId: ORG, version: 7 }),
            ],
          }),
        ),
      }),
    );
    await screen.findByTestId("step-row-2");
    const save = () =>
      within(row(2)).getByRole("button", { name: "Сохранить партнёра" });
    expect(picker(row(2))).toHaveValue(ORG);
    expect(save()).toBeDisabled();
    fireEvent.change(picker(row(2)), { target: { value: ORG_2 } });
    fireEvent.click(save());
    await waitFor(() =>
      expect(t.updateStep).toHaveBeenCalledWith(
        AID.s2,
        { partnerOrganisationId: ORG_2 },
        7,
      ),
    );
    await waitFor(() => expect(t.lesson).toHaveBeenCalledTimes(2));
    fireEvent.change(picker(row(2)), { target: { value: "" } });
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    await waitFor(() =>
      expect(t.updateStep).toHaveBeenLastCalledWith(
        AID.s2,
        { partnerOrganisationId: null },
        7,
      ),
    );
  });

  it("024 EARS-28: a refused partner of a stored step is named on that step's field", async () => {
    mount(
      fakeTransport({
        updateStep: vi.fn(async () => {
          throw unknownPartner();
        }),
      }),
    );
    await screen.findByTestId("step-row-2");
    fireEvent.change(picker(row(2)), { target: { value: ORG } });
    fireEvent.click(
      within(row(2)).getByRole("button", { name: "Сохранить партнёра" }),
    );
    await waitFor(() =>
      expect(picker(row(2))).toHaveAccessibleDescription(
        "Такой организации нет в реестре — выберите другую.",
      ),
    );
    expect(picker(row(2))).toHaveValue(ORG);
  });

  it("024 EARS-28: a published lesson names a partner's step without the picker", async () => {
    mount(
      fakeTransport({
        lesson: vi.fn(async () =>
          lesson({
            state: "published",
            steps: [videoStep(), downloadStep({ partnerOrganisationId: ORG })],
          }),
        ),
      }),
    );
    expect(await screen.findByTestId("step-row-2")).toHaveTextContent(
      "Партнёрский материал",
    );
    expect(row(1)).not.toHaveTextContent("Партнёрский материал");
    expect(screen.queryByLabelText("Партнёр материала")).toBeNull();
  });

  it("024 EARS-28: a host without a picker shows no partner field", async () => {
    mount(fakeTransport(), false);
    await fillDownload();
    expect(screen.queryByLabelText("Партнёр материала")).toBeNull();
  });
});

const feedback = (
  n: number,
  over: Partial<LearningFeedbackAdmin> = {},
): LearningFeedbackAdmin => ({
  id: `0190d7f0-0000-7000-8000-${String(n).padStart(12, "0")}`,
  stepTitle: "Памятка",
  text: `Отзыв ${n}`,
  at: "2026-12-03T15:05:00.000Z",
  ...over,
});
const section = () => screen.getByTestId("lesson-feedback");

describe("the lesson's feedback", () => {
  it("024 EARS-28: lists the step, the text and the Moscow time in the server's order", async () => {
    const t = mount(
      fakeTransport({
        lessonFeedback: vi.fn(async () =>
          feedbackPage([
            feedback(2, { text: "Первая строка\n\n<b>вторая</b>" }),
            feedback(1, { stepTitle: "Схема лечения" }),
          ]),
        ),
      }),
    );
    const items = await screen.findAllByTestId("lesson-feedback-item");
    expect(t.lessonFeedback).toHaveBeenCalledWith(AID.lesson, 1);
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Памятка");
    expect(items[0]).toHaveTextContent("3 декабря 2026, 18:05");
    expect(items[1]).toHaveTextContent("Схема лечения");
    // Untrusted text: markup stays text, line breaks stay line breaks.
    const text = within(items[0]!).getByTestId("lesson-feedback-text");
    expect(text.textContent).toBe("Первая строка\n\n<b>вторая</b>");
    expect(text.querySelector("b")).toBeNull();
    expect(text).toHaveClass("whitespace-pre-wrap", "break-words");
    expect(within(section()).getByText("Всего отзывов: 2")).toBeInTheDocument();
    expect(within(section()).queryByRole("navigation")).toBeNull();
  });

  it("024 EARS-28: says it is loading, then that there is no feedback yet", async () => {
    // Made before the mount: the section says it is loading before it sends the read.
    let settle!: () => void;
    const answer = new Promise((resolve) => {
      settle = () => resolve(feedbackPage([]));
    });
    mount(fakeTransport({ lessonFeedback: vi.fn(() => answer) as never }));
    await screen.findByTestId("lesson-composition");
    expect(within(section()).getByRole("status")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    settle();
    expect(
      await within(section()).findByText("Отзывов пока нет"),
    ).toBeInTheDocument();
  });

  it("024 EARS-28: a failed read says so beside a working lesson, and the retry reads again", async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(feedbackPage([feedback(1)]));
    mount(fakeTransport({ lessonFeedback: read }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Не удалось загрузить отзывы");
    expect(row(1)).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Отзыв 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("024 EARS-28: pages through the list, the page controls inert until the next page arrives", async () => {
    const pending = new Map<number, () => void>();
    const t = mount(
      fakeTransport({
        lessonFeedback: vi.fn((_id: string, page: number) =>
          page === 1
            ? Promise.resolve(feedbackPage([feedback(1)], { total: 200 }))
            : new Promise((resolve) => {
                pending.set(page, () =>
                  resolve(feedbackPage([feedback(page)], { total: 200, page })),
                );
              }),
        ) as never,
      }),
    );
    await screen.findByText("Отзыв 1");
    expect(
      within(section()).getByText("Всего отзывов: 200"),
    ).toBeInTheDocument();
    const go = (n: number) =>
      fireEvent.click(
        within(section()).getByRole("button", { name: `Страница ${n}` }),
      );
    go(2);
    await waitFor(() =>
      expect(t.lessonFeedback).toHaveBeenLastCalledWith(AID.lesson, 2),
    );
    expect(screen.getByText("Отзыв 1")).toBeInTheDocument();
    expect(
      within(section()).getByRole("button", { name: "Страница 1" }),
    ).toBeDisabled();
    pending.get(2)!();
    expect(await screen.findByText("Отзыв 2")).toBeInTheDocument();
    expect(screen.queryByText("Отзыв 1")).toBeNull();
    expect(
      within(section()).getByRole("button", { name: "Страница 2" }),
    ).toHaveAttribute("aria-current", "page");
  });
});
