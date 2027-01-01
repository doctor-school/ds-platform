// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  LEARNING_LESSON_EVENT_REFUSALS,
  STREAM_PROVIDERS,
  type LearningLessonAdmin,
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
      venueTimeZone: null,
      kind: { id: "k", slug: "seminar", title: "Семинар" },
      state: "published",
      ...event,
    },
    ...over,
  };
}

const BOTH_ROLES = ["platform_admin", "learning_rules_editor"];
interface Staff {
  authority: LearningLessonAdmin["requirementsAuthority"];
  roles: string[];
  inForce: boolean;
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
  { authority = "course-editor", roles = BOTH_ROLES, inForce = state === "published" }: Partial<Staff> = {},
) {
  const transport = fakeTransport({
    lesson: vi.fn(async () =>
      lesson({ state, events, requirementsAuthority: authority, requirementsInForce: inForce }),
    ),
    ...over,
  });
  render(
    <LessonCompositionScreen
      lessonId={AID.lesson}
      transport={transport}
      providerLabels={PROVIDERS}
      eventField={eventField}
      staffRoles={roles}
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
      expect(transport.addLessonEvent).toHaveBeenCalledWith(
        AID.lesson,
        { eventId: NEW_EVENT, participation: "optional", substituteForId: null, earnedProgress: "keep" },
        VERSION,
      );
      expect(root.getByRole("button", { name: "Событие" })).toHaveAttribute("data-value", "");
    },
  );

  it("EARS-61: moves and removes an event by the relation, whatever the gaps between positions", async () => {
    const transport = mount([eventRow(1, "Первое"), eventRow(4, "Второе")], {}, "published");
    const root = within(await section());
    expect(root.getByRole("button", { name: "Выше — Поднять событие 1" })).toBeDisabled();
    expect(root.getByRole("button", { name: "Ниже — Опустить событие 2" })).toBeDisabled();
    fireEvent.click(root.getByRole("button", { name: "Выше — Поднять событие 2" }));
    await waitFor(() =>
      expect(transport.reorderLessonEvents).toHaveBeenCalledWith(AID.lesson, [RELATION(4), RELATION(1)], VERSION),
    );
  });

  it("EARS-61: removes an event from the lesson", async () => {
    const transport = mount([eventRow(1, "Первое")]);
    fireEvent.click(within(await section()).getByRole("button", { name: "Убрать событие 1 из урока" }));
    await waitFor(() => expect(transport.removeLessonEvent).toHaveBeenCalledWith(RELATION(1), "keep", VERSION));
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

const RULES = { authority: "rules-editor" } as const;
const REQUIRED = (n: number, over: Partial<LearningLessonEventAdmin> = {}) =>
  eventRow(n, `Семинар ${n}`, { participation: "required", ...over });
const PASSED = { needsAction: { reason: "passed", substituteAllowed: true } } as const;
const participation = (no: number) => screen.findByRole("combobox", { name: `Участие в событии ${no}` });
const choose = (control: HTMLElement, value: string) => fireEvent.change(control, { target: { value } });
const refused = (path: string, message: string) =>
  vi.fn(async () => {
    throw refusal("VALIDATION_FAILED", [{ path, message }], 422);
  });

describe("024 EARS-65 — what the events of a lesson require", () => {
  it.each([
    ["optional", "required", { participation: "required", substituteForId: null }],
    ["required", "optional", { participation: "optional", substituteForId: null }],
  ] as const)("024 EARS-65: on a course never published %s becomes %s with no dialog", async (from, to, body) => {
    const transport = mount([eventRow(1, "Семинар", { participation: from })]);
    const control = await participation(1);
    expect(control).toHaveValue(from);
    expect(screen.queryByRole("button", { name: "Изменить участие в событии 1" })).toBeNull();
    choose(control, to);
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    await waitFor(() =>
      expect(transport.setLessonEvent).toHaveBeenCalledWith(RELATION(1), { ...body, earnedProgress: "keep" }, VERSION),
    );
    expect(transport.previewLessonEvent).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("024 EARS-65: on a published course the change asks through the dialog, with the server's count and the choice", async () => {
    const transport = mount(
      [eventRow(1, "Семинар")],
      { previewLessonEvent: vi.fn(async () => ({ affectedDoctors: 3, toDone: 0, toNotDone: 3 })) },
      "published",
      RULES,
    );
    choose(await participation(1), "required");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(transport.previewLessonEvent).toHaveBeenCalledWith(AID.lesson, {
      change: "set",
      lessonEventId: RELATION(1),
      participation: "required",
      substituteForId: null,
    });
    expect(transport.setLessonEvent).not.toHaveBeenCalled();
    expect(dialog.getByText("Изменится статус у 3 врачей.")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("radio", { name: "Потребовать заново" }));
    fireEvent.click(dialog.getByRole("button", { name: "Применить изменение" }));
    await waitFor(() =>
      expect(transport.setLessonEvent).toHaveBeenCalledWith(
        RELATION(1),
        { participation: "required", substituteForId: null, earnedProgress: "require-again" },
        VERSION,
      ),
    );
  });

  it("024 EARS-65: a cancelled dialog changes nothing and keeps the choice on the control", async () => {
    const transport = mount([eventRow(1, "Семинар")], {}, "published", RULES);
    choose(await participation(1), "required");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(transport.setLessonEvent).not.toHaveBeenCalled();
    expect(await participation(1)).toHaveValue("required");
  });

  const HIDDEN = { ...RULES, inForce: true };
  const HELD = "Урок снят с публикации. Опубликуйте его, чтобы изменить обязательные события.";

  it("024 EARS-65: on a lesson hidden after its publish the reason stands once and what it requires is disabled; optional events and the mark by hand are not", async () => {
    const events = [REQUIRED(1, PASSED), eventRow(2, "Другой")];
    const written = () =>
      vi.fn(async () => lesson({ events, requirementsAuthority: "rules-editor", requirementsInForce: true }));
    const transport = mount(
      events,
      { reorderLessonEvents: written(), removeLessonEvent: written(), addLessonEvent: written() },
      "draft",
      HIDDEN,
    );
    expect(await screen.findByTestId("lesson-events-held")).toHaveTextContent(HELD);
    expect(screen.getAllByText(HELD)).toHaveLength(1);
    for (const control of [
      await participation(1),
      await participation(2),
      screen.getByRole("combobox", { name: "Участие в новом событии" }),
      screen.getByRole("button", { name: "Убрать событие 1 из урока" }),
      screen.getByRole("button", { name: "Назначить другое событие" }),
    ])
      expect(control).toBeDisabled();
    expect(screen.getByLabelText("Отметить участие врача: почта его аккаунта")).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Ниже — Опустить событие 1" }));
    await waitFor(() =>
      expect(transport.reorderLessonEvents).toHaveBeenCalledWith(AID.lesson, [RELATION(2), RELATION(1)], VERSION),
    );
    const remove = screen.getByRole("button", { name: "Убрать событие 2 из урока" });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    await waitFor(() => expect(transport.removeLessonEvent).toHaveBeenCalledWith(RELATION(2), "keep", VERSION));
    const add = screen.getByRole("button", { name: "Добавить событие" });
    fireEvent.click(screen.getByRole("button", { name: "Событие" }));
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    await waitFor(() =>
      expect(transport.addLessonEvent).toHaveBeenCalledWith(
        AID.lesson,
        { eventId: NEW_EVENT, participation: "optional", substituteForId: null, earnedProgress: "keep" },
        VERSION,
      ),
    );
    expect(transport.previewLessonEvent).not.toHaveBeenCalled();
  });

  it("024 EARS-65: a choice made before the lesson was hidden is not left standing", async () => {
    mount([eventRow(1, "Семинар")], {
      unpublishLesson: vi.fn(async () =>
        lesson({ events: [eventRow(1, "Семинар")], requirementsAuthority: "rules-editor", requirementsInForce: true }),
      ),
    }, "published", RULES);
    choose(await participation(1), "required");
    choose(screen.getByRole("combobox", { name: "Участие в новом событии" }), "required");
    fireEvent.click(screen.getByRole("button", { name: "Снять с публикации" }));
    await screen.findByTestId("lesson-events-held");
    expect(await participation(1)).toHaveValue("optional");
    expect(screen.queryByRole("button", { name: "Изменить участие в событии 1" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Участие в новом событии" })).toHaveValue("optional");
  });

  it("024 EARS-65: staff without the rules editor's role read one reason on a hidden lesson, their own", async () => {
    mount([REQUIRED(1)], {}, "draft", { ...HIDDEN, roles: ["platform_admin"] });
    expect(await screen.findByTestId("lesson-events-read-only")).toHaveTextContent(/только редактор правил обучения/);
    expect(screen.queryByTestId("lesson-events-held")).toBeNull();
  });

  it("024 EARS-65: a lesson hidden in another window refuses the change on its control, with no dialog", async () => {
    mount(
      [eventRow(1, "Семинар")],
      { previewLessonEvent: refused("participation", LEARNING_LESSON_EVENT_REFUSALS.lessonUnpublished) },
      "published",
      RULES,
    );
    const control = await participation(1);
    choose(control, "required");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    await waitFor(() => expect(control).toHaveAccessibleDescription(HELD));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("024 EARS-65: on a lesson never published the dialog has no choice and says why", async () => {
    const transport = mount([REQUIRED(1)], {}, "draft", RULES);
    fireEvent.click(await screen.findByRole("button", { name: "Убрать событие 1 из урока" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/начнут действовать после его публикации/)).toBeInTheDocument();
    expect(dialog.queryByRole("radio")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Применить изменение" }));
    await waitFor(() => expect(transport.removeLessonEvent).toHaveBeenCalledWith(RELATION(1), "keep", VERSION));
  });

  it("024 EARS-65: an event is added as required through the dialog, an optional one at once", async () => {
    const transport = mount([], {}, "published", RULES);
    fireEvent.click(await screen.findByRole("button", { name: "Событие" }));
    choose(screen.getByRole("combobox", { name: "Участие в новом событии" }), "required");
    fireEvent.click(screen.getByRole("button", { name: "Добавить событие" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Применить изменение" }),
    );
    await waitFor(() =>
      expect(transport.addLessonEvent).toHaveBeenCalledWith(
        AID.lesson,
        { eventId: NEW_EVENT, participation: "required", substituteForId: null, earnedProgress: "keep" },
        VERSION,
      ),
    );
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Участие в новом событии" })).toHaveValue("optional"));
    fireEvent.click(screen.getByRole("button", { name: "Событие" }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить событие" }));
    await waitFor(() => expect(transport.addLessonEvent).toHaveBeenCalledTimes(2));
    expect(transport.previewLessonEvent).toHaveBeenCalledTimes(1);
  });

  it("024 EARS-63, EARS-65: a substitute is attached to an event that needs one, named with its date", async () => {
    const transport = mount([REQUIRED(1, PASSED), eventRow(2, "Другой семинар")]);
    const control = await participation(2);
    expect(within(control).getByRole("option", { name: /^Вместо события «Семинар 1», 13 сентября 2026, 10:00 МСК$/ })).toBeInTheDocument();
    // An event never stands in for itself, and one still ahead takes no substitute.
    expect(within(await participation(1)).queryByRole("option", { name: /^Вместо/ })).toBeNull();
    choose(control, RELATION(1));
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 2" }));
    await waitFor(() =>
      expect(transport.setLessonEvent).toHaveBeenCalledWith(
        RELATION(2),
        { participation: "required", substituteForId: RELATION(1), earnedProgress: "keep" },
        VERSION,
      ),
    );
  });

  it("024 EARS-65: «Назначить другое событие» prepares the new event as the substitute", async () => {
    const transport = mount([REQUIRED(1, PASSED)]);
    fireEvent.click(await screen.findByRole("button", { name: "Назначить другое событие" }));
    expect(screen.getByRole("combobox", { name: "Участие в новом событии" })).toHaveValue(RELATION(1));
    const picker = screen.getByRole("button", { name: "Событие" });
    expect(picker).toHaveFocus();
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("button", { name: "Добавить событие" }));
    await waitFor(() =>
      expect(transport.addLessonEvent).toHaveBeenCalledWith(
        AID.lesson,
        { eventId: NEW_EVENT, participation: "required", substituteForId: RELATION(1), earnedProgress: "keep" },
        VERSION,
      ),
    );
  });

  it("024 EARS-65: an attached substitute names the event it stands in for and is detached", async () => {
    const transport = mount([REQUIRED(1), REQUIRED(2, { substituteForId: RELATION(1) })]);
    const rows = within(await section()).getAllByRole("listitem");
    expect(rows[1]).toHaveTextContent("Назначено вместо события «Семинар 1», 13 сентября 2026, 10:00 МСК");
    const control = await participation(2);
    expect(control).toHaveValue(RELATION(1));
    choose(control, "optional");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 2" }));
    await waitFor(() =>
      expect(transport.setLessonEvent).toHaveBeenCalledWith(
        RELATION(2),
        { participation: "optional", substituteForId: null, earnedProgress: "keep" },
        VERSION,
      ),
    );
  });

  it.each([
    ["draft", false, "Событие не опубликовано."],
    ["cancelled", true, "Событие отменено"],
    ["hidden", true, "Событие скрыто."],
    ["removed", true, "Событие удалено."],
    ["experts-only", true, "Событие только для экспертов."],
    ["passed", true, "Событие прошло."],
    ["still-on-air", false, "всё ещё в эфире"],
  ] as const)(
    "024 EARS-65: needs action (%s) says why and offers exactly the ways out the server allows",
    async (reason, substituteAllowed, text) => {
      mount([REQUIRED(1, { needsAction: { reason, substituteAllowed } })]);
      const block = within(await screen.findByTestId("lesson-event-needs-action"));
      expect(block.getByRole("note")).toHaveTextContent(text);
      expect(block.queryByRole("button", { name: "Назначить другое событие" }) !== null).toBe(substituteAllowed);
      expect(block.getByRole("button", { name: "Отметить участие" })).toBeInTheDocument();
    },
  );

  it("024 EARS-65: a required event doctors can attend needs no action and offers no mark by hand", async () => {
    mount([REQUIRED(1)]);
    await participation(1);
    expect(screen.queryByTestId("lesson-event-needs-action")).toBeNull();
    expect(screen.queryByRole("button", { name: "Отметить участие" })).toBeNull();
  });

  it("024 EARS-65: without the rules editor's role what a published course requires is read-only, with the reason", async () => {
    const transport = mount([REQUIRED(1, PASSED), eventRow(2, "Другой")], {}, "published", {
      ...RULES,
      roles: ["platform_admin"],
    });
    expect(await screen.findByTestId("lesson-events-read-only")).toHaveTextContent(/только редактор правил обучения/);
    expect(within(await section()).queryByRole("combobox")).toBeNull();
    for (const name of ["Назначить другое событие", "Отметить участие"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByTestId("lesson-event-needs-action")).toHaveTextContent("Событие прошло.");
    expect(screen.getByRole("button", { name: "Убрать событие 1 из урока" })).toBeDisabled();
    // An optional event is still theirs.
    fireEvent.click(screen.getByRole("button", { name: "Убрать событие 2 из урока" }));
    await waitFor(() => expect(transport.removeLessonEvent).toHaveBeenCalledWith(RELATION(2), "keep", VERSION));
    expect(transport.previewLessonEvent).not.toHaveBeenCalled();
  });

  it("024 EARS-65: a role taken away meanwhile is refused in staff words", async () => {
    mount([eventRow(1, "Семинар")], {
      previewLessonEvent: vi.fn(async () => {
        throw refusal("LEARNING_RULES_EDITOR_REQUIRED", [], 403);
      }),
    }, "published", RULES);
    choose(await participation(1), "required");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent(/только редактор правил обучения/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("024 EARS-65: a count that failed says so and opens no dialog", async () => {
    mount([eventRow(1, "Семинар")], {
      previewLessonEvent: vi.fn(async () => {
        throw refusal("INTERNAL", [], 500);
      }),
    }, "published", RULES);
    choose(await participation(1), "required");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    expect(await screen.findByTestId("write-refusal")).toHaveTextContent("Не удалось посчитать");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  const R = LEARNING_LESSON_EVENT_REFUSALS;
  it.each([
    ["substituteForId", R.substituteTargetUnknown, "в уроке уже нет"],
    ["substituteForId", R.substituteOfItself, "не может заменять само себя"],
    ["substituteForId", R.substituteTargetOptional, "замена ему не нужна"],
    ["substituteForId", R.substituteTargetIsSubstitute, "само назначено вместо другого"],
    ["substituteForId", R.substituteHasSubstitutes, "сначала открепите их"],
    ["substituteForId", R.requiredStillAttendable, "В обязательном событии ещё можно участвовать"],
    ["substituteForId", R.substituteStillAttendable, "В назначенной замене ещё можно участвовать"],
    ["participation", R.substitutesAttached, "сначала открепите их"],
    ["participation", R.lessonUnpublished, "Урок снят с публикации"],
    ["participation", "something new", "обновите страницу"],
  ])("024 EARS-65: a refusal on %s (%s) stands on the row's control until it is changed", async (path, message, text) => {
    mount([REQUIRED(1)], { setLessonEvent: refused(path, message) });
    const control = await participation(1);
    choose(control, "optional");
    fireEvent.click(screen.getByRole("button", { name: "Изменить участие в событии 1" }));
    await waitFor(() => expect(control).toHaveAccessibleDescription(expect.stringContaining(text)));
    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByTestId("write-refusal")).not.toHaveTextContent(/[a-z]{4}/);
    choose(control, "required");
    expect(control).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByTestId("write-refusal")).toBeNull();
  });

  it("024 EARS-65: removing an event that has substitutes is refused on its row", async () => {
    mount([REQUIRED(1), REQUIRED(2, { substituteForId: RELATION(1) })], {
      removeLessonEvent: refused("participation", R.substitutesAttached),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Убрать событие 1 из урока" }));
    const control = await participation(1);
    await waitFor(() => expect(control).toHaveAccessibleDescription(/сначала открепите их/));
    expect(await participation(2)).toHaveAttribute("aria-invalid", "false");
  });

  it("024 EARS-65: a substitute refused while it is added stands on the participation, not on the picker", async () => {
    mount([REQUIRED(1, PASSED)], { addLessonEvent: refused("substituteForId", R.requiredStillAttendable) });
    fireEvent.click(await screen.findByRole("button", { name: "Назначить другое событие" }));
    fireEvent.click(screen.getByRole("button", { name: "Событие" }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить событие" }));
    const control = screen.getByRole("combobox", { name: "Участие в новом событии" });
    await waitFor(() => expect(control).toHaveAccessibleDescription(/ещё можно участвовать/));
    expect(screen.getByRole("button", { name: "Событие" })).toHaveAttribute("data-invalid", "false");
  });
});

describe("024 EARS-65 — the mark by hand", () => {
  const EMAIL = "doctor@example.test";
  const field = () => screen.findByLabelText("Отметить участие врача: почта его аккаунта");
  const ask = async () => {
    fireEvent.change(await field(), { target: { value: ` ${EMAIL} ` } });
    fireEvent.click(screen.getByRole("button", { name: "Отметить участие" }));
    return within(await screen.findByRole("alertdialog"));
  };

  it("024 EARS-65: one confirmation names the doctor and the event; then the result is said", async () => {
    const transport = mount([REQUIRED(1, PASSED)]);
    expect(await field()).toHaveValue("");
    expect(screen.getByRole("button", { name: "Отметить участие" })).toBeDisabled();
    const dialog = await ask();
    expect(dialog.getByText(new RegExp(`${EMAIL}.*«Семинар 1»`))).toBeInTheDocument();
    expect(transport.markLessonEvent).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Отметить" }));
    expect(await screen.findByText(`Участие врача ${EMAIL} в событии «Семинар 1» отмечено.`)).toBeInTheDocument();
    expect(transport.markLessonEvent).toHaveBeenCalledWith(RELATION(1), EMAIL);
    expect(await field()).toHaveValue("");
  });

  it("024 EARS-65: an address that is none is refused on the field before the confirmation", async () => {
    const transport = mount([REQUIRED(1, PASSED)]);
    fireEvent.change(await field(), { target: { value: "doctor@" } });
    fireEvent.click(screen.getByRole("button", { name: "Отметить участие" }));
    expect(await field()).toHaveAccessibleDescription("Проверьте адрес почты.");
    expect(await field()).toBeInvalid();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(transport.markLessonEvent).not.toHaveBeenCalled();
    fireEvent.change(await field(), { target: { value: EMAIL } });
    expect(await field()).toBeValid();
    await ask();
  });

  it("024 EARS-65: a repeat says the mark already stands", async () => {
    mount([REQUIRED(1, PASSED)], {
      markLessonEvent: vi.fn(async (lessonEventId: string) => ({ lessonEventId, recorded: false })),
    });
    fireEvent.click((await ask()).getByRole("button", { name: "Отметить" }));
    expect(await screen.findByText(/уже было отмечено вручную\. Ничего не изменилось\./)).toBeInTheDocument();
    // One live region, so a screen reader says it once.
    expect(screen.getByRole("status")).toHaveTextContent(/Ничего не изменилось\./);
  });

  it("024 EARS-65: a declined confirmation marks nobody and keeps the address", async () => {
    const transport = mount([REQUIRED(1, PASSED)]);
    fireEvent.click((await ask()).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(transport.markLessonEvent).not.toHaveBeenCalled();
    expect((await field() as HTMLInputElement).value.trim()).toBe(EMAIL);
  });

  it.each([
    ["email", LEARNING_LESSON_EVENT_REFUSALS.accountUnknown, "Аккаунта с такой почтой нет — проверьте адрес."],
    ["email", "Too small", "Проверьте адрес почты."],
    ["lessonEventId", LEARNING_LESSON_EVENT_REFUSALS.markOfNotRequired, "Участие отмечают вручную только у обязательного события."],
  ])("024 EARS-65: a refused mark (%s: %s) says why on the address and keeps it", async (path, message, text) => {
    mount([REQUIRED(1, PASSED)], { markLessonEvent: refused(path, message) });
    fireEvent.click((await ask()).getByRole("button", { name: "Отметить" }));
    const input = await field();
    await waitFor(() => expect(input).toHaveAccessibleDescription(text));
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect((input as HTMLInputElement).value.trim()).toBe(EMAIL);
    fireEvent.change(input, { target: { value: "other@example.test" } });
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("024 EARS-65: a rules editor's right alone: on a draft course a platform admin without it has no mark", async () => {
    mount([REQUIRED(1, PASSED)], {}, "draft", { roles: ["platform_admin"] });
    await participation(1);
    expect(screen.queryByRole("button", { name: "Отметить участие" })).toBeNull();
  });
});
