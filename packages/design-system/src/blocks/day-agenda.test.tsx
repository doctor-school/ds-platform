import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DayAgenda } from "./day-agenda";

afterEach(cleanup);

/**
 * `<DayAgenda>` (004 EARS-19) — the selected-day event list. Presentation-only;
 * the harness asserts each row links to its event page, a live row shows the
 * app-supplied «LIVE» badge (text, not colour-only), and an empty day renders the
 * app-chosen note instead of rows.
 */
describe("<DayAgenda>", () => {
  it("renders rows linking to the event page, with a live badge on a live row", () => {
    render(
      <DayAgenda
        title="7 июля, вторник · сегодня"
        emptyText="В этот день эфиров нет"
        rows={[
          {
            href: "/webinars/l",
            time: "19:00",
            school: "Школа кардиологии",
            title: "Прямой эфир",
            live: true,
            liveLabel: "LIVE",
          },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /Прямой эфир/ });
    expect(link).toHaveAttribute("href", "/webinars/l");
    expect(within(link).getByText("LIVE")).toBeInTheDocument();
    expect(within(link).getByText("19:00")).toBeInTheDocument();
  });

  it("renders the empty note when the day has no events", () => {
    render(
      <DayAgenda
        title="9 июля, четверг"
        rows={[]}
        emptyText="В этот день эфиров нет"
      />,
    );
    expect(screen.getByText("В этот день эфиров нет")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("019 EARS-2: a row carries its format mark — icon + word (+ city) — on a line above the school, online included", () => {
    render(
      <DayAgenda
        title="7 июля"
        emptyText=""
        rows={[
          {
            href: "/e/a",
            time: "10:00",
            school: "Школа кардиологии",
            title: "Очная",
            liveLabel: "LIVE",
            formatMark: { format: "offline", label: "Очно", city: "Казань" },
          },
          {
            href: "/e/b",
            time: "12:00",
            school: "Школа кардиологии",
            title: "Онлайн-разбор",
            liveLabel: "LIVE",
            formatMark: { format: "online", label: "Онлайн" },
          },
        ]}
      />,
    );
    const offline = screen.getByRole("link", { name: /Очная/ });
    const mark = offline.querySelector("[data-event-format-mark]")!;
    expect(mark.getAttribute("data-event-format-mark")).toBe("row");
    expect(mark.textContent).toBe("Очно · Казань");
    const school = within(offline).getByText("Школа кардиологии");
    expect(
      mark.compareDocumentPosition(school) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const online = screen.getByRole("link", { name: /Онлайн-разбор/ });
    expect(online.querySelector("[data-event-format-mark]")!.textContent).toBe(
      "Онлайн",
    );
  });

  it("019 EARS-2: the row mark takes the school eyebrow's ink", () => {
    render(
      <DayAgenda
        title="7 июля"
        emptyText=""
        rows={[
          {
            href: "/e/b",
            time: "12:00",
            school: "Школа кардиологии",
            title: "Онлайн-разбор",
            liveLabel: "LIVE",
            formatMark: { format: "online", label: "Онлайн" },
          },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /Онлайн-разбор/ });
    const mark = link.querySelector("[data-event-format-mark]")!;
    expect(mark.className).toContain("text-primary-action");
    expect(mark.className).not.toContain("text-foreground");
    expect(within(link).getByText("Школа кардиологии").className).toContain(
      "text-primary-action",
    );
  });
});
