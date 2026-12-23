import { describe, expect, it } from "vitest";

import {
  AdjacentAreaSchema,
  AdjacentAreasSchema,
  doctorCoursePath,
  doctorSchoolPath,
  doctorStepPath,
  FEED_VALUE_ITEM_COUNT,
  FeedBlockSchema,
  FeedLessonsSchema,
  FeedSchoolsSchema,
  FeedValueBlockSchema,
  specialtyFeedBlocks,
  specialtyFeedPath,
  type AdjacentArea,
  type FeedValueBlock,
} from "./specialty-feed.schema.js";

const value: FeedValueBlock = {
  kind: "value",
  items: [
    { title: "Первая", body: "Тело первой." },
    { title: "Вторая", body: "Тело второй." },
    { title: "Третья", body: "Тело третьей." },
  ],
};

describe("018 EARS-7: the «Зачем это мне» value block of the feed envelope", () => {
  it("EARS-7: the value block is editorial copy carried by the envelope — three items, no read", () => {
    expect(FEED_VALUE_ITEM_COUNT).toBe(3);
    const parsed = FeedBlockSchema.parse(value);
    expect(parsed).toEqual(value);
    expect(FeedBlockSchema.safeParse({ ...value, read: "/v1/x" }).success).toBe(
      false,
    );
  });

  it("EARS-7: the block carries exactly three items — two or four are refused", () => {
    expect(
      FeedValueBlockSchema.safeParse({
        ...value,
        items: value.items.slice(0, 2),
      }).success,
    ).toBe(false);
    expect(
      FeedValueBlockSchema.safeParse({
        ...value,
        items: [
          ...value.items,
          { title: "Четвёртая", body: "Тело четвёртой." },
        ],
      }).success,
    ).toBe(false);
  });

  it("EARS-7: no payer, marking or attribution can travel beside the items — the block and its items are strict", () => {
    for (const extra of ["payer", "partner", "marking", "sponsor"]) {
      expect(
        FeedValueBlockSchema.safeParse({ ...value, [extra]: "x" }).success,
      ).toBe(false);
    }
    expect(
      FeedValueBlockSchema.safeParse({
        ...value,
        items: value.items.map((item) => ({ ...item, payer: "x" })),
      }).success,
    ).toBe(false);
  });

  it("EARS-7: a read-backed kind still needs its read and cannot carry value copy", () => {
    expect(FeedBlockSchema.safeParse({ kind: "events" }).success).toBe(false);
    expect(
      FeedBlockSchema.safeParse({
        kind: "events",
        read: "/v1/storefront/feed/x/events",
        items: value.items,
      }).success,
    ).toBe(false);
  });

  it("EARS-7: the envelope lists value after events, schools and lessons, and mints no /value read", () => {
    const blocks = specialtyFeedBlocks("01.02", { value });
    expect(blocks.map((block) => block.kind)).toEqual([
      "events",
      "schools",
      "lessons",
      "value",
      "adjacent",
    ]);
    expect(blocks[0]).toEqual({
      kind: "events",
      read: "/v1/storefront/feed/01.02/events",
    });
    expect(blocks[3]).toEqual(value);
    expect(JSON.stringify(blocks)).not.toContain("/value");
  });
});

const area: AdjacentArea = {
  specialty: {
    id: "8f0b3c1e-2a4d-4b6e-9c8f-1a2b3c4d5e6f",
    code: "terapiya",
    name: "Терапия",
    isOther: false,
  },
  direction: {
    id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    slug: "terapiya",
    title: "Терапия",
  },
  feedHref: specialtyFeedPath("terapiya"),
};

describe("018 EARS-8: the adjacent areas block of the feed envelope", () => {
  it("EARS-8: the envelope lists the adjacent block last, read-backed by its own read", () => {
    const blocks = specialtyFeedBlocks("01.02", { value });
    expect(blocks.at(-1)).toEqual({
      kind: "adjacent",
      read: "/v1/storefront/feed/01.02/adjacent",
    });
    expect(FeedBlockSchema.safeParse({ kind: "adjacent" }).success).toBe(false);
  });

  it("EARS-8: an entry names the adjacent specialty, the direction it was reached through, and that specialty's feed", () => {
    expect(AdjacentAreasSchema.parse({ items: [area] })).toEqual({
      items: [area],
    });
    expect(area.feedHref).toBe("/feed/terapiya");
    expect(AdjacentAreasSchema.parse({ items: [] })).toEqual({ items: [] });
  });

  it("EARS-8: no score, similarity or unlabelled field can travel beside an entry — every object is strict", () => {
    for (const extra of ["score", "similarity", "rank", "weight"]) {
      expect(
        AdjacentAreaSchema.safeParse({ ...area, [extra]: 1 }).success,
      ).toBe(false);
      expect(
        AdjacentAreasSchema.safeParse({ items: [area], [extra]: 1 }).success,
      ).toBe(false);
    }
    expect(
      AdjacentAreaSchema.safeParse({
        ...area,
        direction: { ...area.direction, weight: 1 },
      }).success,
    ).toBe(false);
    const { direction: _direction, ...unlabelled } = area;
    expect(AdjacentAreaSchema.safeParse(unlabelled).success).toBe(false);
  });
});

describe("018 EARS-5: the schools-and-courses read", () => {
  const course = {
    kind: "course" as const,
    slug: "kardio",
    title: "Кардиология",
    description: "",
    school: { slug: "school-a", title: "Школа" },
    lessonCount: 9,
    academicHours: 18,
    document: { kind: "certificate" as const, prerequisites: "" },
    partner: null,
    state: null,
    nextLessonNumber: null,
    href: doctorCoursePath("kardio"),
  };
  const school = {
    kind: "school" as const,
    slug: "school-a",
    title: "Школа",
    description: "",
    courseCount: 1,
    lessonCount: 9,
    href: doctorSchoolPath("school-a"),
  };
  const preparing = {
    slug: "school-b",
    title: "Школа Б",
    soonNote: null,
    href: doctorSchoolPath("school-b"),
  };

  it("EARS-5: the envelope connects the schools block at its F-018-1 position, right after the events, read-backed by its own read", () => {
    const blocks = specialtyFeedBlocks("01.02", { value });
    expect(blocks[1]).toEqual({
      kind: "schools",
      read: "/v1/storefront/feed/01.02/schools",
    });
    expect(FeedBlockSchema.safeParse({ kind: "schools" }).success).toBe(false);
  });

  it("EARS-5: a course item carries its lesson count; a school in preparation stays in the block", () => {
    const feed = { items: [school, course], preparing: [preparing] };
    expect(FeedSchoolsSchema.parse(feed)).toEqual(feed);
    expect(
      FeedSchoolsSchema.parse({ items: [], preparing: [preparing] }),
    ).toEqual({ items: [], preparing: [preparing] });
    expect(doctorSchoolPath("school-a")).toBe("/schools/school-a");
    expect(doctorCoursePath("kardio")).toBe("/courses/kardio");
  });

  it("EARS-5: no project, project id or price is a field of the read", () => {
    for (const extra of [
      { projectId: "00000000-0000-4000-8000-000000000000" },
      { price: 0 },
    ]) {
      expect(
        FeedSchoolsSchema.safeParse({
          items: [{ ...course, ...extra }],
          preparing: [],
        }).success,
      ).toBe(false);
      expect(
        FeedSchoolsSchema.safeParse({
          items: [{ ...school, ...extra }],
          preparing: [],
        }).success,
      ).toBe(false);
    }
    const { lessonCount: _lessons, ...noLessons } = course;
    expect(
      FeedSchoolsSchema.safeParse({ items: [noLessons], preparing: [] })
        .success,
    ).toBe(false);
  });
});

describe("018 EARS-6: the lessons read", () => {
  it("EARS-6: the envelope connects the lessons block at its F-018-1 position, right after the schools, read-backed by its own read", () => {
    const blocks = specialtyFeedBlocks("01.02", { value });
    expect(blocks[2]).toEqual({
      kind: "lessons",
      read: "/v1/storefront/feed/01.02/lessons",
    });
    expect(FeedBlockSchema.safeParse({ kind: "lessons" }).success).toBe(false);
  });

  const lesson = {
    date: "2026-12-23",
    id: "00000000-0000-4000-8000-000000000001",
    title: "Урок 1",
    durationMin: 6,
    course: { slug: "kardio", title: "Кардиология" },
    school: { slug: "school-a", title: "Школа А" },
    state: null,
    href: doctorStepPath("kardio", "00000000-0000-4000-8000-000000000002"),
  };

  it("EARS-6: the read carries one lesson of the day or null", () => {
    expect(FeedLessonsSchema.parse({ lessonOfTheDay: null })).toEqual({
      lessonOfTheDay: null,
    });
    for (const state of [null, "gate", "started", "done"])
      expect(
        FeedLessonsSchema.safeParse({ lessonOfTheDay: { ...lesson, state } })
          .success,
      ).toBe(true);
    expect(FeedLessonsSchema.safeParse({}).success).toBe(false);
    expect(lesson.href).toBe(
      "/courses/kardio/steps/00000000-0000-4000-8000-000000000002",
    );
  });

  it("EARS-6: no lesson count, all-lessons link, application line or step content is a field of the read", () => {
    for (const extra of [
      { total: 47 },
      { allLessonsHref: "/lessons" },
      { sharedWithMobileApp: true },
    ])
      expect(
        FeedLessonsSchema.safeParse({ lessonOfTheDay: lesson, ...extra })
          .success,
      ).toBe(false);
    for (const extra of [{ steps: [] }, { body: {} }, { projectId: "x" }])
      expect(
        FeedLessonsSchema.safeParse({ lessonOfTheDay: { ...lesson, ...extra } })
          .success,
      ).toBe(false);
  });
});
