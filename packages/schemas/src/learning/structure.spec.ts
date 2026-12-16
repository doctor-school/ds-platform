import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { ReorderLearningLessonEventsRequestSchema } from "./structure.js";

describe("ReorderLearningLessonEventsRequestSchema", () => {
  it("EARS-61: a reorder takes as many events as a lesson may hold — adding sets no limit", () => {
    const lessonEventIds = Array.from({ length: 1001 }, () => randomUUID());
    expect(
      ReorderLearningLessonEventsRequestSchema.safeParse({ lessonEventIds })
        .success,
    ).toBe(true);
    expect(
      ReorderLearningLessonEventsRequestSchema.safeParse({ lessonEventIds: [] })
        .success,
    ).toBe(false);
  });
});
