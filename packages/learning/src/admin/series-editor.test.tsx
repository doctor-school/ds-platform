// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { STREAM_PROVIDERS, type LearningStepAdmin } from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import { AID, fakeTransport, lesson, refusal, step, videoUploadRead } from "./__tests__/fixtures";

// 024 EARS-42 (#4517) — the `interactive-series` editor on the lesson
// composition screen: the intro's source, the choice heading and prompt, two to
// four options each with an expert picked from the 012 registry, its approach
// and its branch source; the bounds and the published / played removal rule of
// EARS-35 shown as unavailable controls with their reason; a refused write and
// a refused publish named in words (EARS-35, EARS-36); the preview renders the
// doctor's in-step presentation (EARS-39).

// jsdom lacks what the Radix popper and `cmdk` of the DS Combobox need (as its own test supplies).
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
});

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

const PART = {
  intro: "50000000-0000-4000-8000-000000000001",
  a: "50000000-0000-4000-8000-000000000002",
  b: "50000000-0000-4000-8000-000000000003",
  c: "50000000-0000-4000-8000-000000000004",
  d: "50000000-0000-4000-8000-000000000005",
};
const EXPERT = {
  a: "60000000-0000-4000-8000-000000000001",
  b: "60000000-0000-4000-8000-000000000002",
};
const EXPERTS = {
  [EXPERT.a]: { id: EXPERT.a, name: "Кривов Михаил Маркович", photoUrl: "https://media.example/a.jpg", initials: "КМ" },
  [EXPERT.b]: { id: EXPERT.b, name: "Гаев Тимур Георгиевич", photoUrl: null, initials: "ГТ" },
};
const REF = "0123456789abcdef0123456789abcdef";

const part = (partId: string, sourced = true) => ({
  partId,
  provider: sourced ? ("rutube" as const) : null,
  embedRef: sourced ? REF : null,
  durationSec: sourced ? 120 : null,
});

function seriesStep(
  keys: (keyof typeof PART)[] = ["a", "b"],
  over: Partial<LearningStepAdmin> = {},
  sourced = true,
): LearningStepAdmin {
  return step({
    id: AID.s1,
    type: "interactive-series",
    title: "Частичный разрыв ПКС: две тактики",
    durationMin: 14,
    payload: {
      intro: part(PART.intro, sourced),
      choice: { heading: "Кто прав?", prompt: "Выберите подход." },
      options: keys.map((k, i) => ({
        ...part(PART[k], sourced),
        expertId: i % 2 === 0 ? EXPERT.a : EXPERT.b,
        approach: `Подход ${i + 1}`,
      })),
    },
    playedPartIds: [],
    ...over,
  });
}

function mount(over: Parameters<typeof fakeTransport>[0] = {}) {
  const t = fakeTransport({
    lesson: vi.fn(async () => lesson({ steps: [seriesStep()] })),
    experts: vi.fn(async () => Object.values(EXPERTS).map(({ id, name }) => ({ id, name }))),
    expert: vi.fn(async (id: string) => EXPERTS[id]!),
    setSeriesPartSource: vi.fn(async () => seriesStep()),
    ...over,
  });
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={t}
      providerLabels={PROVIDERS}
    />,
  );
  return t;
}

const editor = () => screen.findByTestId(`series-editor-${AID.s1}`);

/** Pick an expert in the option's registry picker by the name the search returns. */
async function pickExpert(root: HTMLElement, label: string, name: string) {
  fireEvent.click(within(root).getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByRole("option", { name }));
}

describe("024 series editor (EARS-42)", () => {
  it("024 EARS-42: adds a series step with its heading, prompt and two options, each expert picked from the registry search", async () => {
    const t = mount({ lesson: vi.fn(async () => lesson({ steps: [] })) });
    const form = await screen.findByTestId("add-step-form");
    fireEvent.change(within(form).getByLabelText("Тип шага"), {
      target: { value: "interactive-series" },
    });
    fireEvent.change(within(form).getByLabelText("Название шага"), {
      target: { value: "Две тактики" },
    });
    fireEvent.change(within(form).getByLabelText("Длительность шага, мин"), {
      target: { value: "14" },
    });
    fireEvent.change(within(form).getByLabelText("Заголовок выбора"), {
      target: { value: "Кто прав?" },
    });
    fireEvent.change(within(form).getByLabelText("Строка подсказки"), {
      target: { value: "Выберите подход." },
    });
    await pickExpert(form, "Эксперт варианта 1", EXPERTS[EXPERT.a]!.name);
    await pickExpert(form, "Эксперт варианта 2", EXPERTS[EXPERT.b]!.name);
    expect(t.experts).toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText("Подход варианта 1"), {
      target: { value: "Стандартный" },
    });
    fireEvent.change(within(form).getByLabelText("Подход варианта 2"), {
      target: { value: "Регенеративный" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Добавить шаг" }));
    await waitFor(() =>
      expect(t.createStep).toHaveBeenCalledWith({
        lessonId: AID.lesson,
        type: "interactive-series",
        title: "Две тактики",
        durationMin: 14,
        payload: {
          intro: {},
          choice: { heading: "Кто прав?", prompt: "Выберите подход." },
          options: [
            { expertId: EXPERT.a, approach: "Стандартный" },
            { expertId: EXPERT.b, approach: "Регенеративный" },
          ],
        },
      }),
    );
  });

  it("024 EARS-42: shows each picked expert's name and photo from the registry record, never from the step", async () => {
    const t = mount();
    const root = await editor();
    await waitFor(() => expect(t.expert).toHaveBeenCalledWith(EXPERT.a));
    const first = await within(within(root).getByTestId("series-option-1")).findByTestId("series-expert");
    expect(within(first).getByText(EXPERTS[EXPERT.a]!.name)).toBeInTheDocument();
    expect(within(first).getByRole("img", { name: EXPERTS[EXPERT.a]!.name })).toHaveAttribute(
      "src",
      EXPERTS[EXPERT.a]!.photoUrl,
    );
    const second = within(root).getByTestId("series-option-2");
    expect(await within(second).findByText("Нет фото в реестре")).toBeInTheDocument();
  });

  it("024 EARS-42: a fifth option and a removal below two are unavailable, each with its reason", async () => {
    mount({ lesson: vi.fn(async () => lesson({ steps: [seriesStep(["a", "b", "c", "d"])] })) });
    const root = await editor();
    expect(within(root).getByRole("button", { name: "Добавить вариант" })).toBeDisabled();
    expect(within(root).getByText("В серии не больше четырёх вариантов.")).toBeInTheDocument();
    fireEvent.click(within(root).getByRole("button", { name: "Удалить вариант 4" }));
    fireEvent.click(within(root).getByRole("button", { name: "Удалить вариант 3" }));
    expect(within(root).getByRole("button", { name: "Удалить вариант 1" })).toBeDisabled();
    expect(within(root).getByRole("button", { name: "Удалить вариант 2" })).toBeDisabled();
    expect(within(root).getByText("В серии не меньше двух вариантов.")).toBeInTheDocument();
    expect(within(root).getByRole("button", { name: "Добавить вариант" })).toBeEnabled();
  });

  it("024 EARS-42: saves the edited options in order with their part ids; a new option comes without one", async () => {
    const t = mount({ updateStep: vi.fn(async () => seriesStep(["a", "b", "c"])) });
    const root = await editor();
    fireEvent.click(within(root).getByRole("button", { name: "Вариант 2 выше" }));
    fireEvent.click(within(root).getByRole("button", { name: "Добавить вариант" }));
    await pickExpert(root, "Эксперт варианта 3", EXPERTS[EXPERT.a]!.name);
    fireEvent.change(within(root).getByLabelText("Подход варианта 3"), {
      target: { value: "Выжидательная" },
    });
    fireEvent.click(within(root).getByRole("button", { name: "Сохранить серию" }));
    await waitFor(() =>
      expect(t.updateStep).toHaveBeenCalledWith(
        AID.s1,
        {
          payload: {
            intro: { partId: PART.intro },
            choice: { heading: "Кто прав?", prompt: "Выберите подход." },
            options: [
              { partId: PART.b, expertId: EXPERT.b, approach: "Подход 2" },
              { partId: PART.a, expertId: EXPERT.a, approach: "Подход 1" },
              { expertId: EXPERT.a, approach: "Выжидательная" },
            ],
          },
        },
        1,
      ),
    );
  });

  it("024 EARS-42: on a published series removing and adding an option are unavailable with the reason, the approach stays editable", async () => {
    const t = mount({
      lesson: vi.fn(async () =>
        lesson({ state: "published", steps: [seriesStep(["a", "b", "c"])] }),
      ),
      updateStep: vi.fn(async () => seriesStep(["a", "b", "c"])),
    });
    const root = await editor();
    for (const n of [1, 2, 3])
      expect(within(root).getByRole("button", { name: `Удалить вариант ${n}` })).toBeDisabled();
    expect(within(root).getByRole("button", { name: "Добавить вариант" })).toBeDisabled();
    expect(
      within(root).getByText(
        "Урок опубликован: варианты серии нельзя удалить или добавить — снимите урок с публикации, чтобы добавить вариант.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(root).getByLabelText("Подход варианта 1"), {
      target: { value: "Уточнённый" },
    });
    fireEvent.click(within(root).getByRole("button", { name: "Сохранить серию" }));
    await waitFor(() => expect(t.updateStep).toHaveBeenCalled());
  });

  it("024 EARS-42: an option a doctor has played is unavailable for removal with its reason; an unplayed one is removable", async () => {
    mount({
      lesson: vi.fn(async () =>
        lesson({ steps: [seriesStep(["a", "b", "c"], { playedPartIds: [PART.a] })] }),
      ),
    });
    const root = await editor();
    expect(within(root).getByRole("button", { name: "Удалить вариант 1" })).toBeDisabled();
    expect(within(root).getByRole("button", { name: "Удалить вариант 3" })).toBeEnabled();
    expect(
      within(within(root).getByTestId("series-option-1")).getByText(
        "Этот вариант уже смотрели врачи — удалить его нельзя.",
      ),
    ).toBeInTheDocument();
  });

  it("024 EARS-35: a refused series write changes nothing and names its field errors", async () => {
    mount({
      updateStep: vi.fn(async () => {
        throw refusal("VALIDATION_FAILED", [
          { path: "payload.options.1.expertId", message: "pick a published expert" },
          { path: "payload.choice.heading", message: "too long" },
        ], 422);
      }),
    });
    const root = await editor();
    fireEvent.click(within(root).getByRole("button", { name: "Сохранить серию" }));
    const alert = await screen.findByTestId("write-refusal");
    expect(alert).toHaveTextContent("Вариант 2, эксперт: выберите опубликованного эксперта из реестра");
    expect(alert).toHaveTextContent("Заголовок выбора: too long");
  });

  it("024 EARS-36: a refused publish names each missing series item in words", async () => {
    mount({
      publishLesson: vi.fn(async () => {
        throw refusal("PUBLISH_REQUIREMENTS_NOT_MET", [
          { path: "steps.0.payload.intro.source", message: "set the intro's video source and length" },
          { path: "steps.0.payload.options.1.expertId", message: "the expert has no photo in the registry" },
          { path: "steps.0.payload.options.0.source", message: "set the branch's video source and length" },
        ]);
      }),
    });
    await editor();
    fireEvent.click(screen.getByRole("button", { name: "Опубликовать урок" }));
    const alert = await screen.findByTestId("publish-refusal");
    const head = "Шаг 1 «Частичный разрыв ПКС: две тактики»";
    expect(alert).toHaveTextContent(`${head}: укажите площадку, ссылку и длину видео вступления.`);
    expect(alert).toHaveTextContent(`${head}, вариант 2: у эксперта нет фото в реестре — добавьте его в карточке эксперта.`);
    expect(alert).toHaveTextContent(`${head}, вариант 1: укажите площадку, ссылку и длину видео ветки.`);
  });

  it("024 EARS-42: sets a part's video source with its media length through the part endpoint", async () => {
    const t = mount({ lesson: vi.fn(async () => lesson({ steps: [seriesStep(["a", "b"], {}, false)] })) });
    const root = await editor();
    const intro = within(root).getByTestId("series-part-intro");
    fireEvent.change(within(intro).getByLabelText("Ссылка или идентификатор видео"), {
      target: { value: REF },
    });
    fireEvent.change(within(intro).getByLabelText("Длина видео, секунд"), {
      target: { value: "130" },
    });
    fireEvent.click(within(intro).getByRole("button", { name: "Сохранить источник" }));
    await waitFor(() =>
      expect(t.setSeriesPartSource).toHaveBeenCalledWith(
        AID.s1,
        PART.intro,
        { provider: expect.any(String), embedRef: REF, durationSec: 130 },
        1,
      ),
    );
  });

  it("024 EARS-42: the preview renders the doctor's in-step presentation once every part has its source", async () => {
    mount();
    const root = await editor();
    fireEvent.click(within(root).getByRole("button", { name: "Предпросмотр" }));
    const preview = await within(root).findByTestId("series-preview");
    // The parts list of the doctor's step: each branch by its expert (from the registry) and approach.
    expect(await within(preview).findByText(new RegExp(EXPERTS[EXPERT.a]!.name))).toBeInTheDocument();
    expect(within(preview).getByText(/подход 2/)).toBeInTheDocument();
  });

  it("024 EARS-42: without every part's source the preview is unavailable with its reason", async () => {
    mount({ lesson: vi.fn(async () => lesson({ steps: [seriesStep(["a", "b"], {}, false)] })) });
    const root = await editor();
    expect(within(root).getByRole("button", { name: "Предпросмотр" })).toBeDisabled();
    expect(
      within(root).getByText("Предпросмотр появится, когда у вступления и у каждой ветки будет видео."),
    ).toBeInTheDocument();
  });
});

describe("024 series editor — a part's video upload (EARS-45, EARS-46)", () => {
  it("EARS-46: every part shows its own latest upload, and a part's upload starts for that part", async () => {
    const t = mount({
      lesson: vi.fn(async () =>
        lesson({
          steps: [
            seriesStep(["a", "b"], {
              partVideoUploads: { [PART.a]: videoUploadRead({ state: "processing" }) },
            }),
          ],
        }),
      ),
    });
    await editor();
    const a = screen.getByTestId(`step-${AID.s1}-series-${PART.a}-video`);
    expect(within(a).getByTestId(`step-${AID.s1}-series-${PART.a}-video-state`)).toHaveTextContent(
      "Kinescope обрабатывает видео",
    );
    const intro = screen.getByTestId(`step-${AID.s1}-series-${PART.intro}-video`);
    expect(within(intro).getByText("Видео ещё не загружали.")).toBeInTheDocument();
    fireEvent.change(within(intro).getByLabelText("Видеофайл"), {
      target: { files: [new File(["0123456789"], "intro.mp4", { type: "video/mp4" })] },
    });
    fireEvent.click(within(intro).getByRole("button", { name: "Загрузить видео" }));
    await waitFor(() =>
      expect(t.startVideoUpload).toHaveBeenCalledWith(AID.s1, {
        partId: PART.intro,
        fileName: "intro.mp4",
        contentType: "video/mp4",
        sizeBytes: 10,
      }),
    );
  });
});
