// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CoursePath } from "./course-path";
import { TEST_OUT_COPY as T } from "./learning-ui-copy";
import { CONFIG, ID, coursePath, stubFetch, stubMatchMedia } from "./__tests__/fixtures";
import { FAILED, TEST_OUT_FACTS, inMinutes, testOutPath } from "./__tests__/test-out";
import type { LearningCoursePath } from "@ds/schemas";

// 024 EARS-20 — the test-out on the course path, per
// `design-source/doctor-course.dc.html`: the node's link, the offer, the pause
// and «Засчитан досрочно» in the lesson's summary, the band after an attempt.

const LINK = "Перейти сюда — сдать тест по пропущенному";
const show = (path: LearningCoursePath, testedOutLessonId?: string) =>
  render(
    <CoursePath
      courseSlug="kardio"
      config={CONFIG}
      initial={path}
      {...(testedOutLessonId ? { testedOutLessonId } : {})}
    />,
  );
const summary = () => within(screen.getByTestId("node-summary"));

describe("024 EARS-20 — the test-out on the course path", () => {
  beforeEach(() => {
    stubMatchMedia(false);
    stubFetch({});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("024 EARS-20: the link on a reachable lesson's first node selects it; its summary offers the test-out and its steps stay closed", () => {
    show(testOutPath());
    fireEvent.click(screen.getByRole("button", { name: LINK }));
    expect(screen.getByRole("button", { name: /Урок 3, шаг 1\. Тест\. Итоговый тест\. Закрыт/ })).toHaveAttribute("aria-pressed", "true");
    expect(summary().getByText("Досрочная сдача")).toBeInTheDocument();
    expect(
      summary().getByText(
        "Знаете тему урока 3? Сдайте его тест досрочно: 10 вопросов, порог 80 %. Сдадите — урок 3 и пропущенные шаги до него засчитаются. Не сдадите — на пути ничего не изменится.",
      ),
    ).toBeInTheDocument();
    expect(summary().getByRole("link", { name: "Начать досрочную сдачу" })).toHaveAttribute(
      "href",
      `/courses/kardio/test-outs/${ID.l3}`,
    );
    // No way into the closed step itself; the outline keeps the lesson closed.
    expect(summary().queryByRole("link", { name: "Начать" })).toBeNull();
    expect(screen.getByRole("link", { name: "Урок 3. Итог модуля. Закрыт" })).toBeInTheDocument();
  });

  it("024 EARS-20: a lesson that is not reachable, and a guest, see no offer", () => {
    const { unmount } = show(coursePath());
    expect(screen.queryByRole("button", { name: LINK })).toBeNull();
    unmount();
    show(coursePath({ signedIn: false }));
    expect(screen.queryByRole("button", { name: LINK })).toBeNull();
  });

  it("024 EARS-20: while the pause lasts the summary shows the last score, the next attempt and the way on; when it ends the offer returns by itself", () => {
    vi.useFakeTimers();
    show(
      testOutPath({
        state: { status: "test-out-reachable" },
        testOut: { ...TEST_OUT_FACTS, nextAt: inMinutes(60), lastResult: FAILED },
      }),
    );
    expect(screen.queryByRole("button", { name: LINK })).toBeNull();
    expect(screen.getByText("Досрочная сдача — снова через 60 минут")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Досрочная сдача урока 3 не засчитана: 60 % при пороге 80 %. Следующая попытка — через 60 минут; продолжайте с урока 2.",
      ),
    ).toBeInTheDocument();
    // The canvas opens the path on the paused lesson; the pause's end keeps the selection.
    expect(screen.getByRole("button", { name: /Урок 3, шаг 1/ })).toHaveAttribute("aria-pressed", "true");
    expect(summary().getByText("Досрочная сдача не засчитана: 60 % при пороге 80 %.")).toBeInTheDocument();
    expect(summary().getByRole("alert")).toHaveTextContent("Следующая попытка досрочной сдачи — через 60 минут.");
    expect(summary().getByRole("link", { name: "Продолжить — урок 2" })).toHaveAttribute("href", `/courses/kardio/steps/${ID.s2}`);
    expect(summary().queryByRole("link", { name: "Начать досрочную сдачу" })).toBeNull();

    act(() => void vi.advanceTimersByTime(61 * 60_000));
    expect(summary().getByRole("link", { name: "Начать досрочную сдачу" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: LINK })).toBeInTheDocument();
    expect(screen.queryByText(/не засчитана/)).toBeNull();
  });

  it("024 EARS-20: a lesson passed by its test-out reads «Засчитан досрочно»; back from the test it is selected, with the result above the path", () => {
    const passed = testOutPath({
      state: { status: "done" },
      testedOut: { score: 90, threshold: 80, creditedLessons: [{ id: ID.l2, number: 2, title: "ЭКГ" }] },
      steps: coursePath().modules[0]!.lessons[2]!.steps.map((s) => ({ ...s, state: { status: "done" } })),
    });
    const { unmount } = show(passed, ID.l3);
    expect(screen.getByText("Урок 3 засчитан")).toBeInTheDocument();
    expect(
      screen.getByText("Досрочная сдача: 90 % при пороге 80 %. Засчитаны урок 3 и пропущенные шаги урока 2."),
    ).toBeInTheDocument();
    expect(summary().getByText("Засчитан досрочно")).toBeInTheDocument();
    expect(
      summary().getByText("Досрочная сдача: 90 % при пороге 80 %. Вместе с уроком засчитаны пропущенные шаги урока 2."),
    ).toBeInTheDocument();
    unmount();
    // Any later visit: the mark stays on the node, the band does not.
    show(passed);
    expect(screen.queryByText("Урок 3 засчитан")).toBeNull();
    expect(screen.getByText("Засчитан досрочно")).toBeInTheDocument();
  });

  it("024 EARS-20: the texts name the credited lessons in correct Russian and say nothing of none", () => {
    expect(T.creditedLine([])).toBe("");
    expect(T.creditedLine([8])).toBe("Вместе с уроком засчитаны пропущенные шаги урока 8.");
    expect(T.creditedLine([7, 8])).toBe("Вместе с уроком засчитаны пропущенные шаги уроков 7 и 8.");
    expect(T.creditedLine([2, 5, 8])).toBe("Вместе с уроком засчитаны пропущенные шаги уроков 2, 5 и 8.");
    expect(T.creditedLine([2, 5, 6, 7, 8])).toBe("Вместе с уроком засчитаны пропущенные шаги уроков 2 и 5–8.");
  });

  it("024 EARS-20: the pause reads in minutes up to an hour, then in hours and days", () => {
    expect(T.inTime(1)).toBe("через 1\u00a0минуту");
    expect(T.inTime(22)).toBe("через 22\u00a0минуты");
    expect(T.inTime(60)).toBe("через 60\u00a0минут");
    expect(T.inTime(90)).toBe("через 1\u00a0час 30\u00a0минут");
    expect(T.inTime(120)).toBe("через 2\u00a0часа");
    expect(T.inTime(3 * 1440)).toBe("через 3\u00a0дня");
  });
});
