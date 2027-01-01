import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { OrganisationCard, organisationCounts } from "./organisation-card";
import { withFailedImages } from "../../failed-images.test-support";

// 032 V-13 (#5007) — the card of the partners catalogue
// (`design-source/academy-partners.dc.html`).

const FULL = {
  href: "/partners/ortella",
  title: "Ортелла Биотех",
  logoUrl: "https://cdn.example/logo.png",
  roles: ["Инвестор", "Клиническая площадка"],
  description: "Разрабатывает решения для регенеративной медицины.",
  projectCount: 3,
};

describe("OrganisationCard", () => {
  it("032 EARS-21, EARS-27: the whole card is one link named by the organisation, with a logo that does not repeat the name", () => {
    const { container } = render(<OrganisationCard {...FULL} />);
    const link = screen.getByRole("link", {
      name: `Ортелла Биотех Инвестор · Клиническая площадка ${FULL.description} 3 проекта`,
    });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(link).toHaveAttribute("href", "/partners/ortella");
    expect(container.firstElementChild).toBe(link);
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
    expect(link).toHaveTextContent("Инвестор · Клиническая площадка");
    expect(link).toHaveTextContent(FULL.description);
    expect(link).toHaveTextContent(/3 проекта$/);
  });

  it("032 EARS-21: an absent logo, description and number leave the letters, the name and the roles", () => {
    const { container } = render(
      <OrganisationCard
        {...FULL}
        logoUrl={null}
        roles={["Инвестор"]}
        description="  "
        projectCount={0}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("ОБ")).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveTextContent(/^ОБОртелла Биотех Инвестор$/);
  });

  it("032 EARS-21: a logo that does not load leaves the card of an organisation without one", () => {
    const { container } = render(<OrganisationCard {...FULL} />);
    fireEvent.error(container.querySelector("img")!);
    const mark = container.querySelector("[data-organisation-mark]")!;
    const absent = render(<OrganisationCard {...FULL} logoUrl={null} />);
    expect(mark).toHaveTextContent("ОБ");
    expect(mark.outerHTML).toBe(
      absent.container.querySelector("[data-organisation-mark]")!.outerHTML,
    );
  });

  it("032 EARS-21: a logo that failed before the card mounted (a server-rendered page) leaves the letters", () => {
    withFailedImages(() => {
      const { container } = render(<OrganisationCard {...FULL} />);
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByText("ОБ")).toHaveAttribute("aria-hidden", "true");
    });
  });

  it("032 EARS-21, EARS-32: the counts line takes the Russian forms and never says zero", () => {
    expect(organisationCounts(1, 1)).toBe("1 проект · 1 мероприятие");
    expect(organisationCounts(2, 4)).toBe("2 проекта · 4 мероприятия");
    expect(organisationCounts(11, 12)).toBe("11 проектов · 12 мероприятий");
    expect(organisationCounts(21, 0)).toBe("21 проект");
    expect(organisationCounts(0, 22)).toBe("22 мероприятия");
    expect(organisationCounts(5)).toBe("5 проектов");
    expect(organisationCounts(0, 0)).toBe("");
  });
});
