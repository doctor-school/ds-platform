import { describe, expect, it } from "vitest";

import {
  ORGANISATION_TITLE_MAX,
  SLUG_PATTERN,
  TAXONOMY_SLUG_MAX,
} from "../../schema/taxonomy.js";
import { ASSOCIATIONS, NOT_ASSOCIATIONS } from "./associations.data.js";

// The keys of the titles and aliases are checked where they are built:
// apps/api/src/old-platform-migration/cleansing/association-book.spec.ts.
describe("the starting association list (ADR-0016 design §2.3, #4608)", () => {
  it("has slugs and titles an organisation can hold", () => {
    for (const { slug, title } of ASSOCIATIONS) {
      expect(slug).toMatch(new RegExp(SLUG_PATTERN));
      expect(slug.length, slug).toBeLessThanOrEqual(TAXONOMY_SLUG_MAX);
      expect(title.trim(), title).toBe(title);
      expect(title.length, title).toBeLessThanOrEqual(ORGANISATION_TITLE_MAX);
      expect(title.length).toBeGreaterThan(0);
    }
  });

  it("names every association once, by slug and by title", () => {
    const slugs = ASSOCIATIONS.map((a) => a.slug);
    const titles = ASSOCIATIONS.map((a) => a.title.toLowerCase());
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(NOT_ASSOCIATIONS).size).toBe(NOT_ASSOCIATIONS.length);
  });
});
