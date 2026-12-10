import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  PeopleMerge,
  PersonMergeRefusal,
  type PersonSourceKey,
} from "../../src/old-platform-migration/cleansing/people-merge.service.js";
import type { PersonCandidate } from "../../src/old-platform-migration/cleansing/people-level.js";

/**
 * #4604 ADR-0016 design §2.20 «Merge log» + «The cleansing step», people
 * level — merge, undo and the crosswalk resolver against real Postgres:
 * synthetic `users` rows and `migration_crosswalk` rows. A merge retires the
 * merged row and writes one `merge_log` row; the crosswalk is not re-pointed,
 * the resolver follows the active merges; an undo restores the exact
 * pre-merge state; refusals write nothing. Every value is synthetic.
 */
const TAG = `people4604-${process.pid}`;
const DEP_TABLE = `people_merge_dep_${process.pid}`;

describe.skipIf(!process.env.DATABASE_URL)(
  "#4604 people: merge, undo and the resolver (e2e)",
  () => {
    let pool: pg.Pool;
    let merge: PeopleMerge;
    const userIds: string[] = [];
    const sourceIds: string[] = [];

    async function person(): Promise<{ id: string; key: PersonSourceKey }> {
      const id = randomUUID();
      const n = userIds.length;
      await pool.query(
        `INSERT INTO users (id, zitadel_sub, email) VALUES ($1, $2, $3)`,
        [id, `${TAG}-sub-${n}-${id}`, `${TAG}-${n}-${id}@example.test`],
      );
      userIds.push(id);
      const key: PersonSourceKey = {
        sourceSystem: "bubble",
        sourceEntity: "users",
        sourceId: `${TAG}-${n}`,
      };
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ($1, $2, $3, 'users', $4, now(), now())`,
        [key.sourceSystem, key.sourceEntity, key.sourceId, id],
      );
      sourceIds.push(key.sourceId);
      return { id, key };
    }

    /** Both users rows (whole) and the crosswalk rows of the tag, as JSON. */
    async function state(ids: readonly string[]): Promise<unknown> {
      const users = await pool.query(
        `SELECT to_jsonb(u) AS row FROM users u WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [ids],
      );
      const crosswalk = await pool.query(
        `SELECT to_jsonb(c) AS row FROM migration_crosswalk c
          WHERE target_id = ANY($1::uuid[]) ORDER BY source_id`,
        [ids],
      );
      return {
        users: users.rows.map((r) => r.row),
        crosswalk: crosswalk.rows.map((r) => r.row),
      };
    }

    async function logRows(ids: readonly string[]) {
      const { rows } = await pool.query(
        `SELECT id, entity, survivor_id, merged_id, rule,
                confidence::float8 AS confidence, merged_by_user_id,
                merged_by_run, undone_at, undone_by_user_id, undone_by_run
           FROM merge_log
          WHERE survivor_id = ANY($1::uuid[]) OR merged_id = ANY($1::uuid[])
          ORDER BY merged_at, id`,
        [ids],
      );
      return rows;
    }

    async function refusal(p: Promise<unknown>): Promise<string> {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(PersonMergeRefusal);
      return (err as PersonMergeRefusal).reason;
    }

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      merge = new PeopleMerge(pool);
      await pool.query(`DROP TABLE IF EXISTS ${DEP_TABLE}`);
    });

    afterAll(async () => {
      await pool.query(`DROP TABLE IF EXISTS ${DEP_TABLE}`);
      await pool.query(
        `DELETE FROM merge_log WHERE survivor_id = ANY($1::uuid[]) OR merged_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id = ANY($1::text[])`,
        [sourceIds],
      );
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        userIds,
      ]);
      await pool.end();
    });

    it("#4604 people: a merge retires the merged row, writes one merge_log row, leaves the crosswalk as it is, and the resolver returns the survivor (through a chain of merges)", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const before = await state([a.id, b.id, c.id]);

      const logId = await merge.merge({
        survivorId: a.id,
        mergedId: b.id,
        rule: "same-email",
        confidence: 1,
        actor: { run: `${TAG}-run-1` },
      });

      const { rows: retired } = await pool.query(
        `SELECT id, record_status, deleted_at IS NOT NULL AS deleted
           FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [[a.id, b.id]],
      );
      expect(
        Object.fromEntries(
          retired.map((r) => [r.id, [r.record_status, r.deleted]]),
        ),
      ).toEqual({ [a.id]: ["active", false], [b.id]: ["retired", true] });
      expect(await logRows([b.id])).toEqual([
        {
          id: logId,
          entity: "person",
          survivor_id: a.id,
          merged_id: b.id,
          rule: "same-email",
          confidence: 1,
          merged_by_user_id: null,
          merged_by_run: `${TAG}-run-1`,
          undone_at: null,
          undone_by_user_id: null,
          undone_by_run: null,
        },
      ]);
      // The crosswalk is not re-pointed.
      expect(
        ((await state([a.id, b.id, c.id])) as { crosswalk: unknown }).crosswalk,
      ).toEqual((before as { crosswalk: unknown }).crosswalk);
      expect(await merge.resolvePerson(b.key)).toBe(a.id);
      expect(await merge.resolvePerson(a.key)).toBe(a.id);

      await merge.merge({
        survivorId: c.id,
        mergedId: a.id,
        rule: "phone-surname",
        confidence: 0.95,
        actor: { run: `${TAG}-run-1` },
      });
      expect(await merge.resolvePerson(b.key)).toBe(c.id);
      expect(
        await merge.resolvePerson({ ...b.key, sourceId: `${TAG}-none` }),
      ).toBeNull();
    });

    it("#4604 people: undo restores the exact pre-merge state of both rows and their crosswalk resolution, and records who undid it", async () => {
      const a = await person();
      const b = await person();
      const reviewer = await person();
      const before = {
        state: await state([a.id, b.id]),
        resolved: [
          await merge.resolvePerson(a.key),
          await merge.resolvePerson(b.key),
        ],
      };

      const logId = await merge.merge({
        survivorId: a.id,
        mergedId: b.id,
        rule: "full-name-birth-date",
        confidence: 0.9,
        actor: { userId: reviewer.id },
      });
      expect(await merge.resolvePerson(b.key)).toBe(a.id);
      await merge.undo(logId, { userId: reviewer.id });

      expect({
        state: await state([a.id, b.id]),
        resolved: [
          await merge.resolvePerson(a.key),
          await merge.resolvePerson(b.key),
        ],
      }).toEqual(before);
      const [row] = await logRows([b.id]);
      expect(row).toMatchObject({
        merged_by_user_id: reviewer.id,
        merged_by_run: null,
        undone_by_user_id: reviewer.id,
        undone_by_run: null,
      });
      expect(row.undone_at).not.toBeNull();

      // Undoing an undone merge refuses and changes nothing.
      expect(await refusal(merge.undo(logId, { run: `${TAG}-run-2` }))).toBe(
        "already-undone",
      );
      expect((await logRows([b.id]))[0]).toEqual(row);
      expect(await refusal(merge.undo(randomUUID(), { run: "r" }))).toBe(
        "missing",
      );
    });

    it("#4604 people: a merge refuses — same row, a missing side, a retired side, a merged row with dependent rows — and writes nothing", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const actor = { run: `${TAG}-run-3` };
      const pair = (survivorId: string, mergedId: string) =>
        merge.merge({
          survivorId,
          mergedId,
          rule: "same-old-id",
          confidence: 1,
          actor,
        });

      const before = await state([a.id, b.id, c.id]);
      expect(await refusal(pair(a.id, a.id))).toBe("same-row");
      expect(await refusal(pair(a.id, randomUUID()))).toBe("missing");
      expect(await refusal(pair(randomUUID(), a.id))).toBe("missing");

      await pool.query(
        `CREATE TABLE ${DEP_TABLE} (user_id uuid NOT NULL REFERENCES users(id))`,
      );
      await pool.query(`INSERT INTO ${DEP_TABLE} (user_id) VALUES ($1)`, [
        b.id,
      ]);
      const dep = await pair(a.id, b.id).then(
        () => null,
        (e: unknown) => e,
      );
      expect(dep).toBeInstanceOf(PersonMergeRefusal);
      expect((dep as PersonMergeRefusal).reason).toBe("has-dependents");
      expect((dep as PersonMergeRefusal).message).toContain(DEP_TABLE);
      await pool.query(`DROP TABLE ${DEP_TABLE}`);
      expect(await state([a.id, b.id, c.id])).toEqual(before);
      expect(await logRows([a.id, b.id, c.id])).toEqual([]);

      await pair(a.id, b.id);
      const after = await state([a.id, b.id, c.id]);
      expect(await refusal(pair(c.id, b.id))).toBe("merged-retired");
      expect(await refusal(pair(b.id, c.id))).toBe("survivor-retired");
      expect(await state([a.id, b.id, c.id])).toEqual(after);
      expect(await logRows([a.id, b.id, c.id])).toHaveLength(1);
    });

    it("#4604 people: a run merges every auto group, returns the queued pairs and reports counts only", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const d = await person();
      const name = { surname: "Квазитестов", given: "Пробий", patronymic: "" };
      const cand = (
        id: string,
        over: Partial<PersonCandidate>,
      ): PersonCandidate => ({
        id,
        oldIds: [],
        emails: [],
        phones: [],
        name: null,
        birthDate: null,
        settlementId: null,
        specialtyIds: [],
        source: "bubble",
        modifiedAt: null,
        hasIdpSubject: false,
        verifiedEmails: [],
        verifiedPhones: [],
        confirmed: [],
        ...over,
      });
      const { report, queued } = await merge.applyAutoMerges(
        [
          cand(a.id, {
            emails: ["x@example.test"],
            hasIdpSubject: true,
            verifiedEmails: ["x@example.test"],
          }),
          cand(b.id, { emails: ["x@example.test"] }),
          cand(c.id, { name }),
          cand(d.id, { name }),
        ],
        { run: `${TAG}-run-4` },
      );
      expect(await merge.resolvePerson(b.key)).toBe(a.id);
      expect(queued).toEqual([
        {
          a: [c.id, d.id].sort()[0],
          b: [c.id, d.id].sort()[1],
          rule: "bare-full-name",
          confidence: 0.5,
          decision: "queued",
          held: "bare-full-name",
        },
      ]);
      expect(report).toMatchObject({
        candidates: 4,
        groups: 1,
        merges: {
          written: 1,
          refused: {
            "same-row": 0,
            missing: 0,
            "merged-retired": 0,
            "survivor-retired": 0,
            "has-dependents": 0,
          },
        },
      });
      expect(report.pairs["same-email"]).toEqual({ auto: 1, queued: 0 });
      expect(report.pairs["bare-full-name"]).toEqual({ auto: 0, queued: 1 });
      expect(report.held["bare-full-name"]).toBe(1);
      expect(report.merges.undone).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(report)).not.toMatch(/example\.test|Квазитестов/);

      // A second run over the same candidates refuses the already-merged row.
      const again = await merge.applyAutoMerges(
        [
          cand(a.id, {
            emails: ["x@example.test"],
            hasIdpSubject: true,
            verifiedEmails: ["x@example.test"],
          }),
          cand(b.id, { emails: ["x@example.test"] }),
        ],
        { run: `${TAG}-run-5` },
      );
      expect(again.report.merges.written).toBe(0);
      expect(again.report.merges.refused["merged-retired"]).toBe(1);
    });
  },
);
