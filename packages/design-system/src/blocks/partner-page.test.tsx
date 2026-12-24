import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ActionPlate } from "./action-plate";
import { ExpertSection } from "./expert-sections";
import { withFailedImages } from "../../failed-images.test-support";
import { projectFeedCard } from "./feed-card-project";
import { OrganisationHero, organisationMonogram } from "./organisation-hero";

// 032 V-13 (design-system half, #5006) — the header of the partner page
// (`design-source/academy-partner.dc.html`) and what the shared blocks give it.

const FULL = {
  title: "Ортелла Биотех",
  logoUrl: "https://cdn.example/logo.png",
  roles: ["Инвестор", "Клиническая площадка"],
  description: "Первый абзац.\n\nВторой абзац.",
};
const NAME_ONLY = { ...FULL, logoUrl: null, roles: [], description: null };

describe("OrganisationHero", () => {
  it("032 EARS-16: the header writes the name beside a logo that does not repeat it, all roles and the description", () => {
    const { container } = render(<OrganisationHero organisation={FULL} />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Ортелла Биотех" }),
    ).toBeVisible();
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Инвестор · Клиническая площадка")).toBeVisible();
    expect(
      [...container.querySelectorAll("[data-organisation-about]")].map(
        (p) => p.textContent,
      ),
    ).toEqual(["Первый абзац.", "Второй абзац."]);
  });

  it("032 EARS-16: without a logo, roles and description the header is the mark, the kicker and the name", () => {
    const { container } = render(
      <OrganisationHero organisation={{ ...NAME_ONLY, description: "  " }} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent(/^ОБПартнёр АкадемииОртелла Биотех$/);
    expect(screen.getByText("ОБ")).toHaveAttribute("aria-hidden", "true");
  });

  it("032 EARS-16: a logo that does not load leaves the header of an organisation without one", () => {
    const { container } = render(<OrganisationHero organisation={FULL} />);
    fireEvent.error(container.querySelector("img")!);
    const absent = render(
      <OrganisationHero organisation={{ ...FULL, logoUrl: null }} />,
    );
    expect(container.innerHTML).toBe(absent.container.innerHTML);
  });

  it("032 EARS-16: a logo that failed before the header mounted (a server-rendered page) leaves the letters", () => {
    withFailedImages(() => {
      const { container } = render(<OrganisationHero organisation={FULL} />);
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByText("ОБ")).toHaveAttribute("aria-hidden", "true");
    });
  });

  it("032 EARS-16: a logo that loads stays, and another address is tried after a failed one", () => {
    const { container, rerender } = render(
      <OrganisationHero organisation={FULL} />,
    );
    fireEvent.load(container.querySelector("img")!);
    expect(container.querySelector("img")).toHaveAttribute("src", FULL.logoUrl);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    const logoUrl = "https://cdn.example/logo-2.png";
    rerender(<OrganisationHero organisation={{ ...FULL, logoUrl }} />);
    expect(container.querySelector("img")).toHaveAttribute("src", logoUrl);
    expect(screen.queryByText("ОБ")).toBeNull();
  });

  it("032 EARS-19: with a catalogue the header leads to it above the name, without one it has no navigation", () => {
    const { rerender } = render(<OrganisationHero organisation={FULL} />);
    expect(screen.queryByRole("navigation")).toBeNull();
    rerender(<OrganisationHero organisation={FULL} catalogHref="/partners" />);
    const trail = screen.getByRole("navigation", { name: "Навигация" });
    expect(trail).toHaveTextContent(/^Партнёры\/Ортелла Биотех$/);
    expect(screen.getByRole("link", { name: "Партнёры" })).toHaveAttribute(
      "href",
      "/partners",
    );
    expect(
      trail.compareDocumentPosition(screen.getByRole("heading", { level: 1 })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("032 EARS-16: a name of any length keeps the canvas line height at every size", () => {
    for (const title of [FULL.title, "Ассоциация ".repeat(12)]) {
      const { container, unmount } = render(
        <OrganisationHero organisation={{ ...FULL, title }} />,
      );
      expect(container.querySelector("h1")).toHaveClass("leading-tight");
      unmount();
    }
  });

  it("032 EARS-16: the mark is two letters of the name, of one word too", () => {
    expect(organisationMonogram("Клиника «Северный мост»")).toBe("КС");
    expect(organisationMonogram("Реабмед")).toBe("РЕ");
    expect(organisationMonogram("ё")).toBe("Ё");
    expect(organisationMonogram("«…»")).toBe("··");
  });
});

describe("the shared blocks on the partner page", () => {
  it("032 EARS-31: a section without a line above its heading draws none", () => {
    render(
      <ExpertSection heading="Проекты" headingId="h">
        <p>Содержимое</p>
      </ExpertSection>,
    );
    expect(screen.getByRole("region", { name: "Проекты" })).toHaveTextContent(
      /^ПроектыСодержимое$/,
    );
  });

  it("032 EARS-19: the plate keeps its look unless the page asks for the compact one", () => {
    const { container, rerender } = render(
      <ActionPlate title="Заголовок" text="Текст">
        <button>Кнопка</button>
      </ActionPlate>,
    );
    const plate = container.querySelector("[data-action-plate]")!;
    expect(plate).toHaveClass("p-6", "layout:p-8");
    const title = screen.getByRole("heading", { name: "Заголовок" });
    expect(title).not.toHaveClass("leading-normal");
    expect(plate.lastElementChild).toHaveClass("gap-3");
    rerender(
      <ActionPlate density="compact" title="Заголовок" text="Текст">
        <button>Кнопка</button>
      </ActionPlate>,
    );
    expect(plate).toHaveClass("p-5", "layout:p-8");
    expect(plate.lastElementChild).toHaveClass("gap-5");
    expect(title).toHaveClass("leading-normal");
  });

  it("032 EARS-17: the project card leaves the partner line out when asked", () => {
    const item = {
      slug: "school",
      title: "Школа",
      description: "",
      coverUrl: null,
      stage: "running",
      stageNote: null,
      outputs: [],
      investor: { slug: "ortella", title: "Ортелла Биотех" },
    } as unknown as Parameters<typeof projectFeedCard>[0];
    expect(projectFeedCard(item).partnerName).toBe("Ортелла Биотех");
    expect(projectFeedCard(item, { partner: false }).partnerName).toBeNull();
  });
});
