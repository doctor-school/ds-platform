import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { COMMON_GIVEN_MIN_RECORDS } from "../../src/old-platform-migration/cleansing/name-order.js";
import { OldPlatformPeople } from "../../src/old-platform-migration/people/people.service.js";
import { RAW_PEOPLE_TABLES } from "../../src/old-platform-migration/people/raw-people.js";
import { PeopleRefusal } from "../../src/old-platform-migration/people/source-records.js";

/**
 * #4490 — the people dry run against real Postgres: synthetic raw tables under
 * a per-process schema prefix, live `users` rows, crosswalk rows and value
 * links → the plan and its report. Every value is made up.
 */
const PREFIX = `people_${process.pid}_`;
const MARK = `p4490-${process.pid}`;
const mail = (name: string) => `${name}.${MARK}@x.example`;
const CITY = `Тестоград ${MARK}`;
const SHARED_PHONE = `+7916${String(1000000 + (process.pid % 8999999))}`;

type Rows = readonly Record<string, string>[];

const bubble = (id: string, over: Record<string, string>) => ({
  "unique id": id,
  "Creation Date": "Mar 28, 2023 3:47 pm",
  "Modified Date": "Mar 28, 2024 3:47 pm",
  ...over,
});

const RAW: Readonly<Partial<Record<keyof typeof RAW_PEOPLE_TABLES, Rows>>> = {
  bubbleUsers: [
    // Enough «Анна» given names to make the swapped pair below evident.
    ...Array.from({ length: COMMON_GIVEN_MIN_RECORDS }, (_, i) =>
      bubble(`crowd-${i}`, {
        email: mail(`crowd${i}`),
        lastName: `Тестов${i}`,
        firstName: "Анна",
      }),
    ),
    bubble("swapped", {
      email: mail("swapped"),
      lastName: "Анна",
      firstName: "Пробникова",
      city: CITY,
    }),
    bubble("twin-1", { email: mail("twin"), birthday: "Jan 5, 1970 9:00 am" }),
    bubble("live", { email: mail("live"), phone: "89160304050" }),
    bubble("created", { email: mail("created") }),
    // Same phone and name as the two live accounts below.
    bubble("sharer", {
      email: mail("sharer"),
      phone: SHARED_PHONE,
      lastName: "Пробова",
      firstName: "Вера",
    }),
  ],
  webUsers: [
    {
      id: "w1",
      bubble_id: "swapped",
      email: mail("second"),
      lastName: "Пробникова",
      firstName: "Анна",
      "@dateChanged_2": "Tue May 28 11:30:21 UTC 2024",
    },
  ],
  allUsers: [
    { id: "a1", email: mail("twin"), birthday: "1980-01-05" },
    { id: "a2", phone: "89160304051" },
  ],
  newUsers: [{ id: "n1", email: mail("created") }],
  looseUsers: [{ id: "l1", ids: "1", fail_mail: "89160304052" }],
  exchange: [
    { id: "x1", ids: "1", emails: "{}" },
    { id: "x2", ids: "2", all_user_link: "a1" },
    { id: "x3", ids: "3", emails: `[{"value":"${mail("own")}"}]` },
  ],
  response: [
    {
      id: "r1",
      response: JSON.stringify([
        { fullName: `Тест Запись ${mail("marked")}` },
        { fullName: "Пробов Лев", email: mail("live") },
      ]),
    },
  ],
};

describe.skipIf(!process.env.DATABASE_URL)(
  "#4490 old-platform people dry run (e2e)",
  () => {
    let pool: pg.Pool;
    let people: OldPlatformPeople;
    const ids = {
      live: randomUUID(),
      created: randomUUID(),
      merged: randomUUID(),
      sharedA: randomUUID(),
      sharedB: randomUUID(),
      settlement: randomUUID(),
    };
    const userIds = [
      ids.live,
      ids.created,
      ids.merged,
      ids.sharedA,
      ids.sharedB,
    ];

    const dropRaw = async () => {
      for (const s of ["bubble", "directual"])
        await pool.query(`DROP SCHEMA IF EXISTS "${PREFIX}${s}" CASCADE`);
    };

    async function loadRaw(reverse = false): Promise<void> {
      await dropRaw();
      for (const s of ["bubble", "directual"])
        await pool.query(`CREATE SCHEMA "${PREFIX}${s}"`);
      for (const [key, t] of Object.entries(RAW_PEOPLE_TABLES)) {
        const name = `"${PREFIX}${t.schema}"."${t.table}"`;
        await pool.query(
          `CREATE TABLE ${name} (${t.columns.map((c) => `"${c}" text`).join(", ")})`,
        );
        const rows = [...(RAW[key as keyof typeof RAW] ?? [])];
        for (const row of reverse ? rows.reverse() : rows)
          await pool.query(
            `INSERT INTO ${name} VALUES (${t.columns.map((_, i) => `$${i + 1}`).join(", ")})`,
            t.columns.map((c) => row[c] ?? null),
          );
      }
    }

    const addUser = (
      id: string,
      email: string,
      over: { phone?: string; verified?: boolean; name?: string } = {},
    ) =>
      pool.query(
        `INSERT INTO users (id, zitadel_sub, email, phone, email_verified, phone_verified, display_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          `sub-${id}`,
          email,
          over.phone ?? null,
          over.verified ?? false,
          over.phone !== undefined,
          over.name ?? null,
        ],
      );

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      people = new OldPlatformPeople(pool);
      await addUser(ids.live, mail("live"), { verified: true });
      // The earlier run made `merged`; a later merge folded it into `created`.
      await addUser(ids.created, mail("created"));
      await addUser(ids.merged, mail("merged"));
      await pool.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [ids.merged],
      );
      await pool.query(
        `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run)
         VALUES ('person', $1, $2, 'same-email', 1, $3)`,
        [ids.created, ids.merged, MARK],
      );
      // `users.phone` is unique as text only: one number in two spellings.
      await addUser(ids.sharedA, mail("shared-a"), {
        phone: SHARED_PHONE,
        name: "Пробова Вера",
      });
      await addUser(ids.sharedB, mail("shared-b"), {
        phone: SHARED_PHONE.replace("+7", "8"),
        name: "Пробова Вера",
      });
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'users', 'created', 'users', $1, now(), now())`,
        [ids.merged],
      );
      await pool.query(
        `INSERT INTO value_crosswalk
           (domain, source_value, normalised_key, target_id, method, confidence, review_status)
         VALUES ('settlement', $1, 'тестоград', $2, 'exact', 1, 'auto-applied')`,
        [CITY, ids.settlement],
      );
    });

    beforeEach(() => loadRaw());

    afterAll(async () => {
      await dropRaw();
      await pool.query(`DELETE FROM value_crosswalk WHERE source_value = $1`, [
        CITY,
      ]);
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE target_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(`DELETE FROM merge_log WHERE merged_by_run = $1`, [
        MARK,
      ]);
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        userIds,
      ]);
      await pool.end();
    });

    const options = { rawPrefix: PREFIX };
    const planned = async () => {
      const { plan } = await people.plan(options);
      return {
        plan,
        of: (id: string) =>
          plan.persons.find((p) => p.records.some((r) => r.id === id))!,
      };
    };

    it("#4490: persons, targets and values — the swapped pair in the right order, one e-mail with two birth dates, a live and an earlier created account, the two intake response entries", async () => {
      const { of } = await planned();
      expect(of("bubble:users:swapped")).toMatchObject({
        target: { kind: "create" },
        email: mail("second"),
        name: { surname: "Пробникова", given: "Анна" },
        settlement: { text: CITY, id: ids.settlement },
        contacts: [{ kind: "email", value: mail("swapped") }],
        consentSource: "form-checkbox",
      });
      expect(of("bubble:users:swapped").records).toHaveLength(2);
      expect(of("bubble:users:twin-1").target).toEqual({ kind: "create" });
      expect(of("intake-2024:all_users:a1").target).toEqual({
        kind: "skip",
        reason: "email-held",
      });
      expect(of("bubble:users:live").target).toEqual({
        kind: "existing",
        userId: ids.live,
      });
      expect(of("intake-2024:response:r1#2")).toBe(of("bubble:users:live"));
      expect(of("bubble:users:created").target).toEqual({
        kind: "existing",
        userId: ids.created,
      });
      expect(of("intake-2024:response:r1#1").target).toEqual({
        kind: "skip",
        reason: "test-record",
      });
      expect(of("intake-2024:loose_users:l1").target).toEqual({
        kind: "skip",
        reason: "phone-only",
      });
      expect(of("intake-2024:exchange_datawebhookdata:x3").target).toEqual({
        kind: "create",
      });
    });

    it("#4490: two live accounts sharing a verified phone are not merged, and the record with that phone stays a person of its own", async () => {
      const { plan, of } = await planned();
      const live = [ids.sharedA, ids.sharedB].map((id) => `ds:users:${id}`);
      const pair = plan.match.pairs.find(
        (p) => live.includes(p.a) && live.includes(p.b),
      );
      expect(pair).toMatchObject({ decision: "queued" });
      expect(
        plan.match.groups.filter((g) =>
          [g.survivorId, ...g.merges.map((m) => m.mergedId)].some((id) =>
            live.includes(id),
          ),
        ),
      ).toEqual([]);
      expect(of("bubble:users:sharer").target).toEqual({ kind: "create" });
    });

    it("#4490: the report places every row read and carries no value of a person", async () => {
      const report = await people.dryRun(options);
      expect(report.dryRun).toBe(true);
      expect(report.entities["bubble:users"]).toMatchObject({
        rowsRead: RAW.bubbleUsers!.length,
        ofSkipped: 0,
        ofExisting: 2,
      });
      expect(report.entities["intake-2024:exchange_datawebhookdata"]).toEqual({
        rowsRead: 3,
        notPersons: 2,
        ofCreated: 1,
        ofExisting: 0,
        ofSkipped: 0,
      });
      expect(report.settlements).toMatchObject({ linked: 1, textOnly: 0 });
      expect(report.corrections["name-order"]).toBe(1);
      expect(JSON.stringify(report)).not.toMatch(
        new RegExp(`${MARK}|Пробников|Тестов|\\+7916`),
      );
    });

    it("#4490: a second run and a reversed raw order give the same plan and the same report; nothing is written", async () => {
      const written = async () =>
        (
          await pool.query(
            `SELECT (SELECT count(*) FROM users)::int AS users,
                    (SELECT count(*) FROM migration_crosswalk)::int AS crosswalk,
                    (SELECT count(*) FROM merge_log)::int AS merges,
                    (SELECT count(*) FROM merge_candidates)::int AS queued`,
          )
        ).rows[0];
      const before = await written();
      const first = await people.dryRun(options);
      const persons = (await planned()).plan.persons;
      expect(await people.dryRun(options)).toEqual(first);
      await loadRaw(true);
      expect(await people.dryRun(options)).toEqual(first);
      expect((await planned()).plan.persons).toEqual(persons);
      expect(await written()).toEqual(before);
    });

    it("#4490: a raw layer missing a column is refused by name", async () => {
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble"."users" DROP COLUMN "Modified Date"`,
      );
      await expect(people.dryRun(options)).rejects.toThrow(PeopleRefusal);
      await expect(people.dryRun(options)).rejects.toThrow(
        /raw_bubble\.users\.Modified Date/,
      );
    });
  },
);
