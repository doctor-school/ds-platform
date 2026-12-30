import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { AUDIT_CAPTURE_ALLOWLIST, AUDIT_PD_COLUMNS } from "@ds/db";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 010 — Universal edit audit (spec `specs/features/010-universal-edit-audit/`,
// Issue #1087): one generic PL/pgSQL row-level AFTER trigger
// (`audit_row_change()`, migration 0013) attached per domain table, appending
// `data.<table>.<insert|update|delete>` rows to the as-built `audit_ledger`.
// This suite covers the DB capture layer: EARS-1 (universal capture), EARS-2
// (field-level diff), EARS-4 (context-less writes → db-direct), EARS-6
// (storage contract) and EARS-7 (PD masking). EARS-3/5 (the Drizzle
// `withAuditContext` wrapper) belong to #1088; EARS-8 (coverage guard) to #1089.
//
// Talks to Postgres directly via pg.Pool (no Nest boot — same pattern as
// audit-ledger-partitioning.e2e-spec.ts). The ledger is append-only, so no
// cleanup of trail rows is possible (or needed): every assertion is scoped to
// the unique pk ids this run generates.

/** Domain tables that MUST carry the audit trigger (schema minus design §5 allowlist). */
const AUDITED_TABLES = [
  "users",
  "consent_records",
  "events",
  "stream_config",
  "registrations",
  // 012 EARS-1 (#1283) — the first taxonomy entity table.
  "projects",
  // 012 EARS-7 (#1289) — the first taxonomy JOIN table: the expert↔event link
  // decides which person the public speaker projection shows, so it is domain
  // truth and carries the capture trigger like any authored row.
  "event_experts",
  // 044 EARS-38 (#2384) — an event-scoped role binding is an authorization
  // fact; who bound whom to which event is exactly what the ledger answers.
  "event_role_grants",
  // 044 EARS-34 (#2381) — a per-day attendance mark; who marked the participant
  // present, and when, is the ledger's answer (the table has no author column).
  "registration_attendance",
  // ADR-0016 §2.19 (#4491) — what came of a registration; a correction by hand
  // is told from the rule by the ledger.
  "participation_outcomes",
  // 046 EARS-2 (#2432) — congress intake settings; the ledger answers «who
  // moved the deadline» (046-design «Settings in platform data»).
  "congress_submission_settings",
  "congress_submission_kind_settings",
  // ADR-0016 §2.1 (#4490) — a person's additional contacts.
  "user_contacts",
  // ADR-0016 §2.1 (#4607) — where a doctor works and as what.
  "doctor_workplaces",
  // ADR-0016 §2.4 (#4608) — the organisations and associations a person belongs to.
  "memberships",
  // ADR-0016 §2.20 (#4604) — they hold merge decisions, reviewed value matches
  // and consent evidence; only the crosswalk itself is allowlisted (#4775).
  "merge_log",
  "merge_candidates",
  "value_crosswalk",
  "old_platform_people",
  // 052 EARS-13 (#5025) — the polls of a broadcast and their options.
  "event_polls",
  "event_poll_options",
] as const;

/** Design §5 allowlist — tables that must NOT carry the capture trigger. */
const ALLOWLISTED_TABLES = [
  "audit_ledger",
  "idempotency_keys",
  "presence_beats",
  // 012-design §5.1/§6 (#1283) — the second and last taxonomy technical
  // exclusion: object-cleanup coordination, no domain truth.
  "media_cleanup_jobs",
  // ADR-0016 §2.20 (#4775) — the crosswalk row is itself the import's record.
  "migration_crosswalk",
  // ADR-0016 §2.21 (#4606) — the owner row's link change is the audited fact.
  "files",
  // 052 (#5025) — append-only votes are their own record.
  "event_poll_votes",
  "event_poll_vote_options",
] as const;

interface LedgerRow {
  id: string;
  event_id: string;
  event_type: string;
  subject_id: string | null;
  metadata: {
    table: string;
    pk: Record<string, unknown>;
    diff: Record<string, Record<string, unknown>>;
    source: string;
    txid: string;
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  "010 universal edit audit — generic capture trigger (e2e)",
  () => {
    let pool: pg.Pool;
    const medOrganisationIds: string[] = [];

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      // An open organisation left in the book makes the FRMO loader refuse its file.
      await pool.query(
        "DELETE FROM doctor_workplaces WHERE med_organisation_id = ANY($1)",
        [medOrganisationIds],
      );
      await pool.query("DELETE FROM med_organisations WHERE id = ANY($1)", [
        medOrganisationIds,
      ]);
      await pool.end();
    });

    /** Insert a minimal events row; returns its id. */
    async function insertEvent(client?: pg.PoolClient): Promise<string> {
      const runner = client ?? pool;
      const { rows } = await runner.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, kind_id, audience)
         VALUES ($1, $2, 'audit-e2e', now() + interval '1 day', 60, ${eventClassificationSql()})
         RETURNING id`,
        [`audit-e2e-${randomUUID()}`, "audit e2e event"],
      );
      return rows[0]!.id;
    }

    /** Insert a minimal users row; returns {id, email}. */
    async function insertUser(): Promise<{ id: string; email: string }> {
      const email = `audit-e2e-${randomUUID()}@example.test`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
        [`audit-e2e-sub-${randomUUID()}`, email],
      );
      return { id: rows[0]!.id, email };
    }

    /** All data.<table>.<op> trail rows whose metadata.pk contains the given column=value. */
    async function trailRows(
      table: string,
      op: "insert" | "update" | "delete",
      pkColumn: string,
      pkValue: string,
    ): Promise<LedgerRow[]> {
      const { rows } = await pool.query<LedgerRow>(
        `SELECT id, event_id, event_type, subject_id, metadata
         FROM audit_ledger
         WHERE event_type = $1 AND metadata -> 'pk' ->> $2 = $3
         ORDER BY created_at`,
        [`data.${table}.${op}`, pkColumn, pkValue],
      );
      return rows;
    }

    // ── EARS-1 — universal DB-layer capture ────────────────────────────────

    it("010 EARS-1: an INSERT into an audited table appends exactly one data.<table>.insert row in the same transaction", async () => {
      const client = await pool.connect();
      let id: string;
      let txid: string;
      try {
        await client.query("BEGIN");
        id = await insertEvent(client);
        const { rows } = await client.query<{ txid: string }>(
          "SELECT txid_current()::text AS txid",
        );
        txid = rows[0]!.txid;
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      const trail = await trailRows("events", "insert", "id", id);
      expect(trail).toHaveLength(1);
      // Same transaction: the trail row carries the txid of the mutating tx.
      expect(trail[0]!.metadata.txid).toBe(txid);
    });

    it("010 EARS-1: one generic trigger function serves every audited table — no per-table capture code", async () => {
      // Exactly one capture function exists…
      const { rows: procs } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM pg_proc WHERE proname = 'audit_row_change'`,
      );
      expect(procs[0]!.n).toBe("1");
      // …and every audited table's trigger points at it.
      const { rows: attached } = await pool.query<{ table_name: string }>(
        `SELECT c.relname AS table_name
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_proc p ON p.oid = t.tgfoid
         WHERE NOT t.tgisinternal AND p.proname = 'audit_row_change'
         ORDER BY c.relname`,
      );
      const attachedSet = attached.map((r) => r.table_name);
      for (const table of AUDITED_TABLES) {
        expect(attachedSet).toContain(table);
      }
      // Allowlisted tables (design §5 rationales) carry NO capture trigger.
      for (const table of ALLOWLISTED_TABLES) {
        expect(attachedSet).not.toContain(table);
      }
    });

    it("010 EARS-8: no table of the packages/db capture allowlist carries the trigger, and a migration_crosswalk write leaves no ledger row", async () => {
      const allowlist = AUDIT_CAPTURE_ALLOWLIST.map((entry) => entry.table);
      expect(allowlist).toEqual(
        expect.arrayContaining([...ALLOWLISTED_TABLES]),
      );
      const { rows: attached } = await pool.query<{ table_name: string }>(
        `SELECT c.relname AS table_name
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_proc p ON p.oid = t.tgfoid
         WHERE NOT t.tgisinternal AND p.proname = 'audit_row_change'
           AND c.relname = ANY($1)`,
        [allowlist],
      );
      expect(attached).toEqual([]);

      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'audit-e2e', $1, 'users', $2, now(), now())
         RETURNING id`,
        [randomUUID(), randomUUID()],
      );
      const id = rows[0]!.id;
      await pool.query(
        `UPDATE migration_crosswalk SET last_run_at = now() + interval '1 day' WHERE id = $1`,
        [id],
      );
      await pool.query(`DELETE FROM migration_crosswalk WHERE id = $1`, [id]);
      for (const op of ["insert", "update", "delete"] as const) {
        expect(await trailRows("migration_crosswalk", op, "id", id)).toEqual(
          [],
        );
      }
    });

    // ── EARS-2 — field-level diff ──────────────────────────────────────────

    it("010 EARS-2: an UPDATE diff carries only fields that actually changed, as {field:{old,new}}, with updated_at excluded", async () => {
      const id = await insertEvent();
      await pool.query(
        `UPDATE events SET title = 'audit e2e retitled', updated_at = now() WHERE id = $1`,
        [id],
      );
      const trail = await trailRows("events", "update", "id", id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(Object.keys(diff)).toEqual(["title"]);
      expect(diff["title"]).toEqual({
        old: "audit e2e event",
        new: "audit e2e retitled",
      });
    });

    it("010 EARS-2: a no-op UPDATE (nothing but updated_at moved) writes no trail row", async () => {
      const id = await insertEvent();
      await pool.query(
        `UPDATE events SET title = title, updated_at = now() WHERE id = $1`,
        [id],
      );
      const trail = await trailRows("events", "update", "id", id);
      expect(trail).toHaveLength(0);
    });

    it("010 EARS-2: an INSERT captures the full new row as {field:{new}}", async () => {
      const id = await insertEvent();
      const trail = await trailRows("events", "insert", "id", id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      // Every column of the row is present, each as {new: …} (no old side).
      const { rows: cols } = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'events'`,
      );
      for (const { column_name } of cols) {
        expect(diff[column_name]).toBeDefined();
        expect(Object.keys(diff[column_name]!)).toEqual(["new"]);
      }
      expect(diff["title"]).toEqual({ new: "audit e2e event" });
    });

    it("010 EARS-2: a DELETE captures the full old row as {field:{old}} — the deleted record stays reconstructible", async () => {
      const id = await insertEvent();
      await deleteEventFixture(pool, id);
      const trail = await trailRows("events", "delete", "id", id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["title"]).toEqual({ old: "audit e2e event" });
      expect(diff["slug"]!["old"]).toBeDefined();
      expect(diff["id"]).toEqual({ old: id });
      for (const field of Object.keys(diff)) {
        expect(Object.keys(diff[field]!)).toEqual(["old"]);
      }
    });

    // ── EARS-4 — context-less writes: audited, never blocked ──────────────

    it("010 EARS-4: a raw SQL write with no audit context succeeds AND lands source='db-direct', subject_id NULL", async () => {
      // pool.query with no SET LOCAL — the direct-DB door.
      const id = await insertEvent();
      const trail = await trailRows("events", "insert", "id", id);
      expect(trail).toHaveLength(1);
      expect(trail[0]!.metadata.source).toBe("db-direct");
      expect(trail[0]!.subject_id).toBeNull();
      // The domain write itself was never blocked: the row exists.
      const { rows } = await pool.query(`SELECT id FROM events WHERE id = $1`, [
        id,
      ]);
      expect(rows).toHaveLength(1);
    });

    // ── EARS-6 — storage contract on the as-built ledger ───────────────────

    it("010 EARS-6: trail rows carry event_type data.<table>.<op> and metadata {table, pk, diff, source, txid}", async () => {
      const id = await insertEvent();
      const trail = await trailRows("events", "insert", "id", id);
      expect(trail).toHaveLength(1);
      const row = trail[0]!;
      expect(row.event_type).toMatch(/^data\.[a-z_]+\.(insert|update|delete)$/);
      expect(Object.keys(row.metadata).sort()).toEqual([
        "diff",
        "pk",
        "source",
        "table",
        "txid",
      ]);
      expect(row.metadata.table).toBe("events");
      expect(row.metadata.pk).toEqual({ id });
      expect(row.metadata.txid).toMatch(/^\d+$/);
      expect(row.event_id).toMatch(/^[0-9a-f-]{36}$/);
    });

    // The capture trigger reads each table's real primary key rather than
    // assuming a column called `id`. `stream_config` is the standing proof: its
    // PK is `event_id`. No audited table carries a composite PK any more.
    it("010 EARS-6: metadata.pk is read from the table's real primary key, not a hardcoded id column", async () => {
      const eventId = await insertEvent();
      await pool.query(
        `INSERT INTO stream_config (event_id, provider, embed_ref) VALUES ($1, 'rutube', 'audit-pk-probe')`,
        [eventId],
      );
      const trail = await trailRows(
        "stream_config",
        "insert",
        "event_id",
        eventId,
      );
      expect(trail).toHaveLength(1);
      expect(trail[0]!.metadata.pk).toEqual({ event_id: eventId });
    });

    it("010 EARS-6: the pk extractor returns EVERY column of a multi-column primary key", async () => {
      // No audited table carries a composite PK any more, so the multi-column
      // arm is proven against the extractor itself rather than through a trigger:
      // `audit_ledger` is composite-keyed on `(id, created_at)` and is the one
      // table deliberately NOT audited (it cannot audit itself), which makes it
      // a subject with no trigger side effects.
      const eventId = await insertEvent();
      const [row] = (await trailRows("events", "insert", "id", eventId)).map(
        (r) => r.id,
      );
      const { rows } = await pool.query<{ pk: Record<string, string> }>(
        `SELECT audit_extract_pk('audit_ledger'::regclass, to_jsonb(l)) AS pk
           FROM audit_ledger l WHERE l.id = $1`,
        [row],
      );
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0]!.pk).sort()).toEqual(["created_at", "id"]);
      expect(rows[0]!.pk.id).toBe(row);
    });

    it("010 EARS-6: all trail rows of one transaction share metadata.txid", async () => {
      const client = await pool.connect();
      let idA: string;
      let idB: string;
      try {
        await client.query("BEGIN");
        idA = await insertEvent(client);
        idB = await insertEvent(client);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      const [a] = await trailRows("events", "insert", "id", idA);
      const [b] = await trailRows("events", "insert", "id", idB);
      expect(a!.metadata.txid).toBe(b!.metadata.txid);
    });

    it("010 EARS-6: when the transaction carries audit GUCs, subject_id = actor sub and metadata.source = the set source", async () => {
      const actorSub = `audit-e2e-actor-${randomUUID()}`;
      const client = await pool.connect();
      let id: string;
      try {
        await client.query("BEGIN");
        // SET LOCAL via set_config(..., is_local => true) — the EARS-3 wrapper
        // contract at the SQL level (the wrapper itself is #1088's deliverable).
        await client.query(`SELECT set_config('app.actor_sub', $1, true)`, [
          actorSub,
        ]);
        await client.query(
          `SELECT set_config('app.source', 'portal-api', true)`,
        );
        id = await insertEvent(client);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      const trail = await trailRows("events", "insert", "id", id);
      expect(trail).toHaveLength(1);
      expect(trail[0]!.subject_id).toBe(actorSub);
      expect(trail[0]!.metadata.source).toBe("portal-api");
      // SET LOCAL scope: a follow-up write on the SAME pool outside that tx
      // degrades back to db-direct — no context leakage across transactions.
      const after = await insertEvent();
      const afterTrail = await trailRows("events", "insert", "id", after);
      expect(afterTrail[0]!.metadata.source).toBe("db-direct");
      expect(afterTrail[0]!.subject_id).toBeNull();
    });

    it("010 EARS-6: data.* trail rows inherit the ledger's append-only contract — UPDATE and DELETE are refused", async () => {
      const id = await insertEvent();
      const [row] = await trailRows("events", "insert", "id", id);
      await expect(
        pool.query(
          `UPDATE audit_ledger SET subject_id = 'tampered' WHERE id = $1`,
          [row!.id],
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        pool.query(`DELETE FROM audit_ledger WHERE id = $1`, [row!.id]),
      ).rejects.toThrow(/append-only/);
    });

    // ── EARS-7 — PD masking in diffs ───────────────────────────────────────

    it("010 EARS-7: a users UPDATE touching PD columns records {masked:true} with no plaintext values; non-PD columns diff normally", async () => {
      const { id, email } = await insertUser();
      const newEmail = `audit-e2e-${randomUUID()}@example.test`;
      await pool.query(
        `UPDATE users SET email = $2, display_name = 'Dr. PD Test', role = 'doctor_verified', updated_at = now()
         WHERE id = $1`,
        [id, newEmail],
      );
      const trail = await trailRows("users", "update", "id", id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      // PD columns: presence proves THAT they changed; values are omitted.
      expect(diff["email"]).toEqual({ masked: true });
      expect(diff["display_name"]).toEqual({ masked: true });
      // Non-PD column of the same row diffs normally.
      expect(diff["role"]).toEqual({
        old: "doctor_guest",
        new: "doctor_verified",
      });
      // No plaintext PD value anywhere in the ledger row.
      const serialized = JSON.stringify(trail[0]);
      expect(serialized).not.toContain(email);
      expect(serialized).not.toContain(newEmail);
      expect(serialized).not.toContain("Dr. PD Test");
    });

    it("010 EARS-7: a users INSERT masks PD columns in the full-row diff", async () => {
      const { id, email } = await insertUser();
      const trail = await trailRows("users", "insert", "id", id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["email"]).toEqual({ masked: true });
      expect(diff["phone"]).toEqual({ masked: true });
      expect(JSON.stringify(trail[0])).not.toContain(email);
    });

    it("010 EARS-7: every profile column of users and the birth date are masked, on insert and on update (#4490)", async () => {
      const marker = randomUUID();
      const { rows: regions } = await pool.query<{ id: string }>(
        `INSERT INTO regions (fias_id, title) VALUES ($1, 'audit-e2e region') RETURNING id`,
        [randomUUID()],
      );
      const { rows: settlements } = await pool.query<{ id: string }>(
        `INSERT INTO settlements (fias_id, title, kind, region_id)
         VALUES ($1, 'audit-e2e settlement', 'г', $2) RETURNING id`,
        [randomUUID(), regions[0]!.id],
      );
      const settlementId = settlements[0]!.id;
      const { id } = await insertUser();
      try {
        await pool.query(
          `UPDATE users SET surname = $2, first_name = $3, patronymic = $4,
                  gender = 'female', birth_date = '1980-02-03', settlement_id = $5,
                  settlement_source_text = $6, social_links = $7, updated_at = now()
            WHERE id = $1`,
          [
            id,
            `surname-${marker}`,
            `first-${marker}`,
            `patronymic-${marker}`,
            settlementId,
            `settlement-${marker}`,
            JSON.stringify({ website: `https://example.test/${marker}` }),
          ],
        );
        const columns = [
          "birth_date",
          "first_name",
          "gender",
          "patronymic",
          "settlement_id",
          "settlement_source_text",
          "social_links",
          "surname",
        ];
        const [update] = await trailRows("users", "update", "id", id);
        expect(Object.keys(update!.metadata.diff).sort()).toEqual(columns);
        const [insert] = await trailRows("users", "insert", "id", id);
        for (const column of columns) {
          expect(update!.metadata.diff[column], column).toEqual({
            masked: true,
          });
          expect(insert!.metadata.diff[column], column).toEqual({
            masked: true,
          });
        }
        const serialized = JSON.stringify(update);
        for (const value of [marker, "1980-02-03", settlementId]) {
          expect(serialized).not.toContain(value);
        }
      } finally {
        await pool.query(
          `UPDATE users SET settlement_id = NULL WHERE id = $1`,
          [id],
        );
        await pool.query(`DELETE FROM settlements WHERE id = $1`, [
          settlementId,
        ]);
        await pool.query(`DELETE FROM regions WHERE id = $1`, [regions[0]!.id]);
      }
    });

    it("010 EARS-7: a user_contacts write masks the contact value and nothing else (#4490)", async () => {
      const { id: userId } = await insertUser();
      const value = `audit-e2e-${randomUUID()}@example.test`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO user_contacts (user_id, kind, value, source)
         VALUES ($1, 'email', $2, 'migration') RETURNING id`,
        [userId, value],
      );
      const trail = await trailRows(
        "user_contacts",
        "insert",
        "id",
        rows[0]!.id,
      );
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["value"]).toEqual({ masked: true });
      expect(diff["user_id"]).toEqual({ new: userId });
      expect(diff["kind"]).toEqual({ new: "email" });
      expect(JSON.stringify(trail[0])).not.toContain(value);
    });

    it("010 EARS-7: a doctor_workplaces write masks the workplace and the position and nothing else (#4607)", async () => {
      const { id: userId } = await insertUser();
      const text = `audit-e2e-${randomUUID()}`;
      const { rows: organisations } = await pool.query<{ id: string }>(
        "INSERT INTO med_organisations (frmo_id, title) VALUES ($1, $1) RETURNING id",
        [`audit-e2e-${randomUUID()}`],
      );
      const organisationId = organisations[0]!.id;
      medOrganisationIds.push(organisationId);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO doctor_workplaces
           (doctor_id, med_organisation_id, match_status, source_text, position, source)
         VALUES ($1, $2, 'matched', $3, $4, 'migration') RETURNING id`,
        [userId, organisationId, text, `position ${text}`],
      );
      const trail = await trailRows(
        "doctor_workplaces",
        "insert",
        "id",
        rows[0]!.id,
      );
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["med_organisation_id"]).toEqual({ masked: true });
      expect(diff["source_text"]).toEqual({ masked: true });
      expect(diff["position"]).toEqual({ masked: true });
      expect(diff["doctor_id"]).toEqual({ new: userId });
      expect(diff["match_status"]).toEqual({ new: "matched" });
      expect(JSON.stringify(trail[0])).not.toContain(text);
      expect(JSON.stringify(trail[0])).not.toContain(organisationId);
    });

    it("010 EARS-7: a memberships write masks the organisation and the source string and nothing else (#4608)", async () => {
      const { id: userId } = await insertUser();
      const text = `audit-e2e-${randomUUID()}`;
      const { rows: organisations } = await pool.query<{ id: string }>(
        "INSERT INTO organisations (slug, title) VALUES ($1, $1) RETURNING id",
        [text],
      );
      const organisationId = organisations[0]!.id;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO memberships
           (person_id, organisation_id, role_in_organisation, source_text, source)
         VALUES ($1, $2, 'association-member', $3, 'migration') RETURNING id`,
        [userId, organisationId, text],
      );
      const trail = await trailRows("memberships", "insert", "id", rows[0]!.id);
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["organisation_id"]).toEqual({ masked: true });
      expect(diff["source_text"]).toEqual({ masked: true });
      expect(diff["person_id"]).toEqual({ new: userId });
      expect(diff["role_in_organisation"]).toEqual({
        new: "association-member",
      });
      expect(JSON.stringify(trail[0])).not.toContain(text);
      expect(JSON.stringify(trail[0])).not.toContain(organisationId);
      await pool.query("DELETE FROM memberships WHERE id = $1", [rows[0]!.id]);
      await pool.query("DELETE FROM organisations WHERE id = $1", [
        organisationId,
      ]);
    });

    it("010 EARS-7: a consent_records write masks its subject-identifying column", async () => {
      const { id: userId } = await insertUser();
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO consent_records (user_id, purpose, version)
         VALUES ($1, 'audit-e2e-purpose', 'v1') RETURNING id`,
        [userId],
      );
      const trail = await trailRows(
        "consent_records",
        "insert",
        "id",
        rows[0]!.id,
      );
      expect(trail).toHaveLength(1);
      const diff = trail[0]!.metadata.diff;
      expect(diff["user_id"]).toEqual({ masked: true });
      // Non-PD columns diff normally.
      expect(diff["purpose"]).toEqual({ new: "audit-e2e-purpose" });
      expect(JSON.stringify(trail[0]!.metadata.diff)).not.toContain(userId);
    });

    it("010 EARS-7: the SQL masking registry (audit_pd_columns) mirrors the packages/db registry — no silent drift", async () => {
      for (const [table, columns] of Object.entries(AUDIT_PD_COLUMNS)) {
        const { rows } = await pool.query<{ cols: string[] }>(
          `SELECT audit_pd_columns($1) AS cols`,
          [table],
        );
        expect([...rows[0]!.cols].sort()).toEqual([...columns].sort());
      }
      // A non-PD table has an empty masking set.
      const { rows } = await pool.query<{ cols: string[] }>(
        `SELECT audit_pd_columns('events') AS cols`,
      );
      expect(rows[0]!.cols).toEqual([]);
    });

    // ── 012 §6 — the exact two-table technical allowlist ───────────────────

    it("012 EARS-17: the SQL trigger install list and the packages/db registry agree that EXACTLY idempotency_keys and media_cleanup_jobs are the taxonomy technical exclusions, and a raw write to each leaves no trail", async () => {
      // 012-design §6: "Record cleanup remains distinct from §5.1
      // `media_cleanup_jobs`; §6's exact two-table technical allowlist covers
      // both with explicit parity tests." Two lists have to agree — what the
      // database actually installed, and what `packages/db` says it installed —
      // and the count is EXACT in both directions: a third un-audited taxonomy
      // table is a silent audit hole, and auditing either of these two would
      // duplicate a technical stream the domain mutation already records.
      const { rows: attached } = await pool.query<{ table_name: string }>(
        `SELECT c.relname AS table_name
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_proc p ON p.oid = t.tgfoid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE NOT t.tgisinternal
           AND p.proname = 'audit_row_change'
           AND n.nspname = 'public'`,
      );
      const attachedSet = new Set(attached.map((r) => r.table_name));

      // Every table the 012 surface owns: four entities, five joins, and the
      // two technical tables §6 names. Adding a taxonomy table without deciding
      // its audit status fails this test rather than passing silently.
      const TAXONOMY_TABLES = [
        "projects",
        "experts",
        "directions",
        "organisations",
        "event_experts",
        "event_projects",
        "event_directions",
        "project_experts",
        "project_organisations",
        "direction_specialties",
        "direction_adjacency",
        "idempotency_keys",
        "media_cleanup_jobs",
      ] as const;
      const TECHNICAL_EXCLUSIONS = ["idempotency_keys", "media_cleanup_jobs"];

      // Direction 1 — what the DB installed.
      expect(
        TAXONOMY_TABLES.filter((table) => !attachedSet.has(table)).sort(),
      ).toEqual([...TECHNICAL_EXCLUSIONS].sort());

      // Direction 2 — what packages/db declares. Same two, no more.
      // `AUDIT_CAPTURE_ALLOWLIST` (packages/db/src/audit.ts:28) is the
      // EXCLUSION registry despite its name: a table listed there is allowed to
      // carry NO capture trigger, not allowed to be audited.
      expect(
        AUDIT_CAPTURE_ALLOWLIST.map((entry) => entry.table)
          .filter((table) =>
            (TAXONOMY_TABLES as readonly string[]).includes(table),
          )
          .sort(),
      ).toEqual([...TECHNICAL_EXCLUSIONS].sort());

      // Direction 3 — behaviour, not just registries: a raw write to each of
      // the two produces no ledger row at all.
      const key = randomUUID();
      await pool.query(
        `INSERT INTO idempotency_keys
           (key, scope, actor_id, method, route, request_fingerprint, expires_at)
         VALUES ($1, 'audit-e2e', 'audit-e2e-actor', 'POST', '/v1/audit-e2e', $2, now() + interval '1 day')`,
        [key, randomUUID().replace(/-/g, "")],
      );
      const { rows: jobRows } = await pool.query<{ id: string }>(
        `INSERT INTO media_cleanup_jobs
           (cleanup_kind, entity_kind, entity_id, slot, object_key)
         VALUES ('clear', 'project', $1, 'cover', $2)
         RETURNING id`,
        [randomUUID(), `audit-e2e/${randomUUID()}`],
      );

      try {
        const { rows: ledger } = await pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM audit_ledger
            WHERE event_type LIKE 'data.idempotency_keys.%'
               OR event_type LIKE 'data.media_cleanup_jobs.%'`,
        );
        expect(ledger[0]!.n).toBe("0");
      } finally {
        await pool.query(`DELETE FROM idempotency_keys WHERE key = $1`, [key]);
        await pool.query(`DELETE FROM media_cleanup_jobs WHERE id = $1`, [
          jobRows[0]!.id,
        ]);
      }
    });
  },
);
