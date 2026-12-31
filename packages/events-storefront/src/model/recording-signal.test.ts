import type { EventPlayback, RecordingProjection } from "@ds/schemas";
import { describe, expect, it } from "vitest";
import {
  formatReadinessDay,
  resolveRecordingPlaque,
  resolvePlayerCard,
  resolveRecordingSignal,
} from "./recording-signal";

/** The api's projection shape, with only the field under test varied. */
function projection(
  over: Partial<RecordingProjection> = {},
): RecordingProjection {
  return {
    state: "preparing",
    primaryKind: null,
    secondaryKind: null,
    posterUrl: null,
    expectedBy: null,
    durationSec: null,
    ...over,
  } as RecordingProjection;
}

describe("014 EARS-4 — the post-live recording signal", () => {
  it("014 EARS-4.1: a published montage on an ended event reads as available, labelled by the kind a viewer would actually get", () => {
    expect(
      resolveRecordingSignal(
        projection({
          state: "montage",
          primaryKind: "edited",
          secondaryKind: "raw",
        }),
        "ended",
      ),
    ).toEqual({ badgeKey: "available", available: true, kindKey: "edited" });
  });

  it("014 EARS-4.2: a raw-only recording is still AVAILABLE — it is labelled «оригинал», never downgraded to «готовится»", () => {
    expect(
      resolveRecordingSignal(
        projection({ state: "raw-only", primaryKind: "raw" }),
        "ended",
      ),
    ).toEqual({ badgeKey: "available", available: true, kindKey: "raw" });
  });

  it("014 EARS-4.3: nothing published yet reads as preparing, and prints NO kind label (there is no recording to name)", () => {
    expect(resolveRecordingSignal(projection(), "ended")).toEqual({
      badgeKey: "preparing",
      available: false,
      kindKey: null,
    });
  });

  it("014 EARS-4.4: an upcoming or live event stays silent — a recording signal would contradict the lifecycle the rest of the page reads", () => {
    const published = projection({ state: "montage", primaryKind: "edited" });
    expect(resolveRecordingSignal(published, "upcoming")).toBeNull();
    expect(resolveRecordingSignal(published, "live")).toBeNull();
  });

  it("014 EARS-4.5: a hidden event stays silent — 004 EARS-5's «скрыт» notice owns that render alone, with no competing second message", () => {
    expect(
      resolveRecordingSignal(
        projection({ state: "montage", primaryKind: "edited" }),
        "hidden",
      ),
    ).toBeNull();
  });

  it("014 EARS-4.6: the readiness date never rides the BADGE signal — the hero badge says «Запись готовится» and nothing more; the date belongs to the EARS-7 plaque", () => {
    const signal = resolveRecordingSignal(
      projection({ expectedBy: "2026-07-18" }),
      "ended",
    );
    expect(signal).toEqual({
      badgeKey: "preparing",
      available: false,
      kindKey: null,
    });
    expect(JSON.stringify(signal)).not.toContain("2026");
  });
});

describe("014 EARS-7 — the «запись готовится» plaque projection", () => {
  it("014 EARS-7.1: an ended event with nothing published yet and a committed day carries that day, formatted for a Russian reader", () => {
    expect(
      resolveRecordingPlaque(projection({ expectedBy: "2026-07-18" }), "ended"),
    ).toEqual({ expectedByLabel: "18 июля 2026" });
  });

  it("014 EARS-7.2: no committed day yields NO label — the page then speaks the date-free line instead of inventing an estimate", () => {
    expect(
      resolveRecordingPlaque(projection({ expectedBy: null }), "ended"),
    ).toEqual({ expectedByLabel: null });
  });

  it("014 EARS-7.3: publishing CLEARS the plaque — a montage and a raw-only recording both end the promise, with no timer or cached flag to go stale", () => {
    expect(
      resolveRecordingPlaque(
        projection({
          state: "montage",
          primaryKind: "edited",
          expectedBy: "2026-07-18",
        }),
        "ended",
      ),
    ).toBeNull();
    expect(
      resolveRecordingPlaque(
        projection({ state: "raw-only", primaryKind: "raw" }),
        "ended",
      ),
    ).toBeNull();
  });

  it("014 EARS-7.4: the plaque exists only on an ENDED event — an upcoming, live, or hidden page never promises a recording", () => {
    const preparing = projection({ expectedBy: "2026-07-18" });
    for (const status of ["upcoming", "live", "hidden"] as const) {
      expect(resolveRecordingPlaque(preparing, status)).toBeNull();
    }
  });

  it("014 EARS-7.5: the day always states its year (020 EARS-2, #5214)", () => {
    expect(formatReadinessDay("2027-07-18")).toBe("18 июля 2027");
    expect(formatReadinessDay("2026-01-09")).toBe("9 января 2026");
    expect(formatReadinessDay("2026-12-31")).toBe("31 декабря 2026");
  });

  it("014 EARS-7.6: the day is read as CALENDAR FIELDS — a day near either edge of UTC keeps the day the operator committed to, never shifted by a timezone", () => {
    // Parsed through `new Date()` in a westward zone these would render as the
    // previous day — a silently wrong promise, which is worse than none.
    expect(formatReadinessDay("2026-07-01")).toBe("1 июля 2026");
    expect(formatReadinessDay("2026-08-31")).toBe("31 августа 2026");
  });

  it("014 EARS-7.7: an absent or malformed day yields no label rather than a broken string on the page", () => {
    expect(formatReadinessDay(null)).toBeNull();
    expect(formatReadinessDay("")).toBeNull();
    expect(formatReadinessDay("скоро")).toBeNull();
    expect(formatReadinessDay("2026-13-01")).toBeNull();
  });
});

describe("014 EARS-5 — which of the four things the player card holds", () => {
  const montage = projection({
    state: "montage",
    primaryKind: "edited",
    secondaryKind: "raw",
  });
  const source = {
    primary: {
      kind: "edited",
      provider: "rutube",
      embedRef: "abc123",
      posterRef: null,
      durationSec: null,
    },
    secondary: null,
  } satisfies EventPlayback;

  it("014 EARS-5.1: a GUEST on a published recording gets the login gate — never a source, never an empty card", () => {
    expect(resolvePlayerCard(montage, "ended", false, null)).toEqual({
      mode: "gate",
      kindKey: "edited",
    });
  });

  it("014 EARS-5.2: a signed-in doctor gets the player, fed the provider + ref from the AUTHENTICATED read", () => {
    expect(resolvePlayerCard(montage, "ended", true, source)).toEqual({
      mode: "player",
      kindKey: "edited",
      provider: "rutube",
      embedRef: "abc123",
    });
  });

  it("014 EARS-5.3: `preparing` is the plaque for guest AND doctor alike — the gate must not promise a recording that does not exist", () => {
    const preparing = projection({
      state: "preparing",
      expectedBy: "2026-07-18",
    });
    const nulls = { primary: null, secondary: null } as EventPlayback;
    expect(resolvePlayerCard(preparing, "ended", false, null)).toEqual({
      mode: "plaque",
      expectedByLabel: "18 июля 2026",
    });
    expect(resolvePlayerCard(preparing, "ended", true, nulls)).toEqual({
      mode: "plaque",
      expectedByLabel: "18 июля 2026",
    });
  });

  it("014 EARS-5.4: a signed-in doctor whose authenticated read carries no playable source gets the honest unavailability message, never a frame with nothing behind it", () => {
    expect(
      resolvePlayerCard(montage, "ended", true, {
        primary: null,
        secondary: null,
      } as EventPlayback),
    ).toEqual({ mode: "unavailable", kindKey: "edited" });
    // The read itself failing (401 after an expired session, a 404) collapses to
    // the same honest message rather than a blank card.
    expect(resolvePlayerCard(montage, "ended", true, null)).toEqual({
      mode: "unavailable",
      kindKey: "edited",
    });
  });

  it("014 EARS-5.5: the player card exists only on an ENDED event — upcoming, live and hidden render no card at all", () => {
    for (const status of ["upcoming", "live", "hidden"] as const) {
      expect(resolvePlayerCard(montage, status, true, source)).toBeNull();
      expect(resolvePlayerCard(montage, status, false, null)).toBeNull();
    }
  });
});
