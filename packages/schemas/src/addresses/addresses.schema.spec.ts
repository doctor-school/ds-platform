import { describe, expect, it } from "vitest";

import {
  normalizeSettlementQuery,
  SETTLEMENT_SEARCH_LIMIT_DEFAULT,
  SETTLEMENT_SEARCH_QUERY_MAX_LENGTH,
  SettlementSearchQuerySchema,
} from "./index.js";

// ADR-0016 design §2.15 (#4603) — the settlement type-ahead query contract.
describe("settlement search query", () => {
  it("folds case, «ё» and whitespace the way search_title is folded", () => {
    expect(normalizeSettlementQuery("  Королёв ")).toBe("королев");
    expect(normalizeSettlementQuery("Набережные   Челны")).toBe(
      "набережные челны",
    );
  });

  it("defaults the limit and refuses an empty, over-long or over-limit query", () => {
    expect(SettlementSearchQuerySchema.parse({ q: "Казань" })).toEqual({
      q: "казань",
      limit: SETTLEMENT_SEARCH_LIMIT_DEFAULT,
    });
    expect(SettlementSearchQuerySchema.safeParse({ q: "   " }).success).toBe(
      false,
    );
    expect(
      SettlementSearchQuerySchema.safeParse({
        q: "а".repeat(SETTLEMENT_SEARCH_QUERY_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      SettlementSearchQuerySchema.safeParse({ q: "к", limit: "51" }).success,
    ).toBe(false);
    expect(
      SettlementSearchQuerySchema.parse({ q: "к", limit: "5" }).limit,
    ).toBe(5);
  });

  it("refuses a NUL character, which Postgres takes in no text value", () => {
    expect(
      SettlementSearchQuerySchema.safeParse({ q: "каз\0ань" }).success,
    ).toBe(false);
  });
});
