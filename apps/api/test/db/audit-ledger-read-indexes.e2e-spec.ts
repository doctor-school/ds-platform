import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@ds/db/schema";
import type { LearningAttendanceProducer } from "@ds/learning/server";

import { CongressSubmissionsAdminService } from "../../src/congress/congress-submissions.admin.service.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import type { PointsEngine } from "../../src/points/engine/points-engine.service.js";
import type { ParticipationOutcomesService } from "../../src/room/participation-outcomes.service.js";
import { RegistrationRepository } from "../../src/registration/registration.repository.js";
import { StaffAccessRepository } from "../../src/staff-access/staff-access.repository.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";

// 010-design §7 (#4775) — the product reads that search `audit_ledger` by
// something other than its keys are served by an index, so they do not slow
// down with the size of the ledger.
//
// Each test calls the production method, takes the SQL and parameters drizzle
// really sent, and EXPLAINs exactly that: a predicate edited away from its
// partial index fails here. `enable_seqscan = off` makes the plan independent
// of how few rows the test database holds; a query the index cannot serve
// still shows another scan, or a scan without the key in its Index Cond.

interface PlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Index Cond"?: string;
  Plans?: PlanNode[];
}

interface LoggedQuery {
  query: string;
  params: unknown[];
}

function flatten(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(flatten)];
}

describe.skipIf(!process.env.DATABASE_URL)(
  "010 audit ledger — the product reads are served by an index (e2e)",
  () => {
    let pool: pg.Pool;
    let db: ReturnType<typeof drizzle<typeof schema, pg.Pool>>;
    const logged: LoggedQuery[] = [];

    const sub = `ledger-index-${randomUUID()}`;
    let eventId: string;
    let registrationId: string;
    let submissionId: string;

    async function insertId(text: string, params: unknown[]): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(text, params);
      return rows[0]!.id;
    }

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      db = drizzle(pool, {
        schema,
        logger: {
          logQuery: (query, params) => void logged.push({ query, params }),
        },
      });
      const userId = await insertId(
        `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
        [sub, `${sub}@example.test`],
      );
      eventId = await insertId(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, kind_id, audience)
         VALUES ($1, 'ledger index e2e', 'audit-e2e', now() + interval '1 day', 60, ${eventClassificationSql()})
         RETURNING id`,
        [sub],
      );
      registrationId = await insertId(
        `INSERT INTO registrations (user_id, event_id) VALUES ($1, $2) RETURNING id`,
        [userId, eventId],
      );
      submissionId = await insertId(
        `INSERT INTO congress_submissions
           (event_id, registration_id, user_id, kind, title, status, submitted_at)
         VALUES ($1, $2, $3, 'oral', 'ledger index e2e', 'submitted', now())
         RETURNING id`,
        [eventId, registrationId, userId],
      );
    });

    beforeEach(() => {
      logged.length = 0;
    });

    afterAll(async () => {
      if (eventId) await deleteEventFixture(pool, eventId);
      await deleteUserFixture(pool, "email", `${sub}@example.test`);
      await pool.end();
    });

    /**
     * The scans of ledger partitions in the plan of the one ledger query
     * logged since the test began, each with the parent index it belongs to.
     */
    async function ledgerScans(): Promise<
      { node: string; index: string | null; cond: string }[]
    > {
      const reads = logged.filter((q) =>
        q.query.includes('from "audit_ledger"'),
      );
      expect(reads).toHaveLength(1);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL enable_seqscan = off");
        const { rows } = await client.query<{
          "QUERY PLAN": { Plan: PlanNode }[];
        }>(`EXPLAIN (FORMAT JSON) ${reads[0]!.query}`, reads[0]!.params);
        const { rows: partitions } = await client.query<{ name: string }>(
          `SELECT c.relname AS name FROM pg_partition_tree('audit_ledger') t
             JOIN pg_class c ON c.oid = t.relid`,
        );
        const { rows: indexes } = await client.query<{
          child: string;
          parent: string;
        }>(
          `SELECT c.relname AS child, p.relname AS parent
             FROM pg_inherits h
             JOIN pg_class c ON c.oid = h.inhrelid
             JOIN pg_class p ON p.oid = h.inhparent
             JOIN pg_index i ON i.indexrelid = p.oid
            WHERE i.indrelid = 'audit_ledger'::regclass`,
        );
        const parentOf = new Map(indexes.map((i) => [i.child, i.parent]));
        const ledger = new Set(partitions.map((p) => p.name));
        return flatten(rows[0]!["QUERY PLAN"][0]!.Plan)
          .filter(
            (n) =>
              // A Bitmap Heap Scan takes its rows from the Bitmap Index Scan
              // below it, which is the node that names the index.
              (n["Node Type"] !== "Bitmap Heap Scan" &&
                ledger.has(n["Relation Name"] ?? "")) ||
              (n["Node Type"] === "Bitmap Index Scan" &&
                parentOf.has(n["Index Name"] ?? "")),
          )
          .map((n) => ({
            node: n["Node Type"],
            index: parentOf.get(n["Index Name"] ?? "") ?? null,
            cond: n["Index Cond"] ?? "",
          }));
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }

    async function expectServedBy(index: string, keys: RegExp[]) {
      const scans = await ledgerScans();
      expect(scans.length).toBeGreaterThan(0);
      for (const scan of scans) {
        expect(scan.index, JSON.stringify(scan)).toBe(index);
        for (const key of keys) expect(scan.cond).toMatch(key);
      }
    }

    it("010 EARS-6: the status history of a congress submission is read through its ledger index", async () => {
      const service = new CongressSubmissionsAdminService(
        db,
        () => new Date(),
        new FakeMailer(),
      );
      const card = await service.card(eventId, submissionId);
      expect(card.history).toHaveLength(1);
      await expectServedBy("audit_ledger_congress_submission_idx", [
        /'pk'::text\) ->> 'id'::text\) = /,
        /created_at >= /,
      ]);
    });

    it("010 EARS-6: the attendance history of a registration is read through its ledger index", async () => {
      const day = "2027-01-01";
      await pool.query(
        `INSERT INTO registration_attendance (registration_id, day, present)
         VALUES ($1, $2, true)`,
        [registrationId, day],
      );
      // The participant card only reads; the points engine is never called.
      const repository = new RegistrationRepository(
        db,
        {} as PointsEngine,
        {} as LearningAttendanceProducer,
        {} as ParticipationOutcomesService,
      );
      const card = await repository.findParticipantCard(
        eventId,
        registrationId,
        [day],
      );
      expect(JSON.stringify(card)).toContain("db-direct");
      await expectServedBy("audit_ledger_registration_attendance_idx", [
        /'pk'::text\) ->> 'registration_id'::text\) = /,
        /created_at >= /,
      ]);
    });

    it("010 EARS-6: the latest role event of a person is read through the ledger's subject index", async () => {
      const repository = new StaffAccessRepository(db);
      expect(
        await repository.latestRoleEvent(sub, "registrar", eventId),
      ).toBeNull();
      await expectServedBy("audit_ledger_subject_event_idx", [
        /subject_id = /,
        // `LIKE 'auth.role.%'` as a range: needs `text_pattern_ops`.
        /event_type ~>=~ 'auth\.role\.'/,
      ]);
    });
  },
);
