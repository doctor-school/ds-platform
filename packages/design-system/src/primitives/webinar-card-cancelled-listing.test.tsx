import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WebinarCard } from "./webinar-card";

afterEach(cleanup);

/**
 * 004 EARS-21 (#4435) — the listing side of the shared cancelled card mark.
 * The mark itself is pinned in `webinar-card.test.tsx` (shared with 020
 * EARS-31, #4437); this file pins what a date-ordered public list relies on:
 * the badge is the card's one status, the title still opens the cancelled
 * page, and an uncancelled card carries no mark at all.
 */

const BASE = {
  href: "/webinars/ahilles-plastika",
  time: "19:00",
  tzLabel: "МСК",
  dateLabel: "16 июля · ср",
  school: "Школа травматологии и ортопедии",
  title: "Пластика ахиллова сухожилия: разбор клинических случаев",
  specialties: ["Травматология", "Ортопедия"],
  speakers: [{ name: "Анна Соколова" }],
};

describe("004 EARS-21 WebinarCard — a cancelled event keeps its listing slot, marked", () => {
  it("004 EARS-21: the cancelled badge is the plate's one status and the title still links to the event page", () => {
    const { container } = render(
      <WebinarCard
        {...BASE}
        cancelled
        cancelledLabel="Отменено"
        live
        liveLabel="В эфире"
      />,
    );
    const plate = container.querySelector("[data-time-plate]") as HTMLElement;
    const badge = within(plate).getByRole("status");
    expect(badge.textContent).toBe("Отменено");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    const link = screen.getByRole("link", { name: BASE.title });
    expect(link.getAttribute("href")).toBe(BASE.href);
  });

  it("004 EARS-21: an uncancelled card carries no cancelled mark", () => {
    const { container } = render(<WebinarCard {...BASE} />);
    const card = container.querySelector("[data-webinar-card]")!;
    expect(card.hasAttribute("data-cancelled")).toBe(false);
    expect(container.querySelector("[data-cancelled-badge]")).toBeNull();
    expect(screen.getByText("19:00").className).not.toContain("line-through");
  });
});
