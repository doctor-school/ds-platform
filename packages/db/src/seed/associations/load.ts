import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { SEED_ORGANISATION_ROLES } from "../../schema/taxonomy.js";
import { ASSOCIATIONS, type AssociationEntry } from "./associations.data.js";

// ADR-0016 design §2.3 (#4608) — the loader of the starting association list.
//
// It only adds: a missing organisation as a `draft` (publishing is the editorial
// team's act), and the kind «professional association» where it is absent. An
// existing organisation that gets the kind also gets a new `version` and
// `updated_at`, so an admin form opened before the run ends in a conflict instead
// of dropping the kind; its other fields stay as the editor left them.
//
// A second run writes nothing, with two exceptions: it RESTORES the kind an editor
// removed, and adds again an entry whose slug and title were both changed. To take
// an association out, retire the organisation. One transaction.

// The loader runs against any Drizzle Postgres handle; the schema generic is
// irrelevant because every statement is raw SQL.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = NodePgDatabase<any>;

export interface AssociationLoadReport {
  /** Entries of the list. */
  entries: number;
  organisations: {
    /** Missing, inserted as drafts. */
    inserted: number;
    /** Found by slug or title; at most the kind is added. */
    existing: number;
  };
  /** Organisations that did not have the kind, the inserted ones included. */
  kindsAdded: number;
}

/** The kind is a row an operator can rename or retire, so it is found by slug. */
async function associationKind(tx: Db): Promise<string> {
  const { slug } = SEED_ORGANISATION_ROLES.professionalAssociation;
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM organisation_roles
     WHERE slug = ${slug} AND status = 'active'
  `);
  if (rows[0] === undefined)
    throw new Error(
      `no active organisation role with the slug «${slug}»: nothing was changed`,
    );
  return rows[0].id;
}

/** The organisation of an entry: the one of its slug, else of its title, one in use first. */
async function existingOrganisation(
  tx: Db,
  { slug, title }: AssociationEntry,
): Promise<string | undefined> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM organisations
     WHERE slug = ${slug} OR lower(btrim(title)) = lower(${title})
     ORDER BY slug = ${slug} DESC, status = 'retired', created_at, id
     LIMIT 1
  `);
  return rows[0]?.id;
}

/** Adds what the list has and the database lacks. */
export async function loadAssociations(
  db: Db,
  entries: readonly AssociationEntry[] = ASSOCIATIONS,
): Promise<AssociationLoadReport> {
  return db.transaction(async (tx) => {
    const kindId = await associationKind(tx);
    const organisations = { inserted: 0, existing: 0 };
    let kindsAdded = 0;
    for (const entry of entries) {
      const found = await existingOrganisation(tx, entry);
      let id = found;
      if (id === undefined) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          INSERT INTO organisations (slug, title, status)
          VALUES (${entry.slug}, ${entry.title}, 'draft') RETURNING id
        `);
        id = rows[0]!.id;
        organisations.inserted++;
      } else organisations.existing++;
      const { rowCount } = await tx.execute(sql`
        INSERT INTO organisation_role_assignments (organisation_id, role_id)
        VALUES (${id}, ${kindId}) ON CONFLICT DO NOTHING
      `);
      if (!rowCount) continue;
      kindsAdded++;
      // The version of an organisation moves with its roles, as in the admin.
      if (found !== undefined)
        await tx.execute(sql`
          UPDATE organisations SET version = version + 1, updated_at = now()
           WHERE id = ${id}
        `);
    }
    return { entries: entries.length, organisations, kindsAdded };
  });
}
