import { describe, expect, it } from "vitest";
import { UpcomingBroadcastCardSchema } from "./events.schema.js";
import {
  ACADEMY_EVENT_FACETS_QUERY_CODEC,
  parseAcademyEventFacets,
  PastBroadcastCardSchema,
  PublicEventFacetOptionsSchema,
  PublicEventListingPageSchema,
  PublicEventListingQuerySchema,
} from "./public-listing.schema.js";

/**
 * Wave-2 entry gate §4.2 (PR 2.4) — the Academy listing read contract: the
 * horizon of the one codec (D2), the card's kind + format (D3) and the
 * colleagues' sign-up count (A2), all additive.
 */
describe("public event listing contract (wave-2 gate §4.2)", () => {
  const card = (over: Record<string, unknown> = {}) => ({
    id: "11111111-1111-4111-8111-111111111111",
    slug: "ortho",
    title: "Ортобиология",
    school: "Школа ортобиологии",
    startsAt: "2026-10-10T12:00:00.000Z",
    specialties: [],
    speakers: [],
    state: "published",
    kind: { id: "k1", slug: "vebinar", title: "Вебинар" },
    format: "online",
    venueCity: null,
    venueTimeZone: null,
    signUpCount: 3,
    ...over,
  });

  it("NEW: the card carries the event's kind and its format (D3)", () => {
    const parsed = UpcomingBroadcastCardSchema.safeParse(card());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.kind.slug).toBe("vebinar");
    expect(parsed.data.format).toBe("online");
    expect(
      UpcomingBroadcastCardSchema.safeParse(card({ kind: undefined })).success,
    ).toBe(false);
    expect(
      UpcomingBroadcastCardSchema.safeParse(card({ format: "radio" })).success,
    ).toBe(false);
  });

  it("NEW: the card carries the colleagues' sign-up count, a non-negative integer (A2)", () => {
    expect(UpcomingBroadcastCardSchema.safeParse(card()).success).toBe(true);
    expect(
      UpcomingBroadcastCardSchema.safeParse(card({ signUpCount: undefined }))
        .success,
    ).toBe(false);
    expect(
      UpcomingBroadcastCardSchema.safeParse(card({ signUpCount: -1 })).success,
    ).toBe(false);
  });

  it("019 EARS-19: a hidden registrant count is served as `null` on upcoming and past cards — never omitted", () => {
    expect(
      UpcomingBroadcastCardSchema.parse(card({ signUpCount: null }))
        .signUpCount,
    ).toBeNull();
    expect(
      PastBroadcastCardSchema.safeParse(
        card({
          signUpCount: null,
          state: "ended",
          recording: {
            state: "preparing",
            primaryKind: null,
            secondaryKind: null,
            posterUrl: null,
            expectedBy: null,
            durationSec: null,
          },
        }),
      ).success,
    ).toBe(true);
  });

  it("NEW: a past card carries the same kind, format and count fields", () => {
    const parsed = PastBroadcastCardSchema.safeParse(
      card({
        state: "ended",
        recording: {
          state: "preparing",
          primaryKind: null,
          secondaryKind: null,
          posterUrl: null,
          expectedBy: null,
          durationSec: null,
        },
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it("NEW: the listing query accepts the horizon (from, to) of the one codec (D2)", () => {
    const parsed = PublicEventListingQuerySchema.safeParse({
      timeframe: "upcoming",
      from: "2026-10-08",
      to: "2026-10-22",
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.from).toBe("2026-10-08");
    expect(parsed.data.to).toBe("2026-10-22");
    expect(
      PublicEventListingQuerySchema.safeParse({
        timeframe: "upcoming",
        to: "22.10.2026",
      }).success,
    ).toBe(false);
  });

  it("NEW: a bare tense read states no page size — it is the horizon read of the default extent, not a cursor page (D2, row 32)", () => {
    const bare = PublicEventListingQuerySchema.safeParse({ timeframe: "past" });
    expect(bare.success).toBe(true);
    if (!bare.success) return;
    expect(bare.data.limit).toBeUndefined();
    expect(bare.data.cursor).toBeUndefined();
    const paged = PublicEventListingQuerySchema.safeParse({
      timeframe: "past",
      limit: "1",
    });
    expect(paged.success && paged.data.limit).toBe(1);
  });

  it("NEW: the cursor stays accepted for other callers, but never beside a horizon", () => {
    expect(
      PublicEventListingQuerySchema.safeParse({
        timeframe: "upcoming",
        cursor: "abc",
      }).success,
    ).toBe(true);
    expect(
      PublicEventListingQuerySchema.safeParse({
        timeframe: "upcoming",
        cursor: "abc",
        to: "2026-10-22",
      }).success,
    ).toBe(false);
  });

  it("NEW: a horizon page echoes the applied horizon and the `count` «Показать ещё» writes", () => {
    const parsed = PublicEventListingPageSchema.safeParse({
      data: [card()],
      counts: { upcoming: 5, past: 0, upcomingSchools: 2, pastSchools: 0 },
      pagination: { nextCursor: null, hasMore: true },
      horizon: {
        today: "2026-10-08",
        from: "2026-10-08",
        to: "2026-10-22",
        nextCount: 20,
        nextFrom: null,
        remaining: 3,
        nextBatch: 2,
      },
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.horizon?.nextCount).toBe(20);
    // D10 — the api's today rides the horizon page; one without it is refused.
    expect(parsed.data.horizon?.today).toBe("2026-10-08");
    const { today: _today, ...noToday } = parsed.data.horizon!;
    expect(
      PublicEventListingPageSchema.safeParse({
        ...parsed.data,
        horizon: noToday,
      }).success,
    ).toBe(false);
  });

  it("NEW: the horizon echo past the served years still parses (#2831)", () => {
    const parsed = PublicEventListingPageSchema.safeParse({
      data: [card()],
      counts: { upcoming: 0, past: 1, upcomingSchools: 0, pastSchools: 1 },
      pagination: { nextCursor: null, hasMore: false },
      horizon: {
        today: "2026-10-08",
        from: "1899-12-31",
        to: "3000-01-01",
        nextCount: null,
        nextFrom: null,
        remaining: 0,
        nextBatch: 0,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("NEW: a past horizon page names the older `from` and the remainder; a horizon without them is refused (rows 30, 32)", () => {
    const base = {
      data: [card()],
      counts: { upcoming: 0, past: 9, upcomingSchools: 0, pastSchools: 3 },
      pagination: { nextCursor: null, hasMore: true },
    };
    const parsed = PublicEventListingPageSchema.safeParse({
      ...base,
      horizon: {
        today: "2026-10-08",
        from: "2026-09-24",
        to: "2026-10-09",
        nextCount: null,
        nextFrom: "2026-08-27",
        remaining: 4,
        nextBatch: 1,
      },
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.horizon?.nextFrom).toBe("2026-08-27");
    expect(parsed.data.horizon?.remaining).toBe(4);
    expect(parsed.data.horizon?.nextBatch).toBe(1);
    expect(
      PublicEventListingPageSchema.safeParse({
        ...base,
        horizon: { from: "2026-09-24", to: "2026-10-09", nextCount: null },
      }).success,
    ).toBe(false);
  });
});

/**
 * Wave-2 entry gate §4.2 (PR 2.5) — the Academy facets of 014 EARS-12 on the
 * listing, month and counts reads, encoded by the one codec grammar the doctor
 * facets use (repeatable keys, comma form, unknown keys dropped).
 */
describe("014 EARS-12 Academy facets contract (wave-2 gate §4.2, PR 2.5)", () => {
  it("014 EARS-12: decodes project, expert and topic as repeatable slug lists", () => {
    const parsed = parseAcademyEventFacets({
      project: ["ortho", "cardio"],
      expert: "ivanov-ivan,petrov-petr",
      topic: "rheumatology",
      tab: "past",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({
      project: ["ortho", "cardio"],
      expert: ["ivanov-ivan", "petrov-petr"],
      topic: ["rheumatology"],
    });
  });

  it("014 EARS-12: no facet means every facet empty, never a filter", () => {
    expect(parseAcademyEventFacets({}).data).toEqual({
      project: [],
      expert: [],
      topic: [],
    });
  });

  it("014 EARS-12: a malformed slug is refused at the boundary", () => {
    expect(parseAcademyEventFacets({ topic: "Not A Slug" }).success).toBe(
      false,
    );
  });

  it("014 EARS-12: re-encodes in the fixed key order, repeated form only", () => {
    expect(
      ACADEMY_EVENT_FACETS_QUERY_CODEC.reencode({
        topic: "a,b",
        project: "p",
      }),
    ).toEqual([
      ["project", "p"],
      ["topic", "a"],
      ["topic", "b"],
    ]);
  });

  it("014 EARS-12: the listing query carries the facets beside the horizon", () => {
    const parsed = PublicEventListingQuerySchema.parse({
      timeframe: "past",
      project: ["ortho"],
    });
    expect(parsed.project).toEqual(["ortho"]);
    expect(parsed.expert).toEqual([]);
    expect(parsed.topic).toEqual([]);
  });

  it("014 EARS-12: the page carries the facet options block, additively", () => {
    const page = {
      data: [],
      counts: { upcoming: 0, past: 0, upcomingSchools: 0, pastSchools: 0 },
      pagination: { nextCursor: null, hasMore: false },
    };
    expect(PublicEventListingPageSchema.safeParse(page).success).toBe(true);
    const withFacets = {
      ...page,
      facets: {
        project: [{ slug: "ortho", title: "Ортобиология", count: 2 }],
        expert: [{ slug: "ivanov", title: "Иванов Иван", count: 0 }],
        topic: [],
      },
    };
    expect(PublicEventListingPageSchema.safeParse(withFacets).success).toBe(
      true,
    );
    expect(
      PublicEventFacetOptionsSchema.safeParse({
        project: [{ slug: "ortho", title: "x", count: -1 }],
        expert: [],
        topic: [],
      }).success,
    ).toBe(false);
  });
});
