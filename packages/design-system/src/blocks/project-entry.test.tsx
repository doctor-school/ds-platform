import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProjectEntry, projectSoughtLine } from "./project-entry";

// 030 V-16 / V-21 — the project page block «Войти в проект», built from
// `design-source/academy-project.dc.html` (030 EARS-16, EARS-21, #3507).

function renderEntry(soughtExpert: string | null) {
  return render(
    <ProjectEntry
      soughtExpert={soughtExpert}
      applyHref="/apply"
      investorsHref="/investors"
    />,
  );
}

describe("ProjectEntry", () => {
  it("030 EARS-16: the expert card leads to the 033 application page and the investor card to the 034 page", () => {
    renderEntry(null);
    expect(
      screen.getByRole("heading", { level: 2, name: "Войти в проект" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Место в команде открыто" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Зайти как эксперт — подать заявку" }),
    ).toHaveAttribute("href", "/apply");
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Обсудить участие в проекте",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Обсудить проект" }),
    ).toHaveAttribute("href", "/investors");
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("030 EARS-21: a set «Кого ищет проект» reads «Проект ищет <text>.» verbatim in the expert card", () => {
    expect(projectSoughtLine("эксперта по регенеративной медицине")).toBe(
      "Проект ищет эксперта по регенеративной медицине.",
    );
    renderEntry("эксперта по регенеративной медицине");
    expect(
      screen.getByText("Проект ищет эксперта по регенеративной медицине."),
    ).toBeInTheDocument();
  });

  it("030 EARS-21: an empty «Кого ищет проект» shows no such sentence and keeps the heading and the action", () => {
    expect(projectSoughtLine(null)).toBeNull();
    renderEntry(null);
    expect(screen.queryByText(/Проект ищет/)).toBeNull();
    expect(screen.getByText("Место в команде открыто")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Зайти как эксперт — подать заявку" }),
    ).toBeInTheDocument();
  });
});
