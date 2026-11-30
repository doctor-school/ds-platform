import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LifecycleStepper } from "./lifecycle-stepper";

afterEach(cleanup);

const LINEAR = [
  { key: "draft", label: "Черновик" },
  { key: "published", label: "Опубликовано" },
  { key: "live", label: "В эфире" },
  { key: "ended", label: "Завершено" },
  { key: "hidden", label: "Скрыто" },
];

const PAIR = [
  { key: "hidden", label: "Скрыто" },
  { key: "in_archive", label: "Архивировано" },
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

  it("007 EARS-15: renders the hint for the current state under the graph", () => {
    render(
      <LifecycleStepper
        label="Жизненный цикл"
        steps={LINEAR}
        currentKey="draft"
        hint="Мероприятие видно только в админке."
      />,
    );
    expect(
      screen.getByText("Мероприятие видно только в админке."),
    ).toBeInTheDocument();
  });

  it("007 EARS-15: an unknown current key marks nothing current and nothing past", () => {
    render(
      <LifecycleStepper label="Жизненный цикл" steps={LINEAR} currentKey="x" />,
    );
    for (const step of LINEAR) expect(statusOf(step.label)).toBe("future");
  });
});
