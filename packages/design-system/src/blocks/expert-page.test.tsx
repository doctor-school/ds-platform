import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ExpertCard } from "./expert-card";
import { ExpertHero, type ExpertHeroProps } from "./expert-hero";
import { ExpertProjects, expertProjectsHeading } from "./expert-sections";

// 031 V-3 (design-system half, #4827) — the header and the projects of the
// expert page (`design-source/academy-expert.dc.html`), and the linked card.

type Expert = ExpertHeroProps["expert"];
const FULL: Expert = {
  name: "Гордеев Тимур Геннадиевич",
  professionalRole: "Главный врач клуба",
  credentials: "Травматолог-ортопед, к.м.н.",
  affiliation: "Баскетбольный клуб",
  bio: "Первый абзац.\n\nВторой абзац.",
  photoUrl: null,
  initials: "ГТ",
};
const NAME_ONLY: Expert = {
  ...FULL,
  professionalRole: "",
  credentials: "",
  affiliation: "",
  bio: "",
};
const textOf = (node: Element) => (node.textContent ?? "").replace(/\s+/g, " ");

describe("ExpertCard", () => {
  it("031 EARS-11: when the host passes its router's link, system shall open the page through it", () => {
    render(
      <ExpertCard
        href="/experts/anna"
        name="Анна"
        initials="А"
        linkComponent={(props) => <a data-router-link="" {...props} />}
      />,
    );
    const link = screen.getByRole("link", { name: "Анна" });
    expect(link.hasAttribute("data-router-link")).toBe(true);
    expect(link.getAttribute("href")).toBe("/experts/anna");
  });
});

describe("ExpertHero", () => {
  it("031 EARS-9: when the catalogue is open, system shall lead to it by «Эксперты» above the name", () => {
    render(<ExpertHero expert={FULL} catalogHref="/experts" />);
    const trail = screen.getByRole("navigation", { name: "Навигация" });
    expect(trail.textContent).toBe(`Эксперты/${FULL.name}`);
    expect(
      screen.getByRole("link", { name: "Эксперты" }).getAttribute("href"),
    ).toBe("/experts");
  });

  it("031 EARS-2: when the person is known in full, system shall show every filled line and the biography by paragraphs", () => {
    const { container } = render(<ExpertHero expert={FULL} />);
    expect(
      screen.getByRole("heading", { level: 1, name: FULL.name }),
    ).toBeTruthy();
    expect(textOf(container)).toContain("Главный врач клуба");
    expect(textOf(container)).toContain("Травматолог-ортопед, к.м.н.");
    expect(textOf(container)).toContain("Баскетбольный клуб");
    expect(container.querySelectorAll("[data-expert-bio]")).toHaveLength(2);
  });

  it("031 EARS-2: when only a name is known, system shall show the initials and the name and nothing else", () => {
    const { container } = render(<ExpertHero expert={NAME_ONLY} />);
    expect(textOf(container)).toBe(`ГТЭксперт Академии${FULL.name}`);
  });

  it("031 EARS-2: when there is a photo, system shall show it instead of the initials", () => {
    const { container } = render(
      <ExpertHero
        expert={{ ...FULL, photoUrl: "https://cdn.example/a.jpg" }}
      />,
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(container.querySelector("[data-expert-initials]")).toBeNull();
  });

  it("031 EARS-2: when role and credentials are equal word for word, system shall show the text once in the header and on the card", () => {
    const same = "Врач-травматолог";
    const hero = render(
      <ExpertHero
        expert={{ ...FULL, professionalRole: same, credentials: ` ${same} ` }}
      />,
    );
    expect(hero.getAllByText(same)).toHaveLength(1);
    hero.unmount();
    render(
      <ExpertCard
        name="А"
        initials="А"
        role={same}
        credentials={` ${same} `}
      />,
    );
    expect(screen.getAllByText(same)).toHaveLength(1);
  });
});

describe("ExpertCard with a page", () => {
  it("031 EARS-15: when the card has an address, system shall make the whole card one link named by the person", () => {
    render(
      <ExpertCard
        href="/experts/anna"
        name="Анна Соколова"
        initials="АС"
        role="Хирург"
        project="Ортобиология"
      />,
    );
    const link = screen.getByRole("link", {
      name: "Анна Соколова Хирург Проект «Ортобиология»",
    });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(link.getAttribute("href")).toBe("/experts/anna");
    expect(link.textContent).toContain("Хирург");
    expect(screen.getByText("Проект «Ортобиология»").className).toContain(
      "underline",
    );
  });
});

describe("ExpertProjects", () => {
  it("031 EARS-7: when the expert takes part in projects, system shall name the role in each, its outputs only when it has any, and link to the project", () => {
    const { container } = render(
      <ExpertProjects
        projects={[
          { slug: "a", title: "Ортобиология", role: "curator", outputs: [] },
          {
            slug: "b",
            title: "Клуб хирургов",
            role: "member",
            outputs: ["Курс", "Клуб"],
          },
        ]}
        projectPage="https://academy.example/projects"
      />,
    );
    const first = screen.getByRole("link", {
      name: "Проект Ортобиология Куратор",
    });
    const second = screen.getByRole("link", {
      name: "Проект Клуб хирургов Участник курс · клуб",
    });
    expect(first.getAttribute("href")).toBe(
      "https://academy.example/projects/a",
    );
    expect(first.textContent).toContain("Куратор");
    expect(second.getAttribute("href")).toBe(
      "https://academy.example/projects/b",
    );
    expect(second.textContent).toContain("Участник");
    const lines = container.querySelectorAll("[data-expert-project-outputs]");
    expect([...lines].map((line) => line.textContent)).toEqual(["курс · клуб"]);
  });

  it("031 EARS-7: when there is one project, system shall head the section without «роль в каждом своя»", () => {
    expect(expertProjectsHeading(1)).toBe("Участие в проектах");
    expect(expertProjectsHeading(2)).toBe(
      "Участие в проектах — роль в каждом своя",
    );
  });
});
