import { describe, expect, it } from "vitest";

import {
  adaptDoctorEventsFeed,
  adaptFeedEvents,
  adaptPublicEventListing,
} from "./adapters";

const KIND = { id: "k-1", slug: "webinar", title: "Вебинар" };
const RECORDING = {
  state: "raw-only",
  primaryKind: "raw",
  secondaryKind: null,
  posterUrl: null,
  expectedBy: null,
  durationSec: 3240,
};

describe("adaptPublicEventListing — the Academy read onto the one feed model", () => {
  const base = {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "a-1",
    title: "Эфир",
    school: "Школа",
    startsAt: "2026-10-20T16:00:00.000Z",
    specialties: ["Кардиология"],
    speakers: [{ name: "Иванов И. И." }],
    kind: KIND,
    format: "online",
    venueCity: null,
    venueTimeZone: null,
    signUpCount: 12,
  };

  it("maps upcoming / live / ended cards, the horizon and the remainder of the tense", () => {
    const page = adaptPublicEventListing(
      {
        data: [
          { ...base, state: "published" },
          {
            ...base,
            id: "22222222-2222-4222-8222-222222222222",
            slug: "a-2",
            state: "live",
          },
          {
            ...base,
            id: "33333333-3333-4333-8333-333333333333",
            slug: "a-3",
            state: "cancelled",
          },
        ],
        counts: { upcoming: 30, past: 4, upcomingSchools: 3, pastSchools: 2 },
        pagination: { nextCursor: null, hasMore: true },
        horizon: {
          today: "2026-10-08",
          from: "2026-10-08",
          to: "2026-10-22",
          nextCount: 20,
          nextFrom: null,
          remaining: 28,
          nextBatch: 5,
        },
      },
      { tense: "upcoming" },
    );
    // 004 EARS-21 — a cancelled card keeps its slot as the `cancelled` card.
    expect(page.cards.map((c) => c.state)).toEqual([
      "upcoming",
      "live",
      "cancelled",
    ]);
    expect(page.cards[0]).toMatchObject({
      kindTitle: "Вебинар",
      format: "online",
      signUpCount: 12,
      speakers: ["Иванов И. И."],
      recording: null,
    });
    expect(page.horizon).toEqual({
      from: "2026-10-08",
      to: "2026-10-22",
      nextCount: 20,
      nextFrom: null,
    });
    // D10 — the api's today rides the read; the page takes its one today from it.
    expect(page.today).toBe("2026-10-08");
    expect(page.remaining).toBe(28);
    // N of «Показать ещё N (осталось M)» is the api's next batch, carried as is.
    expect(page.nextBatch).toBe(5);
  });

  it("NEW: a listing page without a horizon is a refused read, never a feed without «Показать ещё» (D2)", () => {
    expect(() =>
      adaptPublicEventListing(
        {
          data: [],
          counts: { upcoming: 30, past: 4, upcomingSchools: 3, pastSchools: 2 },
          pagination: { nextCursor: "abc", hasMore: true },
        },
        { tense: "upcoming" },
      ),
    ).toThrow();
  });

  const summaryOf = (
    tense: "upcoming" | "past",
    counts: {
      upcoming: number;
      past: number;
      upcomingSchools: number;
      pastSchools: number;
    },
  ) =>
    adaptPublicEventListing(
      {
        data: [],
        counts,
        pagination: { nextCursor: null, hasMore: false },
        horizon: {
          today: "2026-10-08",
          from: "2026-10-08",
          to: "2026-10-22",
          nextCount: null,
          nextFrom: null,
          remaining: 0,
          nextBatch: 0,
        },
      },
      { tense },
    ).summary;

  it("NEW: on «Будущие» the head summary counts upcoming эфиры and their distinct schools (row 19)", () => {
    expect(
      summaryOf("upcoming", {
        upcoming: 30,
        past: 4,
        upcomingSchools: 3,
        pastSchools: 2,
      }),
    ).toEqual({ events: 30, schools: 3 });
  });

  it("NEW: on «Прошедшие» the head summary counts past эфиры and their distinct schools (#2768)", () => {
    expect(
      summaryOf("past", {
        upcoming: 30,
        past: 4,
        upcomingSchools: 3,
        pastSchools: 2,
      }),
    ).toEqual({ events: 4, schools: 2 });
  });

  it("NEW: a tab with no events carries no head summary, so no subline renders (#2768)", () => {
    expect(
      summaryOf("past", {
        upcoming: 30,
        past: 0,
        upcomingSchools: 3,
        pastSchools: 0,
      }),
    ).toBeUndefined();
    expect(
      summaryOf("upcoming", {
        upcoming: 0,
        past: 4,
        upcomingSchools: 0,
        pastSchools: 2,
      }),
    ).toBeUndefined();
  });

  it("NEW: the Academy facet options reach the page model, and the matching count is the page plus the rest of the reach (rows 58, 60)", () => {
    const options = {
      project: [{ slug: "p", title: "Проект", count: 2 }],
      expert: [],
      topic: [],
    };
    const page = adaptPublicEventListing(
      {
        data: [{ ...base, state: "published" }],
        counts: { upcoming: 30, past: 4, upcomingSchools: 3, pastSchools: 2 },
        pagination: { nextCursor: null, hasMore: true },
        horizon: {
          today: "2026-10-08",
          from: "2026-10-08",
          to: "2026-10-22",
          nextCount: 20,
          nextFrom: null,
          remaining: 28,
          nextBatch: 5,
        },
        facets: options,
      },
      { tense: "upcoming" },
    );
    expect(page.facetOptions).toEqual(options);
    expect(page.matching).toBe(29);
  });

  it("a past card carries its recording projection", () => {
    const recording = {
      state: "montage",
      primaryKind: "edited",
      secondaryKind: "raw",
      posterUrl: null,
      expectedBy: null,
      durationSec: 2820,
    };
    const page = adaptPublicEventListing(
      {
        data: [{ ...base, state: "ended", recording }],
        counts: { upcoming: 0, past: 1, upcomingSchools: 0, pastSchools: 1 },
        pagination: { nextCursor: null, hasMore: false },
        horizon: {
          today: "2026-10-08",
          from: "2026-09-24",
          to: "2026-10-09",
          nextCount: null,
          nextFrom: "2026-09-10",
          remaining: 3,
          nextBatch: 2,
        },
      },
      { tense: "past" },
    );
    expect(page.cards[0]?.state).toBe("past");
    expect(page.cards[0]?.recording).toEqual(recording);
    expect(page.horizon.nextFrom).toBe("2026-09-10");
    expect(page.remaining).toBe(3);
    expect(page.nextBatch).toBe(2);
  });
});

describe("adaptDoctorEventsFeed — the doctor read onto the one feed model", () => {
  const card = {
    id: "d-1",
    slug: "d-1",
    href: "/events/d-1",
    startsAt: "2026-10-20T16:00:00.000Z",
    endsAt: "2026-10-20T17:00:00.000Z",
    format: "offline",
    venueTimeZone: "Europe/Moscow",
    kind: KIND,
    title: "Событие",
    speaker: "Петров П. П.",
    source: "Проект",
    nmo: false,
    pulCost: 0,
    signUpCount: 5,
    city: "Казань",
    state: "normal",
  };

  it("maps the day groups flat, the horizon and the remainder", () => {
    const page = adaptDoctorEventsFeed(
      {
        tense: "upcoming",
        today: "2026-10-08",
        from: "2026-10-08",
        to: "2026-10-22",
        days: [
          {
            day: "2026-10-20",
            label: "20 октября",
            items: [
              card,
              { ...card, id: "d-2", slug: "d-2", state: "live" },
              // 004 EARS-21 — the doctor read's cancelled card.
              { ...card, id: "d-3", slug: "d-3", state: "cancelled" },
            ],
          },
        ],
        totalCount: 2,
        nextCount: 20,
        nextFrom: null,
        remaining: 7,
        nextBatch: 4,
        targeting: {
          mode: "all",
          specialtyReference: null,
          directionIds: [],
          adjacentDirectionIds: [],
        },
      },
      { tense: "upcoming" },
    );
    expect(page.cards.map((c) => c.state)).toEqual([
      "upcoming",
      "live",
      "cancelled",
    ]);
    expect(page.cards[0]).toMatchObject({
      school: "Проект",
      speakers: ["Петров П. П."],
      kindTitle: "Вебинар",
      city: "Казань",
      nmo: false,
      pulCost: 0,
      recording: null,
    });
    expect(page.horizon).toEqual({
      from: "2026-10-08",
      to: "2026-10-22",
      nextCount: 20,
      nextFrom: null,
    });
    expect(page.today).toBe("2026-10-08");
    expect(page.remaining).toBe(7);
    expect(page.nextBatch).toBe(4);
  });

  it("NEW: the doctor facet options reach the page model (row 58, D9)", () => {
    const facets = {
      kind: [{ slug: "webinar", title: "Вебинар", count: 1 }],
      city: [],
    };
    const page = adaptDoctorEventsFeed(
      {
        tense: "upcoming",
        today: "2026-10-08",
        from: "2026-10-08",
        to: "2026-10-22",
        days: [{ day: "2026-10-20", label: "20 октября", items: [card] }],
        totalCount: 1,
        nextCount: null,
        nextFrom: null,
        remaining: 0,
        nextBatch: 0,
        targeting: {
          mode: "all",
          specialtyReference: null,
          directionIds: [],
          adjacentDirectionIds: [],
        },
        facets,
      },
      { tense: "upcoming" },
    );
    expect(page.facetOptions).toEqual(facets);
    expect(page.matching).toBe(1);
  });

  it("NEW: an ended doctor card is a past card carrying its recording projection", () => {
    const page = adaptDoctorEventsFeed(
      {
        tense: "past",
        today: "2026-10-08",
        from: "2026-09-24",
        to: "2026-10-09",
        days: [
          {
            day: "2026-10-01",
            label: "1 октября",
            items: [{ ...card, state: "recorded", recording: RECORDING }],
          },
        ],
        totalCount: 1,
        nextCount: null,
        nextFrom: null,
        remaining: 0,
        nextBatch: 0,
        targeting: {
          mode: "all",
          specialtyReference: null,
          directionIds: [],
          adjacentDirectionIds: [],
        },
      },
      { tense: "past" },
    );
    expect(page.cards[0]?.state).toBe("past");
    expect(page.cards[0]?.recording).toEqual(RECORDING);
  });
});

describe("adaptFeedEvents — 018 EARS-4: the specialty feed's nearest events onto the same card model", () => {
  const card = {
    id: "f-1",
    slug: "f-1",
    href: "/events/f-1",
    startsAt: "2026-10-20T16:00:00.000Z",
    endsAt: "2026-10-20T17:00:00.000Z",
    format: "offline",
    venueTimeZone: "Europe/Moscow",
    kind: KIND,
    title: "Встреча коллег",
    speaker: "Сидоров С. С.",
    source: "Проект",
    nmo: true,
    pulCost: 0,
    signUpCount: null,
    city: "Казань",
    state: "normal",
  };

  it("EARS-4: maps every item through the one doctor card mapping, keeping a hidden counter null and the offline format", () => {
    const block = adaptFeedEvents({
      items: [
        card,
        { ...card, id: "f-2", slug: "f-2", format: "online", signUpCount: 9 },
      ],
      allEventsHref: "/events?specialty=cardiology",
    });
    expect(block.allEventsHref).toBe("/events?specialty=cardiology");
    expect(block.cards).toHaveLength(2);
    expect(block.cards[0]).toMatchObject({
      format: "offline",
      signUpCount: null,
      nmo: true,
      city: "Казань",
      speakers: ["Сидоров С. С."],
      state: "upcoming",
    });
    expect(block.cards[1]).toMatchObject({ format: "online", signUpCount: 9 });
  });

  it("EARS-4: refuses a read carrying a field the contract does not name (no ranking field rides along)", () => {
    expect(() =>
      adaptFeedEvents({ items: [], allEventsHref: "/events", rank: [1] }),
    ).toThrow();
  });
});
