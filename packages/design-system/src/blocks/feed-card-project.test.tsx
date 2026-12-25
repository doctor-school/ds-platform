import { render, screen } from "@testing-library/react";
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
    renderItem({
      investor: { slug: null, title: "Ортелла Биотех", logoUrl: null },
    });
    expect(screen.getByText("Партнёр · Ортелла Биотех")).toBeTruthy();
  });

  it("EARS-11: shows no partner line without an investor", () => {
    renderItem({ investor: null });
    expect(screen.queryByText(/Партнёр ·/)).toBeNull();
  });

  const SANOFARM = { slug: "sanofarm", title: "Санофарм", logoUrl: null };

  it("030 EARS-11, 032 EARS-24: the card has two links side by side, the project's title first and the partner's name second", () => {
    const { container } = renderItem({ investor: SANOFARM });
    const links = screen.getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Ортобиология", "/projects/ortobiologiya"],
      ["Санофарм", "/partners/sanofarm"],
    ]);
    expect(container.querySelector("a a")).toBeNull();
    const card = container.querySelector('[data-feed-card="project"]')!;
    expect(card.closest("a")).toBeNull();
    expect(card.textContent).toContain("Партнёр · Санофарм");
  });

  it("030 EARS-11, 032 EARS-24: a partner without a page is plain text, and the card has one link", () => {
    renderItem({ investor: { ...SANOFARM, slug: null } });
    expect(screen.getByText("Партнёр · Санофарм").closest("a")).toBeNull();
    expect(screen.getByRole("link").textContent).toBe("Ортобиология");
  });

  it("030 EARS-11: a card without an investor, or drawn without the partner line, has one link", () => {
    for (const card of [
      projectFeedCard(item({ investor: null })),
      projectFeedCard(item({ investor: SANOFARM }), { partner: false }),
    ]) {
      const { unmount } = render(<FeedCard card={card} />);
      expect(screen.getByRole("link").getAttribute("href")).toBe(
        "/projects/ortobiologiya",
      );
      expect(screen.queryByText(/Партнёр|Санофарм/)).toBeNull();
      unmount();
    }
  });

  it("030 EARS-11: with the link of the host's router, both links of the card are drawn by it", () => {
    const { container } = render(
      <FeedCard
        card={projectFeedCard(item({ investor: SANOFARM }))}
        linkComponent={(props) => <a data-router-link="" {...props} />}
      />,
    );
    const links = [...container.querySelectorAll("[data-router-link]")];
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Ортобиология", "/projects/ortobiologiya"],
      ["Санофарм", "/partners/sanofarm"],
    ]);
  });

  it("EARS-11: the project skeleton is decorative and has no link", () => {
    const { container } = render(<FeedCardSkeleton kind="project" />);
    const root = container.firstElementChild;
    expect(root?.getAttribute("aria-hidden")).toBe("true");
    expect(root?.hasAttribute("data-project-card-skeleton")).toBe(true);
    expect(container.querySelector("a")).toBeNull();
  });
});
