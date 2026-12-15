import { z } from "zod";

import { SettlementRefSchema } from "../addresses/index.js";

// ADR-0016 design §2.16 (#4605) — the wire contract of the medical organisation
// reference book's type-ahead read
// (`GET /v1/public/med-organisations/search?q=…`), the sibling of the settlement
// search: our own tables, word prefix and similar spelling, no external service.

/** The longest query the read accepts. */
export const MED_ORGANISATION_SEARCH_QUERY_MAX_LENGTH = 200;
/** Default and ceiling of the number of suggestions one read returns. */
export const MED_ORGANISATION_SEARCH_LIMIT_DEFAULT = 20;
export const MED_ORGANISATION_SEARCH_LIMIT_MAX = 50;

/**
 * The search key of a query: lower-cased, «ё» folded to «е», punctuation turned
 * into single spaces, trimmed. The `med_organisations` generated search
 * columns fold the stored names the same way, so «ГБУЗ "ГКБ № 1"» and «гбуз гкб 1»
 * are one string.
 */
export function normalizeMedOrganisationQuery(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/["«»„“”'()[\].,;:/\\\-–—№\s]+/g, " ")
    .trim();
}

export const MedOrganisationSearchQuerySchema = z.object({
  q: z
    .string()
    .transform(normalizeMedOrganisationQuery)
    .pipe(
      z
        .string()
        .min(1)
        .max(MED_ORGANISATION_SEARCH_QUERY_MAX_LENGTH)
        // Postgres takes no NUL in a text value.
        .refine((q) => !q.includes("\0")),
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MED_ORGANISATION_SEARCH_LIMIT_MAX)
    .default(MED_ORGANISATION_SEARCH_LIMIT_DEFAULT),
  /** Only organisations of this settlement. */
  settlementId: z.string().uuid().optional(),
  /** Only organisations whose settlement is in this region. */
  regionId: z.string().uuid().optional(),
});
export type MedOrganisationSearchQuery = z.infer<
  typeof MedOrganisationSearchQuerySchema
>;

export const MedOrganisationRefSchema = z.object({
  id: z.string().uuid(),
  /** The full legal name, usually in capitals. */
  title: z.string().min(1),
  /** The name people type and recognise. */
  shortTitle: z.string().min(1).nullable(),
  /** FRMO's kind of organisation: «Поликлиника», «Аптека», … */
  type: z.string().min(1).nullable(),
  address: z.string().min(1).nullable(),
  /** Empty when FRMO's address names no settlement we can tell for certain. */
  settlement: SettlementRefSchema.nullable(),
});
export type MedOrganisationRef = z.infer<typeof MedOrganisationRefSchema>;

export const MedOrganisationSearchResultSchema = z.object({
  items: z.array(MedOrganisationRefSchema),
});
export type MedOrganisationSearchResult = z.infer<
  typeof MedOrganisationSearchResultSchema
>;
