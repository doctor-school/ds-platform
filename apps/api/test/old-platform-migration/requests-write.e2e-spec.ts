import "reflect-metadata";

import { randomUUID } from "node:crypto";

import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { DrizzleHandle } from "@ds/db";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { eraseApplicationsOfAccount } from "../../src/applications/applications.service.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { RAW_REQUEST_TABLES } from "../../src/old-platform-migration/requests/request-records.js";
import { OldPlatformRequestsModule } from "../../src/old-platform-migration/requests/requests.module.js";
import { OldPlatformRequests } from "../../src/old-platform-migration/requests/requests.service.js";
import { bubbleId, dropRawLayer, loadRawLayer } from "./people-fixtures.js";

/**
 * #4613 — the old support requests import writing to a real Postgres.
 * Synthetic raw tables under a per-process prefix; every address and id of a
 * test holds its `tag`.
 */
const PREFIX = `rwrite_${process.pid}_`;

describe.skipIf(!process.env.DATABASE_URL)(
  "#4613 old-platform support requests import — writes (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    let requests: OldPlatformRequests;
    let tag = "";

    const at = (name: string) => `${name}.${tag}@x.example`;
    const addAccount = async (name: string): Promise<string> => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
        [`sub-${randomUUID()}`, at(name)],
      );
      return rows[0]!.id;
    };
    /** The Bubble user `u` became this account. */
    const trace = (userId: string) =>
      pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'users', $1, 'users', $2, now(), now())`,
        [`${tag}-u`, userId],
      );
    const feedback = (id: string, over: Record<string, string> = {}) => ({
      id: `${tag}-${id}`,
      email: "typed@x.example",
      theme: '{"value": "Сертификат"}',
      text: "Не открывается сертификат",
      fio: "Тест Тестов",
      "@dateCreated": "Wed Jun 05 09:00:00 UTC 2024",
      "@dateChanged": "Thu Jun 06 09:00:00 UTC 2024",
      ...over,
    });
    const question = (id: string, over: Record<string, string> = {}) => ({
      "unique id": bubbleId(`${tag}-${id}`),
      id: "1042",
      username: "Тест",
      message: "Не приходит письмо",
      status: "В процессе",
      "Creation Date": "Mar 28, 2023 3:47 pm",
      "Modified Date": "Mar 29, 2023 3:47 pm",
      ...over,
    });
    const load = (raw: Record<string, Record<string, string>[]>) =>
      loadRawLayer(
        pool,
        PREFIX,
        {
          bubbleUsers: [{ "unique id": `${tag}-u`, email: at("old") }],
          ...raw,
        },
        false,
        RAW_REQUEST_TABLES,
      );
    const run = (dryRun = false) => requests.run({ rawPrefix: PREFIX, dryRun });
    /** The applications of the test with their crosswalk rows. */
    const contents = async () =>
      (
        await pool.query<{
          entity: string;
          modified: Date;
          row: Record<string, unknown> & { id: string };
        }>(
          `SELECT c.source_entity AS entity, c.source_modified_at AS modified,
                  c.last_run_at, to_jsonb(a) AS row
             FROM migration_crosswalk c JOIN applications a ON a.id = c.target_id
            WHERE c.target_table = 'applications' AND c.source_id LIKE $1
            ORDER BY c.source_entity, c.source_id`,
          [`%${tag}-%`],
        )
      ).rows;
    const nothingWritten = {
      applications: 0,
      open: 0,
      applicants: 0,
      crosswalk: 0,
      crosswalkTouched: 0,
    };

    beforeAll(async () => {
      app = await NestFactory.createApplicationContext(
        OldPlatformRequestsModule,
        { logger: false },
      );
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      requests = app.get(OldPlatformRequests);
    });
    beforeEach(() => {
      tag = randomUUID().slice(0, 8);
    });
    afterEach(async () => {
      const ids = (await contents()).map((r) => r.row.id);
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        [`%${tag}-%`],
      );
      await pool.query(`DELETE FROM applications WHERE id = ANY($1::uuid[])`, [
        ids,
      ]);
      await pool.query(`DELETE FROM users WHERE email::text LIKE $1`, [
        `%.${tag}@x.example`,
      ]);
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await app.close();
    });

    it("#4613: both forms land as support requests with no notice and no consent, in the ledger as migration; a dry run and a second run write nothing", async () => {
      const own = await addAccount("own");
      const old = await addAccount("old");
      await trace(old);
      await load({
        feedback: [
          feedback("1", { email_user_base: at("own") }),
          feedback("2", { text: "" }),
        ],
        questions: [question("1", { Creator: at("old") })],
      });

      const dry = await run(true);
      expect(await contents()).toEqual([]);
      const real = await run();
      expect({ ...dry, dryRun: false }).toEqual(real);
      expect(real).toMatchObject({
        feedback_form_ds: {
          read: 2,
          written: 1,
          notCarried: { "message-empty": 1 },
        },
        support_questions: { read: 1, written: 1 },
        applicants: { known: 2 },
        writes: { applications: 2, open: 1, applicants: 0, crosswalk: 2 },
      });

      const after = await contents();
      const common = {
        kind: "support",
        team_notice: "imported",
        receipt_notice: "not_applicable",
        consent_record_id: null,
        consent_purpose: null,
        consent_version_tag: null,
        pd_erased_at: null,
      };
      expect(after.map((r) => r.row)).toMatchObject([
        {
          ...common,
          status: "closed",
          outcome: "accepted",
          applicant_user_id: own,
          subject_line: "Сертификат",
          payload: {
            subject: "Сертификат",
            message: "Не открывается сертификат",
          },
          contact: { name: "Тест Тестов", email: "typed@x.example" },
        },
        {
          ...common,
          status: "new",
          outcome: null,
          closed_at: null,
          applicant_user_id: old,
          subject_line: "Обращение № 1042",
          payload: { number: "1042", message: "Не приходит письмо" },
          contact: { name: "Тест" },
        },
      ]);
      expect(Date.parse(after[0]!.row["closed_at"] as string)).toBe(
        Date.parse("2024-06-05T09:00:00Z"),
      );
      const ledger = await pool.query<{ source: string }>(
        `SELECT metadata->>'source' AS source FROM audit_ledger
          WHERE event_type = 'data.applications.insert'
            AND metadata->'pk'->>'id' = ANY($1::text[])`,
        [after.map((r) => r.row.id)],
      );
      expect(ledger.rows).toEqual([
        { source: "migration" },
        { source: "migration" },
      ]);

      expect((await run()).writes).toEqual(nothingWritten);
      expect(await contents()).toEqual(after);
    });

    it("#4613: a later run sets the empty applicant and keeps what an administrator changed", async () => {
      await load({
        feedback: [feedback("1", { email_user_base: at("late") })],
        questions: [question("1", { Creator: at("old") })],
      });
      await run();
      const [, asked] = await contents();
      await pool.query(
        `UPDATE applications SET status = 'in_review', status_changed_at = now(), version = version + 1
          WHERE id = $1`,
        [asked!.row.id],
      );
      const before = await contents();

      const late = await addAccount("late");
      const old = await addAccount("old");
      await trace(old);
      expect((await run()).writes).toEqual({
        ...nothingWritten,
        applicants: 2,
      });
      const after = await contents();
      expect(after.map((r) => r.row)).toEqual(
        before.map(({ row }, i) => ({
          ...row,
          applicant_user_id: [late, old][i],
          version: (row["version"] as number) + 1,
        })),
      );
      expect((await run()).writes).toEqual(nothingWritten);
    });

    it("#4613: a source date that moved is kept in the crosswalk row of that record alone, and the request stays as it was", async () => {
      const load3 = (feedbackDate: string, questionDate: string) =>
        load({
          feedback: [
            feedback("1", { "@dateChanged": feedbackDate }),
            feedback("2"),
          ],
          questions: [
            question("1", {
              status: "Одобрено",
              "Modified Date": questionDate,
            }),
          ],
        });
      await load3("Thu Jun 06 09:00:00 UTC 2024", "Mar 29, 2023 3:47 pm");
      await run();
      const before = await contents();

      await load3("Fri Jun 07 09:00:00 UTC 2024", "Mar 30, 2023 3:47 pm");
      expect((await run()).writes).toEqual({
        ...nothingWritten,
        crosswalkTouched: 2,
      });
      const after = await contents();
      expect(after.map((r) => r.row)).toEqual(before.map((r) => r.row));
      expect(after.map((r) => r.modified)).toEqual([
        new Date("2024-06-07T09:00:00Z"),
        new Date("2024-06-06T09:00:00Z"),
        new Date(before[2]!.modified.getTime() + 24 * 60 * 60 * 1000),
      ]);
      expect(after[1]).toEqual(before[1]);
      expect((await run()).writes).toEqual(nothingWritten);
    });

    it("#4613: an erased request is neither changed nor written again, and a request of an erased account is not carried", async () => {
      const own = await addAccount("own");
      await load({
        feedback: [feedback("1", { email_user_base: at("own") })],
      });
      await run();
      await app
        .get<DrizzleHandle["db"]>(DRIZZLE_DB)
        .transaction((tx) => eraseApplicationsOfAccount(own, tx));
      const erased = await contents();
      expect(erased[0]!.row["payload"]).toEqual({ erased: true });
      expect((await run()).writes).toEqual(nothingWritten);
      expect(await contents()).toEqual(erased);

      await pool.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [own],
      );
      await load({
        feedback: [
          feedback("1", { email_user_base: at("own") }),
          feedback("2", { email_user_base: at("own") }),
        ],
      });
      const r = await run();
      expect(r.feedback_form_ds).toMatchObject({
        carried: 1,
        written: 0,
        notCarried: { "account-erased": 1 },
      });
      expect(await contents()).toEqual(erased);
    });

    it("#4613: an unknown status and a missing raw column refuse the run, and nothing is written", async () => {
      await load({
        feedback: [feedback("1")],
        questions: [question("1", { status: "Другое" })],
      });
      await expect(run()).rejects.toThrow(/^1 row/);
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble".support_questions DROP COLUMN "Creator"`,
      );
      await expect(run()).rejects.toThrow(
        /raw_bubble\.support_questions\.Creator/,
      );
      expect(await contents()).toEqual([]);
    });
  },
);
