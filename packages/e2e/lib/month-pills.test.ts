import { describe, expect, it } from "vitest";

import { monthPillPlan, pillClassOf } from "./month-pills.js";

/** An entry at a МСК wall-clock time (`YYYY-MM-DDTHH:MM`). */
const at = (msk: string, state: string, slug = `${state}-${msk}`) => ({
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
});
