import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EventPartnersSection } from "./event-partners-section";

const LOGO = "https://storage.example/a.svg";
const LONG = "Ассоциация специалистов по восстановительному лечению ".repeat(2);
const copy = { heading: "Партнёры", mark: "Партнёрский материал" };

describe("EventPartnersSection", () => {
  it("EARS-17: a partner with a logo shows the logo, one without shows its name, each named by the partner", () => {
    render(
      <EventPartnersSection
        {...copy}
        partners={[
          { name: "Альфа", logoUrl: LOGO, href: null },
          { name: "Бета", logoUrl: null, href: null },
        ]}
      />,
    );
    const block = screen.getByRole("region", { name: "Партнёры" });
    expect(
      within(block).getByRole("heading", { level: 2, name: "Партнёры" }),
    ).toBeInTheDocument();
    const [alpha, beta] = within(block).getAllByRole("listitem");
    const logo = within(alpha!).getByRole("img", { name: "Альфа" });
    expect(logo).toHaveAttribute("src", LOGO);
    expect(alpha).toHaveTextContent("");
    expect(within(beta!).queryByRole("img")).toBeNull();
    expect(beta).toHaveTextContent("Бета");
    expect(within(block).queryByRole("link")).toBeNull();
  });

  it("EARS-17: a logo that does not load gives way to the name in the same tile, and the link stays", () => {
    render(
      <EventPartnersSection
        {...copy}
        partners={[{ name: "Альфа", logoUrl: LOGO, href: "/partners/alfa" }]}
      />,
    );
    expect(screen.getByRole("link", { name: "Альфа" })).toHaveAttribute(
      "href",
      "/partners/alfa",
    );
    fireEvent.error(screen.getByRole("img", { name: "Альфа" }));
    expect(screen.queryByRole("img")).toBeNull();
    const link = screen.getByRole("link", { name: "Альфа" });
    expect(link).toHaveTextContent("Альфа");
    expect(link).toHaveAttribute("href", "/partners/alfa");
  });

  it("EARS-17: a long name takes two columns, also when it stands in for a logo that does not load", () => {
    render(
      <EventPartnersSection
        {...copy}
        partners={[
          { name: LONG, logoUrl: null, href: null },
          { name: LONG, logoUrl: LOGO, href: null },
        ]}
      />,
    );
    const wide = () =>
      screen
        .getAllByRole("listitem")
        .map((li) => li.classList.contains("col-span-2"));
    expect(wide()).toEqual([true, false]);
    fireEvent.error(screen.getByRole("img"));
    expect(wide()).toEqual([true, true]);
  });

  it("EARS-17: without partners there is no block and no mark", () => {
    const { container } = render(
      <EventPartnersSection {...copy} partners={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
