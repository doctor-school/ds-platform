import type pg from "pg";

/**
 * #1278 — e2e fixture teardown for the RETAINED aggregates (ADR-0003 design
 * §3.6).
 *
 * Every FK into `users` and `events` is now `ON DELETE RESTRICT`: production
 * never physically removes a retained row, so the database refuses to sweep a
 * parent's children away implicitly. A test database is the one place where rows
 * ARE physically removed (the suite owns its fixtures and must leave the shared
 * branch DB as it found it), so the teardown has to name the children itself, in
 * FK order — the guard that protects production data is exactly what makes a
 * bare `DELETE FROM users WHERE …` fail here.
 *
 * These helpers are the single place that order is written down. They are test
 * infrastructure only: no production path calls them, and no production path may
 * (`tools/lint/retained-data-lint.ts` allowlists `apps/api/test/**` for that
 * reason).
 */

/** Child tables of `events`, in the order they must be removed. */
const EVENT_CHILDREN = [
  // 046 EARS-6 (#2433) — a submission names its event, registration and user
  // (FK `ON DELETE RESTRICT`), so it goes before the registrations do.
  "congress_submissions",
  // 046 EARS-1 (#2432) — the per-kind intake settings hang off the event-level
  // settings row (FK `ON DELETE RESTRICT`), so they go first.
  "congress_submission_kind_settings",
  "congress_submission_settings",
  // 044 EARS-38 (#2384) — an event-scoped role binding names its event.
  "event_role_grants",
  "presence_beats",
  "registrations",
  // 012 EARS-24 — `event_experts` is the ONLY speaker source since the cutover
  // release; the free-text speaker table and its migration fence are gone, so
  // teardown needs no trigger bypass any more.
  "event_experts",
  "stream_config",
  // 007 EARS-29 (#5234) — the Kinescope broadcast of the event.
  "event_kinescope_broadcasts",
  "event_recordings",
  // 012 EARS-6 (#1288) — the event↔project relationship. Its FK into `events`
  // is `ON DELETE RESTRICT` like every other retained child, so an event
  // fixture that was ever related to a project cannot be swept away until the
  // relationship row is named here first.
  "event_projects",
  // 007 EARS-22 (#4432) — the event↔direction relationship, FK `ON DELETE
  // RESTRICT` like its project sibling; a copied event carries these links.
  "event_directions",
  // ADR-0016 design §2.17 (#4609) — the event↔partner relationship, FK
  // `ON DELETE RESTRICT` like its siblings; a copied event carries these links.
  "event_organisations",
  // ADR-0016 design §2.17 (#2612) — the event↔specialty relationship, likewise.
  "event_specialties",
  // ADR-0016 design §2.18, §2.21 (#4610) — the file links; the file rows stay.
  "event_programme_files",
  "event_photos",
  // 052 (#5025) — the options and votes of a poll go before it, see below.
  "event_polls",
] as const;

/** 052 (#5025) — delete votes with their choices. */
async function deletePollVotes(
  pool: pg.Pool,
  votes: string,
  id: string,
): Promise<void> {
  await pool.query(
    `DELETE FROM event_poll_vote_options WHERE vote_id IN
       (SELECT id FROM event_poll_votes WHERE ${votes})`,
    [id],
  );
  await pool.query(`DELETE FROM event_poll_votes WHERE ${votes}`, [id]);
}

/** Child tables of `users`, in the order they must be removed. */
const USER_CHILDREN = [
  // 046 EARS-6 (#2433) — a submission names its author and registration.
  "congress_submissions",
  // 044 EARS-38 (#2384) — a registrar's event binding names its user.
  "event_role_grants",
  "presence_beats",
  "registrations",
  "consent_records",
  // 043 EARS-5 (#4362) — a migrated account's old-platform ids name its user.
  "old_platform_people",
] as const;

/**
 * Remove one event fixture and everything that references it. Safe to call for
 * an id that no longer exists (each statement simply matches no row).
 */
export async function deleteEventFixture(
  pool: pg.Pool,
  eventId: string,
): Promise<void> {
  // 044 EARS-34 (#2381) — attendance marks hang off a registration (FK
  // `ON DELETE RESTRICT`), not off the event, so they go before the event's
  // registrations do.
  await pool.query(
    `DELETE FROM registration_attendance WHERE registration_id IN
       (SELECT id FROM registrations WHERE event_id = $1)`,
    [eventId],
  );
  // ADR-0016 design §2.19 (#4491) — and so does the outcome of a registration.
  await pool.query(
    `DELETE FROM participation_outcomes WHERE registration_id IN
       (SELECT id FROM registrations WHERE event_id = $1)`,
    [eventId],
  );
  const ofEvent = "poll_id IN (SELECT id FROM event_polls WHERE event_id = $1)";
  await deletePollVotes(pool, ofEvent, eventId);
  await pool.query(`DELETE FROM event_poll_options WHERE ${ofEvent}`, [
    eventId,
  ]);
  for (const table of EVENT_CHILDREN)
    await pool.query(`DELETE FROM ${table} WHERE event_id = $1`, [eventId]);
  await pool.query("DELETE FROM events WHERE id = $1", [eventId]);
}

/**
 * ADR-0016 design §2.22 (#4613) — the message log writes a row after the send
 * it records, so one may still arrive during the teardown. The lock makes it
 * wait: it is either deleted here or finds no user.
 */
async function deleteUserWithMessageLog(
  pool: pg.Pool,
  userId: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [
      userId,
    ]);
    await client.query("DELETE FROM message_log WHERE person_id = $1", [
      userId,
    ]);
    await client.query(
      `DELETE FROM users WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM learning_facts WHERE person_id = $1)`,
      [userId],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Remove one user fixture and everything that references it, selected by the
 * natural key the suite happens to hold (`email`, `phone` or `zitadel_sub`).
 */
export async function deleteUserFixture(
  pool: pg.Pool,
  by: "email" | "phone" | "zitadel_sub",
  value: string,
): Promise<void> {
  const { rows } = await pool.query<{ id: string; zitadel_sub: string }>(
    `SELECT id, zitadel_sub FROM users WHERE ${by} = $1`,
    [value],
  );
  for (const row of rows) {
    // 003 EARS-69 — every e2e sign-in goes through the sign-in host, whose
    // records name the subject (no FK), so they go with the user.
    await pool.query("DELETE FROM sign_in_host_records WHERE subject = $1", [
      row.zitadel_sub,
    ]);
    // 044 EARS-34 — a registration's attendance marks go before it does.
    await pool.query(
      `DELETE FROM registration_attendance WHERE registration_id IN
         (SELECT id FROM registrations WHERE user_id = $1)`,
      [row.id],
    );
    await pool.query(
      `DELETE FROM participation_outcomes WHERE registration_id IN
         (SELECT id FROM registrations WHERE user_id = $1)`,
      [row.id],
    );
    // 033 (#4028) — an application names its applicant and its consent row
    // (both FK `ON DELETE RESTRICT`); an erased one keeps only the consent
    // link, so it is found through that. Its notes go first.
    const ofUser = `SELECT id FROM applications WHERE applicant_user_id = $1
       OR consent_record_id IN (SELECT id FROM consent_records WHERE user_id = $1)`;
    await pool.query(
      `DELETE FROM application_notes WHERE application_id IN (${ofUser})`,
      [row.id],
    );
    await pool.query(`DELETE FROM applications WHERE id IN (${ofUser})`, [
      row.id,
    ]);
    await deletePollVotes(pool, "user_id = $1", row.id);
    for (const table of USER_CHILDREN)
      await pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [row.id]);
    // 024 EARS-10, EARS-63 (#4198) — an attended event leaves the doctor
    // learning facts, and that table refuses every DELETE. Such a user stays,
    // as the doctors of the learning suites do.
    await deleteUserWithMessageLog(pool, row.id);
  }
}
