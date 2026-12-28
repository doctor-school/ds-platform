import type pg from "pg";

/** One entry of the seeded Минздрав book, by its exact name. */
export async function bookSpecialty(
  pool: pg.Pool,
  name: string,
): Promise<{ id: string; code: string; name: string }> {
  const { rows } = await pool.query<{ id: string; code: string; name: string }>(
    "SELECT id, code, name FROM specialties_minzdrav WHERE name = $1",
    [name],
  );
  if (!rows[0]) throw new Error(`«${name}» is not in the Минздрав book`);
  return rows[0];
}

/** #2612 — name the event's specialties, in order, the first one primary. */
export async function linkEventSpecialties(
  pool: pg.Pool,
  eventId: string,
  specialtyIds: readonly string[],
): Promise<void> {
  for (const [position, specialtyId] of specialtyIds.entries()) {
    await pool.query(
      `INSERT INTO event_specialties (event_id, specialty_id, is_primary, position)
       VALUES ($1, $2, $3, $4)`,
      [eventId, specialtyId, position === 0, position],
    );
  }
}
