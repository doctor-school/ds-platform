import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  EXPERT_CARD_COPY,
  ExpertCard,
  ExpertCardSkeleton,
  type ExpertCardProps,
} from "./expert-card";

// 029 V-10 (card half) — the shared expert card of
// `design-source/unit-expert-card.dc.html` (029 EARS-14).

function props(overrides: Partial<ExpertCardProps> = {}): ExpertCardProps {
  return {
    name: "Анна Соколова",
    role: "Главный врач баскетбольного клуба, травматолог-ортопед",
    credentials: "к.м.н.",
    affiliation: "Независимый эксперт",
    photoUrl: null,
    initials: "АС",
    project: "Кто стоит за брендом",
    ...overrides,
  };
}

describe("ExpertCard", () => {
  it("031 EARS-19: the link names all visible lines, without repeating the portrait name or reading decorative initials", () => {
    const card = props({
      href: "/experts/anna",
      photoUrl: "https://cdn.example/anna.jpg",
    });
    const { rerender } = render(<ExpertCard {...card} />);
    const name = `${card.name} ${card.role} ${card.credentials} ${card.affiliation} Проект «Кто стоит за брендом»`;
    expect(screen.getByRole("link")).toHaveAccessibleName(name);
    rerender(<ExpertCard {...card} photoUrl={null} />);
    expect(screen.getByRole("link")).toHaveAccessibleName(name);
  });

  it("029 EARS-14: when the expert has a photo, system shall render it at a 3:4 ratio", () => {
    const { container } = render(
      <ExpertCard {...props({ photoUrl: "https://cdn.example/a.jpg" })} />,
    );
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://cdn.example/a.jpg");
    expect(img?.getAttribute("alt")).toBe("Анна Соколова");
    expect(container.querySelector("[data-expert-photo]")?.className).toContain(
      "aspect-3/4",
    );
    expect(screen.queryByText("АС")).toBeNull();
  });

  it("029 EARS-14: when the expert has no photo, system shall show the initials in the 3:4 frame", () => {
    const { container } = render(<ExpertCard {...props()} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("АС")).toBeTruthy();
    expect(container.querySelector("[data-expert-photo]")?.className).toContain(
      "aspect-3/4",
    );
  });

  it("029 EARS-14: system shall show the full name and the role as a plain sentence line, never an uppercase eyebrow", () => {
    render(<ExpertCard {...props()} />);
    expect(screen.getByText("Анна Соколова")).toBeTruthy();
    const role = screen.getByText(
      "Главный врач баскетбольного клуба, травматолог-ортопед",
    );
    expect(role.className).not.toContain("uppercase");
    expect(role.className).not.toContain("tracking-eyebrow");
  });

  it("029 EARS-14: an expert without a role shall get no empty role line", () => {
    const { container, rerender } = render(<ExpertCard {...props()} />);
    expect(container.querySelector("[data-expert-role]")).not.toBeNull();
    const lines = container.querySelectorAll("p").length;
    rerender(<ExpertCard {...props({ role: "" })} />);
    expect(container.querySelector("[data-expert-role]")).toBeNull();
    expect(container.querySelectorAll("p")).toHaveLength(lines - 1);
  });

  it("029 EARS-14: system shall show credentials and affiliation only when each is non-empty", () => {
    const { rerender } = render(<ExpertCard {...props()} />);
    expect(screen.getByText("к.м.н.")).toBeTruthy();
    expect(screen.getByText("Независимый эксперт")).toBeTruthy();
    rerender(<ExpertCard {...props({ credentials: "", affiliation: null })} />);
    expect(screen.queryByText("к.м.н.")).toBeNull();
    expect(screen.queryByText("Независимый эксперт")).toBeNull();
    expect(document.querySelector("[data-expert-credentials]")).toBeNull();
    expect(document.querySelector("[data-expert-affiliation]")).toBeNull();
  });

  it("029 EARS-14: system shall show the participation line as plain text, left out with no public project", () => {
    const { rerender } = render(<ExpertCard {...props()} />);
    const line = screen.getByText(
      EXPERT_CARD_COPY.project("Кто стоит за брендом"),
    );
    expect(line.textContent).toBe("Проект «Кто стоит за брендом»");
    expect(line.tagName).not.toBe("A");
    expect(line.className).not.toContain("underline");
    expect(line.className).not.toContain("text-primary");
    rerender(<ExpertCard {...props({ project: null })} />);
    expect(screen.queryByText(/^Проект «/)).toBeNull();
  });

  it("029 EARS-14: credentials equal to the role shall be shown once, as the role", () => {
    const { container } = render(
      <ExpertCard
        {...props({ role: "Врач-кардиолог", credentials: " Врач-кардиолог " })}
      />,
    );
    expect(screen.getAllByText("Врач-кардиолог")).toHaveLength(1);
    expect(container.querySelector("[data-expert-role]")).not.toBeNull();
    expect(container.querySelector("[data-expert-credentials]")).toBeNull();
  });

  it("029 EARS-14: credentials stay when the expert has no role", () => {
    const { container } = render(
      <ExpertCard {...props({ role: undefined, credentials: "к.м.н." })} />,
    );
    expect(container.querySelector("[data-expert-role]")).toBeNull();
    expect(screen.getByText("к.м.н.")).toBeTruthy();
  });

  it.each([
    "Подкаст «Кто стоит за брендом»",
    "Подкаст о сердце",
    "Клуб «Аритмии»",
  ])(
    "029 EARS-14: a project title that names its own kind is shown as it is: %s",
    (title) => {
      const { container } = render(
        <ExpertCard {...props({ project: title })} />,
      );
      expect(
        container.querySelector("[data-expert-project]")?.textContent,
      ).toBe(title);
    },
  );

  it("029 EARS-14: a name wraps by words, the other lines hyphenate long Russian words", () => {
    const { container } = render(<ExpertCard {...props()} />);
    expect(screen.getByText("Анна Соколова").className).not.toContain(
      "hyphens-auto",
    );
    for (const line of ["role", "credentials", "affiliation"]) {
      const el = container.querySelector(`[data-expert-${line}]`);
      expect(el?.getAttribute("lang")).toBe("ru");
      expect(el?.className).toContain("hyphens-auto");
      expect(el?.className).toContain("break-words");
    }
  });

  it("029 EARS-14: the card shall be no link and show no figure", () => {
    const { container } = render(<ExpertCard {...props()} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/\d/);
  });

  it("029 EARS-15: the skeleton cell is hidden from assistive technology", () => {
    const { container } = render(<ExpertCardSkeleton />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });
});
