import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ADR-0016 design §2.15 (#4603) — the region and settlement reference book.
//
// A REFERENCE BOOK, not an editorial entity (the `specialties_minzdrav`
// precedent): both tables are filled ONLY by the GAR loader
// (`packages/db/src/seed/gar/`), never by a product path, and nobody edits them
// by hand. GAR is the Federal Tax Service's state address register; two of its
// levels land here — the subject of the federation (region) and the settlement.
//
// `fias_id` is GAR's `OBJECTGUID`: the FIAS code shared by the reference book,
// FRMO addresses and DaData suggestions (ADR-0016 design §2.15).
//
// `settlements.retired_at`: GAR retires objects (a settlement merged into another, a
// renamed or abolished one). A retired row is never deleted — a person or an
// event may still link to it — it is stamped and drops out of the type-ahead
// search. A later load that finds the object active again clears the stamp.

/** The longest type-ahead query the read accepts (mirrored in `@ds/schemas`). */
export const SETTLEMENT_TITLE_MAX = 256;

/**
 * The search key of a title: lower-cased, «ё» folded to «е». The generated
 * `search_title` columns and the read's query normalisation apply the same
 * fold, so «Королев» finds «Королёв».
 */
const searchFold = (column: string) =>
  sql.raw(`replace(lower(${column}), 'ё', 'е')`);

/** `regions` — one row per subject of the federation (GAR level 1). */
export const regions = pgTable(
  "regions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** GAR `OBJECTGUID` of the subject; the loader's upsert key. */
    fiasId: uuid("fias_id").notNull(),
    /** Display title composed from GAR `NAME` + `TYPENAME` («Московская область»). */
    title: text("title").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("regions_fias_id_key").on(t.fiasId),
    check(
      "regions_title_nonempty",
      sql`length(btrim(${t.title})) > 0 AND length(${t.title}) <= ${sql.raw(String(SETTLEMENT_TITLE_MAX))}`,
    ),
  ],
);

/**
 * `settlements` — one row per settlement: a city (GAR level 5), any other
 * populated place — town, urban-type settlement, village (level 6) — and the
 * federal cities, which GAR holds at level 1 as subjects.
 */
export const settlements = pgTable(
  "settlements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** GAR `OBJECTGUID`; unique, the loader's upsert key. */
    fiasId: uuid("fias_id").notNull(),
    /** GAR `NAME`, verbatim. */
    title: text("title").notNull(),
    /**
     * GAR `TYPENAME` short type, trimmed, one trailing dot dropped, inner dots
     * kept (`д.` → «д», `г.о.` → «г.о»): «г», «пгт», «с», «д», …
     */
    kind: text("kind").notNull(),
    regionId: uuid("region_id")
      .notNull()
      .references(() => regions.id, { onDelete: "restrict" }),
    /** The fold the type-ahead search matches on (see `searchFold`). */
    searchTitle: text("search_title")
      .notNull()
      .generatedAlwaysAs(searchFold("title")),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("settlements_fias_id_key").on(t.fiasId),
    index("settlements_region_id_idx").on(t.regionId),
    // Serves both the word-prefix `LIKE` and the `<%` similar-spelling match
    // of the type-ahead read.
    index("settlements_search_title_trgm_idx").using(
      "gin",
      sql`${t.searchTitle} gin_trgm_ops`,
    ),
    check(
      "settlements_title_nonempty",
      sql`length(btrim(${t.title})) > 0 AND length(${t.title}) <= ${sql.raw(String(SETTLEMENT_TITLE_MAX))}`,
    ),
    check("settlements_kind_nonempty", sql`length(btrim(${t.kind})) > 0`),
  ],
);

export type Region = typeof regions.$inferSelect;
export type Settlement = typeof settlements.$inferSelect;
