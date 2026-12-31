import { describe, expect, it } from "vitest";

import {
  monthPillPlan,
  noPastYetReason,
  overflowDayFeeds,
  pillClassOf,
  shownDayOf,
} from "./month-pills.js";

/** An entry at a МСК wall-clock time (`YYYY-MM-DDTHH:MM`). */
const at = (msk: string, state: string, slug = `${state}-${msk}`) => ({
  id: slug,
  participationFormat: "online",
  venueTimeZone: null,
  slug,
  state,
  startsAt: new Date(`${msk}:00+03:00`).toISOString(),
});

describe("#4349 month pill plan (004 EARS-19, the product's capDayEntries)", () => {
  it("renders live first, then the read's order, at most three a day", () => {
    const plan = monthPillPlan(
      [
        at("2026-11-30T10:00", "published", "p1"),
        at("2026-11-30T08:13", "live", "l1"),
        at("2026-11-30T12:00", "published", "p2"),
        at("2026-11-30T14:00", "published", "p3"),
      ],
      "2026-11-30",
    );
    const day = plan.days.get("2026-11-30")!;
    expect(day.visible.map((e) => e.slug)).toEqual(["l1", "p1", "p2"]);
    expect(day.classes).toEqual(["live", "planned", "planned"]);
    expect(day.overflow).toBe(1);
  });

  it("names why a month's last day renders no planned pill: the planned эфиры sit behind today's live rooms", () => {
    // The 2026-11-30 stage seed (08:33 МСК): three Academy live rooms today,
    // every planned эфир of November also today, the past behind it.
    const plan = monthPillPlan(
      [
        at("2026-11-27T11:00", "ended"),
        at("2026-11-28T11:00", "ended"),
        at("2026-11-30T07:48", "live"),
        at("2026-11-30T08:13", "live"),
        at("2026-11-30T08:18", "live"),
        at("2026-11-30T11:39", "published"),
        at("2026-11-30T16:00", "published"),
      ],
      "2026-11-30",
    );
    expect(plan.counts).toEqual({ live: 3, planned: 0, past: 2 });
    expect(plan.absent.planned).toBe(
      "every planned entry sits behind the three-pill cap of 2026-11-30",
    );
    expect(plan.absent.live).toBeNull();
    expect(plan.absent.past).toBeNull();
  });

  it("demands the planned pill whenever a later day of the month carries one", () => {
    const plan = monthPillPlan(
      [
        at("2026-11-26T11:00", "ended"),
        at("2026-11-27T07:48", "live"),
        at("2026-11-27T08:13", "live"),
        at("2026-11-27T08:18", "live"),
        at("2026-11-27T11:39", "published"),
        at("2026-11-28T10:00", "published"),
      ],
      "2026-11-27",
    );
    expect(plan.counts.planned).toBe(1);
    expect(plan.absent.planned).toBeNull();
  });

  it("gives a past day's pill and an ended pill of today the past class", () => {
    expect(pillClassOf(at("2026-11-29T11:00", "published"), "2026-11-30")).toBe(
      "past",
    );
    expect(pillClassOf(at("2026-11-30T07:00", "ended"), "2026-11-30")).toBe(
      "past",
    );
    expect(pillClassOf(at("2026-11-30T19:00", "published"), "2026-11-30")).toBe(
      "planned",
    );
    expect(pillClassOf(at("2026-11-29T23:00", "live"), "2026-11-30")).toBe(
      "live",
    );
  });

  it("gives a future cancelled event's pill the muted past class (004 EARS-21)", () => {
    expect(pillClassOf(at("2026-12-05T19:39", "cancelled"), "2026-11-30")).toBe(
      "past",
    );
  });
});

describe("#4372 a month with no past entry yet (004 EARS-15)", () => {
  // The 2026-12-01 stage seed (06:45 МСК): today's live rooms and the month's
  // planned эфиры, nothing of December has ended yet.
  const firstMorning = [
    at("2026-12-01T00:00", "live", "l1"),
    at("2026-12-01T06:30", "live", "l2"),
    at("2026-12-01T12:45", "published", "p1"),
    at("2026-12-02T10:00", "published", "p2"),
  ];

  it("names the month's first day before any of its эфиры has ended", () => {
    expect(noPastYetReason(firstMorning, "2026-12-01", "2026-12")).toMatch(
      /2026-12-01 is the month's first day/u,
    );
  });

  it("excuses no other day of the month", () => {
    const secondDay = firstMorning.map((entry) => ({
      ...entry,
      startsAt: new Date(
        new Date(entry.startsAt).getTime() + 86_400_000,
      ).toISOString(),
    }));
    expect(noPastYetReason(secondDay, "2026-12-02", "2026-12")).toBeNull();
    // Today is the 1st, but the calendar shows another month.
    expect(noPastYetReason(firstMorning, "2026-12-01", "2027-01")).toBeNull();
  });

  it("is null once an entry of the month is past", () => {
    const ended = [...firstMorning, at("2026-12-01T00:00", "ended", "e1")];
    expect(noPastYetReason(ended, "2026-12-01", "2026-12")).toBeNull();
  });
});

describe("#4630 the overflow day's entries in the «Будущие» and «Прошедшие» feeds (004 EARS-7, EARS-21)", () => {
  // The 2026-12-09 stage main red: a drive-made event cancelled from
  // `published`, starting at 04:00 МСК today, read at 11:45 МСК.
  const now = new Date("2026-12-09T11:45:00+03:00");
  const today = [
    at("2026-12-09T04:00", "cancelled", "c-started"),
    at("2026-12-09T09:00", "ended", "e1"),
    at("2026-12-09T11:30", "live", "l1"),
    at("2026-12-09T15:00", "published", "p1"),
    at("2026-12-09T18:00", "cancelled", "c-ahead"),
  ];
  const slugs = (entries: readonly { slug: string }[]) =>
    entries.map((entry) => entry.slug);

  it("EARS-21: a cancelled event is in «Будущие» only while its start is in the future", () => {
    const feeds = overflowDayFeeds(today, "2026-12-09", "2026-12-09", now);
    expect(slugs(feeds.upcoming)).toEqual(["l1", "p1", "c-ahead"]);
    // «Прошедшие» lists what took place — never a cancelled event.
    expect(slugs(feeds.past)).toEqual(["e1"]);
  });

  it("EARS-21: a past day lives wholly in «Прошедшие», its cancelled events excluded", () => {
    const feeds = overflowDayFeeds(today, "2026-12-09", "2026-12-10", now);
    expect(feeds.upcoming).toEqual([]);
    expect(slugs(feeds.past)).toEqual(["e1", "l1", "p1"]);
  });
});

describe("#2547 the day an entry stands on (004 EARS-12)", () => {
  // 08:00 on 1 December in Петропавловск-Камчатский.
  const entry = {
    ...at("2026-11-30T23:00", "published"),
    participationFormat: "offline",
    venueTimeZone: "Asia/Kamchatka",
  };
  it("in person: the date of the city; without a city and in every other format: Moscow's", () => {
    expect(shownDayOf(entry)).toBe("2026-12-01");
    expect(shownDayOf({ ...entry, venueTimeZone: null })).toBe("2026-11-30");
    expect(shownDayOf({ ...entry, participationFormat: "hybrid" })).toBe(
      "2026-11-30",
    );
  });
});
