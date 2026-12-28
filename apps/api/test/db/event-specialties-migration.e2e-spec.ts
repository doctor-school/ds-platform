import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createDrizzle, seedSpecialtiesMinzdrav } from "@ds/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eventClassificationSql } from "../setup/event-classification.js";
import { rewindToPre0118 } from "./rewind-0118.js";

// ADR-0016 design §2.17 (#2612) — migration 0118: `event_specialties` and the
// carry of the typed `events.specialties` of the events for doctors.
//
// Same harness as `event-organisations-migration.e2e-spec.ts`: ONE transaction
// that is always rolled back, rewound to the pre-0118 shape, then the COMMITTED
// file executed statement by statement.
const STATEMENTS = readFileSync(
  resolve(__dirname, "../../drizzle/0118_2612_event_specialties.sql"),
  "utf8",
)
  .split("--> statement-breakpoint")
  .filter((s) => s.trim());
/** The carry and its check — the part a re-run must leave unchanged. */
const CARRY = STATEMENTS.filter((s) => /\$carry(_check)?\$/.test(s));

describe.skipIf(!process.env.DATABASE_URL)(
  "#2612 event specialties migration 0118 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(async () => {
      const handle = createDrizzle(process.env.DATABASE_URL!);
      await handle.db.transaction((tx) => seedSpecialtiesMinzdrav(tx));
      await handle.pool.end();
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    async function insertEvent(
      c: pg.PoolClient,
      specialties: string[],
      options: {
        audience?: "doctors" | "experts";
        state?: "draft" | "published";
      } = {},
    ): Promise<string> {
      const id = randomUUID();
      await c.query(
        `INSERT INTO "events" ("id", "slug", "title", "school", "starts_at", "duration_min", "specialties", "state", "kind_id", "audience")
         VALUES ($1, $2, 'Событие', 'Школа', now(), 60, $3, $4, ${eventClassificationSql(options.audience ?? "doctors")})`,
        [id, `mig-0118-${id}`, specialties, options.state ?? "published"],
      );
      return id;
    }

    async function inRewoundTransaction(
      body: (c: pg.PoolClient, warnings: string[]) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      const warnings: string[] = [];
      const listen = (notice: { severity?: string; message?: string }) => {
        if (notice.severity === "WARNING") warnings.push(notice.message ?? "");
      };
      c.on("notice", listen);
      try {
        await c.query("BEGIN");
        await rewindToPre0118(c);
        await body(c, warnings);
      } finally {
        await c.query("ROLLBACK");
        c.off("notice", listen);
        c.release();
      }
    }

    async function apply(
      c: pg.PoolClient,
      statements: readonly string[],
    ): Promise<void> {
      for (const statement of statements) await c.query(statement);
    }

    async function linksOf(c: pg.PoolClient, eventId: string) {
      const { rows } = await c.query<{
        name: string;
        is_primary: boolean;
        position: number;
        status: string;
      }>(
        `SELECT s."name", l."is_primary", l."position", l."status"::text
           FROM "event_specialties" l
           JOIN "specialties_minzdrav" s ON s."id" = l."specialty_id"
          WHERE l."event_id" = $1 ORDER BY l."position"`,
        [eventId],
      );
      return rows.map((r) => [r.name, r.is_primary, r.position, r.status]);
    }

    it("#2612: every text of the published events for doctors is carried, in lower case and Orthobiology too", async () => {
      await inRewoundTransaction(async (c, warnings) => {
        const expected: [string, string][] = [
          ["Терапия", "Терапия"],
          [
            "Общая врачебная практика (семейная медицина)",
            "Общая врачебная практика (семейная медицина)",
          ],
          ["Травматология и ортопедия", "Травматология и ортопедия"],
          ["Хирургия", "Хирургия"],
          ["Ревматология", "Ревматология"],
          ["неврология", "Неврология"],
          ["Orthobiology", "Травматология и ортопедия"],
        ];
        const events: string[] = [];
        for (const [text] of expected) events.push(await insertEvent(c, [text]));
        await apply(c, STATEMENTS);
        for (const [index, [text, name]] of expected.entries()) {
          expect(await linksOf(c, events[index]!), text).toEqual([
            [name, true, 0, "active"],
          ]);
        }
        expect(warnings.filter((w) => events.some((e) => w.includes(e)))).toEqual(
          [],
        );
      });
    });

    it("#2612: the list order is the position, the first match is primary, spaces and case are ignored, a code matches, a repeated specialty counts once", async () => {
      await inRewoundTransaction(async (c) => {
        const { rows } = await c.query<{ code: string }>(
          `SELECT "code" FROM "specialties_minzdrav" WHERE "name" = 'Хирургия'`,
        );
        const event = await insertEvent(c, [
          " ТЕРАПИЯ ",
          "Травматология и ортопедия",
          "терапия",
          "orthobiology",
          rows[0]!.code.toUpperCase(),
        ]);
        await apply(c, STATEMENTS);
        expect(await linksOf(c, event)).toEqual([
          ["Терапия", true, 0, "active"],
          ["Травматология и ортопедия", false, 1, "active"],
          ["Хирургия", false, 2, "active"],
        ]);
      });
    });

    it("#2612: a text with no match adds no link, stays in the column and is reported by a warning with the event id; the migration goes on", async () => {
      await inRewoundTransaction(async (c, warnings) => {
        const none = await insertEvent(c, ["cardiology"], { state: "draft" });
        const partly = await insertEvent(
          c,
          ["Хирургия драконов", "Терапия", "Другое"],
          { state: "draft" },
        );
        const empty = await insertEvent(c, []);
        await apply(c, STATEMENTS);

        expect(await linksOf(c, none)).toEqual([]);
        // The first MATCHED value is the primary.
        expect(await linksOf(c, partly)).toEqual([
          ["Терапия", true, 0, "active"],
        ]);
        expect(await linksOf(c, empty)).toEqual([]);
        const { rows } = await c.query<{ id: string; specialties: string[] }>(
          `SELECT "id", "specialties" FROM "events" WHERE "id" = ANY($1::uuid[])`,
          [[none, partly]],
        );
        const text = new Map(rows.map((r) => [r.id, r.specialties]));
        expect(text.get(none)).toEqual(["cardiology"]);
        expect(text.get(partly)).toEqual([
          "Хирургия драконов",
          "Терапия",
          "Другое",
        ]);
        expect(warnings.filter((w) => w.includes(none))).toHaveLength(1);
        expect(warnings.filter((w) => w.includes(partly))).toHaveLength(1);
        expect(warnings.filter((w) => w.includes(empty))).toHaveLength(0);
        // The text itself is not in the log.
        expect(warnings.join("\n")).not.toContain("драконов");
      });
    });

    it("#2612: an event for experts gets no link, whatever its text says", async () => {
      await inRewoundTransaction(async (c, warnings) => {
        const event = await insertEvent(
          c,
          ["Терапия", "Эксперты в медицине"],
          { audience: "experts" },
        );
        await apply(c, STATEMENTS);
        expect(await linksOf(c, event)).toEqual([]);
        expect(warnings.filter((w) => w.includes(event))).toEqual([]);
      });
    });

    it("#2612: a re-run of the carry adds and changes nothing", async () => {
      await inRewoundTransaction(async (c) => {
        const event = await insertEvent(c, ["Терапия", "Хирургия"]);
        await apply(c, STATEMENTS);
        const before = await linksOf(c, event);
        await apply(c, CARRY);
        expect(await linksOf(c, event)).toEqual(before);
      });
    });
  },
);
