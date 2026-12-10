import { fireEvent, render, screen, within } from "@testing-library/react";
import type { PublicProjectResult } from "@ds/schemas";
import { describe, expect, it, vi } from "vitest";

import { PROJECT_RESULTS_COPY, ProjectResults } from "./project-results";

// 030 V-14 — the project page block «Результаты», built from
// `design-source/academy-project.dc.html` (030 EARS-14, #3507).

const RESULTS: PublicProjectResult[] = [
  {
    kindTitle: "Школа",
    title: "Школа ортобиологии",
    description: "PRP, клеточные технологии и биоортопедия в практике травматолога.",
    storefrontUrl: "https://doctor.school/schools/ortobiologiya",
  },
  {
    kindTitle: "Клуб",
    title: "Клуб ортобиологии",
    description: null,
    storefrontUrl: null,
  },
];

describe("ProjectResults", () => {
  it("030 EARS-14: the block carries the heading and the approved intro", () => {
    render(
      <ProjectResults state={{ kind: "ready", results: RESULTS }} planned={false} />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Результаты проекта" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Школы, курсы, конгрессы и подкасты проекта. Врач видит их на витрине doctor.school.",
      ),
    ).toBeInTheDocument();
  });

  it("030 EARS-14: a result with a storefront page is one link «на doctor.school ↗»; one without has no link", () => {
    render(
      <ProjectResults state={{ kind: "ready", results: RESULTS }} planned={false} />,
    );
    const linked = screen.getByRole("link", { name: /Школа ортобиологии/ });
    expect(linked).toHaveAttribute(
      "href",
      "https://doctor.school/schools/ortobiologiya",
    );
    expect(linked).toHaveTextContent("Школа");
    expect(linked).toHaveTextContent("на doctor.school ↗");
    expect(linked).toHaveAttribute("target", "_blank");
    expect(linked.getAttribute("rel")).toMatch(/noopener/);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    const club = screen.getByText("Клуб ортобиологии").closest("[data-project-result]");
    expect(club).not.toBeNull();
    expect(club).not.toHaveTextContent("на doctor.school");
    expect(club).not.toHaveTextContent("в плане");
  });

  it("030 EARS-14: every result of a «Скоро» project is «в плане» with no link", () => {
    render(
      <ProjectResults state={{ kind: "ready", results: RESULTS }} planned />,
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getAllByText("в плане")).toHaveLength(2);
    expect(screen.queryByText("на doctor.school ↗")).toBeNull();
  });

  it("030 EARS-14: the block's own loading state is a busy status of placeholders", () => {
    render(<ProjectResults state={{ kind: "loading" }} planned={false} />);
    const status = screen.getByRole("status", {
      name: "Загружаем результаты проекта",
    });
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Школа ортобиологии")).toBeNull();
  });

  it("030 EARS-14: the load error says «Не удалось загрузить результаты проекта» and «Повторить» re-runs the block's read", () => {
    const onRetry = vi.fn();
    render(
      <ProjectResults
        state={{ kind: "error" }}
        planned={false}
        onRetry={onRetry}
      />,
    );
    expect(
      screen.getByText(PROJECT_RESULTS_COPY.errorTitle),
    ).toHaveTextContent("Не удалось загрузить результаты проекта");
    const block = screen.getByRole("region", { name: "Результаты проекта" });
    fireEvent.click(within(block).getByRole("button", { name: "Повторить" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
