// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  LEARNING_LESSON_EVENT_REFUSALS,
  STREAM_PROVIDERS,
  type LearningLessonEventAdmin,
} from "@ds/schemas";

import type { EventField } from "./event-field";
import { LessonCompositionScreen } from "./lesson-composition";
import { AID, fakeTransport, lesson, refusal } from "./__tests__/fixtures";

// 024 EARS-61 (#4839) — the events of a lesson on the composition screen:
// added, moved and removed on a draft and on a published lesson alike, each
// with what the staff need to tell it apart and whether doctors see it.

const PROVIDERS = Object.fromEntries(
  STREAM_PROVIDERS.map((p) => [p, p]),
) as Record<(typeof STREAM_PROVIDERS)[number], string>;

const NEW_EVENT = "60000000-0000-4000-8000-000000000009";
const RELATION = (n: number) => `50000000-0000-4000-8000-00000000000${n}`;

function eventRow(
  n: number,
  title: string,
  over: Partial<LearningLessonEventAdmin> = {},
  event: Partial<LearningLessonEventAdmin["event"]> = {},
): LearningLessonEventAdmin {
  return {
    id: RELATION(n),
    position: n * 10,
    participation: "optional",
    hiddenReason: null,
    substituteForId: null,
    needsAction: null,
    event: {
      id: `60000000-0000-4000-8000-00000000000${n}`,
      slug: `e-${n}`,
      title,
      startsAt: "2026-09-13T07:00:00.000Z",
      durationMin: 60,
      format: "offline",
      kind: { id: "k", slug: "seminar", title: "Семинар" },
      state: "published",
      ...event,
    },
    ...over,
  };
}

/** The host's picker as one button that picks the new event. */
const eventField: EventField = {
  stateLabels: {
    draft: "Черновик",
    published: "Опубликовано",
    live: "В эфире",
    ended: "Завершено",
    hidden: "Скрыто",
    cancelled: "Отменено",
    in_archive: "Архивировано",
  },
  formatLabels: { online: "Онлайн", offline: "Очно", hybrid: "Очно и онлайн" },
  picker: ({ id, value, onChange, invalid, describedBy, labelledBy }) => (
    <button
      type="button"
      id={id}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      data-invalid={invalid ? "true" : "false"}
      data-value={value ?? ""}
      onClick={() => onChange(NEW_EVENT)}
    />
  ),
};

function mount(
  events: LearningLessonEventAdmin[],
  over: Partial<Parameters<typeof fakeTransport>[0]> = {},
  state: "draft" | "published" = "draft",
) {
  const transport = fakeTransport({
    lesson: vi.fn(async () => lesson({ state, events })),
    ...over,
  });
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
      eventField={eventField}
    />,
  );
  return transport;
}

const section = () => screen.findByRole("region", { name: "События урока" });
const VERSION = lesson().version;

describe("LessonCompositionScreen — the events of a lesson", () => {
  it("EARS-61: names each event's title, date, format, state, participation and that doctors see it", async () => {
    mount([eventRow(1, "Осмотр коленного сустава")]);
    const item = within(await section()).getByRole("listitem");
    expect(item).toHaveTextContent("1 · Осмотр коленного сустава");
    expect(item).toHaveTextContent(/13.*2026.*10:00 МСК · Семинар · Очно/);
    expect(item).toHaveTextContent("Опубликовано");
    expect(item).toHaveTextContent("Участие по желанию");
    expect(item).toHaveTextContent("Врачи видят событие.");
    // #4880 owns the required setting: no control offers it.
    expect(within(await section()).queryByText(/обязательн/i)).toBeNull();
  });

  it.each([
    ["draft", "событие не опубликовано"],
    ["hidden", "событие скрыто"],
    ["cancelled-before-publication", "событие отменено до публикации"],
    ["removed", "событие удалено"],
    ["experts-only", "событие только для экспертов"],
  ] as const)("EARS-61: an event doctors do not see names the reason — %s", async (hiddenReason, reason) => {
    mount([eventRow(1, "Семинар", { hiddenReason })]);
    expect(within(await section()).getByRole("listitem")).toHaveTextContent(
      `Врачи не видят событие: ${reason}.`,
    );
  });

  it("EARS-61: an event cancelled after its publication says that doctors see it marked as cancelled", async () => {
    mount([eventRow(1, "Семинар", {}, { state: "cancelled" })]);
    const item = within(await section()).getByRole("listitem");
    expect(item).toHaveTextContent("Врачи видят событие с пометкой «Отменено».");
    expect(item).not.toHaveTextContent("Врачи видят событие.");
  });

  it.each(["draft", "published"] as const)(
    "EARS-61: on a %s lesson a picked event is added under the lesson's version and the picker is emptied",
    async (state) => {
      const added = lesson({ state, events: [eventRow(1, "Новое событие")] });
      const transport = mount([], { addLessonEvent: vi.fn(async () => added) }, state);
      const root = within(await section());
      expect(root.getByText("В уроке пока нет событий.")).toBeInTheDocument();
      const add = root.getByRole("button", { name: "Добавить событие" });
      expect(add).toBeDisabled();
      fireEvent.click(root.getByRole("button", { name: "Событие" }));
      fireEvent.click(add);
      expect(await root.findByRole("listitem")).toHaveTextContent("Новое событие");
      expect(transport.addLessonEvent).toHaveBeenCalledWith(AID.lesson, NEW_EVENT, VERSION);
      expect(root.getByRole("button", { name: "Событие" })).toHaveAttribute("data-value", "");
    },
  );

  it("EARS-61: moves and removes an event by the relation, whatever the gaps between positions", async () => {
    const transport = mount([eventRow(1, "Первое"), eventRow(4, "Второе")], {}, "published");
    const root = within(await section());
    expect(root.getByRole("button", { name: "Поднять событие 1" })).toBeDisabled();
    expect(root.getByRole("button", { name: "Опустить событие 2" })).toBeDisabled();
    fireEvent.click(root.getByRole("button", { name: "Поднять событие 2" }));
    await waitFor(() =>
      expect(transport.reorderLessonEvents).toHaveBeenCalledWith(AID.lesson, [RELATION(4), RELATION(1)], VERSION),
    );
  });

  it("EARS-61: removes an event from the lesson", async () => {
    const transport = mount([eventRow(1, "Первое")]);
    fireEvent.click(within(await section()).getByRole("button", { name: "Убрать событие 1 из урока" }));
    await waitFor(() => expect(transport.removeLessonEvent).toHaveBeenCalledWith(RELATION(1), VERSION));
    expect(await screen.findByText("В уроке пока нет событий.")).toBeInTheDocument();
  });

  it.each([
    ["unknown", "Такого события нет — выберите другое."],
    ["removed", "Событие удалено — выберите другое."],
    ["expertsOnly", "Событие только для экспертов: врачам его показать нельзя."],
    ["hidden", "Событие скрыто — сначала верните его."],
    ["cancelled", "Событие отменено — выберите другое."],
    ["alreadyInLesson", "Это событие уже есть в уроке."],
  ] as const)("EARS-57 / EARS-61: a refused event (%s) keeps the list and the choice and says why on the field", async (key, text) => {
    mount([eventRow(1, "Первое")], {
      addLessonEvent: vi.fn(async () => {
        throw refusal("VALIDATION_FAILED", [{ path: "eventId", message: LEARNING_LESSON_EVENT_REFUSALS[key] }], 422);
      }),
    });
    const root = within(await section());
    const picker = root.getByRole("button", { name: "Событие" });
    fireEvent.click(picker);
    fireEvent.click(root.getByRole("button", { name: "Добавить событие" }));
    await waitFor(() => expect(picker).toHaveAccessibleDescription(text));
    expect(picker).toHaveAttribute("data-invalid", "true");
    expect(picker).toHaveAttribute("data-value", NEW_EVENT);
    expect(root.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("write-refusal")).not.toHaveTextContent(/eventId|the event/);
    // Another choice takes the refusal off the field and off the top of the screen.
    fireEvent.click(picker);
    expect(picker).toHaveAttribute("data-invalid", "false");
    expect(screen.queryByTestId("write-refusal")).toBeNull();
  });

  it("EARS-61: a write over another window's change is refused, and the current lesson is shown", async () => {
    const transport = mount([eventRow(1, "Первое")], {
      removeLessonEvent: vi.fn(async () => {
        throw refusal("PRECONDITION_FAILED", [], 412);
      }),
    });
    fireEvent.click(within(await section()).getByRole("button", { name: "Убрать событие 1 из урока" }));
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(/в другом окне/);
    expect(transport.lesson).toHaveBeenCalledTimes(2);
  });
});
