import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createDrizzle } from "@ds/db";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import {
  GOLDEN_GROUP,
  GOLDEN_IDP_ACCOUNTS,
  GOLDEN_VOLUME_ORDINAL_BASE,
  goldenUuid,
  isGoldenUuid,
  resolveGoldenSubjects,
  seedGolden,
} from "../../../../packages/db/src/seed/golden/index.js";
import { AGENT_RO_DROP_SQL } from "../setup/agent-ro-views.js";
import { TEST_EVENT_KIND_ID } from "../setup/event-classification.js";

// #4610 (ADR-0016 design §2.18) — migration 0117: a moderator or a speaker is
// always an expert. Each case is one transaction, always rolled back: it rewinds
// the two reference tables to their shape at 0116, writes rows, then runs the
// committed file.
const statementsOf = (file: string) =>
  readFileSync(resolve(__dirname, "../../drizzle", file), "utf8")
    .split("--> statement-breakpoint")
    .filter((statement) => statement.trim());
const MIGRATION = statementsOf("0117_4610_programme_experts_only.sql");
const AUDIT_FUNCTION_AT_0116 = statementsOf(
  "0116_4610_event_programme.sql",
).find((statement) => statement.includes("FUNCTION audit_pd_columns"))!;

const TABLES = [
  "programme_section_moderators",
  "programme_talk_speakers",
] as const;
type Table = (typeof TABLES)[number];
const SOURCE = {
  source_system: "bubble",
  source_entity: "users",
  source_id: "1700000000000x100000000000000001",
  source_name: "Соловьёва Марина Аркадьевна",
};
const SOURCE_COLUMNS = Object.keys(SOURCE);

describe.skipIf(!process.env.DATABASE_URL)(
  "4610 programme people are experts only, migration 0117 (e2e)",
  () => {
    const { db, pool } = createDrizzle(process.env.DATABASE_URL!);
    type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
    const rollback = new Error("4610 fixture rollback");

    afterAll(() => pool.end());

    async function inTransaction(
      body: (tx: Tx) => Promise<void>,
    ): Promise<void> {
      await db
        .transaction(async (tx) => {
          await body(tx);
          throw rollback;
        })
        .catch((error) => {
          if (error !== rollback) throw error;
        });
    }

    const rowsOf = async (tx: Tx, query: ReturnType<typeof sql>) =>
      (await tx.execute(query)).rows;

    /** The inverse of 0117. */
    async function rewind(tx: Tx): Promise<void> {
      await tx.execute(sql.raw(AGENT_RO_DROP_SQL));
      for (const table of TABLES)
        await tx.execute(
          sql.raw(`ALTER TABLE "${table}"
            ALTER COLUMN "expert_id" DROP NOT NULL,
            ADD COLUMN "source_system" "migration_source_system",
            ADD COLUMN "source_entity" text,
            ADD COLUMN "source_id" text,
            ADD COLUMN "source_name" text,
            ADD CONSTRAINT "${table}_source_whole" CHECK (num_nonnulls("source_system", "source_entity", "source_id", "source_name") IN (0, 4)),
            ADD CONSTRAINT "${table}_expert_or_source" CHECK ("expert_id" IS NOT NULL OR "source_id" IS NOT NULL),
            ADD CONSTRAINT "${table}_source_name_bounds" CHECK (char_length("source_name") BETWEEN 1 AND 300)`),
        );
      await tx.execute(sql.raw(AUDIT_FUNCTION_AT_0116));
    }

    async function migrate(tx: Tx): Promise<void> {
      for (const statement of MIGRATION) await tx.execute(sql.raw(statement));
    }

    async function insert(
      tx: Tx,
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> {
      const [inserted] = await rowsOf(
        tx,
        sql`INSERT INTO ${sql.identifier(table)} (${sql.join(
          Object.keys(row).map((name) => sql.identifier(name)),
          sql`, `,
        )}) VALUES (${sql.join(
          Object.values(row).map((value) => sql`${value}`),
          sql`, `,
        )}) RETURNING "id"`,
      );
      return inserted!.id as string;
    }

    /** A section and a talk: the parent of a row of each table. */
    async function parents(
      tx: Tx,
    ): Promise<Record<Table, Record<string, string>>> {
      const starts_at = "2027-05-17T07:00:00Z";
      const event_id = await insert(tx, "events", {
        slug: `m-0117-${randomUUID()}`,
        title: "Событие",
        school: "Школа",
        starts_at,
        duration_min: 60,
        kind_id: TEST_EVENT_KIND_ID,
        audience: "doctors",
      });
      const day_id = await insert(tx, "programme_days", {
        event_id,
        date: "2027-05-17",
        position: 0,
      });
      const section_id = await insert(tx, "programme_sections", {
        day_id,
        starts_at,
        title: "Секция",
        position: 0,
      });
      const talk_id = await insert(tx, "programme_talks", {
        section_id,
        starts_at,
        topic: "Доклад",
        position: 0,
      });
      return {
        programme_section_moderators: { section_id },
        programme_talk_speakers: { talk_id },
      };
    }

    const expert = (tx: Tx) =>
      insert(tx, "experts", {
        slug: `m-0117-${randomUUID()}x`,
        family_name: "Иванова",
        given_name: "Анна",
      });

    /** Every row of a table without the four columns, as both shapes know it. */
    const people = (tx: Tx, table: Table) =>
      rowsOf(
        tx,
        sql`SELECT to_jsonb(t) - ${sql.raw(
          `ARRAY[${SOURCE_COLUMNS.map((name) => `'${name}'`).join(", ")}]`,
        )} AS "row" FROM ${sql.identifier(table)} t ORDER BY t."id"`,
      );

    it("4610: the golden speaker with a source record shall go, every other row shall stay, and the seed shall write the speaker back with an expert", async () => {
      await inTransaction(async (tx) => {
        const subjects = resolveGoldenSubjects(
          Object.fromEntries(
            GOLDEN_IDP_ACCOUNTS.map((account, i) => [
              account.subjectEnvVar,
              `4610-subject-${i}`,
            ]),
          ),
        );
        const seed = () =>
          seedGolden(tx, {
            subjects,
            env: { GOLDEN_NOW: "2026-12-28T08:00:00.000Z" },
          });
        const speaker = goldenUuid(
          GOLDEN_GROUP.programmeTalkSpeakers,
          GOLDEN_VOLUME_ORDINAL_BASE + 2,
        );
        await seed();
        await rewind(tx);
        // The seed of the release at 0116 wrote this row with a source record.
        const { rowCount } = await tx.execute(
          sql`UPDATE "programme_talk_speakers"
                 SET "expert_id" = NULL, "source_system" = 'bubble',
                     "source_entity" = ${SOURCE.source_entity},
                     "source_id" = ${SOURCE.source_id},
                     "source_name" = ${SOURCE.source_name}
               WHERE "id" = ${speaker}`,
        );
        expect(rowCount).toBe(1);
        const golden = async () => {
          const rows = await people(tx, "programme_talk_speakers");
          return rows
            .map(({ row }) => row as { id: string; expert_id: string | null })
            .filter(({ id }) => isGoldenUuid(id));
        };
        const before = await golden();
        expect(before).toHaveLength(5);

        await migrate(tx);
        expect(await golden()).toEqual(
          before.filter(({ id }) => id !== speaker),
        );

        await seed();
        const after = await golden();
        expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
        expect(after.every(({ expert_id }) => expert_id !== null)).toBe(true);
      });
    }, 120_000);

    it.each(
      TABLES.flatMap((table) => [
        { table, shape: "no expert", withExpert: false },
        { table, shape: "an expert and a source record", withExpert: true },
      ]),
    )(
      "4610: the migration shall raise and change nothing while a row of $table outside the golden seed has $shape",
      async ({ table, withExpert }) => {
        await inTransaction(async (tx) => {
          await rewind(tx);
          const parent = (await parents(tx))[table];
          const goldenRow = goldenUuid(
            GOLDEN_GROUP.programmeTalkSpeakers,
            GOLDEN_VOLUME_ORDINAL_BASE + 9_999,
          );
          await insert(tx, table, {
            id: goldenRow,
            ...parent,
            ...SOURCE,
            position: 0,
          });
          const id = await insert(tx, table, {
            ...parent,
            ...SOURCE,
            expert_id: withExpert ? await expert(tx) : null,
            position: 1,
          });
          const all = () =>
            rowsOf(
              tx,
              sql`SELECT * FROM ${sql.identifier(table)} ORDER BY "id"`,
            );
          const before = await all();

          // One transaction holds the whole migration, here a savepoint.
          await expect(tx.transaction(migrate)).rejects.toMatchObject({
            cause: {
              code: "P0001",
              message: expect.stringMatching(
                new RegExp(
                  table === "programme_talk_speakers"
                    ? "moderators: 0, speakers: 1"
                    : "moderators: 1, speakers: 0",
                ),
              ),
            },
          });
          const after = await all();
          expect(after).toEqual(before);
          expect(after.map((row) => row.id)).toEqual(
            expect.arrayContaining([goldenRow, id]),
          );
        });
      },
    );

    it("4610: rows that have an expert shall stay as they are, the source columns shall go and a row without an expert shall be refused", async () => {
      await inTransaction(async (tx) => {
        await rewind(tx);
        const parent = await parents(tx);
        const expert_id = await expert(tx);
        for (const table of TABLES) {
          await insert(tx, table, { ...parent[table], expert_id, position: 0 });
          await insert(tx, table, {
            ...parent[table],
            expert_id,
            position: 1,
            record_status: "retired",
            deleted_at: "2027-05-17T07:00:00Z",
          });
        }
        // A seeded database holds the golden row the case above covers.
        await tx.execute(
          sql`DELETE FROM "programme_talk_speakers" WHERE "source_id" IS NOT NULL`,
        );
        const all = async () => [
          await people(tx, TABLES[0]),
          await people(tx, TABLES[1]),
        ];
        const before = await all();

        await migrate(tx);

        expect(await all()).toEqual(before);
        expect(
          await rowsOf(
            tx,
            sql`SELECT "table_name", "column_name" FROM information_schema.columns
                 WHERE "table_schema" = 'public'
                   AND "table_name" LIKE 'programme\\_%'
                   AND "column_name" LIKE 'source\\_%'`,
          ),
        ).toEqual([]);
        expect(
          await rowsOf(
            tx,
            sql`SELECT "conname" FROM pg_constraint
                 WHERE "conrelid"::regclass::text LIKE 'programme\\_%'
                   AND "conname" LIKE '%source%'`,
          ),
        ).toEqual([]);
        for (const table of TABLES)
          await expect(
            tx.transaction((attempt) =>
              insert(attempt, table, { ...parent[table], position: 2 }),
            ),
          ).rejects.toMatchObject({
            cause: { code: "23502", column: "expert_id" },
          });
      });
    });

    it("4610: the audit mask shall lose the two tables and nothing else", async () => {
      await inTransaction(async (tx) => {
        const body = async () => {
          const [row] = await rowsOf(
            tx,
            sql`SELECT "prosrc" FROM pg_proc WHERE "proname" = 'audit_pd_columns'`,
          );
          return (row!.prosrc as string).split("\n");
        };
        await rewind(tx);
        const before = await body();
        await migrate(tx);
        const own = before.filter((line) =>
          TABLES.some((table) => line.includes(`'${table}'`)),
        );
        expect(own).toHaveLength(2);
        expect(await body()).toEqual(
          before.filter((line) => !own.includes(line)),
        );
      });
    });
  },
);
