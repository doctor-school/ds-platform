import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  ProjectHero,
  type ProjectHeroData,
  projectCountsLine,
  projectStageBadge,
} from "./project-hero";

// 030 V-14 — the project page hero, built from
// `design-source/academy-project.dc.html` (030 EARS-14, #3507).

function project(overrides: Partial<ProjectHeroData> = {}): ProjectHeroData {
  return {
    title: "Ортобиология",
    description:
      "Регенеративная медицина в ортопедии: PRP, клеточные технологии и доказательная практика.",
    stage: "running",
    stageNote: null,
    curatorName: "Страхов М. А.",
    resultCount: 4,
    expertCount: 5,
    sinceYear: 2024,
    ...overrides,
  };
}

describe("ProjectHero", () => {
  it("030 EARS-14: the breadcrumb «Проекты / <название>» leads back to the catalog", () => {
    render(<ProjectHero project={project()} catalogHref="/projects" />);
    const nav = screen.getByRole("navigation", { name: "Навигация" });
    expect(screen.getByRole("link", { name: "Проекты" })).toHaveAttribute(
      "href",
      "/projects",
    );
    expect(nav).toHaveTextContent("Проекты/Ортобиология");
    expect(nav.querySelector('[aria-current="page"]')).toHaveTextContent(
      "Ортобиология",
    );
  });

  it("030 EARS-14: the hero shows the kicker, the title, the description and the curator as plain text", () => {
    render(<ProjectHero project={project()} catalogHref="/projects" />);
    expect(screen.getByText("Проект")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Ортобиология",
    );
    expect(
      screen.getByText(/Регенеративная медицина в ортопедии/),
    ).toBeInTheDocument();
    const curator = screen.getByText("Страхов М. А.");
    expect(curator.closest("a")).toBeNull();
    expect(curator.parentElement).toHaveTextContent(
      "Куратор проекта — Страхов М. А.",
    );
  });

  it("030 EARS-14: a project without a curator name shows no curator line", () => {
    render(
      <ProjectHero
        project={project({ curatorName: null })}
        catalogHref="/projects"
      />,
    );
    expect(screen.queryByText(/Куратор проекта/)).toBeNull();
  });

  it("030 EARS-14: the stage badge reads «проект идёт», «Скоро» with its note, or «Завершён»", () => {
    expect(projectStageBadge("running")).toBe("проект идёт");
    expect(projectStageBadge("soon")).toBe("Скоро");
    expect(projectStageBadge("completed")).toBe("Завершён");

    const { rerender } = render(
      <ProjectHero
        project={project({ stage: "soon", stageNote: "идёт набор экспертов" })}
        catalogHref="/projects"
      />,
    );
    expect(screen.getByText("Скоро")).toBeInTheDocument();
    expect(screen.getByText("идёт набор экспертов")).toBeInTheDocument();

    rerender(
      <ProjectHero
        project={project({ stage: "completed", stageNote: "ignored" })}
        catalogHref="/projects"
      />,
    );
    expect(screen.getByText("Завершён")).toBeInTheDocument();
    expect(screen.queryByText("ignored")).toBeNull();
  });

  it("030 EARS-14: the counts line is «N результатов · M экспертов · с <год> года» in Russian plural forms", () => {
    expect(
      projectCountsLine({ resultCount: 4, expertCount: 5, sinceYear: 2024 }),
    ).toBe("4 результата · 5 экспертов · с 2024 года");
    expect(
      projectCountsLine({ resultCount: 1, expertCount: 1, sinceYear: 2026 }),
    ).toBe("1 результат · 1 эксперт · с 2026 года");
    expect(
      projectCountsLine({ resultCount: 12, expertCount: 22, sinceYear: 2025 }),
    ).toBe("12 результатов · 22 эксперта · с 2025 года");
    expect(
      projectCountsLine({ resultCount: 30, expertCount: 0, sinceYear: 2025 }),
    ).toBe("30 результатов · 0 экспертов · с 2025 года");

    render(<ProjectHero project={project()} catalogHref="/projects" />);
    expect(
      screen.getByText("4 результата · 5 экспертов · с 2024 года"),
    ).toBeInTheDocument();
  });
});
