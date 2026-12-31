import { describe, expect, it } from "vitest";

import { orderedForViewer, type ShownCard } from "./shown-order.js";

const card = (id: string, startsAt: string, more: Partial<ShownCard> = {}) => ({
  id,
  startsAt,
  state: "published",
  format: "online",
  venueTimeZone: null,
  ...more,
});
const ids = (cards: readonly ShownCard[]) => cards.map(({ id }) => id);

describe("orderedForViewer (004 EARS-12)", () => {
  // 18:00 in Moscow, whoever looks; 19:30 in Moscow and 16:30 in UTC.
  const hall = card("hall", "2027-01-20T15:00:00.000Z", { format: "offline" });
  const hybrid = card("hybrid", "2027-01-20T16:30:00.000Z", {
    format: "hybrid",
  });
  // 10:00 in Vladivostok, the earliest instant of the day.
  const east = card("east", "2027-01-20T00:00:00.000Z", {
    format: "offline",
    venueTimeZone: "Asia/Vladivostok",
  });
  // 09:00 in Moscow, after `east` by the instant.
  const morning = card("morning", "2027-01-20T06:00:00.000Z", {
    format: "offline",
  });

  it("orders a day by the time each card shows to its viewer, not by the instant", () => {
    const all = [hybrid, hall, east, morning];
    expect(ids(orderedForViewer(all, "Europe/Moscow"))).toEqual([
      "morning",
      "east",
      "hall",
      "hybrid",
    ]);
    expect(ids(orderedForViewer(all, "UTC"))).toEqual([
      "morning",
      "east",
      "hybrid",
      "hall",
    ]);
  });

  it("puts a live event first in its day and reverses «Прошедшие»", () => {
    const live = { ...hybrid, state: "live" };
    const next = card("next", "2027-01-21T06:00:00.000Z");
    const all = [next, hall, live];
    expect(ids(orderedForViewer(all, "Europe/Moscow"))).toEqual([
      "hybrid",
      "hall",
      "next",
    ]);
    expect(ids(orderedForViewer(all, "Europe/Moscow", true))).toEqual([
      "next",
      "hall",
      "hybrid",
    ]);
  });
});
