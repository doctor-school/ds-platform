import { Inject, Injectable } from "@nestjs/common";
import { eq, sql } from "drizzle-orm";
import { type DrizzleHandle, regions, settlements } from "@ds/db";
import {
  regionTimeZones,
  type SettlementSearchItem,
  type SettlementSearchQuery,
} from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { SearchSlots } from "../reference-book/search-slots.js";

// ADR-0016 design §2.15 (#4603) — the settlement type-ahead read over our own
// reference book. READ-ONLY: the book is written by the GAR loader alone
// (`@ds/db/seed/gar`), so this repository declares no write path.
//
// Matching, on `settlements.search_title` (lower-cased, «ё» folded — the query
// arrives folded the same way by `normalizeSettlementQuery`):
// - word prefix: the title, or any of its words (after a space or a hyphen),
//   starts with the query;
// - similar spelling: pg_trgm word similarity (`<%`) at
//   `SIMILARITY_THRESHOLD`, for a query of at least `FUZZY_MIN_LENGTH`
//   characters — shorter queries have too few trigrams to mean anything.
// Both are served by the `settlements_search_title_trgm_idx` GIN index.
//
// Order: title-prefix, then word-prefix, then similar spellings by
// similarity; within a rank a city («г») before other places — the city a
// person types is far likelier than a village of the same name — then the
// shorter, then alphabetical title. Retired settlements are never offered.

type Db = DrizzleHandle["db"];

/** pg_trgm word-similarity floor of a misspelling match (pg_trgm's own default for `%` is 0.3). */
const SIMILARITY_THRESHOLD = "0.3";
const FUZZY_MIN_LENGTH = 3;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

type Row = {
  id: string;
  fias_id: string;
  title: string;
  kind: string;
  region_id: string;
  region_fias_id: string;
  region_title: string;
};

/** 007 EARS-26 — a settlement as an event refers to it. */
export interface EventSettlement {
  id: string;
  title: string;
  retired: boolean;
  /** The region's display title. */
  region: string;
  /** The IANA zones of the region, the main one first; empty when unknown. */
  zones: string[];
}

@Injectable()
export class SettlementsRepository {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(SearchSlots) private readonly slots: SearchSlots,
  ) {}

  /**
   * 007 EARS-26 — one settlement as an event refers to it: its name, its region
   * and the zones the region lives by. A retired one is returned too, with
   * `retired` set: an event that already names it keeps it.
   */
  async findForEvent(id: string): Promise<EventSettlement | null> {
    const [row] = await this.db
      .select({
        id: settlements.id,
        title: settlements.title,
        retiredAt: settlements.retiredAt,
        regionTitle: regions.title,
        regionFiasId: regions.fiasId,
      })
      .from(settlements)
      .innerJoin(regions, eq(regions.id, settlements.regionId))
      .where(eq(settlements.id, id));
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      retired: row.retiredAt !== null,
      region: row.regionTitle,
      zones: [...regionTimeZones(row.regionFiasId)],
    };
  }

  search({ q, limit }: SettlementSearchQuery): Promise<SettlementSearchItem[]> {
    const like = escapeLike(q);
    const startsWith = `${like}%`;
    const wordStart = `% ${like}%`;
    const hyphenStart = `%-${like}%`;
    const fuzzy = q.length >= FUZZY_MIN_LENGTH;

    return this.slots.run(() =>
      this.db.transaction(async (tx) => {
        // Scoped to this transaction: the `<%` operator reads the threshold.
        await tx.execute(
          sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${SIMILARITY_THRESHOLD}, true)`,
        );
        const prefix = sql`(s.search_title LIKE ${startsWith} OR s.search_title LIKE ${wordStart} OR s.search_title LIKE ${hyphenStart})`;
        const match = fuzzy
          ? sql`(${prefix} OR ${q} <% s.search_title)`
          : prefix;
        const result = await tx.execute<Row>(sql`
        SELECT s.id, s.fias_id, s.title, s.kind,
               r.id AS region_id, r.fias_id AS region_fias_id, r.title AS region_title
          FROM settlements s
          JOIN regions r ON r.id = s.region_id
         WHERE s.retired_at IS NULL
           AND ${match}
         ORDER BY CASE
                    WHEN s.search_title LIKE ${startsWith} THEN 0
                    WHEN ${prefix} THEN 1
                    ELSE 2
                  END,
                  ${fuzzy ? sql`word_similarity(${q}, s.search_title) DESC,` : sql``}
                  (s.kind = 'г') DESC,
                  length(s.title),
                  s.title,
                  r.title
         LIMIT ${limit}
      `);
        return result.rows.map((row) => ({
          id: row.id,
          fiasId: row.fias_id,
          title: row.title,
          kind: row.kind,
          region: {
            id: row.region_id,
            fiasId: row.region_fias_id,
            title: row.region_title,
          },
          timeZones: [...regionTimeZones(row.region_fias_id)],
        }));
      }),
    );
  }
}
