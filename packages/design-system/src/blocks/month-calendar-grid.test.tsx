import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MonthCalendarGrid, type MonthGridCell } from "./month-calendar-grid";

afterEach(cleanup);

/**
 * `<MonthCalendarGrid>` (004 EARS-19) — the display-only desktop month grid. The
 * block is presentation-only (all data/copy/hrefs are app-supplied), so the
 * harness asserts on the STRUCTURE the month view depends on: event pills link to
 * their event page, a live pill carries a screen-reader live label (never
 * colour-only), a past event remains a muted titled link, today gets an outline,
 * and the legend renders. The aggregate-note contract stays covered for callers
 * that still supply a note.
 */
const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const LEGEND = {
  live: "В эфире",
  planned: "Запланирован",
  past: "Прошёл / пусто",
};

function week(cells: MonthGridCell[]): MonthGridCell[] {
  const pad = Array.from({ length: 7 - cells.length }, () => ({
    dateLabel: "",
  }));
  return [...cells, ...pad];
}

describe("<MonthCalendarGrid>", () => {
  it("renders event pills that link to the event page", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                { href: "/webinars/x", time: "18:00", title: "Кардиология" },
              ],
            },
          ]),
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /18:00 · Кардиология/ });
    expect(link).toHaveAttribute("href", "/webinars/x");
  });

  it("EARS-11: keeps a past event titled and linked in a muted interactive pill", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "9",
              mutedDate: true,
              pills: [
                {
                  href: "/webinars/diabet-i-komorbidnost",
                  time: "19:00",
                  title: "Итоги: диабет и коморбидность",
                  past: true,
                },
              ],
            },
          ]),
        ]}
      />,
    );

    const link = screen.getByRole("link", {
      name: /19:00 · Итоги: диабет и коморбидность/,
    });
    expect(link).toHaveAttribute("href", "/webinars/diabet-i-komorbidnost");
    expect(link).toHaveClass(
      "bg-calendar-muted",
      "text-muted-foreground",
      "hover:bg-muted",
      "focus-visible:shadow-focus",
      "active:bg-tint",
    );
  });

  it("carries a screen-reader live label on a live pill (not colour-only)", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "7 · сегодня",
              today: true,
              pills: [
                {
                  href: "/webinars/l",
                  time: "19:00",
                  title: "Эфир",
                  live: true,
                },
              ],
            },
          ]),
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /В эфире/ });
    expect(within(link).getByText("В эфире")).toHaveClass("sr-only");
  });

  it("renders a past day's aggregate note and the state legend", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([{ dateLabel: "1", note: "2 эфира · прошли", mutedDate: true }]),
        ]}
      />,
    );
    expect(screen.getByText("2 эфира · прошли")).toBeInTheDocument();
    expect(screen.getByText("Запланирован")).toBeInTheDocument();
    expect(screen.getByText("Прошёл / пусто")).toBeInTheDocument();
  });

  it("EARS-19: clamps every pill's text run to two lines via an inner clamp span (planned and live)", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                { href: "/webinars/x", time: "18:00", title: "Кардиология" },
                {
                  href: "/webinars/l",
                  time: "19:00",
                  title: "Эфир",
                  live: true,
                },
              ],
            },
          ]),
        ]}
      />,
    );
    const planned = screen.getByRole("link", { name: /18:00 · Кардиология/ });
    const plannedSpan = planned.querySelector("span.line-clamp-2");
    expect(plannedSpan).not.toBeNull();
    expect(plannedSpan).toHaveTextContent("18:00 · Кардиология");

    // The live pill's clamp span carries the WHOLE inline run — dot + sr-only
    // label + text — so multi-line text still wraps around the live glyph.
    const live = screen.getByRole("link", { name: /В эфире/ });
    const liveSpan = live.querySelector("span.line-clamp-2");
    expect(liveSpan).not.toBeNull();
    expect(liveSpan).toHaveTextContent("19:00 · Эфир");
    expect(within(live).getByText("В эфире")).toHaveClass("sr-only");
    expect(liveSpan!.contains(within(live).getByText("В эфире"))).toBe(true);
  });

  it("EARS-19: does not clamp the «+N ещё» overflow link or a past-day note", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                { href: "/webinars/x", time: "18:00", title: "Кардиология" },
              ],
              more: {
                href: "/webinars?month=2026-07#day-2026-07-08",
                label: "+2 ещё",
              },
            },
            { dateLabel: "1", note: "2 эфира · прошли", mutedDate: true },
          ]),
        ]}
      />,
    );
    const more = screen.getByRole("link", { name: "+2 ещё" });
    expect(more).not.toHaveClass("line-clamp-2");
    expect(more.querySelector(".line-clamp-2")).toBeNull();
    const note = screen.getByText("2 эфира · прошли");
    expect(note).not.toHaveClass("line-clamp-2");
  });

  it("EARS-19: a live pill's text run weighs 700 (bold) — same tier as a planned pill, never the 800 badge weight (#1080)", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                { href: "/webinars/x", time: "18:00", title: "Кардиология" },
                {
                  href: "/webinars/l",
                  time: "19:00",
                  title: "Эфир",
                  live: true,
                },
              ],
            },
          ]),
        ]}
      />,
    );
    // Owner verdict #3 (#1052 → #1080): the red pill's `time · title` run reads
    // at weight 700 like its planned sibling — the 800 tier stays reserved for
    // the micro uppercase LIVE badges (Badge `live`, the webinar-card ribbon,
    // the day-agenda chip).
    const live = screen.getByRole("link", { name: /В эфире/ });
    expect(live).toHaveClass("bg-live", "font-bold");
    expect(live).not.toHaveClass("font-extrabold");
    const planned = screen.getByRole("link", { name: /18:00 · Кардиология/ });
    expect(planned).toHaveClass("bg-tint", "font-bold");
  });

  it("EARS-19: renders the always-on next-month link", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[week([{ dateLabel: "1" }])]}
        nextMonthLink={{
          href: "/webinars?view=month&month=2026-08",
          label: "Август 2026 →",
        }}
      />,
    );
    const link = screen.getByTestId("next-month-link");
    expect(link).toHaveAttribute("href", "/webinars?view=month&month=2026-08");
    expect(link).toHaveTextContent("Август 2026 →");
  });

  it("owner verdict #5: renders the return-from-future prev-month link when supplied", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[week([{ dateLabel: "1" }])]}
        prevMonthLink={{
          href: "/webinars?view=month&month=2026-07",
          label: "← Июль 2026",
        }}
        nextMonthLink={{
          href: "/webinars?view=month&month=2026-09",
          label: "Сентябрь 2026 →",
        }}
      />,
    );
    const prev = screen.getByTestId("prev-month-link");
    expect(prev).toHaveAttribute("href", "/webinars?view=month&month=2026-07");
    expect(prev).toHaveTextContent("← Июль 2026");
    // The next link is unchanged and still present alongside it.
    expect(screen.getByTestId("next-month-link")).toHaveTextContent(
      "Сентябрь 2026 →",
    );
  });

  it("owner verdict #5: omits the prev-month link when not supplied (current/past month)", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[week([{ dateLabel: "1" }])]}
        nextMonthLink={{
          href: "/webinars?view=month&month=2026-08",
          label: "Август 2026 →",
        }}
      />,
    );
    expect(screen.queryByTestId("prev-month-link")).toBeNull();
    expect(screen.getByTestId("next-month-link")).toBeInTheDocument();
  });
});

describe("019 EARS-2 <MonthCalendarGrid> — the format of each pill", () => {
  const pills = [
    {
      href: "/e/a",
      time: "10:00",
      title: "Очная",
      format: "offline" as const,
      formatLabel: "Очно",
    },
    {
      href: "/e/b",
      time: "12:00",
      title: "Гибридная",
      format: "hybrid" as const,
      formatLabel: "Очно и онлайн",
    },
    {
      href: "/e/c",
      time: "14:00",
      title: "Онлайн",
      format: "online" as const,
      formatLabel: "Онлайн",
    },
  ];

  it("019 EARS-2: an outline pin marks in person, a filled pin hybrid, none online — each with the word for screen readers", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[week([{ dateLabel: "8", pills }])]}
      />,
    );
    const [offline, hybrid, online] = pills.map((pill) =>
      screen.getByRole("link", { name: new RegExp(pill.title) }),
    );
    expect(offline!.querySelector("svg")!.getAttribute("fill")).toBe("none");
    expect(hybrid!.querySelector("svg")!.getAttribute("fill")).toBe(
      "currentColor",
    );
    expect(online!.querySelector("svg")).toBeNull();
    expect(offline).toHaveAccessibleName(/^Очно, 10:00 ·\sОчная/);
    expect(hybrid).toHaveAccessibleName(/^Очно и онлайн, 12:00 ·\sГибридная/);
    expect(online).toHaveAccessibleName(/^Онлайн, 14:00 · Онлайн/);
  });

  it("019 EARS-2: the hidden words of a pill are positioned inside the grid's scroll box, so they never widen the page", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            { dateLabel: "8", pills: pills.map((p) => ({ ...p, live: true })) },
          ]),
        ]}
      />,
    );
    const hidden = document.querySelectorAll("a .sr-only");
    expect(hidden).toHaveLength(6);
    for (const word of hidden) {
      const scrollBox = word.closest(".overflow-x-auto");
      // `sr-only` is absolute: a scroll box clips it only when its containing
      // block is that box or sits inside it.
      const containingBlock = word.parentElement!.closest(".relative");
      expect(scrollBox).not.toBeNull();
      expect(scrollBox!.contains(containingBlock)).toBe(true);
    }
  });

  it("019 EARS-2: where a pin or the live dot narrows line 1, the title is bonded to what opens line 2, and the other pills keep their plain text", () => {
    const pill = (
      href: string,
      time: string,
      format: "offline" | "hybrid" | "online",
      live = false,
    ) => ({
      href,
      time,
      title: "Нейрохирургия позвоночника",
      format,
      formatLabel: "Формат",
      live,
    });
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                pill("/msk", "19:00 МСК", "offline"),
                pill("/east", "23:00 МСК+4", "hybrid"),
                pill("/live", "19:00 МСК", "offline", true),
                pill("/online", "23:00 МСК+4", "online"),
                pill("/online-live", "16:28 МСК+4", "online", true),
                pill("/online-live-msk", "16:28 МСК", "online", true),
                pill("/online-live-west", "16:28 МСК\u22128", "online", true),
                pill("/live-west", "16:28 МСК\u22128", "hybrid", true),
                pill("/west", "16:28 МСК\u22128", "hybrid"),
              ],
            },
          ]),
        ]}
      />,
    );
    const visibleText = (href: string) =>
      [...document.querySelector(`a[href="${href}"] > span`)!.childNodes]
        .filter((node) => !(node as Element).classList?.contains("sr-only"))
        .map((node) => node.textContent)
        .join("")
        .trim();
    // «\u00a0» is the bond.
    expect(visibleText("/msk")).toBe(
      "19:00 МСК ·\u00a0Нейрохирургия позвоночника",
    );
    // A zone that itself wraps to line 2 is bonded to the title as well.
    expect(visibleText("/east")).toBe(
      "23:00 МСК+4\u00a0·\u00a0Нейрохирургия позвоночника",
    );
    expect(visibleText("/live")).toBe(
      "19:00 МСК\u00a0·\u00a0Нейрохирургия позвоночника",
    );
    // Five characters fill line 1, so only «·» would be left to open line 2.
    expect(visibleText("/online")).toBe(
      "23:00 МСК+4 ·\u00a0Нейрохирургия позвоночника",
    );
    // The live dot alone pushes a «МСК±N» zone to line 2, but not «МСК».
    expect(visibleText("/online-live")).toBe(
      "16:28 МСК+4\u00a0·\u00a0Нейрохирургия позвоночника",
    );
    expect(visibleText("/online-live-msk")).toBe(
      "16:28 МСК · Нейрохирургия позвоночника",
    );
    // West of Moscow the sign is U+2212, which opens no line break, so the label
    // needs no wrapper of its own; the name stays as given.
    for (const href of ["/online-live-west", "/live-west", "/west"]) {
      expect(visibleText(href)).toBe(
        "16:28 МСК\u22128\u00a0·\u00a0Нейрохирургия позвоночника",
      );
      expect(document.querySelector(`a[href="${href}"]`)).toHaveAccessibleName(
        /Формат, 16:28 МСК\u22128\s·\sНейро/,
      );
    }
    // A text space between the pin and the time would widen the pin's own gap;
    // the words for screen readers stay parted from the time all the same.
    const live = document.querySelector('a[href="/live"]')!;
    expect(live.querySelector("svg")!.nextSibling!.textContent).toMatch(/^19/);
    expect(live).toHaveAccessibleName(/^В эфире Формат, 19:00 МСК\s·/);
  });

  it("004 EARS-24: an in-person pill has no zone and a cancelled one or a part-hour zone has lines more", () => {
    const pill = (href: string, time: string, cancelled = false) => ({
      href,
      time,
      title: cancelled ? "Отменено · Шов мениска" : "Шов мениска",
      cancelled,
    });
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={LEGEND}
        weeks={[
          week([
            {
              dateLabel: "8",
              pills: [
                pill("/city", "10:00"),
                pill("/kolkata", "21:30 МСК+2:30"),
                pill("/phoenix", "09:30 МСК\u221210"),
                pill("/cancelled", "10:00", true),
                pill("/cancelled-east", "02:30 МСК+7", true),
              ],
            },
          ]),
        ]}
      />,
    );
    const run = (href: string) =>
      document.querySelector(`a[href="${href}"] > span`)!;
    expect(run("/city")).toHaveTextContent("10:00 · Шов мениска");
    expect(run("/city")).toHaveClass("line-clamp-2");
    expect(run("/kolkata")).toHaveClass("line-clamp-3");
    expect(run("/phoenix")).toHaveClass("line-clamp-3");
    expect(run("/cancelled")).toHaveClass("line-clamp-3");
    expect(run("/cancelled-east")).toHaveClass("line-clamp-4");
  });

  it("019 EARS-2: the legend adds the in-person and hybrid icons after the past entry", () => {
    render(
      <MonthCalendarGrid
        weekdays={WEEKDAYS}
        liveLabel="В эфире"
        legend={{ ...LEGEND, offline: "Очно", hybrid: "Очно и онлайн" }}
        weeks={[week([{ dateLabel: "8" }])]}
      />,
    );
    const legend = screen.getByTestId("grid-legend");
    const entries = [...legend.children].map((entry) => entry.textContent);
    expect(entries).toEqual([
      LEGEND.live,
      LEGEND.planned,
      LEGEND.past,
      "Очно",
      "Очно и онлайн",
    ]);
    expect(legend.querySelectorAll("svg")).toHaveLength(2);
  });
});
