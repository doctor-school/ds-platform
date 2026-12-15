// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEARNING_PODCAST_MEDIA_MAX_BYTES,
  STREAM_PROVIDERS,
  type LearningLessonAdmin,
  type LearningStepAdmin,
} from "@ds/schemas";

import { readAudioLength } from "./audio-length";
import { LessonCompositionScreen } from "./lesson-composition";
import type { LearningAdminTransport } from "./transport";
import {
  AID,
  fakeTransport,
  lesson,
  refusal,
  step,
} from "./__tests__/fixtures";

// 024 EARS-28 — staff compose cards, a clinical case and a podcast on the
// lesson composition screen: what each form writes, every refusal on its field
// with nothing typed lost, and the read-only state of a published lesson.

vi.mock("./audio-length", () => ({ readAudioLength: vi.fn() }));
beforeEach(() => {
  vi.mocked(readAudioLength).mockReset().mockResolvedValue(125);
});

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, p]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

const ID = {
  a: "30000000-0000-4000-8000-000000000001",
  b: "30000000-0000-4000-8000-000000000002",
  o1: "30000000-0000-4000-8000-000000000011",
  o2: "30000000-0000-4000-8000-000000000012",
};

const cardsStep = (over: Partial<LearningStepAdmin> = {}) =>
  step({
    type: "microlearning",
    title: "Карточки",
    payload: {
      cards: [
        { cardId: ID.a, title: "Зубец P", text: "Текст P", image: null },
        {
          cardId: ID.b,
          title: "Комплекс QRS",
          text: "Текст QRS",
          image: { alt: "Схема QRS" },
        },
      ],
    },
    ...over,
  });

const caseStep = (over: Partial<LearningStepAdmin> = {}) =>
  step({
    type: "clinical-case",
    title: "Случай",
    payload: {
      stages: [
        {
          stageId: ID.a,
          text: "Мужчина, 58 лет",
          question: {
            prompt: "Что первым?",
            options: [
              { optionId: ID.o1, label: "ЭКГ" },
              { optionId: ID.o2, label: "Рентген" },
            ],
          },
        },
        { stageId: ID.b, text: "Разбор ответа", question: null },
      ],
    },
    ...over,
  });

const podcastStep = (over: Partial<LearningStepAdmin> = {}) =>
  step({
    type: "podcast",
    title: "Беседа",
    payload: { durationSec: 600 },
    media: null,
    ...over,
  });

/** The screen over a lesson the test can change under it, as the server would. */
async function mount(
  initial: Partial<LearningLessonAdmin>,
  over: Partial<LearningAdminTransport> = {},
) {
  const server = { lesson: lesson(initial) };
  const t = fakeTransport({
    lesson: vi.fn(async () => server.lesson),
    ...over,
  });
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={t}
      providerLabels={PROVIDERS}
    />,
  );
  await screen.findByTestId("lesson-composition");
  return { t, server };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const pick = (label: string, file: File) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
const mp3 = (name = "beseda.mp3") =>
  new File(["ID3"], name, { type: "audio/mpeg" });
const png = () => new File(["png"], "p.png", { type: "image/png" });
const newStep = (kind: string) => {
  type("Тип шага", kind);
  type("Название шага", "Новый");
  type("Длительность шага, мин", "5");
};

const STALE_DRAFT =
  "ваша правка осталась в форме. Если сохраните её, она заменит изменение из другого окна.";

describe("024 EARS-28: a draft over a version made in another window", () => {
  const other = () => step({ id: AID.s2, position: 2 });
  /** Another window saves `newer`; this one reads it through a write of another step. */
  async function readsNewer(
    { server }: Awaited<ReturnType<typeof mount>>,
    newer: LearningStepAdmin,
  ) {
    server.lesson = lesson({ steps: [newer] });
    click("Удалить шаг 2");
    await waitFor(() => expect(screen.queryByTestId("step-row-2")).toBeNull());
  }

  it("024 EARS-28: the cards draft stays and says at once what its save replaces", async () => {
    const mounted = await mount({ steps: [cardsStep(), other()] });
    type("Карточка 1: заголовок", "Моя правка");
    expect(screen.queryByTestId("draft-stale")).toBeNull();
    const newer = cardsStep({ version: 2 });
    (newer.payload["cards"] as { title: string }[])[0]!.title = "Чужая правка";
    await readsNewer(mounted, newer);
    expect(screen.getByTestId("draft-stale")).toHaveTextContent(STALE_DRAFT);
    const field = screen.getByLabelText("Карточка 1: заголовок");
    expect(field).toHaveValue("Моя правка");
    expect(mounted.t.updateStep).not.toHaveBeenCalled();
    click("Вернуть сохранённое");
    expect(field).toHaveValue("Чужая правка");
    expect(screen.queryByTestId("draft-stale")).toBeNull();
    // A draft started over the newer version replaces nothing unseen.
    type("Карточка 1: заголовок", "Ещё правка");
    expect(screen.queryByTestId("draft-stale")).toBeNull();
  });

  it("024 EARS-28: a picked card picture says what it replaces before it is sent, and goes with the revert", async () => {
    const mounted = await mount({ steps: [cardsStep(), other()] });
    pick("Карточка 2: картинка (необязательно)", png());
    type("Карточка 2: описание картинки", "Моя схема");
    expect(screen.getByText("Есть несохранённые изменения.")).toBeVisible();
    expect(screen.queryByTestId("draft-stale")).toBeNull();
    const newer = cardsStep({ version: 2 });
    (newer.payload["cards"] as { image: unknown }[])[1]!.image = {
      alt: "Чужая схема",
    };
    await readsNewer(mounted, newer);
    expect(screen.getByTestId("draft-stale")).toHaveTextContent(STALE_DRAFT);
    const alt = screen.getByLabelText("Карточка 2: описание картинки");
    expect(alt).toHaveValue("Моя схема");
    expect(mounted.t.setCardImage).not.toHaveBeenCalled();
    click("Вернуть сохранённое");
    expect(alt).toHaveValue("Чужая схема");
    expect(screen.queryByTestId("draft-stale")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Заменить картинку карточки 2" }),
    ).toBeDisabled();
  });

  it("024 EARS-28: saving the cards' text over another window's change leaves the warning on the unsent picture", async () => {
    const updateStep = vi.fn(async () => cardsStep({ version: 3 }));
    const setCardImage = vi.fn(async () => cardsStep({ version: 4 }));
    const mounted = await mount(
      { steps: [cardsStep(), other()] },
      { updateStep, setCardImage },
    );
    type("Карточка 1: заголовок", "Моя правка");
    pick("Карточка 2: картинка (необязательно)", png());
    await readsNewer(mounted, cardsStep({ version: 2 }));
    mounted.server.lesson = lesson({ steps: [cardsStep({ version: 3 })] });
    click("Сохранить карточки");
    await waitFor(() =>
      expect(screen.getByLabelText("Карточка 1: заголовок")).toHaveValue(
        "Зубец P",
      ),
    );
    expect(screen.getByTestId("draft-stale")).toHaveTextContent(STALE_DRAFT);
    mounted.server.lesson = lesson({ steps: [cardsStep({ version: 4 })] });
    click("Заменить картинку карточки 2");
    await waitFor(() => expect(screen.queryByTestId("draft-stale")).toBeNull());
    expect(screen.queryByText("Есть несохранённые изменения.")).toBeNull();
  });

  it("024 EARS-28: the case draft stays and says at once what its save replaces; the save after it goes through", async () => {
    const mounted = await mount({ steps: [caseStep(), other()] });
    type("Этап 1: текст", "Моя правка");
    await readsNewer(mounted, caseStep({ version: 2 }));
    expect(screen.getByTestId("draft-stale")).toHaveTextContent(STALE_DRAFT);
    expect(screen.getByLabelText("Этап 1: текст")).toHaveValue("Моя правка");
    mounted.server.lesson = lesson({ steps: [caseStep({ version: 3 })] });
    click("Сохранить случай");
    await waitFor(() => expect(screen.queryByTestId("draft-stale")).toBeNull());
    expect(vi.mocked(mounted.t.updateStep).mock.calls[0]![2]).toBe(2);
  });

  it("024 EARS-28: the podcast draft stays and says at once what its save replaces", async () => {
    const mounted = await mount({ steps: [podcastStep(), other()] });
    type("Длина записи, секунд", "500");
    await readsNewer(
      mounted,
      podcastStep({ version: 2, payload: { durationSec: 700 } }),
    );
    expect(screen.getByTestId("draft-stale")).toHaveTextContent(STALE_DRAFT);
    expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(500);
  });

  it("024 EARS-28: this screen's own write of the step raises no warning, another window's after it does", async () => {
    const { server } = await mount(
      { steps: [cardsStep()] },
      {
        removeCardImage: vi
          .fn()
          .mockResolvedValueOnce(cardsStep({ version: 2 }))
          .mockResolvedValueOnce(cardsStep({ version: 3 })),
      },
    );
    type("Карточка 1: заголовок", "Моя правка");
    server.lesson = lesson({ steps: [cardsStep({ version: 2 })] });
    const remove = () =>
      screen.getByRole("button", { name: "Убрать картинку карточки 2" });
    fireEvent.click(remove());
    await waitFor(() => expect(remove()).toBeEnabled());
    expect(screen.queryByTestId("draft-stale")).toBeNull();
    // The second write made version 3; the read after it finds version 4.
    server.lesson = lesson({ steps: [cardsStep({ version: 4 })] });
    fireEvent.click(remove());
    expect(await screen.findByTestId("draft-stale")).toBeInTheDocument();
    expect(screen.getByLabelText("Карточка 1: заголовок")).toHaveValue(
      "Моя правка",
    );
  });

  it("024 EARS-28: the podcast's fields saved without its file raise no warning over the kept file", async () => {
    const { server } = await mount(
      { steps: [podcastStep()] },
      {
        updateStep: vi.fn(async () => podcastStep({ version: 2 })),
        setStepMedia: vi.fn().mockRejectedValue(new TypeError("network")),
      },
    );
    pick("Аудиофайл", mp3());
    await waitFor(() =>
      expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(125),
    );
    server.lesson = lesson({
      steps: [podcastStep({ version: 2, payload: { durationSec: 125 } })],
    });
    click("Сохранить подкаст");
    await screen.findByTestId("write-refusal");
    expect(screen.getByText(/Выбран файл: beseda\.mp3/)).toBeInTheDocument();
    expect(screen.queryByTestId("draft-stale")).toBeNull();
  });
});

describe("024 EARS-28: the cards form", () => {
  it("024 EARS-28: creates a step with its ordered cards", async () => {
    const { t } = await mount({ steps: [] });
    newStep("microlearning");
    type("Карточка 1: заголовок", "Первая");
    type("Карточка 1: текст", "Один");
    click("Добавить карточку");
    type("Карточка 2: заголовок", "Вторая");
    type("Карточка 2: текст", "Два");
    click("Поднять карточку 2");
    click("Добавить шаг");
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith({
        lessonId: AID.lesson,
        type: "microlearning",
        title: "Новый",
        durationMin: 5,
        payload: {
          cards: [
            { title: "Вторая", text: "Два" },
            { title: "Первая", text: "Один" },
          ],
        },
      }),
    );
  });

  it("024 EARS-28: holds a step between one and thirty cards", async () => {
    const cards = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        cardId: `30000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`,
        title: "К",
        text: "Т",
        image: null,
      }));
    await mount({
      steps: [
        cardsStep({ payload: { cards: cards(29) } }),
        cardsStep({ id: AID.s2, position: 2, payload: { cards: cards(1) } }),
      ],
    });
    const full = screen.getByTestId(`content-form-${AID.s1}`);
    fireEvent.click(within(full).getByText("Добавить карточку"));
    expect(within(full).getAllByTestId(/^card-\d+$/)).toHaveLength(30);
    expect(within(full).getByText("Добавить карточку")).toBeDisabled();
    const single = screen.getByTestId(`content-form-${AID.s2}`);
    expect(within(single).getByLabelText("Удалить карточку 1")).toBeDisabled();
  });

  it("024 EARS-28: shows the size, and saves edited, removed and added cards under the stored ids", async () => {
    const { t } = await mount({ steps: [cardsStep({ version: 4 })] });
    expect(screen.getByTestId("step-size")).toHaveTextContent("2 карточки");
    click("Удалить карточку 1");
    type("Карточка 1: текст", "Новый текст");
    click("Добавить карточку");
    const form = within(screen.getByTestId(`content-form-${AID.s1}`));
    fireEvent.change(form.getByLabelText("Карточка 2: заголовок"), {
      target: { value: "Зубец T" },
    });
    fireEvent.change(form.getByLabelText("Карточка 2: текст"), {
      target: { value: "Текст T" },
    });
    click("Сохранить карточки");
    await waitFor(() =>
      expect(t.updateStep).toHaveBeenCalledWith(
        AID.s1,
        {
          payload: {
            cards: [
              { cardId: ID.b, title: "Комплекс QRS", text: "Новый текст" },
              { title: "Зубец T", text: "Текст T" },
            ],
          },
        },
        4,
      ),
    );
  });

  it("024 EARS-28: a refused save names the card's field and keeps what was typed", async () => {
    await mount(
      { steps: [cardsStep()] },
      {
        updateStep: vi.fn(async () => {
          throw refusal("VALIDATION_FAILED", [
            { path: "payload.cards.1.text", message: "too long" },
          ]);
        }),
      },
    );
    type("Карточка 2: текст", "Слишком длинный");
    click("Сохранить карточки");
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(
      "Карточка 2: текст: напишите текст, до 2000 знаков",
    );
    const field = screen.getByLabelText("Карточка 2: текст");
    expect(field).toHaveValue("Слишком длинный");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Напишите текст, до 2000 знаков."),
    ).toBeInTheDocument();
  });

  it("024 EARS-28: a save refused as stale keeps the draft over the newer version, and the save then goes through", async () => {
    const updateStep = vi
      .fn()
      .mockRejectedValueOnce(refusal("PRECONDITION_FAILED", [], 412))
      .mockResolvedValue(cardsStep({ version: 3 }));
    const { server } = await mount({ steps: [cardsStep()] }, { updateStep });
    type("Карточка 1: заголовок", "Моя правка");
    server.lesson = lesson({ steps: [cardsStep({ version: 2 })] });
    click("Сохранить карточки");
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(
      "Этот шаг изменили в другом окне, поэтому ваше изменение не сохранено.",
    );
    // What the second save does is said before it.
    expect(await screen.findByTestId("draft-stale")).toHaveTextContent(
      STALE_DRAFT,
    );
    expect(screen.getByLabelText("Карточка 1: заголовок")).toHaveValue(
      "Моя правка",
    );
    expect(
      screen.getByRole("button", { name: "Вернуть сохранённое" }),
    ).toBeInTheDocument();
    click("Сохранить карточки");
    await waitFor(() => expect(updateStep).toHaveBeenCalledTimes(2));
    expect(updateStep.mock.calls[1]![2]).toBe(2);
  });

  it("024 EARS-28: uploads a card's image with its required alt text; the unsaved text stays", async () => {
    const { t, server } = await mount({ steps: [cardsStep()] });
    type("Карточка 2: заголовок", "Ещё не сохранено");
    pick("Карточка 1: картинка (необязательно)", png());
    const upload = screen.getByRole("button", {
      name: "Загрузить картинку карточки 1",
    });
    expect(upload).toBeDisabled();
    type("Карточка 1: описание картинки", "Зубец P на ленте");
    const saved = cardsStep({ version: 2 });
    (saved.payload["cards"] as { image: unknown }[])[0]!.image = {
      alt: "Зубец P на ленте",
    };
    server.lesson = lesson({ steps: [saved] });
    fireEvent.click(upload);
    expect(
      await screen.findByText("Картинка: Зубец P на ленте"),
    ).toBeInTheDocument();
    expect(t.setCardImage).toHaveBeenCalledWith(
      AID.s1,
      ID.a,
      expect.any(File),
      "Зубец P на ленте",
      1,
    );
    expect(screen.getByLabelText("Карточка 2: заголовок")).toHaveValue(
      "Ещё не сохранено",
    );
  });

  it("024 EARS-28: a refused image names its field on that card only; removing one calls the server", async () => {
    const { t } = await mount(
      { steps: [cardsStep({ version: 5 })] },
      {
        setCardImage: vi.fn(async () => {
          throw refusal("MEDIA_INVALID", [{ path: "file", message: "type" }]);
        }),
      },
    );
    pick("Карточка 2: картинка (необязательно)", png());
    click("Заменить картинку карточки 2");
    await waitFor(() =>
      expect(
        within(screen.getByTestId("card-image-2")).getByText(
          "Нужна картинка PNG, JPEG или WebP до 5 МБ.",
        ),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByTestId("card-image-1")).queryByText(/Нужна картинка/),
    ).toBeNull();
    click("Убрать картинку карточки 2");
    await waitFor(() =>
      expect(t.removeCardImage).toHaveBeenCalledWith(AID.s1, ID.b, 5),
    );
  });

  it("024 EARS-28: the preview shows the saved cards as the doctor sees them and records nothing", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    await mount({ steps: [cardsStep()] });
    click("Предпросмотр");
    const preview = within(screen.getByTestId(`content-preview-${AID.s1}`));
    expect(preview.getByText("Карточка 1 из 2")).toBeInTheDocument();
    fireEvent.click(
      preview.getByRole("button", { name: "Следующая карточка" }),
    );
    expect(preview.getByText("Комплекс QRS")).toBeInTheDocument();
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("024 EARS-28: the clinical case form", () => {
  it("024 EARS-28: creates ordered stages, a question on one, and says where the review is written", async () => {
    const { t } = await mount({ steps: [] });
    newStep("clinical-case");
    type("Этап 1: текст", "Пациент");
    fireEvent.click(screen.getByLabelText("Этап 1: задать врачу вопрос"));
    expect(
      screen.getByText(/разбор ответа напишите в тексте следующего этапа/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Это последний этап/)).toBeInTheDocument();
    type("Этап 1: вопрос", "Что делать?");
    type("Этап 1, вариант 1", "ЭКГ");
    type("Этап 1, вариант 2", "Ждать");
    click("Добавить этап");
    expect(screen.queryByText(/Это последний этап/)).toBeNull();
    type("Этап 2: текст", "Разбор");
    click("Добавить шаг");
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "clinical-case",
          payload: {
            stages: [
              {
                text: "Пациент",
                question: {
                  prompt: "Что делать?",
                  options: [{ label: "ЭКГ" }, { label: "Ждать" }],
                },
              },
              { text: "Разбор", question: null },
            ],
          },
        }),
      ),
    );
  });

  it("024 EARS-28: holds a case to twenty stages and a question to two to six options", async () => {
    await mount({ steps: [] });
    newStep("clinical-case");
    fireEvent.click(screen.getByLabelText("Этап 1: задать врачу вопрос"));
    expect(
      screen.getByRole("button", { name: "Удалить вариант 1 этапа 1" }),
    ).toBeDisabled();
    for (let i = 2; i < 6; i++) click("Добавить вариант к этапу 1");
    expect(
      screen.getByRole("button", { name: "Добавить вариант к этапу 1" }),
    ).toBeDisabled();
    const add = screen.getByText("Добавить этап");
    for (let i = 1; i < 20; i++) fireEvent.click(add);
    expect(screen.getAllByTestId(/^stage-\d+$/)).toHaveLength(20);
    expect(add).toBeDisabled();
  });

  it("024 EARS-28: saves under the stored stage and option ids; a switched-off question keeps its text in the form", async () => {
    const { t } = await mount({ steps: [caseStep()] });
    expect(screen.getByTestId("step-size")).toHaveTextContent("2 этапа");
    const asks = screen.getByLabelText("Этап 1: задать врачу вопрос");
    fireEvent.click(asks);
    fireEvent.click(asks);
    type("Этап 1, вариант 2", "УЗИ");
    click("Сохранить случай");
    await waitFor(() =>
      expect(t.updateStep).toHaveBeenCalledWith(
        AID.s1,
        {
          payload: {
            stages: [
              {
                stageId: ID.a,
                text: "Мужчина, 58 лет",
                question: {
                  prompt: "Что первым?",
                  options: [
                    { optionId: ID.o1, label: "ЭКГ" },
                    { optionId: ID.o2, label: "УЗИ" },
                  ],
                },
              },
              { stageId: ID.b, text: "Разбор ответа", question: null },
            ],
          },
        },
        1,
      ),
    );
  });

  it("024 EARS-28: a refused option is named by stage and number; moving a stage drops the stale error", async () => {
    await mount(
      { steps: [caseStep()] },
      {
        updateStep: vi.fn(async () => {
          throw refusal("VALIDATION_FAILED", [
            {
              path: "payload.stages.0.question.options.1.label",
              message: "too small",
            },
          ]);
        }),
      },
    );
    type("Этап 1, вариант 2", " ");
    click("Сохранить случай");
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(
      "Этап 1, вариант 2: напишите вариант, до 300 знаков",
    );
    expect(
      screen.getByText("Напишите вариант, до 300 знаков."),
    ).toBeInTheDocument();
    click("Опустить этап 1");
    expect(screen.queryByText("Напишите вариант, до 300 знаков.")).toBeNull();
  });

  it("024 EARS-28: the preview walks the case to its end and records nothing", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    await mount({ steps: [caseStep()] });
    click("Предпросмотр");
    const preview = within(screen.getByTestId(`content-preview-${AID.s1}`));
    const next = () => preview.getByRole("button", { name: "Следующий экран" });
    expect(next()).toBeDisabled();
    fireEvent.click(preview.getByRole("button", { name: "ЭКГ" }));
    fireEvent.click(next());
    fireEvent.click(preview.getByRole("button", { name: "Завершить случай" }));
    expect(preview.getByText("Случай завершён.")).toBeInTheDocument();
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("024 EARS-28: the podcast form", () => {
  it("024 EARS-28: prefills the length from the file, creates the step, then uploads with visible progress", async () => {
    let share: ((percent: number) => void) | undefined;
    let finish: (() => void) | undefined;
    const created = podcastStep({ version: 1 });
    const { t, server } = await mount(
      { steps: [] },
      {
        createStep: vi.fn(async () => created),
        setStepMedia: vi.fn(
          (_id, _file, _version, onShare) =>
            new Promise<LearningStepAdmin>((resolve) => {
              share = onShare;
              finish = () => resolve(created);
            }),
        ),
      },
    );
    newStep("podcast");
    pick("Аудиофайл", mp3());
    await waitFor(() =>
      expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(125),
    );
    type("Длина записи, секунд", "120");
    fireEvent.click(screen.getByLabelText("Подкаст к уроку"));
    server.lesson = lesson({ steps: [created] });
    click("Добавить шаг");
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith({
        lessonId: AID.lesson,
        type: "podcast",
        title: "Новый",
        durationMin: 5,
        payload: { durationSec: 120 },
        companion: true,
      }),
    );
    await waitFor(() => expect(share).toBeDefined());
    act(() => share!(42));
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "42",
    );
    act(() => finish!());
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("024 EARS-28: a length the browser cannot read is asked for", async () => {
    vi.mocked(readAudioLength).mockResolvedValue(null);
    await mount({ steps: [] });
    newStep("podcast");
    pick("Аудиофайл", mp3());
    expect(
      await screen.findByText(/Не удалось прочитать длину/),
    ).toBeInTheDocument();
  });

  it("024 EARS-28: the form emptied after the step was added says nothing of the sent file's length", async () => {
    vi.mocked(readAudioLength).mockResolvedValue(null);
    const created = podcastStep({ version: 1 });
    await mount(
      { steps: [] },
      {
        createStep: vi.fn(async () => created),
        setStepMedia: vi.fn(async () => created),
      },
    );
    newStep("podcast");
    pick("Аудиофайл", mp3());
    await screen.findByText(/Не удалось прочитать длину/);
    type("Длина записи, секунд", "120");
    click("Добавить шаг");
    await waitFor(() =>
      expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(null),
    );
    expect(screen.queryByText(/Не удалось прочитать длину/)).toBeNull();
  });

  it("024 EARS-28: a file over the limit is refused on its field before anything is sent", async () => {
    const { t } = await mount({ steps: [] });
    newStep("podcast");
    type("Длина записи, секунд", "60");
    const big = mp3();
    Object.defineProperty(big, "size", {
      value: LEARNING_PODCAST_MEDIA_MAX_BYTES + 1,
    });
    pick("Аудиофайл", big);
    expect(
      await screen.findByText("Нужен файл MP3 или M4A до 100 МБ."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Добавить шаг" })).toBeDisabled();
    expect(t.createStep).not.toHaveBeenCalled();
  });

  it("024 EARS-28: a second companion is refused on the mark; the file is not sent and stays picked", async () => {
    const { t } = await mount(
      { steps: [podcastStep()] },
      {
        updateStep: vi.fn(async () => {
          throw refusal("VALIDATION_FAILED", [
            { path: "companion", message: "already" },
          ]);
        }),
      },
    );
    const row = within(screen.getByTestId("step-row-1"));
    fireEvent.change(row.getByLabelText("Аудиофайл"), {
      target: { files: [mp3()] },
    });
    fireEvent.click(row.getByLabelText("Подкаст к уроку"));
    click("Сохранить подкаст");
    expect(
      await row.findByText(
        "В уроке уже есть такой подкаст — сначала снимите отметку с него.",
      ),
    ).toBeInTheDocument();
    expect(row.getByLabelText("Подкаст к уроку")).toBeChecked();
    expect(row.getByText(/Выбран файл: beseda\.mp3/)).toBeInTheDocument();
    expect(t.setStepMedia).not.toHaveBeenCalled();
  });

  it("024 EARS-28: a new step whose upload failed stays in the list with its file picked for another try", async () => {
    const created = podcastStep({ version: 3 });
    const setStepMedia = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValue(created);
    const { t, server } = await mount(
      { steps: [] },
      { createStep: vi.fn(async () => created), setStepMedia },
    );
    newStep("podcast");
    pick("Аудиофайл", mp3());
    await waitFor(() =>
      expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(125),
    );
    server.lesson = lesson({ steps: [created] });
    click("Добавить шаг");
    const said = await screen.findByTestId("write-refusal");
    expect(said).toHaveTextContent("Шаг добавлен, но файл не принят:");
    expect(said).toHaveTextContent("Файл не загрузился");
    const row = within(screen.getByTestId("step-row-1"));
    // The refusal shows first, the kept file right after it.
    expect(
      await row.findByText(/Выбран файл: beseda\.mp3/),
    ).toBeInTheDocument();
    click("Сохранить подкаст");
    await waitFor(() => expect(setStepMedia).toHaveBeenCalledTimes(2));
    expect(t.createStep).toHaveBeenCalledTimes(1);
    expect(t.updateStep).not.toHaveBeenCalled();
    await waitFor(() => expect(row.queryByText(/Выбран файл/)).toBeNull());
  });

  it("024 EARS-28: a refused file says what was saved without it and what the file needs", async () => {
    const created = podcastStep({ version: 3 });
    const { server } = await mount(
      { steps: [] },
      {
        createStep: vi.fn(async () => created),
        updateStep: vi.fn(async () => podcastStep({ version: 4 })),
        setStepMedia: vi.fn(async () => {
          throw refusal("VALIDATION_FAILED", [
            { path: "file", message: "not an audio file" },
          ]);
        }),
      },
    );
    newStep("podcast");
    pick("Аудиофайл", mp3());
    await waitFor(() =>
      expect(screen.getByLabelText("Длина записи, секунд")).toHaveValue(125),
    );
    server.lesson = lesson({ steps: [created] });
    click("Добавить шаг");
    const said = await screen.findByTestId("write-refusal");
    const need = "Аудиофайл: нужен файл MP3 или M4A до 100 МБ";
    expect(said).toHaveTextContent(`Шаг добавлен, но файл не принят:${need}`);
    const row = within(screen.getByTestId("step-row-1"));
    expect(
      await row.findByText(/Выбран файл: beseda\.mp3/),
    ).toBeInTheDocument();

    // The file alone: nothing else was saved.
    click("Сохранить подкаст");
    await waitFor(() =>
      expect(screen.getByTestId("write-refusal")).toHaveTextContent(
        `Изменение не сохранено:${need}`,
      ),
    );
    fireEvent.click(row.getByLabelText("Подкаст к уроку"));
    click("Сохранить подкаст");
    await waitFor(() =>
      expect(screen.getByTestId("write-refusal")).toHaveTextContent(
        `Шаг сохранён, но файл не принят:${need}`,
      ),
    );
  });

  it("024 EARS-28: the changed fields go first and the upload asserts the version they made", async () => {
    const { t } = await mount(
      { steps: [podcastStep({ version: 7 })] },
      { updateStep: vi.fn(async () => podcastStep({ version: 8 })) },
    );
    const row = within(screen.getByTestId("step-row-1"));
    const file = mp3();
    fireEvent.change(row.getByLabelText("Аудиофайл"), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(row.getByLabelText("Длина записи, секунд")).toHaveValue(125),
    );
    click("Сохранить подкаст");
    await waitFor(() =>
      expect(t.setStepMedia).toHaveBeenCalledWith(
        AID.s1,
        file,
        8,
        expect.any(Function),
      ),
    );
    expect(t.updateStep).toHaveBeenCalledWith(
      AID.s1,
      { payload: { durationSec: 125 } },
      7,
    );
  });
});

describe("024 EARS-28: a published lesson", () => {
  it("024 EARS-28: the three types show their size, companion mark and preview, and take no edit", async () => {
    await mount({
      state: "published",
      steps: [
        cardsStep(),
        caseStep({ id: AID.s2, position: 2 }),
        podcastStep({ id: AID.s3, position: 3, companion: true }),
      ],
    });
    expect(
      screen.getAllByTestId("step-size").map((e) => e.textContent),
    ).toEqual(["2 карточки", "2 этапа", "Запись: 10 мин"]);
    expect(screen.getByTestId("step-companion")).toHaveTextContent(
      "Подкаст к уроку",
    );
    expect(
      screen.getAllByRole("button", { name: "Предпросмотр" }),
    ).toHaveLength(2);
    for (const id of [AID.s1, AID.s2, AID.s3])
      expect(screen.queryByTestId(`content-form-${id}`)).toBeNull();
  });
});
