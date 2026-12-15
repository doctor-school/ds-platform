import { describe, expect, it } from "vitest";

import {
  MED_ORGANISATION_SEARCH_LIMIT_DEFAULT,
  MedOrganisationSearchQuerySchema,
  normalizeMedOrganisationQuery,
} from "./index.js";

// ADR-0016 design §2.16 (#4605) — the medical organisation search query contract.
describe("medical organisation search query", () => {
  it("folds case, «ё», punctuation and whitespace", () => {
    expect(normalizeMedOrganisationQuery(' ГБУЗ  «Берёзка-Мед», № 1 "А"')).toBe(
      "гбуз березка мед 1 а",
    );
    expect(normalizeMedOrganisationQuery("а/б\\в")).toBe("а б в");
  });

  it("defaults the limit; refuses an empty, over-long or over-limit query and a filter that is no id", () => {
    expect(MedOrganisationSearchQuerySchema.parse({ q: "Аптека" })).toEqual({
      q: "аптека",
      limit: MED_ORGANISATION_SEARCH_LIMIT_DEFAULT,
    });
    for (const bad of [
      { q: " «» " },
      { q: "а".repeat(201) },
      // Postgres takes no NUL in a text value.
      { q: "а\0б" },
      { q: "а", limit: "51" },
      { q: "а", settlementId: "77" },
      { q: "а", regionId: "" },
    ]) {
      expect(
        MedOrganisationSearchQuerySchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});
