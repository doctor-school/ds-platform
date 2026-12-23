import { randomUUID } from "node:crypto";
import type pg from "pg";

/** The 032 investor role, seeded by migration 0054 with a stable id. */
const INVESTOR_ROLE_ID = "03200000-0000-4000-8000-000000000001";

/**
 * ADR-0016 design §2.17 (#4609) — one published organisation holding the
 * investor role, linked to the event as its primary partner: the only source
 * of the names in the signed-in partners read (020 EARS-17). Returns the organisation id for
 * {@link deletePartnerFixtures}.
 */
export async function seedEventPartner(
  pool: pg.Pool,
  eventId: string,
  title: string,
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO organisations (slug, title, status, first_published_at)
     VALUES ($1, $2, 'published', now()) RETURNING id`,
    [`partner-fixture-${randomUUID()}`, title],
  );
  const id = rows[0]!.id;
  await pool.query(
    "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
    [id, INVESTOR_ROLE_ID],
  );
  await pool.query(
    `INSERT INTO event_organisations (event_id, organisation_id, role_id, is_primary)
     VALUES ($1, $2, $3, true)`,
    [eventId, id, INVESTOR_ROLE_ID],
  );
  return id;
}

/** Remove the seeded organisations — after their events' links are gone. */
export async function deletePartnerFixtures(
  pool: pg.Pool,
  organisationIds: readonly string[],
): Promise<void> {
  if (organisationIds.length === 0) return;
  await pool.query(
    "DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1::uuid[])",
    [organisationIds],
  );
  await pool.query("DELETE FROM organisations WHERE id = ANY($1::uuid[])", [
    organisationIds,
  ]);
}
