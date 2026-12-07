import { render, screen, within } from "@testing-library/react";
import type { PublicProjectCatalogItem } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import { FEED_CARD_COPY, FeedCard, FeedCardSkeleton } from "./feed-card";
import { projectEmblem, projectFeedCard } from "./feed-card-project";

// 030 V-8 — the `project` variant of the shared feed card, built from
// `design-source/unit-project-card.dc.html` (030 EARS-11, #3506).

function item(
  overrides: Partial<PublicProjectCatalogItem> = {},
): PublicProjectCatalogItem {
  return {
    slug: "ortobiologiya",
    title: "Ортобиология",
    description:
      "Регенеративная медицина в ортопедии: PRP, клеточные технологии и доказательная практика.",
    coverUrl: null,
    stage: "running",
    stageNote: null,
    outputs: ["Школа", "Конгресс", "Клуб"],
    investor: null,
    ...overrides,
  };
}

function renderItem(overrides: Partial<PublicProjectCatalogItem> = {}) {
  return render(<FeedCard card={projectFeedCard(item(overrides))} />);
}

describe("FeedCard — project variant", () => {
  it("EARS-11: shows the cover when the item carries one, and no emblem", () => {
    const { container } = renderItem({
      coverUrl: "https://cdn.example/ortho.jpg",
    });
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://cdn.example/ortho.jpg");
    expect(container.querySelector("[data-project-card-emblem]")).toBeNull();
  });

  it("EARS-11: without a cover shows the two-letter emblem of the title", () => {
    const { container } = renderItem({
      title: "«Школа» травматологии",
      coverUrl: null,
    });
    expect(container.querySelector("img")).toBeNull();
    const emblem = container.querySelector("[data-project-card-emblem]");
    expect(emblem?.textContent).toBe("Шк");
    expect(emblem?.getAttribute("aria-hidden")).toBe("true");
  });

  it("EARS-11: the emblem keeps letters only, first upper-case, second lower-case", () => {
    expect(projectEmblem("ортобиология")).toBe("Ор");
    expect(projectEmblem("12 PRP")).toBe("Pr");
    expect(projectEmblem("2026")).toBe("··");
  });

  it("EARS-11: shows the kicker «Проект» and no badge for a running project", () => {
    renderItem({ stage: "running" });
    expect(screen.getByText(FEED_CARD_COPY.project.kicker)).toBeTruthy();
    expect(screen.queryByText("Скоро")).toBeNull();
    expect(screen.queryByText("Завершён")).toBeNull();
  });

  it("EARS-11: shows the badge «Скоро» with the stage note for a soon project", () => {
    renderItem({
      stage: "soon",
      stageNote: "идёт набор команды проекта",
      outputs: ["Школа"],
    });
    expect(screen.getByText("Скоро")).toBeTruthy();
    expect(screen.getByText("идёт набор команды проекта")).toBeTruthy();
    expect(screen.queryByText("школа")).toBeNull();
  });

  it("EARS-11: shows the badge «Завершён» and the outputs line for a completed project", () => {
    renderItem({ stage: "completed", outputs: ["Подкаст"] });
    expect(screen.getByText("Завершён")).toBeTruthy();
    expect(screen.getByText("подкаст")).toBeTruthy();
  });

  it("EARS-11: shows the outputs line «школа · конгресс · клуб» for a running project", () => {
    renderItem();
    expect(screen.getByText("школа · конгресс · клуб")).toBeTruthy();
  });

  it("EARS-11: shows «Партнёр · <название>» when the item carries an investor", () => {
    renderItem({ investor: { title: "Ортелла Биотех", logoUrl: null } });
    expect(screen.getByText("Партнёр · Ортелла Биотех")).toBeTruthy();
  });

  it("EARS-11: shows no partner line without an investor", () => {
    renderItem({ investor: null });
    expect(screen.queryByText(/Партнёр ·/)).toBeNull();
  });

  it("EARS-11: the whole card is one link to /projects/{slug}", () => {
    const { container } = renderItem({
      investor: { title: "Санофарм", logoUrl: null },
    });
    const links = container.querySelectorAll("a, button");
    expect(links).toHaveLength(1);
    const link = links[0] as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/projects/ortobiologiya");
    expect(within(link).getByText("Ортобиология")).toBeTruthy();
  });

  it("EARS-11: the project skeleton is decorative and has no link", () => {
    const { container } = render(<FeedCardSkeleton kind="project" />);
    const root = container.firstElementChild;
    expect(root?.getAttribute("aria-hidden")).toBe("true");
    expect(root?.hasAttribute("data-project-card-skeleton")).toBe(true);
    expect(container.querySelector("a")).toBeNull();
  });
});
