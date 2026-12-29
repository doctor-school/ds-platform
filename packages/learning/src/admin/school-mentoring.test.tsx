// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LearningMentoringRequestList } from "@ds/schemas";

import { SchoolEditorScreen } from "./school-editor";
import { RulesEditorScreen } from "./rules-editor";
import { AID, fakeTransport, rules } from "./__tests__/fixtures";

// 023 EARS-16, EARS-26 (#4022) — the mentoring part of the school editor: the
// school's setting over the 024 rules transport and the paged list of requests.

const SETTING = "Кто может просить наставника";
const schoolRules = (over: Parameters<typeof rules>[0] = {}) =>
  rules({
    scopeKind: "school",
    scopeId: AID.school,
    layerVersion: 2,
    values: { order: "free" },
    effective: [
      {
        key: "school.mentoringEligibility",
        value: "course-done",
        level: "platform",
        preset: null,
      },
    ],
    ...over,
  });
const page = (n: number, total: number): LearningMentoringRequestList => ({
  data: [
    {
      id: `60000000-0000-4000-8000-00000000000${n}`,
      name: `Врач ${n}`,
      email: `doctor-${n}@ds.test`,
      requestedAt: "2026-12-29T09:05:00.000Z",
    },
  ],
  total,
  page: n,
  pageSize: 20,
});

function mount(
  transport: ReturnType<typeof fakeTransport>,
  staffRoles: string[] | undefined = ["platform_admin", "learning_rules_editor"],
) {
  render(
    <SchoolEditorScreen
      schoolId={AID.school}
      transport={transport}
      courseHref={(id) => id}
      staffRoles={staffRoles}
    />,
  );
  return transport;
}
/** The grid of the list; a phone's cards repeat it. */
const table = () => within(screen.getByRole("table"));

describe("the mentoring part of the school editor", () => {
  it("023 EARS-16: staff set who may ask; the school's other values stay in the layer", async () => {
    const t = mount(fakeTransport({ rules: async () => schoolRules() }));
    const row = within(
      await screen.findByTestId("setting-school.mentoringEligibility"),
    );
    expect(row.getByText("врач, прошедший курс школы")).toBeInTheDocument();
    expect(row.getByText(/Унаследовано от/)).toBeInTheDocument();
    fireEvent.click(row.getByRole("button", { name: `Изменить: ${SETTING}` }));
    fireEvent.change(row.getByLabelText(SETTING), {
      target: { value: "any-doctor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить правила" }));
    await waitFor(() =>
      expect(t.setRules).toHaveBeenCalledWith(
        "school",
        AID.school,
        { values: { order: "free", "school.mentoringEligibility": "any-doctor" } },
        2,
      ),
    );
    // One setting of the rules, not the editor of all of them.
    expect(screen.queryByTestId("setting-order")).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("023 EARS-16: on a school with a published course the dialog asks nothing about what doctors have done", async () => {
    const t = mount(
      fakeTransport({
        rules: async () => schoolRules({ authority: "rules-editor" }),
        previewRules: async () => ({
          affectedDoctors: 0,
          toDone: 0,
          toNotDone: 0,
        }),
      }),
    );
    const row = within(
      await screen.findByTestId("setting-school.mentoringEligibility"),
    );
    fireEvent.click(row.getByRole("button", { name: `Изменить: ${SETTING}` }));
    fireEvent.change(row.getByLabelText(SETTING), {
      target: { value: "any-doctor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить правила" }));
    const dialog = within(await screen.findByTestId("rule-change-dialog"));
    expect(dialog.queryByRole("radio")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Применить изменение" }));
    await waitFor(() =>
      expect(t.setRules).toHaveBeenCalledWith(
        "school",
        AID.school,
        {
          values: { order: "free", "school.mentoringEligibility": "any-doctor" },
          earnedProgress: "keep",
        },
        2,
      ),
    );
  });

  it("024 EARS-31: the dialog of a module's reward asks nothing either; beside a setting that decides completion it asks", async () => {
    render(
      <RulesEditorScreen
        scopeKind="course"
        scopeId={AID.course}
        transport={fakeTransport({
          rules: async () =>
            schoolRules({
              scopeKind: "course",
              authority: "rules-editor",
              values: { "module.reward": "points", "test.threshold": 50 },
            }),
          previewRules: async () => ({
            affectedDoctors: 0,
            toDone: 0,
            toNotDone: 0,
          }),
        })}
        staffRoles={["platform_admin", "learning_rules_editor"]}
      />,
    );
    const set = async (key: string, label: string, value: string) => {
      const row = within(await screen.findByTestId(`setting-${key}`));
      fireEvent.click(row.getByRole("button", { name: `Изменить: ${label}` }));
      fireEvent.change(row.getByLabelText(label), { target: { value } });
    };
    const dialog = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Сохранить правила" }));
      return within(await screen.findByTestId("rule-change-dialog"));
    };
    await set("module.reward", "Награда за модуль", "both");
    const alone = await dialog();
    expect(alone.queryByRole("radio")).toBeNull();
    fireEvent.click(alone.getByRole("button", { name: "Отмена" }));
    await waitFor(() =>
      expect(screen.queryByTestId("rule-change-dialog")).toBeNull(),
    );
    await set("test.threshold", "Порог теста", "60");
    expect((await dialog()).getAllByRole("radio")).toHaveLength(2);
  });

  it("023 EARS-28: a school with a published course takes the rules editor; without the role the setting is read-only", async () => {
    mount(
      fakeTransport({
        rules: async () => schoolRules({ authority: "rules-editor" }),
      }),
      ["platform_admin"],
    );
    const row = within(
      await screen.findByTestId("setting-school.mentoringEligibility"),
    );
    expect(row.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("rules-read-only")).toBeInTheDocument();
  });

  it("023 EARS-16: the rules editor shows the setting at the school and the platform, never inside a school", async () => {
    for (const [kind, shown] of [
      ["school", true],
      ["platform", true],
      ["course", false],
    ] as const) {
      const { unmount } = render(
        <RulesEditorScreen
          scopeKind={kind}
          scopeId={AID.school}
          transport={fakeTransport({
            rules: async () => schoolRules({ scopeKind: kind }),
          })}
          staffRoles={["platform_admin", "learning_rules_editor"]}
        />,
      );
      await screen.findByTestId("setting-order");
      expect(
        screen.queryByTestId("setting-school.mentoringEligibility") !== null,
      ).toBe(shown);
      unmount();
    }
  });

  it("023 EARS-26: the requests show the name, the email and the Moscow time, a page at a time from the server", async () => {
    const mentoringRequests = vi.fn(async (_id: string, n: number) => page(n, 26));
    mount(fakeTransport({ mentoringRequests }));
    expect(
      await screen.findByRole("heading", { name: "Заявки к наставнику: 26" }),
    ).toBeInTheDocument();
    expect(table().getByText("Врач 1")).toBeInTheDocument();
    expect(table().getByText("doctor-1@ds.test")).toBeInTheDocument();
    expect(table().getByText("29 декабря 2026, 12:05 МСК")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Вперёд" })[0]!);
    expect(await table().findByText("Врач 2")).toBeInTheDocument();
    expect(mentoringRequests.mock.calls).toEqual([
      [AID.school, 1],
      [AID.school, 2],
    ]);
  });

  it("023 EARS-26: a school nobody has asked yet says so", async () => {
    mount(fakeTransport());
    await screen.findByRole("table");
    expect(await table().findByText("Заявок пока нет")).toBeInTheDocument();
  });

  it("023 EARS-26: a failed read of the requests leaves the editor working and can be repeated", async () => {
    const mentoringRequests = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(page(1, 1));
    mount(fakeTransport({ mentoringRequests }));
    await screen.findByRole("table");
    await table().findByText(/Не удалось загрузить заявки/);
    expect(screen.getByLabelText("Название школы")).toBeInTheDocument();
    fireEvent.click(table().getByRole("button", { name: "Повторить" }));
    expect(await table().findByText("Врач 1")).toBeInTheDocument();
  });
});
