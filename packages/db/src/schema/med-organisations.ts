import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { settlements } from "./addresses.js";

// ADR-0016 design §2.16 (#4605) — the medical organisation reference book.
//
// A REFERENCE BOOK, not an editorial entity (the `settlements` precedent): it
// is filled ONLY by the FRMO loader (`packages/db/src/seed/frmo/`) and nobody
// edits it by hand. FRMO is the Ministry of Health's federal register of
// medical organisations.
//
// `retired_at`: an organisation FRMO closed, or no longer lists, is stamped and
// drops out of the search. It is never deleted — a workplace or a clinical base
// may link to it. A later load that finds it open again clears the stamp.

const SEARCH_PUNCTUATION = `"«»„“”''()[].,;:/\\-–—№`;

/**
 * The search key of a name: lower-cased, «ё» folded to «е», punctuation turned
 * into single spaces, with one leading space — so `LIKE '% городская%'` finds
 * «ГБУЗ "Городская больница"» at any word start. `normalizeMedOrganisationQuery`
 * (`@ds/schemas`) applies the same fold to the query.
 */
const searchFold = (expression: string) =>
  sql.raw(
    // `''` in the list is one character, so the replacement is one shorter.
    `' ' || btrim(regexp_replace(translate(replace(lower(${expression}), 'ё', 'е'), '${SEARCH_PUNCTUATION}', '${" ".repeat(SEARCH_PUNCTUATION.length - 1)}'), ' +', ' ', 'g'))`,
  );

/** `med_organisations` — one row per FRMO record, subdivisions included. */
export const medOrganisations = pgTable(
  "med_organisations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** FRMO `oid`; unique, the loader's upsert key. */
    frmoId: text("frmo_id").notNull(),
    /** FRMO `nameFull` — the legal name, usually in capitals. */
    title: text("title").notNull(),
    /** FRMO `nameShort` — the name people type and recognise. */
    shortTitle: text("short_title"),
    ogrn: text("ogrn"),
    inn: text("inn"),
    /** Empty when the FRMO address names no settlement we can tell for certain. */
    settlementId: uuid("settlement_id").references(() => settlements.id, {
      onDelete: "restrict",
    }),
    /** The FRMO address as one line; kept whether or not the settlement is known. */
    address: text("address"),
    /** FRMO `moAgencyKind`, or `medicalSubjectName` where that is blank. */
    type: text("type"),
    /** A subdivision → its own medical organisation. */
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => medOrganisations.id,
      { onDelete: "restrict" },
    ),
    searchTitle: text("search_title")
      .notNull()
      .generatedAlwaysAs(searchFold("title")),
    /** The short name's key, or the full name's where there is no short one. */
    searchShortTitle: text("search_short_title")
      .notNull()
      .generatedAlwaysAs(searchFold("coalesce(short_title, title)")),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("med_organisations_frmo_id_key").on(t.frmoId),
    index("med_organisations_settlement_id_idx").on(t.settlementId),
    index("med_organisations_parent_id_idx").on(t.parentId),
    // Both serve the word-prefix `LIKE`, the short one the `<%` similar-spelling
    // match too.
    index("med_organisations_search_title_trgm_idx").using(
      "gin",
      sql`${t.searchTitle} gin_trgm_ops`,
    ),
    index("med_organisations_search_short_title_trgm_idx").using(
      "gin",
      sql`${t.searchShortTitle} gin_trgm_ops`,
    ),
    check(
      "med_organisations_title_nonempty",
      sql`length(btrim(${t.title})) > 0`,
    ),
  ],
);

export type MedOrganisation = typeof medOrganisations.$inferSelect;
