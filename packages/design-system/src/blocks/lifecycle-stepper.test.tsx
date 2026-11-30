import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LifecycleStepper } from "./lifecycle-stepper";

afterEach(cleanup);

const LINEAR = [
  { key: "draft", label: "Черновик", description: "Видно только в админке." },
  {
    key: "published",
    label: "Опубликовано",
    description: "Врачи видят анонс.",
  },
  { key: "live", label: "В эфире", description: "Идёт трансляция." },
  { key: "ended", label: "Завершено", description: "Комната закрыта." },
  { key: "hidden", label: "Скрыто", description: "Нет ни в одном списке." },
];

const PAIR = [
  { key: "hidden", label: "Скрыто", description: "Архивный эфир скрыт." },
  {
    key: "in_archive",
    label: "Архивировано",
    description: "Виден среди прошедших.",
  },
];

function statusOf(label: string): string | null {
  return (
    screen
      .getByText(label)
      .closest("[data-step-status]")
      ?.getAttribute("data-step-status") ?? null
  );
}

/**
 * `<LifecycleStepper>` (007 EARS-15, #1749) — the one generic lifecycle graph:
 * an ordered list of states with the current one emphasised, the ones before it
 * marked done and the ones after it muted. The admin event page projects the
 * event machines onto it; nothing in the block knows about events.
 */
describe("<LifecycleStepper>", () => {
  it("007 EARS-15: marks the steps before the current one past, the current one current and the rest future", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={LINEAR}
        currentKey="live"
      />,
    );
    expect(statusOf("Черновик")).toBe("past");
    expect(statusOf("Опубликовано")).toBe("past");
    expect(statusOf("В эфире")).toBe("current");
    expect(statusOf("Завершено")).toBe("future");
    expect(statusOf("Скрыто")).toBe("future");
  });

  it("007 EARS-15: names the current step for assistive technology and keeps the order as a list", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={LINEAR}
        currentKey="published"
      />,
    );
    const list = screen.getByRole("list", { name: "Жизненный цикл" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Черновик"),
      expect.stringContaining("Опубликовано"),
      expect.stringContaining("В эфире"),
      expect.stringContaining("Завершено"),
      expect.stringContaining("Скрыто"),
    ]);
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(items[0]).not.toHaveAttribute("aria-current");
  });

  it("007 EARS-15: a two-way pair has no past — the other state is never marked done", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={PAIR}
        currentKey="in_archive"
        variant="pair"
      />,
    );
    expect(statusOf("Архивировано")).toBe("current");
    expect(statusOf("Скрыто")).toBe("future");
    expect(
      screen.getByRole("list", { name: "Жизненный цикл" }),
    ).toHaveAttribute("data-variant", "pair");
  });

  it("007 EARS-15: every step carries its own meaning under its name, not only the current one", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={LINEAR}
        currentKey="published"
      />,
    );
    const items = within(
      screen.getByRole("list", { name: "Жизненный цикл" }),
    ).getAllByRole("listitem");
    for (const [index, step] of LINEAR.entries()) {
      const item = items[index]!;
      expect(
        within(item).getByTestId("lifecycle-step-label"),
      ).toHaveTextContent(step.label);
      expect(
        within(item).getByTestId("lifecycle-step-description"),
      ).toHaveTextContent(step.description);
    }
  });

  it("007 EARS-15: a step without a description renders only its name", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={[{ key: "a", label: "Один" }]}
        currentKey="a"
      />,
    );
    expect(screen.getByText("Один")).toBeInTheDocument();
    expect(screen.queryByTestId("lifecycle-step-description")).toBeNull();
  });

  it("007 EARS-15: only the past steps carry the done mark", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={LINEAR}
        currentKey="live"
      />,
    );
    const items = within(
      screen.getByRole("list", { name: "Жизненный цикл" }),
    ).getAllByRole("listitem");
    expect(items.map((item) => within(item).queryByText("✓") !== null)).toEqual(
      [true, true, false, false, false],
    );
  });

  it("007 EARS-15: an unknown current key marks nothing current and nothing past", () => {
    render(
      <LifecycleStepper label="Жизненный цикл" steps={LINEAR} currentKey="x" />,
    );
    for (const step of LINEAR) expect(statusOf(step.label)).toBe("future");
  });
});
