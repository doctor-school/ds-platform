import "reflect-metadata";

import { randomUUID } from "node:crypto";

import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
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

import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { RAW_MESSAGE_TABLES } from "../../src/old-platform-migration/messages/message-records.js";
import { OldPlatformMessagesModule } from "../../src/old-platform-migration/messages/messages.module.js";
import {
  MESSAGES_COMMAND,
  OldPlatformMessages,
} from "../../src/old-platform-migration/messages/messages.service.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";

/**
 * #4613 — the old letters import writing to a real Postgres. Synthetic raw
 * tables under a per-process prefix; every address and id of a test holds its
 * `tag`.
 */
const PREFIX = `mwrite_${process.pid}_`;
const CREATED = "Tue Jun 06 15:24:29 UTC 2023";
const CHANGED = "Wed Jun 07 10:00:00 UTC 2023";

describe.skipIf(!process.env.DATABASE_URL)(
  "#4613 old-platform letters import — writes (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    let messages: OldPlatformMessages;
    let tag = "";

    const at = (name: string) => `${name}.${tag}@x.example`;
    const addAccount = async (name: string): Promise<string> => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
        [`sub-${randomUUID()}`, at(name)],
      );
      return rows[0]!.id;
    };
    const addContact = (userId: string, name: string) =>
      pool.query(
        `INSERT INTO user_contacts (user_id, kind, value, source)
         VALUES ($1, 'email', $2, 'migration')`,
        [userId, at(name)],
      );
    const letter = (id: string, to: string, theme = "Тема") => ({
      id: `${tag}-${id}`,
      to,
      theme,
      "@dateCreated": CREATED,
      "@dateChanged": CHANGED,
    });
    const load = (raw: Record<string, Record<string, string>[]>) =>
      loadRawLayer(pool, PREFIX, raw, false, RAW_MESSAGE_TABLES);
    const run = (dryRun = false) => messages.run({ rawPrefix: PREFIX, dryRun });
    /** The log and crosswalk rows of the test. */
    const contents = async () =>
      (
        await pool.query<{
          entity: string;
          source: string;
          modified: Date;
          row: Record<string, unknown>;
        }>(
          `SELECT c.source_entity AS entity, c.source_id AS source,
                  c.source_modified_at AS modified, c.last_run_at, to_jsonb(m) AS row
             FROM migration_crosswalk c JOIN message_log m ON m.id = c.target_id
            WHERE c.target_table = 'message_log' AND c.source_id LIKE $1
            ORDER BY 1, 2`,
          [`${tag}-%`],
        )
      ).rows;

    beforeAll(async () => {
      app = await NestFactory.createApplicationContext(
        OldPlatformMessagesModule,
        { logger: false },
      );
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      messages = app.get(OldPlatformMessages);
    });
    beforeEach(() => {
      tag = randomUUID().slice(0, 8);
    });
    afterEach(async () => {
      const mine = `(SELECT id FROM users WHERE email::text LIKE $1)`;
      const like = [`%.${tag}@x.example`];
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        [`${tag}-%`],
      );
      await pool.query(
        `DELETE FROM message_log WHERE person_id IN ${mine}`,
        like,
      );
      await pool.query(
        `DELETE FROM merge_log WHERE merged_id IN ${mine}`,
        like,
      );
      await pool.query(
        `DELETE FROM user_contacts WHERE user_id IN ${mine}`,
        like,
      );
      await pool.query(`DELETE FROM users WHERE email::text LIKE $1`, like);
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await app.close();
    });

    it("#4613: a dry run writes nothing and says what the run then writes; the counts add up; a second run writes nothing", async () => {
      const own = await addAccount("own");
      const other = await addAccount("other");
      await addContact(other, "second");
      await addContact(own, "shared");
      await addContact(other, "shared");
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('directual', 'webuser', $1, 'users', $2, now(), now())`,
        [`${tag}-w`, own],
      );
      await load({
        sendmail: [
          letter("1", ` ${at("OWN")} `),
          letter("2", at("second")),
          letter("3", at("shared")),
          letter("4", at("nobody")),
          letter("5", ""),
        ],
        maillog: [
          {
            id: `${tag}-1`,
            emailTo: at("own"),
            title: "Тема",
            dateCreated: "2026-06-06T15:24:29Z",
            "@dateChanged": CHANGED,
          },
        ],
        sendler: [{ id: "n1", template_id: "t-7" }],
        sendlerLog: [
          {
            id: `${tag}-1`,
            user: `${tag}-w`,
            newsletter: "n1",
            resend_id: "resend-1",
            email_sent: "true",
            email_bounced: "true",
            "@dateCreated": CREATED,
            "@dateChanged": CHANGED,
          },
        ],
      });

      const dry = await run(true);
      expect(await contents()).toEqual([]);
      const real = await run();
      expect({ ...dry, dryRun: false }).toEqual(real);
      expect(real).toMatchObject({
        sendmail: { read: 5, written: 2, carried: 0 },
        maillog: { read: 1, written: 1 },
        sendler_log: { read: 1, written: 1 },
        recipients: { email: 2, contact: 1, source: 1 },
        writes: { messages: 4, crosswalk: 4, crosswalkTouched: 0 },
      });
      for (const t of [real.sendmail, real.maillog, real.sendler_log])
        expect(
          t.written +
            t.carried +
            Object.values(t.notCarried).reduce((a, b) => a + b, 0),
        ).toBe(t.read);

      const after = await contents();
      expect(
        after.map((r) => [r.entity, r.source, r.row["person_id"]]),
      ).toEqual([
        ["maillog", `${tag}-1`, own],
        ["sendler_log", `${tag}-1`, own],
        ["sendmail", `${tag}-1`, own],
        ["sendmail", `${tag}-2`, other],
      ]);
      expect(after[1]!.row).toMatchObject({
        channel: "email",
        source: "migration",
        template: "legacy:t-7",
        delivery_status: "bounced",
        provider_message_id: "resend-1",
        provider: null,
        failure_class: null,
      });
      expect(after[2]!.row).toMatchObject({
        template: "legacy:other",
        delivery_status: "sent",
        provider_message_id: null,
      });
      const sent = new Date("2023-06-06T15:24:29Z").getTime();
      for (const key of ["sent_at", "status_at"])
        expect(Date.parse(after[2]!.row[key] as string)).toBe(sent);
      expect(after[2]!.modified).toEqual(new Date("2023-06-07T10:00:00Z"));

      const again = await run();
      expect(again.writes).toEqual({
        messages: 0,
        crosswalk: 0,
        crosswalkTouched: 0,
      });
      expect(again.sendmail).toMatchObject({ written: 0, carried: 2 });
      expect(await contents()).toEqual(after);
    });

    it("#4613: a later run adds the letters of an account that appeared later and of a shared address after its merge, and touches no other", async () => {
      const a = await addAccount("a");
      const b = await addAccount("b");
      await addContact(a, "shared");
      await addContact(b, "shared");
      await load({
        sendmail: [
          letter("1", at("a")),
          letter("2", at("late")),
          letter("3", at("shared")),
        ],
      });
      expect((await run()).writes.messages).toBe(1);
      const [first] = await contents();

      const late = await addAccount("late");
      await pool.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [b],
      );
      await pool.query(
        `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run)
         VALUES ('person', $1, $2, 'test', 1, 'test')`,
        [a, b],
      );
      const r = await run();
      expect(r.sendmail).toMatchObject({ written: 2, carried: 1 });
      const after = await contents();
      expect(after[0]).toEqual(first);
      expect(after.slice(1).map((m) => m.row["person_id"])).toEqual([late, a]);
    });

    it("#4613: a letter of a deactivated account goes to nobody, not to another holder of the address, and is carried after the reactivation", async () => {
      const paused = await addAccount("paused");
      const other = await addAccount("other");
      await addContact(other, "paused");
      const setDeactivated = (value: string) =>
        pool.query(`UPDATE users SET deactivated_at = ${value} WHERE id = $1`, [
          paused,
        ]);
      await setDeactivated("now()");
      await load({ sendmail: [letter("1", at("paused"))] });
      expect((await run()).sendmail).toMatchObject({
        written: 0,
        notCarried: { "account-erased": 1 },
      });
      expect(await contents()).toEqual([]);

      await setDeactivated("NULL");
      expect((await run()).writes.messages).toBe(1);
      expect((await contents())[0]!.row["person_id"]).toBe(paused);
    });

    it("#4613: more letters than one batch are all written", async () => {
      await addAccount("many");
      await load({ sendmail: [letter("seed", "")] });
      await pool.query(
        `INSERT INTO "${PREFIX}directual".sendmail (id, "to", theme, "@dateCreated")
         SELECT $1 || i, $2, 'Тема', $3 FROM generate_series(1, 5001) i`,
        [`${tag}-many-`, at("many"), CREATED],
      );
      expect((await run()).writes).toMatchObject({
        messages: 5001,
        crosswalk: 5001,
      });
      expect(await contents()).toHaveLength(5001);
    });

    it("#4613: a missing raw column and a second run at the same time are refused, and nothing is written", async () => {
      await addAccount("own");
      await load({ sendmail: [letter("1", at("own"))] });
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [MESSAGES_COMMAND],
        );
        await expect(run()).rejects.toThrow(/another run/);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      await pool.query(
        `ALTER TABLE "${PREFIX}directual".sendmail DROP COLUMN theme`,
      );
      await expect(run()).rejects.toThrow(/raw_directual\.sendmail\.theme/);
      expect(await contents()).toEqual([]);
    });
  },
);
