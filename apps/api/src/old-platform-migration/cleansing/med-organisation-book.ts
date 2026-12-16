import type pg from "pg";

import { domainKey, type MedOrganisationCandidate } from "./reference-level.js";

/** The FRMO organisations by the key of their short and full name. */
export type MedOrganisationBook = ReadonlyMap<
  string,
  readonly MedOrganisationCandidate[]
>;

/**
 * The whole FRMO book, closed organisations included, keyed by the function the
 * sources are keyed with. The cleansing step and the people import both read it
 * here, so a title means the same to both.
 */
export async function medOrganisationBook(
  client: pg.ClientBase,
): Promise<MedOrganisationBook> {
  const { rows } = await client.query<MedOrganisationCandidate>(
    `SELECT o.id, o.title, o.short_title AS "shortTitle", o.inn,
            o.retired_at IS NOT NULL AS retired, s.region_id AS "regionId",
            o.settlement_id AS "settlementId"
       FROM med_organisations o
       LEFT JOIN settlements s ON s.id = o.settlement_id
      ORDER BY o.id`,
  );
  const book = new Map<string, MedOrganisationCandidate[]>();
  for (const row of rows) {
    const names = [
      row.title,
      ...(row.shortTitle === null ? [] : [row.shortTitle]),
    ];
    for (const key of new Set(
      names.map((name) => domainKey("med-organisation", name).key),
    )) {
      if (key === "") continue;
      const held = book.get(key);
      if (held === undefined) book.set(key, [row]);
      else held.push(row);
    }
  }
  return book;
}

/** Is a text the name of an organisation of the book? What `splitList` asks. */
export const inMedOrganisationBook =
  (names: Pick<ReadonlySet<string>, "has">) =>
  (text: string): boolean =>
    names.has(domainKey("med-organisation", text).key);
