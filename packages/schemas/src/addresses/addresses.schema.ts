import { z } from "zod";

// ADR-0016 design §2.15 (#4603) — the wire contract of the region and
// settlement reference book's type-ahead read
// (`GET /v1/public/settlements/search?q=…`).
//
// The book is GAR's, loaded by the GAR loader; this read searches our own
// tables by word prefix and by similar spelling, with no external service.
// Every settlement carries its region: the region derives from the
// settlement and is how two settlements of one name are told apart.

/** The longest query the read accepts — no settlement title is longer. */
export const SETTLEMENT_SEARCH_QUERY_MAX_LENGTH = 100;
/** Default and ceiling of the number of suggestions one read returns. */
export const SETTLEMENT_SEARCH_LIMIT_DEFAULT = 20;
export const SETTLEMENT_SEARCH_LIMIT_MAX = 50;

/**
 * The search key of a query or a title: trimmed, inner whitespace collapsed,
 * lower-cased, «ё» folded to «е». The `settlements.search_title` generated
 * column applies the same lower-case + «ё» fold to the stored title.
 */
export function normalizeSettlementQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase().replaceAll("ё", "е");
}

export const SettlementSearchQuerySchema = z.object({
  q: z
    .string()
    .transform(normalizeSettlementQuery)
    .pipe(
      z
        .string()
        .min(1)
        .max(SETTLEMENT_SEARCH_QUERY_MAX_LENGTH)
        // Postgres takes no NUL in a text value.
        .refine((q) => !q.includes("\0")),
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SETTLEMENT_SEARCH_LIMIT_MAX)
    .default(SETTLEMENT_SEARCH_LIMIT_DEFAULT),
});
export type SettlementSearchQuery = z.infer<typeof SettlementSearchQuerySchema>;

/** A FIAS code (GAR `OBJECTGUID`), lower-case canonical text. */
const FiasIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export const RegionRefSchema = z.object({
  id: z.string().uuid(),
  fiasId: FiasIdSchema,
  /** Display title: «Московская область», «Республика Татарстан», «Москва». */
  title: z.string().min(1),
});
export type RegionRef = z.infer<typeof RegionRefSchema>;

export const SettlementRefSchema = z.object({
  id: z.string().uuid(),
  fiasId: FiasIdSchema,
  /** GAR `NAME`, verbatim: «Королёв». */
  title: z.string().min(1),
  /**
   * GAR short type, trimmed, one trailing dot dropped, inner dots kept
   * (`д.` → «д», `г.о.` → «г.о»): «г», «пгт», «с», «д», …
   */
  kind: z.string().min(1),
  region: RegionRefSchema,
});
export type SettlementRef = z.infer<typeof SettlementRefSchema>;

/**
 * A suggestion of the type-ahead: the settlement and the IANA zones its region
 * lives by, the main one first (007 EARS-26) — several for Yakutia, none for a
 * region the zone table does not hold.
 */
export const SettlementSearchItemSchema = SettlementRefSchema.extend({
  timeZones: z.array(z.string().min(1)),
});
export type SettlementSearchItem = z.infer<typeof SettlementSearchItemSchema>;

export const SettlementSearchResultSchema = z.object({
  items: z.array(SettlementSearchItemSchema),
});
export type SettlementSearchResult = z.infer<
  typeof SettlementSearchResultSchema
>;
