import { render, within } from "@testing-library/react";
import type { PublicExpertList, PublicExpertListItem } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import {
  ExpertsSection,
  ExpertsSectionSkeleton,
  catalogLinkVisibility,
  expertCellVisibility,
  shownExperts,
} from "./academy-experts-section";

// 029 V-10 — the «Кто стоит за Doctor.School» block (EARS-12…EARS-15).

function expert(i: number, over: Partial<PublicExpertListItem> = {}) {
  return {
    id: `00000000-0000-4000-8000-00000000000${i}`.slice(0, 36),
    slug: `expert-${i}`,
    name: `Эксперт Номер${i}`,
    professionalRole: `Роль эксперта ${i}`,
    credentials: "к.м.н.",
    affiliation: "Независимый эксперт",
    photoUrl: null,
    initials: "ЭН",
    firstProject: { slug: `project-${i}`, title: `Проект ${i}` },
    ...over,
  } satisfies PublicExpertListItem;
}

function list(n: number): PublicExpertList {
  return {
    data: Array.from({ length: n }, (_, i) => expert(i)),
    total: n,
    listTotal: n,
    facets: { project: [] },
  };
}

async function renderSection(value: PublicExpertList | null) {
  const node = await ExpertsSection({ experts: Promise.resolve(value) });
  return render(<>{node}</>);
}

function text(node: Element | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

describe("029 V-10 — the shown-card count per width (EARS-13)", () => {
  const TABLE: Array<[number, number, number, number]> = [
    // available, desktop (4), medium (3), phone (2)
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [2, 2, 2, 2],
    [3, 3, 2, 2],
    [5, 3, 5, 4],
    [7, 7, 5, 4],
    [12, 7, 5, 4],
  ];
  it.each(TABLE)(
    "029 EARS-13: %i experts show %i on a desktop, %i on a medium width and %i on a phone",
    (available, desktop, medium, phone) => {
      expect(shownExperts(available, 4)).toBe(desktop);
      expect(shownExperts(available, 3)).toBe(medium);
      expect(shownExperts(available, 2)).toBe(phone);
    },
  );

  it("029 EARS-13: a card cell is visible per width by the shown count of that width", () => {
    // 5 experts: desktop 3, medium 5, phone 4 → the 4th card (index 3).
    expect(expertCellVisibility(3, 5)).toBe("block layout:block lg:hidden");
    // the 5th (index 4): hidden on a phone, shown medium, hidden desktop.
    expect(expertCellVisibility(4, 5)).toBe("hidden layout:block lg:hidden");
    expect(expertCellVisibility(0, 1)).toBe("block layout:block lg:block");
  });
});

describe("029 V-10 — the experts block", () => {
  it("029 EARS-12: with experts the block shows its kicker, heading, text, the cards in read order and the invite cell", async () => {
    const { container } = await renderSection(list(7));
    const section = container.querySelector(
      '[data-academy-section="experts"]',
    ) as HTMLElement;
    expect(section).toBeTruthy();
    const heading = within(section).getByRole("heading", { level: 2 });
    expect(text(heading)).toBe("Кто стоит за Doctor.School");
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(text(section)).toContain("Эксперты");
    expect(text(section)).toContain(
      "Люди, которых вы могли не знать по имени, но результат их работы видели все. Здесь они открыто делятся опытом — и ваш опыт здесь тоже нужен.",
    );

    const names = Array.from(
      section.querySelectorAll("[data-expert-card]"),
    ).map((card) => card.querySelector("p")?.textContent);
    expect(names).toEqual(list(7).data.map((e) => e.name));

    const invite = section.querySelector(
      "[data-experts-invite]",
    ) as HTMLElement;
    expect(invite).toBe(
      section.querySelector("[data-experts-grid]")?.lastElementChild,
    );
    expect(text(invite)).toContain("Экспертам");
    expect(text(invite)).toContain("Здесь может быть ваше имя");
    expect(text(invite)).toContain(
      "Поделитесь опытом — в эфире, советом, идеей или своим проектом. Мы расскажем о вас здесь.",
    );
    const join = within(invite).getByRole("link", { name: "Присоединиться" });
    expect(join.getAttribute("href")).toBe("/apply");
    // On a phone the invite is one full-width cell under the cards.
    expect(invite.className).toContain("col-span-full");
    expect(invite.className).toContain("layout:col-span-1");
  });

  it("031 EARS-15: «Все N экспертов» names everybody published and stands only on the widths that leave somebody out", async () => {
    const { container } = await renderSection({ ...list(7), listTotal: 62 });
    const all = within(container).getByRole("link", {
      name: "Все 62 эксперта →",
    });
    expect(all.getAttribute("href")).toBe("/experts");
    // Six people: a desktop shows 3, a medium width 5, a phone 4; seven fill a desktop.
    expect(catalogLinkVisibility(6, 6)).toBe("inline layout:inline lg:inline");
    expect(catalogLinkVisibility(7, 7)).toBe("inline layout:inline lg:hidden");
    expect(catalogLinkVisibility(5, 5)).toBe("inline layout:hidden lg:inline");
    expect(catalogLinkVisibility(1, 1)).toBe("hidden layout:hidden lg:hidden");
  });

  it("031 EARS-15: every card opens the page of its expert", async () => {
    const { container } = await renderSection(list(3));
    const links = Array.from(
      container.querySelectorAll("[data-experts-grid] a"),
    );
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/experts/expert-0",
      "/experts/expert-1",
      "/experts/expert-2",
      "/apply",
    ]);
  });

  it("029 EARS-14: a card shows the read's fields, initials with no photo and no participation line without a project", async () => {
    const { container } = await renderSection({
      data: [
        expert(1, {
          credentials: "",
          affiliation: "",
          firstProject: null,
          initials: "ИП",
        }),
        expert(2, { photoUrl: "https://cdn.example/e2.jpg" }),
      ],
      total: 2,
      listTotal: 2,
      facets: { project: [] },
    });
    const [first, second] = Array.from(
      container.querySelectorAll("[data-expert-card]"),
    ) as HTMLElement[];
    expect(text(first!)).toContain("ИП");
    expect(text(first!)).toContain("Роль эксперта 1");
    expect(first!.querySelector("[data-expert-credentials]")).toBeNull();
    expect(first!.querySelector("[data-expert-affiliation]")).toBeNull();
    expect(first!.querySelector("[data-expert-project]")).toBeNull();
    expect(second!.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example/e2.jpg",
    );
    expect(text(second!.querySelector("[data-expert-project]"))).toBe(
      "Проект «Проект 2»",
    );
  });

  it("029 EARS-15: with no published expert the block shows the dashed panel with «Присоединиться» → /apply", async () => {
    const { container } = await renderSection(list(0));
    const section = container.querySelector(
      '[data-academy-section="experts"]',
    ) as HTMLElement;
    expect(section.querySelector("[data-experts-grid]")).toBeNull();
    const panel = section.querySelector("[data-experts-empty]") as HTMLElement;
    expect(panel.className).toContain("border-dashed");
    expect(text(panel)).toContain("Сообщество Академии только собирается.");
    expect(text(panel)).toContain(
      "Поделитесь опытом одним из первых — расскажите о себе.",
    );
    expect(
      within(panel)
        .getByRole("link", { name: "Присоединиться" })
        .getAttribute("href"),
    ).toBe("/apply");
  });

  it("029 EARS-15: when the read fails the block is left out with no error message", async () => {
    const { container } = await renderSection(null);
    expect(container.innerHTML).toBe("");
  });

  it("029 EARS-15: while the read is pending the block shows skeleton cells in the grid's shape", () => {
    const { container } = render(<ExpertsSectionSkeleton />);
    const section = container.querySelector(
      '[data-academy-section="experts"]',
    ) as HTMLElement;
    expect(section.getAttribute("aria-busy")).toBe("true");
    const cells = section.querySelectorAll("[data-expert-card-skeleton]");
    // One row per width: 2 on a phone, 3 medium, 4 desktop.
    expect(cells).toHaveLength(4);
    expect(section.querySelector("[data-expert-card]")).toBeNull();
  });
});
