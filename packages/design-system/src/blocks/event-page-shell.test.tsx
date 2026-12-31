import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  EventPageHero,
  EventPageShell,
  EventPageStateFrame,
} from "./event-page-shell";

afterEach(cleanup);

describe("<EventPageShell>", () => {
  it("020 EARS-1: the shared shell shall lay the canvas grid out with ONE right column and no host-owned layout", () => {
    render(
      <EventPageShell
        hero={<div data-testid="hero-slot" />}
        aside={<div data-testid="aside-slot" />}
      >
        <div data-testid="flow-slot" />
      </EventPageShell>,
    );

    const main = screen.getByTestId("event-page-main");
    // The canvas grid: `1fr 360px` at gap 48 above the `layout` breakpoint,
    // one column below it, lifted -80px into the poster band.
    expect(main.className).toContain("layout:grid-cols-[1fr_360px]");
    expect(main.className).toContain("layout:gap-12");
    expect(main.className).toContain("grid-cols-1");
    expect(main.className).toContain("max-w-content");
    // 020 EARS-1 (#1779) — the gutter belongs to the OUTER box and the
    // `max-w-content` measure to the grid itself. Both on one element is a
    // border-box whose 69rem swallows the gutter, and the reading column then
    // sits one gutter inside the hero's text column and is two gutters
    // narrower: the geometry the owner rejected at Stage-B round 1. The lift
    // into the poster band travels with the padded box.
    expect(main.className).not.toContain("px-gutter");
    expect(main.className).not.toContain("-mt-20");
    const padded = main.parentElement;
    expect(padded?.className).toContain("layout:px-gutter");
    expect(padded?.className).toContain("-mt-20");
    expect(padded?.className).not.toContain("max-w-content");
    expect(screen.getByTestId("hero-slot")).toBeInTheDocument();
    expect(screen.getByTestId("aside-slot")).toBeInTheDocument();
    expect(screen.getByTestId("flow-slot")).toBeInTheDocument();
  });

  it("020 EARS-4: the sign-up column shall read FIRST on the narrow canvas and second on the wide one", () => {
    render(<EventPageShell aside={<div />}>flow</EventPageShell>);

    const aside = screen.getByTestId("event-page-aside");
    expect(aside.className).toContain("order-first");
    expect(aside.className).toContain("layout:order-none");
  });

  it("020 EARS-1: the hero shall render host copy and slots without inventing any of its own", () => {
    render(
      <EventPageHero
        breadcrumb={<a href="/events">События</a>}
        kicker="Школа ортобиологии · Вебинар · Онлайн"
        title="PRP при гонартрозе"
        dateLine="28 августа 2026, 19:00 (МСК) · 90 минут"
        chips={["Травматология и ортопедия", "НМО 2 балла"]}
        statusPlate={<span>Скоро · через 5 дней</span>}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "PRP при гонартрозе" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("28 августа 2026, 19:00 (МСК) · 90 минут"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "События" })).toBeInTheDocument();
    expect(screen.getByTestId("event-page-hero-chips").children).toHaveLength(
      2,
    );
    expect(screen.getByText("Скоро · через 5 дней")).toBeInTheDocument();
  });

  it("004 EARS-4: the hero title column shall break long words so a phone-width measure never scrolls the page sideways", () => {
    render(
      <EventPageHero
        kicker="Школа эндокринологии · Онлайн"
        title="Архивный эфир: инсулинотерапия"
        dateLine="28 августа 2026, 19:00 (МСК)"
        statusPlate={<span>Запись доступна</span>}
      />,
    );

    // #1810: `min-w-0` is what lets the plate wrap BELOW the title on a phone
    // instead of being pushed off the right edge — so the column can end up
    // narrower than a single long Russian word. Without an explicit break the
    // word overflows the hero and the whole document gains a horizontal
    // scroll at 320–360 px (measured: `in_archive` @360 → 5 px, @320 → 45 px).
    const column = screen.getByRole("heading", { level: 1 }).parentElement;
    expect(column?.className).toContain("min-w-0");
    expect(column?.className).toContain("break-words");
    // The plate keeps the canvas geometry — no per-label branch, no shrink.
    const plate = screen.getByTestId("event-page-hero-status");
    expect(plate.className).toContain("flex-none");
    expect(plate.className).toContain("rotate-3");
  });

  it("020 EARS-1: the hero shall omit the breadcrumb, chip row and status plate a host does not supply", () => {
    render(<EventPageHero kicker="k" title="t" dateLine="d" />);

    expect(screen.queryByTestId("event-page-hero-breadcrumb")).toBeNull();
    expect(screen.queryByTestId("event-page-hero-chips")).toBeNull();
    expect(screen.queryByTestId("event-page-hero-status")).toBeNull();
  });
});

/**
 * 020 EARS-4 (#1766) — the A-variant composition invariant: ONE right column
 * carrying the sign-up card and nothing else. Everything a doctor reads before
 * deciding — the speakers included — belongs to the open flow. A second aside,
 * or a speaker card that drifted into the sticky column, would give the page a
 * second ask beside its single CTA.
 */
describe("<EventPageShell> single right column", () => {
  it("020 EARS-4.9: the shell shall render exactly one aside holding exactly the node it was given", () => {
    const { container } = render(
      <EventPageShell
        hero={<div data-testid="hero-slot" />}
        aside={<div data-testid="signup-slot" />}
      >
        <div data-testid="event-speaker-card" />
      </EventPageShell>,
    );

    expect(container.querySelectorAll("aside")).toHaveLength(1);
    const aside = screen.getByTestId("event-page-aside");
    expect(aside.tagName).toBe("ASIDE");
    expect(aside.children).toHaveLength(1);
    expect(aside.children[0]).toBe(screen.getByTestId("signup-slot"));
  });

  it("020 EARS-4.9: a speaker card passed as a child shall land in the open flow, never in the aside", () => {
    render(
      <EventPageShell
        hero={<div data-testid="hero-slot" />}
        aside={<div data-testid="signup-slot" />}
      >
        <div data-testid="event-speaker-card" />
      </EventPageShell>,
    );

    const speaker = screen.getByTestId("event-speaker-card");
    expect(screen.getByTestId("event-page-open-part")).toContainElement(
      speaker,
    );
    expect(screen.getByTestId("event-page-aside")).not.toContainElement(
      speaker,
    );
  });
});

describe("#2664 one main landmark per page", () => {
  it("#2664: <EventPageShell> renders no main landmark — the host shell owns it", () => {
    render(<EventPageShell aside={<div />}>flow</EventPageShell>);
    expect(screen.queryByRole("main")).toBeNull();
    // The grid keeps its test id on the non-landmark element.
    expect(screen.getByTestId("event-page-main").tagName).toBe("DIV");
  });
});

describe("<EventPageStateFrame>", () => {
  it("020 EARS-19: the error and loading states sit under the navy poster band, overlapping it by 80px (canvas pageState ошибка / загрузка)", () => {
    render(
      <EventPageStateFrame>
        <div data-testid="state-card" />
      </EventPageStateFrame>,
    );
    const frame = screen.getByTestId("event-page-state-frame");
    const band = frame.firstElementChild as HTMLElement;
    expect(band).toHaveAttribute("aria-hidden", "true");
    // The hero's own band: navy surface and its bottom room for the overlap.
    expect(band.className).toContain("bg-hero");
    expect(band.className).toContain("pb-32");
    const body = screen.getByTestId("state-card").closest(".-mt-20");
    expect(body).not.toBeNull();
    expect(body!.className).toContain("relative");
    expect(body!.className).toContain("z-10");
    expect(screen.getByTestId("state-card").parentElement!.className).toContain(
      "max-w-content",
    );
  });
});
