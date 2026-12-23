import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  MergeCandidateRefusal,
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
        `DELETE FROM merge_candidates WHERE left_id = ANY($1::uuid[]) OR right_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM merge_log WHERE survivor_id = ANY($1::uuid[]) OR merged_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id = ANY($1::text[])`,
        [sourceIds],
      );
      await pool.query(
        `DELETE FROM message_log WHERE person_id = ANY($1::uuid[])`,
        [userIds],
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

    it("#4613: message_log rows alone do not block a merge — they stay on the retired account through the merge and its undo; with another reference the merge is still refused", async () => {
      const a = await person();
      const b = await person();
      const pair = () =>
        merge.merge({
          survivorId: a.id,
          mergedId: b.id,
          rule: "same-email",
          confidence: 1,
          actor: { run: `${TAG}-run-4613` },
        });
      // One row in a monthly partition, one in the default partition.
      await pool.query(
        `INSERT INTO message_log (person_id, channel, template, sent_at, delivery_status, status_at, source)
         SELECT $1, 'email', 'login-code.v1', at, 'sent', at, 'ds'
           FROM unnest(ARRAY['2020-01-01'::timestamptz, now()]) AS at`,
        [b.id],
      );
      const logged = async () =>
        (
          await pool.query(
            `SELECT to_jsonb(m) AS row FROM message_log m
              WHERE person_id = ANY($1::uuid[]) ORDER BY sent_at`,
            [[a.id, b.id]],
          )
        ).rows;
      const before = { state: await state([a.id, b.id]), log: await logged() };
      expect(before.log).toHaveLength(2);

      await pool.query(
        `CREATE TABLE ${DEP_TABLE} (user_id uuid NOT NULL REFERENCES users(id))`,
      );
      await pool.query(`INSERT INTO ${DEP_TABLE} (user_id) VALUES ($1)`, [
        b.id,
      ]);
      const refused = await pair().then(
        () => null,
        (e: unknown) => e as PersonMergeRefusal,
      );
      expect(refused?.message).toBe(`has-dependents: ${DEP_TABLE}.user_id`);
      await pool.query(`DROP TABLE ${DEP_TABLE}`);

      const logId = await pair();
      expect(await merge.resolvePerson(b.key)).toBe(a.id);
      expect(await logged()).toEqual(before.log);
      await merge.undo(logId, { run: `${TAG}-run-4613` });
      expect({
        state: await state([a.id, b.id]),
        log: await logged(),
      }).toEqual(before);
    });

    it("#4613: an account with a support request is not merged: the request stays findable for the erasure of its person", async () => {
      const a = await person();
      const b = await person();
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO applications (kind, applicant_user_id, payload, contact, team_notice, receipt_notice)
         VALUES ('support', $1, '{"message":"тест"}', '{"name":"Тест"}', 'imported', 'not_applicable')
         RETURNING id`,
        [b.id],
      );
      try {
        const before = await state([a.id, b.id]);
        const refused = await merge
          .merge({
            survivorId: a.id,
            mergedId: b.id,
            rule: "same-email",
            confidence: 1,
            actor: { run: TAG },
          })
          .catch((e: unknown) => e as PersonMergeRefusal);
        expect(refused).toMatchObject({
          reason: "has-dependents",
          message: "has-dependents: applications.applicant_user_id",
        });
        expect(await state([a.id, b.id])).toEqual(before);
      } finally {
        await pool.query(`DELETE FROM applications WHERE id = $1`, [
          rows[0]!.id,
        ]);
      }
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
        gender: null,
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
          // Two live accounts on one e-mail: held, never auto.
          cand(c.id, { name, emails: ["y@example.test"], hasIdpSubject: true }),
          cand(d.id, { name, emails: ["y@example.test"], hasIdpSubject: true }),
        ],
        { run: `${TAG}-run-4` },
      );
      expect(await merge.resolvePerson(b.key)).toBe(a.id);
      expect(queued).toEqual([
        {
          a: [c.id, d.id].sort()[0],
          b: [c.id, d.id].sort()[1],
          rule: "same-email",
          confidence: 1,
          decision: "queued",
          held: "two-idp-subjects",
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
      expect(report.pairs["same-email"]).toEqual({ auto: 1, queued: 1 });
      expect(report.held["two-idp-subjects"]).toBe(1);
      expect(report.register).toEqual({ written: 1, rejected: 0 });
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
      expect(again.report.merges.unchanged).toBe(1);
      expect(again.report.register).toEqual({ written: 0, rejected: 0 });
      expect(again.report.merges.refused["merged-retired"]).toBe(0);
    });

    it("#4604 people: a merged row that a person column with no foreign key references (a points account, a points fact) refuses has-dependents; a non-person subject does not", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const actor = { run: `${TAG}-run-6` };
      const pair = (mergedId: string) =>
        merge.merge({
          survivorId: a.id,
          mergedId,
          rule: "same-old-id",
          confidence: 1,
          actor,
        });

      const { rows: acct } = await pool.query<{ id: string }>(
        `INSERT INTO points_accounts (subject_kind, subject_id, unit)
         VALUES ('person', $1, 'attention_points') RETURNING id`,
        [b.id],
      );
      const before = await state([a.id, b.id]);
      const byAccount = await pair(b.id).then(
        () => null,
        (e: unknown) => e as PersonMergeRefusal,
      );
      expect(byAccount?.reason).toBe("has-dependents");
      expect(byAccount?.message).toContain("points_accounts.subject_id");
      expect(await state([a.id, b.id])).toEqual(before);
      // A subject of another kind holding the same uuid is no person reference.
      await pool.query(
        `UPDATE points_accounts SET subject_kind = 'organisation' WHERE id = $1`,
        [acct[0]!.id],
      );
      await pair(b.id);
      await pool.query(`DELETE FROM points_accounts WHERE id = $1`, [
        acct[0]!.id,
      ]);

      // points_facts is append-only: the synthetic fact stays (no FK).
      await pool.query(
        `INSERT INTO points_facts (event_id, type, person_id, occurred_at, outcome)
         VALUES ($1, 'synthetic', $2, now(), 'no-effect')`,
        [`${TAG}-fact-${c.id}`, c.id],
      );
      const byFact = await pair(c.id).then(
        () => null,
        (e: unknown) => e as PersonMergeRefusal,
      );
      expect(byFact?.reason).toBe("has-dependents");
      expect(byFact?.message).toContain("points_facts.person_id");
      expect(await logRows([c.id])).toEqual([]);
    });

    it("#4604 people: an undone auto merge is not redone on the next run — no new merge_log row, the row stays active, the pair is reported queued (undone-merge)", async () => {
      const a = await person();
      const b = await person();
      const cand = (id: string): PersonCandidate => ({
        id,
        oldIds: [`${TAG}-old-${a.id}`],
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
      });
      const input = [cand(a.id), cand(b.id)];
      const [survivorId, mergedId] = [a.id, b.id].sort() as [string, string];

      const first = await merge.applyAutoMerges(input, { run: `${TAG}-run-7` });
      expect(first.report.merges.written).toBe(1);
      const [log] = await logRows([mergedId]);
      await merge.undo(log.id, { userId: survivorId });
      const undone = await logRows([a.id, b.id]);

      const again = await merge.applyAutoMerges(input, { run: `${TAG}-run-8` });
      expect(again.report.merges.written).toBe(0);
      expect(again.report.groups).toBe(0);
      expect(again.report.held["undone-merge"]).toBe(1);
      expect(again.queued).toEqual([
        {
          a: survivorId,
          b: mergedId,
          rule: "same-old-id",
          confidence: 1,
          decision: "queued",
          held: "undone-merge",
        },
      ]);
      expect(await logRows([a.id, b.id])).toEqual(undone);
      const { rows } = await pool.query(
        `SELECT record_status FROM users WHERE id = $1`,
        [mergedId],
      );
      expect(rows[0].record_status).toBe("active");
    });

    it("#4604 people: the resolver after undoing a link of a chain — undo B→C resolves A to B; then undo A→B resolves A to A", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const step = (survivorId: string, mergedId: string) =>
        merge.merge({
          survivorId,
          mergedId,
          rule: "same-email",
          confidence: 1,
          actor: { run: `${TAG}-run-9` },
        });
      const ab = await step(b.id, a.id);
      const bc = await step(c.id, b.id);
      expect(await merge.resolvePerson(a.key)).toBe(c.id);
      await merge.undo(bc, { run: `${TAG}-run-9` });
      expect(await merge.resolvePerson(a.key)).toBe(b.id);
      expect(await merge.resolvePerson(b.key)).toBe(b.id);
      await merge.undo(ab, { run: `${TAG}-run-9` });
      expect(await merge.resolvePerson(a.key)).toBe(a.id);
    });

    /** Two live accounts on one e-mail: the pair is held (two-idp-subjects). */
    const heldPair = (x: string, y: string): PersonCandidate[] =>
      [x, y].map((id) => ({
        id,
        oldIds: [],
        emails: [`held-${x}@example.test`],
        phones: [],
        name: null,
        birthDate: null,
        settlementId: null,
        specialtyIds: [],
        source: "bubble",
        modifiedAt: null,
        hasIdpSubject: true,
        verifiedEmails: [],
        verifiedPhones: [],
        confirmed: [],
      }));

    async function registerRows(ids: readonly string[]) {
      const { rows } = await pool.query(
        `SELECT to_jsonb(m) AS row FROM merge_candidates m
          WHERE left_id = ANY($1::uuid[]) OR right_id = ANY($1::uuid[])
          ORDER BY left_id, right_id`,
        [ids],
      );
      return rows.map((r) => r.row as Record<string, unknown>);
    }

    async function candidateRefusal(p: Promise<unknown>): Promise<string> {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(MergeCandidateRefusal);
      return (err as MergeCandidateRefusal).reason;
    }

    it("#4604 register: a run records every queued pair (status queued, first seen run); a re-run over the same input writes nothing", async () => {
      const a = await person();
      const b = await person();
      const [left, right] = [a.id, b.id].sort() as [string, string];
      const first = await merge.applyAutoMerges(heldPair(a.id, b.id), {
        run: `${TAG}-reg-1`,
      });
      expect(first.report.register).toEqual({ written: 1, rejected: 0 });
      const rows = await registerRows([a.id, b.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entity: "person",
        left_id: left,
        right_id: right,
        rule: "same-email",
        confidence: 1,
        hold_reason: "two-idp-subjects",
        status: "queued",
        decided_at: null,
        decided_by_user_id: null,
        decided_by_run: null,
        merge_log_id: null,
        first_seen_run: `${TAG}-reg-1`,
      });
      const again = await merge.applyAutoMerges(heldPair(a.id, b.id), {
        run: `${TAG}-reg-2`,
      });
      expect(again.report.register).toEqual({ written: 0, rejected: 0 });
      expect(await registerRows([a.id, b.id])).toEqual(rows);
    });

    it("#4604 register: a rejected pair is never queued again and never merged — even when a later run would auto-merge it", async () => {
      const a = await person();
      const b = await person();
      await merge.applyAutoMerges(heldPair(a.id, b.id), {
        run: `${TAG}-reg-3`,
      });
      const [row] = await registerRows([a.id, b.id]);
      await merge.rejectCandidate(row!.id as string, { userId: a.id });
      const [rejected] = await registerRows([a.id, b.id]);
      expect(rejected).toMatchObject({
        status: "rejected",
        decided_by_user_id: a.id,
        decided_by_run: null,
        merge_log_id: null,
      });
      expect(rejected!.decided_at).not.toBeNull();

      // The same rows as two plain records on one e-mail would be an auto pair.
      const plain = heldPair(a.id, b.id).map((c) => ({
        ...c,
        hasIdpSubject: false,
      }));
      const later = await merge.applyAutoMerges(plain, { run: `${TAG}-reg-4` });
      expect(later.queued).toEqual([]);
      expect(later.report.groups).toBe(0);
      expect(later.report.merges.written).toBe(0);
      expect(later.report.register).toEqual({ written: 0, rejected: 1 });
      expect(await logRows([a.id, b.id])).toEqual([]);
      expect(await registerRows([a.id, b.id])).toEqual([rejected]);
    });

    it("#4604 register: confirming merges through the merge log with the decider as actor and records the merge", async () => {
      const a = await person();
      const b = await person();
      const decider = await person();
      await merge.applyAutoMerges(heldPair(a.id, b.id), {
        run: `${TAG}-reg-5`,
      });
      const [row] = await registerRows([a.id, b.id]);
      const logId = await merge.confirmCandidate(
        row!.id as string,
        { userId: decider.id },
        b.id,
      );
      const [log] = await logRows([a.id]);
      expect(log).toMatchObject({
        id: logId,
        entity: "person",
        survivor_id: b.id,
        merged_id: a.id,
        rule: "same-email",
        confidence: 1,
        merged_by_user_id: decider.id,
        merged_by_run: null,
      });
      expect(await merge.resolvePerson(a.key)).toBe(b.id);
      const [confirmed] = await registerRows([a.id, b.id]);
      expect(confirmed).toMatchObject({
        status: "confirmed",
        decided_by_user_id: decider.id,
        decided_by_run: null,
        merge_log_id: logId,
      });
    });

    it("#4604 register: a decided row refuses confirm and reject; a survivor that is not a side and a refused merge write nothing", async () => {
      const a = await person();
      const b = await person();
      await merge.applyAutoMerges(heldPair(a.id, b.id), {
        run: `${TAG}-reg-6`,
      });
      const [row] = await registerRows([a.id, b.id]);
      const id = row!.id as string;
      expect(
        await candidateRefusal(
          merge.confirmCandidate(id, { run: `${TAG}-reg-6` }, randomUUID()),
        ),
      ).toBe("not-a-side");
      expect(
        await candidateRefusal(
          merge.rejectCandidate(randomUUID(), { run: `${TAG}-reg-6` }),
        ),
      ).toBe("missing");
      // A merge the merge log refuses leaves the row queued.
      await pool.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [a.id],
      );
      expect(
        await refusal(
          merge.confirmCandidate(id, { run: `${TAG}-reg-6` }, b.id),
        ),
      ).toBe("merged-retired");
      await pool.query(
        `UPDATE users SET record_status = 'active', deleted_at = NULL WHERE id = $1`,
        [a.id],
      );
      expect(await registerRows([a.id, b.id])).toEqual([row]);

      await merge.rejectCandidate(id, { run: `${TAG}-reg-6` });
      const [decided] = await registerRows([a.id, b.id]);
      expect(decided).toMatchObject({
        status: "rejected",
        decided_by_run: `${TAG}-reg-6`,
        decided_by_user_id: null,
      });
      expect(
        await candidateRefusal(
          merge.confirmCandidate(id, { run: `${TAG}-reg-6` }, a.id),
        ),
      ).toBe("decided");
      expect(
        await candidateRefusal(
          merge.rejectCandidate(id, { run: `${TAG}-reg-6` }),
        ),
      ).toBe("decided");
      expect(await registerRows([a.id, b.id])).toEqual([decided]);
      expect(await logRows([a.id, b.id])).toEqual([]);
    });
  },
);
