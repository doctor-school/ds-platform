import { Inject, Injectable } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import type {
  MedOrganisationRef,
  MedOrganisationSearchQuery,
} from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { SearchSlots } from "../reference-book/search-slots.js";

// ADR-0016 design §2.16 (#4605) — the medical organisation type-ahead read.
// READ-ONLY: the book is written by the FRMO loader alone (`@ds/db/seed/frmo`).
//
// Matching, on `search_short_title` and `search_title` — the two names folded
// like the query (`normalizeMedOrganisationQuery`) and led by a space, so every
// word starts after a space:
// - word prefix: from some word on, either name reads like the query;
// - similar spelling: pg_trgm word similarity (`<%`) of the short name, for a
//   query of at least `FUZZY_MIN_LENGTH` characters, only to fill the room the
//   word prefix left. Not of the full name: on ~10^5 legal names of ~150
//   characters one such read took 1–4 s (#4605).
// All are served by the two trigram GIN indexes.
//
// Order: short names that begin with the query, then other word prefixes, then
// similar spellings by similarity; within a rank the shorter name first.
// Retired organisations are never offered.

type Db = DrizzleHandle["db"];

/** pg_trgm word-similarity floor of a misspelling match, as in the settlement search. */
const SIMILARITY_THRESHOLD = "0.3";
const FUZZY_MIN_LENGTH = 3;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

type Row = {
  id: string;
  title: string;
  short_title: string | null;
  type: string | null;
  address: string | null;
  settlement_id: string | null;
  settlement_fias_id: string;
  settlement_title: string;
  settlement_kind: string;
  region_id: string;
  region_fias_id: string;
  region_title: string;
};

function toRef(row: Row): MedOrganisationRef {
  return {
    id: row.id,
    title: row.title,
    shortTitle: row.short_title,
    type: row.type,
    address: row.address,
    settlement: row.settlement_id
      ? {
          id: row.settlement_id,
          fiasId: row.settlement_fias_id,
          title: row.settlement_title,
          kind: row.settlement_kind,
          region: {
            id: row.region_id,
            fiasId: row.region_fias_id,
            title: row.region_title,
          },
        }
      : null,
  };
}

@Injectable()
export class MedOrganisationsRepository {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(SearchSlots) private readonly slots: SearchSlots,
  ) {}

  search({
    q,
    limit,
    settlementId,
    regionId,
  }: MedOrganisationSearchQuery): Promise<MedOrganisationRef[]> {
    const startsWith = ` ${escapeLike(q)}%`;
    const wordStart = `% ${escapeLike(q)}%`;
    const prefix = sql`(m.search_short_title LIKE ${wordStart} OR m.search_title LIKE ${wordStart})`;

    return this.slots.run(() =>
      this.db.transaction(async (tx) => {
        const select = async (match: SQL, rank: SQL, take: number) => {
          const result = await tx.execute<Row>(sql`
          SELECT m.id, m.title, m.short_title, m.type, m.address,
                 s.id AS settlement_id, s.fias_id AS settlement_fias_id,
                 s.title AS settlement_title, s.kind AS settlement_kind,
                 r.id AS region_id, r.fias_id AS region_fias_id, r.title AS region_title
            FROM med_organisations m
            LEFT JOIN settlements s ON s.id = m.settlement_id
            LEFT JOIN regions r ON r.id = s.region_id
           WHERE m.retired_at IS NULL
             AND ${match}
             ${settlementId ? sql`AND m.settlement_id = ${settlementId}` : sql``}
             ${regionId ? sql`AND s.region_id = ${regionId}` : sql``}
           ORDER BY ${rank},
                    length(coalesce(m.short_title, m.title)),
                    coalesce(m.short_title, m.title),
                    m.id
           LIMIT ${take}
        `);
          return result.rows.map(toRef);
        };

        const found = await select(
          prefix,
          sql`(m.search_short_title LIKE ${startsWith}) DESC`,
          limit,
        );
        if (found.length === limit || q.length < FUZZY_MIN_LENGTH) return found;

        // Scoped to this transaction: the `<%` operator reads the threshold.
        await tx.execute(
          sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${SIMILARITY_THRESHOLD}, true)`,
        );
        const similar = await select(
          sql`${q} <% m.search_short_title AND NOT ${prefix}`,
          sql`word_similarity(${q}, m.search_short_title) DESC`,
          limit - found.length,
        );
        return [...found, ...similar];
      }),
    );
  }
}
