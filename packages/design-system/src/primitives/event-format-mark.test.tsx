import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  EventFormatCalendarIcon,
  EventFormatMark,
  type EventFormat,
} from "./event-format-mark";

afterEach(cleanup);

/**
 * 019 EARS-2 (Amendment 2026-12-17, #4803) — the participation-format mark of
 * the event card, the month grid and the agenda rows, source
 * `design-source/unit-event-card-format.js`. An icon always goes with the word,
 * so colour is never the only cue; the word comes from the caller.
 */
const WORDS: Record<EventFormat, string> = {
  online: "Онлайн",
  offline: "Очно",
  hybrid: "Очно и онлайн",
};

function iconCount(el: Element): number {
  return el.querySelectorAll("[data-format-icon]").length;
}

describe("019 EARS-2 EventFormatMark — icon and word", () => {
  it("019 EARS-2: each format pairs its own icon set with the caller's word", () => {
    const icons: Record<EventFormat, string[]> = {
      online: ["camera"],
      offline: ["pin"],
      hybrid: ["pin", "camera"],
    };
    for (const format of ["online", "offline", "hybrid"] as const) {
      const { container } = render(
        <EventFormatMark format={format} label={WORDS[format]} />,
      );
      const mark = container.querySelector("[data-event-format-mark]")!;
      expect(mark.getAttribute("data-format")).toBe(format);
      expect(mark.querySelector("[data-event-format-label]")?.textContent).toBe(
        WORDS[format],
      );
      expect(
        [...mark.querySelectorAll("[data-format-icon]")].map((icon) =>
          icon.getAttribute("data-format-icon"),
        ),
      ).toEqual(icons[format]);
      // The icons are decoration — the word carries the meaning.
      for (const icon of mark.querySelectorAll("svg")) {
        expect(icon.getAttribute("aria-hidden")).toBe("true");
      }
      cleanup();
    }
  });

  it("019 EARS-2: the in-person and hybrid plate is framed on the card surface; the online one has no frame", () => {
    const framed = render(
      <EventFormatMark format="offline" label={WORDS.offline} look="plate" />,
    ).container.querySelector("[data-event-format-mark]")!;
    expect(framed.className).toContain("border-2");
    expect(framed.className).toContain("bg-card");
    cleanup();
    const online = render(
      <EventFormatMark format="online" label={WORDS.online} look="plate" />,
    ).container.querySelector("[data-event-format-mark]")!;
    expect(online.className).not.toContain("border-2");
    expect(online.className).not.toContain("bg-card");
  });

  it("019 EARS-2: a muted mark (past, cancelled) keeps its frame in muted ink — never a dark fill or the live red", () => {
    const mark = render(
      <EventFormatMark format="hybrid" label={WORDS.hybrid} muted />,
    ).container.querySelector("[data-event-format-mark]")!;
    expect(mark.className).toContain("text-muted-foreground");
    expect(mark.className).not.toMatch(/bg-foreground|bg-live|text-live/);
    expect(iconCount(mark)).toBe(2);
  });
});

describe("019 EARS-2 EventFormatMark — the city", () => {
  it("019 EARS-2: an in-person event carries its city inside the mark", () => {
    const { container } = render(
      <EventFormatMark format="offline" label={WORDS.offline} city="Казань" />,
    );
    const mark = container.querySelector("[data-event-format-mark]")!;
    expect(mark.querySelector("[data-event-city]")?.textContent).toBe("Казань");
    expect(
      mark.querySelector("[data-event-city]")?.getAttribute("data-event-city"),
    ).toBe("Казань");
    expect(mark.textContent).toBe("Очно · Казань");
  });

  it("019 EARS-2: without a city the mark stands alone, with no dangling dot", () => {
    const { container } = render(
      <EventFormatMark format="hybrid" label={WORDS.hybrid} />,
    );
    const mark = container.querySelector("[data-event-format-mark]")!;
    expect(mark.textContent).toBe("Очно и онлайн");
    expect(mark.querySelector("[data-event-city]")).toBeNull();
  });

  it("019 EARS-2: an online event never shows a city", () => {
    const { container } = render(
      <EventFormatMark format="online" label={WORDS.online} city="Казань" />,
    );
    expect(container.textContent).toBe("Онлайн");
  });

  it("019 EARS-2: on the card plate the wide layout puts the city on its own line without the dot; a long city wraps inside", () => {
    const { container } = render(
      <EventFormatMark
        format="offline"
        label={WORDS.offline}
        city="Александровск-Сахалинский"
        look="plate"
      />,
    );
    const city = container.querySelector("[data-event-city]")!;
    expect(city.className).toContain("layout:basis-full");
    expect(city.className).toContain("wrap-anywhere");
    const dot = container.querySelector("[data-format-city-dot]")!;
    expect(dot.getAttribute("aria-hidden")).toBe("true");
    expect(dot.className).toContain("layout:hidden");
  });

  it("019 EARS-2: a row mark keeps the city inline at every width", () => {
    const { container } = render(
      <EventFormatMark
        format="offline"
        label={WORDS.offline}
        city="Петропавловск-Камчатский"
        look="row"
      />,
    );
    expect(
      container.querySelector("[data-event-city]")!.className,
    ).not.toContain("layout:basis-full");
    expect(
      container.querySelector("[data-format-city-dot]")!.className,
    ).not.toContain("layout:hidden");
  });
});

describe("019 EARS-2 EventFormatCalendarIcon", () => {
  it("019 EARS-2: in person is an outline pin, hybrid a filled pin, online has no icon", () => {
    const offline = render(
      <EventFormatCalendarIcon format="offline" />,
    ).container.querySelector("svg")!;
    expect(offline.getAttribute("fill")).toBe("none");
    expect(offline.getAttribute("aria-hidden")).toBe("true");
    cleanup();
    const hybrid = render(
      <EventFormatCalendarIcon format="hybrid" />,
    ).container.querySelector("svg")!;
    expect(hybrid.getAttribute("fill")).toBe("currentColor");
    cleanup();
    expect(
      render(<EventFormatCalendarIcon format="online" />).container.innerHTML,
    ).toBe("");
  });
});
