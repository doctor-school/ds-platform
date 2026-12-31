import { describe, expect, it } from "vitest";
import type { MonthBroadcastEntry } from "@ds/schemas";

import { buildMonthGrid } from "./month-grid";
import {
  agendaDaysOf,
  defaultAgendaDay,
  defaultDisplayedMonth,
  dotWeeksOf,
  gridWeeksOf,
  pickerYearsOf,
} from "./month-view";

const EFIR = { one: "эфир", few: "эфира", many: "эфиров" };
const EVENT = { one: "событие", few: "события", many: "событий" };
const today = "2026-10-08";
const links = {
  event: (slug: string) => `/events/${slug}`,
  day: (iso: string) => `/events?day=${iso}`,
};
const entry = (
  i: number,
  startsAt: string,
  state: MonthBroadcastEntry["state"] = "published",
  participationFormat: MonthBroadcastEntry["participationFormat"] = "online",
  venue: { city: string; zone: string } | null = null,
): MonthBroadcastEntry => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  slug: `e${i}`,
  title: `Событие ${i}`,
  school: "Школа",
  startsAt,
  state,
  participationFormat,
  venueCity: venue?.city ?? null,
  venueTimeZone: venue?.zone ?? null,
});
const MSK = "Europe/Moscow";

const busyDay = [
  entry(1, "2026-10-20T09:00:00.000Z"),
  entry(2, "2026-10-20T10:00:00.000Z"),
  entry(3, "2026-10-20T11:00:00.000Z"),
  entry(4, "2026-10-20T12:00:00.000Z", "live"),
  entry(5, "2026-10-20T13:00:00.000Z"),
];

describe("the month view (rows 53–55)", () => {
  it("NEW: ≥1024 — ≤3 pills «time zone · title» live first, «+N ещё» into that day of the feed, today outlined, past muted (row 53)", () => {
    const grid = buildMonthGrid({
      month: "2026-10",
      entries: [...busyDay, entry(6, "2026-10-01T09:00:00.000Z", "ended")],
      today,
    });
    const cells = gridWeeksOf(grid, links, MSK).flat();
    const day20 = cells.find((cell) => cell.dateLabel === "20")!;
    expect(day20.pills).toHaveLength(3);
    expect(day20.pills![0]).toMatchObject({
      live: true,
      time: "15:00 МСК",
      title: "Событие 4",
      href: "/events/e4",
    });
    expect(day20.more).toEqual({
      href: "/events?day=2026-10-20",
      label: "+2 ещё",
    });
    const todayCell = cells.find((cell) => cell.today)!;
    expect(todayCell.dateLabel).toBe("8 · сегодня");
    const first = cells.find((cell) => cell.dateLabel === "1" && cell.pills)!;
    expect(first.mutedDate).toBe(true);
    expect(first.pills![0]!.past).toBe(true);
  });

  it("NEW: month pills and agenda rows state the time in the viewer's zone", () => {
    const grid = buildMonthGrid({
      month: "2026-10",
      entries: [
        entry(1, "2026-10-20T09:00:00.000Z"),
        entry(2, "2026-10-20T10:00:00.000Z", "published", "offline"),
      ],
      today,
    });
    const zone = "Asia/Yekaterinburg";
    const day20 = gridWeeksOf(grid, links, zone)
      .flat()
      .find((cell) => cell.dateLabel === "20")!;
    // Online follows the viewer; in person without a city keeps МСК — the feed
    // card rule (004), the cell without its label — in the order of the times shown.
    expect(day20.pills!.map((pill) => pill.time)).toEqual([
      "13:00",
      "14:00 МСК+2",
    ]);
    const rows = agendaDaysOf(grid, links, EVENT, zone)[20]!.rows;
    expect(rows.map((row) => row.time)).toEqual(["13:00 МСК", "14:00 МСК+2"]);
  });

  it("NEW: below 1024 — dots per day and the agenda of the tapped day, its aria label in the host noun (row 55)", () => {
    const grid = buildMonthGrid({ month: "2026-10", entries: busyDay, today });
    const day20 = dotWeeksOf(grid, EFIR)
      .flat()
      .find((cell) => cell.inMonth && cell.day === 20)!;
    expect(day20.dots).toEqual(["live", "event", "event"]);
    expect(day20.ariaLabel).toMatch(/, 5 эфиров$/);
    const agenda = agendaDaysOf(grid, links, EVENT, MSK);
    expect(agenda[20]!.rows).toHaveLength(5);
    // 004 EARS-12 — the agenda heading carries the year; the cell, under the
    // heading of its month, does not.
    expect(agenda[20]!.title).toBe("20 октября 2026, вторник");
    expect(agenda[8]!.title).toBe("8 октября 2026, четверг · сегодня");
    expect(day20.ariaLabel).toBe("20 октября, вторник, 5 эфиров");
    expect(agenda[20]!.rows.find((row) => row.live)?.liveLabel).toBe("В эфире");
    expect(agenda[21]!.emptyText).toBe("В этот день событий нет");
    expect(defaultAgendaDay(grid)).toBe(8);
    expect(
      defaultAgendaDay(
        buildMonthGrid({
          month: "2026-12",
          entries: [entry(7, "2026-12-03T09:00:00.000Z")],
          today,
        }),
      ),
    ).toBe(3);
  });

  it("NEW: the picker states each month's count, «архив» for an empty past month, and links every other month (row 54)", () => {
    const years = pickerYearsOf(
      [
        [
          "2026",
          [
            { month: 10, count: 2 },
            { month: 11, count: 0 },
          ],
        ],
      ],
      "2026-10",
      EFIR,
      (month) => `/webinars?view=month&month=${month}`,
      today,
    );
    const months = years[0]!.months;
    expect(months[9]).toMatchObject({
      note: "2 эфира",
      current: true,
      muted: false,
    });
    expect(months[9]!.href).toBeUndefined();
    expect(months[10]).toMatchObject({
      note: "нет эфиров",
      muted: true,
      href: "/webinars?view=month&month=2026-11",
    });
    expect(months[0]!.note).toBe("архив");
  });
});

describe("NEW: defaultDisplayedMonth — the month the view opens on without an explicit `month` (#2768)", () => {
  const read = (startsAt: readonly string[]) =>
    ({
      ok: true,
      value: { today, cards: startsAt.map((iso) => ({ startsAt: iso })) },
    }) as unknown as Parameters<typeof defaultDisplayedMonth>[0];

  it("«Прошедшие» opens on the month of the latest past event the (faceted) feed read holds", () => {
    expect(
      defaultDisplayedMonth(
        read(["2026-08-03T09:00:00.000Z", "2026-07-30T09:00:00.000Z"]),
        "past",
        today,
      ),
    ).toBe("2026-08");
  });

  it("the latest event's month is the МСК month: 31 July 22:00 UTC is already August", () => {
    expect(
      defaultDisplayedMonth(read(["2026-07-31T22:00:00.000Z"]), "past", today),
    ).toBe("2026-08");
  });

  it("«Прошедшие» with no past event, or a failed read, opens on the current month", () => {
    expect(defaultDisplayedMonth(read([]), "past", today)).toBe("2026-10");
    expect(defaultDisplayedMonth({ ok: false }, "past", today)).toBe("2026-10");
  });

  it("«Будущие» keeps opening on the current month", () => {
    expect(
      defaultDisplayedMonth(
        read(["2026-12-01T09:00:00.000Z"]),
        "upcoming",
        today,
      ),
    ).toBe("2026-10");
  });
});

describe("004 EARS-21 — a cancelled event on the month grid, dot grid and agenda", () => {
  const cancelledDay = [
    entry(1, "2026-10-21T09:00:00.000Z", "cancelled"),
    entry(2, "2026-10-21T12:00:00.000Z"),
  ];
  const grid = buildMonthGrid({
    month: "2026-10",
    today,
    entries: cancelledDay,
  });

  it("004 EARS-21: the grid keeps the cancelled pill on its day, muted, «Отменено · title», linking its page", () => {
    const cell = gridWeeksOf(grid, links, MSK)
      .flat()
      .find((c) => c.dateLabel === "21")!;
    expect(cell.pills).toHaveLength(2);
    expect(cell.pills![0]).toMatchObject({
      href: "/events/e1",
      title: "Отменено · Событие 1",
      live: false,
      past: true,
    });
    expect(cell.pills![1]).toMatchObject({ title: "Событие 2", past: false });
  });

  it("004 EARS-21: the dot grid draws the cancelled event as a muted dot and names it in the day's label", () => {
    const cell = dotWeeksOf(grid, EVENT)
      .flat()
      .find((c) => c.inMonth && c.day === 21)!;
    expect(cell.dots).toEqual(["past", "event"]);
    expect(cell.ariaLabel).toContain("2 события");
    expect(cell.ariaLabel).toContain("отменено: 1");
  });

  it("004 EARS-21: the selected-day agenda lists the cancelled row marked, with no live signal", () => {
    const day = agendaDaysOf(grid, links, EVENT, MSK)[21]!;
    expect(day.rows[0]).toMatchObject({
      title: "Отменено · Событие 1",
      live: false,
      href: "/events/e1",
    });
  });
});

describe("019 EARS-2 — the format on the month grid and the agenda", () => {
  it("019 EARS-2: pills carry the format and its word; agenda rows its mark", () => {
    const grid = buildMonthGrid({
      month: "2026-10",
      entries: [
        entry(1, "2026-10-20T09:00:00.000Z", "published", "offline"),
        entry(2, "2026-10-20T10:00:00.000Z", "published", "hybrid"),
        entry(3, "2026-10-20T11:00:00.000Z"),
      ],
      today,
    });
    const day20 = gridWeeksOf(grid, links, MSK)
      .flat()
      .find((cell) => cell.dateLabel === "20")!;
    expect(day20.pills!.map((pill) => [pill.format, pill.formatLabel])).toEqual(
      [
        ["offline", "Очно"],
        ["hybrid", "Очно и онлайн"],
        ["online", "Онлайн"],
      ],
    );
    expect(
      agendaDaysOf(grid, links, EVENT, MSK)[20]!.rows.map(
        (row) => row.formatMark,
      ),
    ).toEqual([
      { format: "offline", label: "Очно", city: null },
      { format: "hybrid", label: "Очно и онлайн", city: null },
      { format: "online", label: "Онлайн", city: null },
    ]);
  });
});

describe("in-person events in the month (004 EARS-12, EARS-24, #2547)", () => {
  const novosibirsk = { city: "Новосибирск", zone: "Asia/Novosibirsk" };
  const moscow = { city: "Москва", zone: "Europe/Moscow" };
  const kamchatka = { city: "Елизово", zone: "Asia/Kamchatka" };
  const grid = buildMonthGrid({
    month: "2026-10",
    entries: [
      // 12:30 in Новосибирск, an earlier instant than 10:00 in Москва.
      entry(1, "2026-10-20T05:30:00.000Z", "published", "offline", novosibirsk),
      entry(2, "2026-10-20T07:00:00.000Z", "published", "offline", moscow),
      entry(3, "2026-10-20T15:00:00.000Z", "live"),
      // 08:00 on the 22nd in Камчатка, 23:00 on the 21st in Moscow.
      entry(4, "2026-10-21T20:00:00.000Z", "published", "offline", kamchatka),
    ],
    today,
  });

  it("004 EARS-24: the cell shows an in-person time without the zone label, ordered live first and then by the time shown", () => {
    const cells = gridWeeksOf(grid, links, MSK).flat();
    const pills = cells.find((cell) => cell.dateLabel === "20")!.pills!;
    expect(pills.map((pill) => pill.time)).toEqual([
      "18:00 МСК",
      "10:00",
      "12:30",
    ]);
  });

  it("004 EARS-12: the agenda keeps the label and names the city, the same for every viewer", () => {
    for (const zone of [MSK, "Asia/Vladivostok", "America/New_York"]) {
      const rows = agendaDaysOf(grid, links, EVENT, zone)[20]!.rows;
      expect(rows.slice(1).map((row) => row.time)).toEqual([
        "10:00 МСК",
        "12:30 МСК+4",
      ]);
      expect(rows[2]!.formatMark).toMatchObject({ city: "Новосибирск" });
    }
  });

  it("004 EARS-12: an in-person event stands on the date of its city", () => {
    const byDay = Object.fromEntries(
      grid.weeks
        .flat()
        .filter((cell) => cell.inMonth)
        .map((cell) => [cell.day, cell.entries.map((item) => item.slug)]),
    );
    expect(byDay[21]).toEqual([]);
    expect(byDay[22]).toEqual(["e4"]);
  });

  it("004 EARS-12: an online pill moves inside its day when the viewer's time changes", () => {
    // 09:00 МСК is 16:00 in Владивосток: after 10:00 there, before it in Moscow.
    const mixed = buildMonthGrid({
      month: "2026-10",
      entries: [
        entry(1, "2026-10-20T06:00:00.000Z"),
        entry(2, "2026-10-20T07:00:00.000Z", "published", "offline", moscow),
      ],
      today,
    });
    const slugs = (zone: string) =>
      gridWeeksOf(mixed, links, zone)
        .flat()
        .find((cell) => cell.dateLabel === "20")!
        .pills!.map((pill) => pill.href);
    expect(slugs(MSK)).toEqual(["/events/e1", "/events/e2"]);
    expect(slugs("Asia/Vladivostok")).toEqual(["/events/e2", "/events/e1"]);
  });
});
