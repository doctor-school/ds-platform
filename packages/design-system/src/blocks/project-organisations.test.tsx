import { fireEvent, render, screen, within } from "@testing-library/react";
import type { PublicProjectOrganisation } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import { withFailedImages } from "../../failed-images.test-support";
import {
  PROJECT_ORGANISATIONS_COPY,
  ProjectOrganisations,
  projectOrganisationsView,
} from "./project-organisations";

// 030 V-15 — the project page block «Организации в проекте», built from
// `design-source/academy-project.dc.html` (030 EARS-15, #3507).

function org(
  overrides: Partial<PublicProjectOrganisation> = {},
): PublicProjectOrganisation {
  return {
    slug: "ortella",
    title: "Ортелла Биотех",
    logoUrl: "https://cdn.example/ortella.png",
    roleTitle: "Инвестор проекта",
    note: null,
    isInvestor: true,
    ...overrides,
  };
}

const CLINIC = org({
  slug: "cito",
  title: "ЦИТО им. Приорова",
  logoUrl: null,
  roleTitle: "Клиническая база",
  note: "Очные разборы и стажировки школы",
  isInvestor: false,
});

describe("ProjectOrganisations", () => {
  it("030 EARS-15: the investor shows its logo under «Инвестор проекта» with the approved compliance sentence", () => {
    render(
      <ProjectOrganisations
        organisations={[org()]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Организации в проекте" }),
    ).toBeInTheDocument();
    const card = screen
      .getByText("Инвестор проекта")
      .closest("[data-project-org]")!;
    expect(
      within(card as HTMLElement).getByRole("img", { name: "Ортелла Биотех" }),
    ).toHaveAttribute("src", "https://cdn.example/ortella.png");
    expect(card).toHaveTextContent(
      "Партнёр не участвует в отборе тем и спикеров — программа остаётся за экспертами.",
    );
    expect(card).not.toHaveTextContent(PROJECT_ORGANISATIONS_COPY.nameOnly);
  });

  it("030 EARS-15: an investor without a displayable logo is named as text with «Логотип не размещается…»", () => {
    render(
      <ProjectOrganisations
        organisations={[org({ logoUrl: null })]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Ортелла Биотех")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Логотип не размещается — по комплаенсу партнёра организация названа текстом.",
      ),
    ).toBeInTheDocument();
  });

  it("030 EARS-15: a free investor place shows «Стать инвестором проекта» with «Инвесторам →» to the 034 page", () => {
    render(
      <ProjectOrganisations
        organisations={[CLINIC]}
        investorPlaceOpen
        investorsHref="/investors"
      />,
    );
    expect(screen.getByText("Стать инвестором проекта")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Инвесторам →" })).toHaveAttribute(
      "href",
      "/investors",
    );
  });

  it("030 EARS-15: every other organisation sits under its role title with its note", () => {
    render(
      <ProjectOrganisations
        organisations={[
          org(),
          CLINIC,
          { ...CLINIC, title: "ГКБ им. Юдина", note: null },
        ]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    const clinic = screen
      .getByText("ЦИТО им. Приорова")
      .closest("[data-project-org]")!;
    expect(clinic).toHaveTextContent("Клиническая база");
    expect(clinic).toHaveTextContent("Очные разборы и стажировки школы");
    const other = screen
      .getByText("ГКБ им. Юдина")
      .closest("[data-project-org]")!;
    expect(other).toHaveTextContent("Клиническая база");
    expect(other.textContent).toBe("Клиническая базаГКБ им. Юдина");
    expect(screen.queryByText("Стать инвестором проекта")).toBeNull();
  });

  it("030 EARS-15, 032 EARS-24: the investor's logo, or its name without one, and every other organization's name lead to the partner page", () => {
    const { rerender } = render(
      <ProjectOrganisations
        organisations={[org(), CLINIC]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    const logo = screen.getByRole("link", { name: "Ортелла Биотех" });
    expect(logo).toHaveAttribute("href", "/partners/ortella");
    expect(within(logo).getByRole("img")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "ЦИТО им. Приорова" }),
    ).toHaveAttribute("href", "/partners/cito");

    rerender(
      <ProjectOrganisations
        organisations={[org({ logoUrl: null })]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    const name = screen.getByRole("link", { name: "Ортелла Биотех" });
    expect(name).toHaveAttribute("href", "/partners/ortella");
    expect(name).toHaveTextContent("Ортелла Биотех");
  });

  it("030 EARS-15, 032 EARS-24: an organization without a page is shown by its name or logo with no link", () => {
    render(
      <ProjectOrganisations
        organisations={[org({ slug: null }), { ...CLINIC, slug: null }]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    expect(screen.getByRole("img", { name: "Ортелла Биотех" })).toBeVisible();
    expect(screen.getByText("ЦИТО им. Приорова")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("030 EARS-15: an investor whose logo does not load is named as text, linked as before, without the compliance line", () => {
    const block = (slug: string | null) => (
      <ProjectOrganisations
        organisations={[org({ slug })]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />
    );
    const { container, unmount } = render(block("ortella"));
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    const name = screen.getByRole("link", { name: "Ортелла Биотех" });
    expect(name).toHaveAttribute("href", "/partners/ortella");
    expect(name).toHaveTextContent("Ортелла Биотех");
    expect(container).not.toHaveTextContent(
      PROJECT_ORGANISATIONS_COPY.nameOnly,
    );
    expect(container).toHaveTextContent(
      PROJECT_ORGANISATIONS_COPY.independence,
    );
    unmount();

    // Failed before the page became interactive, and without a partner page.
    withFailedImages(() => {
      const failed = render(block(null)).container;
      expect(failed.querySelector("img")).toBeNull();
      expect(screen.getByText("Ортелла Биотех")).toBeVisible();
      expect(screen.queryByRole("link")).toBeNull();
    });
  });

  it("030 EARS-15: an investor hidden by its name rule shows neither its card nor the free place; with nothing else the block is hidden", () => {
    // The read omits the hidden investor and keeps `investorPlaceOpen` false.
    expect(
      projectOrganisationsView({ organisations: [], investorPlaceOpen: false }),
    ).toBeNull();
    const { container } = render(
      <ProjectOrganisations
        organisations={[]}
        investorPlaceOpen={false}
        investorsHref="/investors"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
