import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { eventClassificationSql } from "../setup/event-classification.js";
import { rewindToPre0103 } from "./rewind-0103.js";

// ADR-0016 design §2.17 (#4609) — migration 0103: `partnership_levels`,
// `event_organisations`, `project_organisations.partnership_level_id`, and the
// carry of the hand-typed `events.partner_ref` into links.
//
// Same harness as `organisations-migration.e2e-spec.ts`: every case runs inside
// ONE transaction that is always rolled back. It rewinds the schema to its
// pre-0103 shape, seeds events with partner texts, then executes the COMMITTED
// 0103 file statement by statement. Nothing survives the ROLLBACK.
const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0103_4609_event_organisations.sql"),
  "utf8",
);
const STATEMENTS = MIGRATION.split("--> statement-breakpoint").filter((s) =>
  s.trim(),
);
/** The carry and its check — the part a re-run must leave unchanged. */
const CARRY = STATEMENTS.filter((s) => /\$carry(_check)?\$/.test(s));

const INVESTOR = "03200000-0000-4000-8000-000000000001";

describe.skipIf(!process.env.DATABASE_URL)(
  "#4609 event partners migration 0103 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    /** A lowercase Latin suffix, so a generated slug is predictable. */
    function suffix(): string {
      return `q${randomUUID().replace(/[^a-f]/g, "").slice(0, 8)}`;
    }

    async function insertEvent(
      c: pg.PoolClient,
      partnerRef: string | null,
    ): Promise<string> {
      const id = randomUUID();
      await c.query(
        `INSERT INTO "events" ("id", "slug", "title", "school", "starts_at", "duration_min", "partner_ref", "kind_id", "audience")
         VALUES ($1, $2, 'Событие', 'Кардиология', now(), 60, $3, ${eventClassificationSql()})`,
        [id, `mig-0103-${id}`, partnerRef],
      );
      return id;
    }

    async function insertOrganisation(
      c: pg.PoolClient,
      title: string,
      status: "published" | "draft" | "retired" = "published",
      slug = `mig-0103-${suffix()}`,
    ): Promise<string> {
      const id = randomUUID();
      await c.query(
        `INSERT INTO "organisations" ("id", "slug", "title", "status", "first_published_at", "deleted_at")
         VALUES ($1, $2, $3, $4::taxonomy_status,
                 CASE WHEN $4 = 'draft' THEN NULL ELSE now() END,
                 CASE WHEN $4 = 'retired' THEN now() ELSE NULL END)`,
        [id, slug, title, status],
      );
      return id;
    }

    async function apply(
      c: pg.PoolClient,
      statements: readonly string[],
    ): Promise<void> {
      for (const statement of statements) await c.query(statement);
    }

    async function inRewoundTransaction(
      body: (c: pg.PoolClient) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await rewindToPre0103(c);
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    interface LinkRow {
      title: string;
      organisation_id: string;
      role_id: string;
      partnership_level_id: string | null;
      is_primary: boolean;
      status: string;
    }

    async function linksOf(c: pg.PoolClient, eventId: string) {
      const { rows } = await c.query<LinkRow>(
        `SELECT o."title", l."organisation_id", l."role_id", l."partnership_level_id", l."is_primary", l."status"::text
           FROM "event_organisations" l JOIN "organisations" o ON o."id" = l."organisation_id"
          WHERE l."event_id" = $1
          ORDER BY l."is_primary" DESC, o."title"`,
        [eventId],
      );
      return rows;
    }

    it("#4609: seeds the eight partnership levels of §2.17 in order", async () => {
      await inRewoundTransaction(async (c) => {
        await apply(c, STATEMENTS);
        const { rows } = await c.query(
          `SELECT "slug", "status"::text FROM "partnership_levels" ORDER BY "position"`,
        );
        expect(rows.map((r) => r.slug)).toEqual([
          "strategic",
          "general",
          "event",
          "single-broadcast",
          "scientific-programme",
          "exhibition",
          "organiser",
          "information",
        ]);
        expect(new Set(rows.map((r) => r.status))).toEqual(
          new Set(["active"]),
        );
      });
    });

    it("#4609: splits the text on commas, trims, matches a published organisation by title ignoring case and spaces, links a repeated name once, first primary, investor role, no level", async () => {
      await inRewoundTransaction(async (c) => {
        const s = suffix();
        const existing = await insertOrganisation(c, `Фарма ${s}`);
        const event = await insertEvent(
          c,
          `  фАРМА ${s.toUpperCase()} , Другой ${s},фарма ${s}, `,
        );
        await apply(c, STATEMENTS);

        const links = await linksOf(c, event);
        expect(links).toHaveLength(2);
        expect(links[0]).toMatchObject({
          title: `Фарма ${s}`,
          organisation_id: existing,
          is_primary: true,
        });
        expect(links[1]).toMatchObject({
          title: `Другой ${s}`,
          is_primary: false,
        });
        for (const link of links) {
          expect(link).toMatchObject({
            role_id: INVESTOR,
            partnership_level_id: null,
            status: "active",
          });
        }
        // The matched organisation now holds the investor role it links with.
        const { rows: roles } = await c.query(
          `SELECT 1 FROM "organisation_role_assignments" WHERE "organisation_id" = $1 AND "role_id" = $2`,
          [existing, INVESTOR],
        );
        expect(roles).toHaveLength(1);
        // The text itself is only read.
        const { rows: ref } = await c.query(
          `SELECT "partner_ref" FROM "events" WHERE "id" = $1`,
          [event],
        );
        expect(ref[0]!.partner_ref).toBe(
          `  фАРМА ${s.toUpperCase()} , Другой ${s},фарма ${s}, `,
        );
      });
    });

    it("#4609: a name with no match becomes a published organisation with that title, the investor role, its name shown and a transliterated slug", async () => {
      await inRewoundTransaction(async (c) => {
        const s = suffix();
        const event = await insertEvent(c, `Промомед ${s}`);
        await apply(c, STATEMENTS);

        const [link] = await linksOf(c, event);
        const { rows } = await c.query(
          `SELECT "slug", "title", "status"::text, "public_name_visible", "public_logo_visible", "first_published_at"
             FROM "organisations" WHERE "id" = $1`,
          [link!.organisation_id],
        );
        expect(rows[0]).toMatchObject({
          slug: `promomed-${s}`,
          title: `Промомед ${s}`,
          status: "published",
          public_name_visible: true,
          public_logo_visible: true,
        });
        expect(rows[0]!.first_published_at).toBeInstanceOf(Date);
        const { rows: roles } = await c.query(
          `SELECT "role_id" FROM "organisation_role_assignments" WHERE "organisation_id" = $1`,
          [link!.organisation_id],
        );
        expect(roles).toEqual([{ role_id: INVESTOR }]);
      });
    });

    it("#4609: a retired organisation is not matched, and a taken slug moves the new one to -2", async () => {
      await inRewoundTransaction(async (c) => {
        const s = suffix();
        const retired = await insertOrganisation(
          c,
          `Evexcon ${s}`,
          "retired",
          `evexcon-${s}`,
        );
        const event = await insertEvent(c, `evexcon ${s}`);
        await apply(c, STATEMENTS);

        const links = await linksOf(c, event);
        expect(links).toHaveLength(1);
        expect(links[0]!.organisation_id).not.toBe(retired);
        const { rows } = await c.query(
          `SELECT "slug", "title" FROM "organisations" WHERE "id" = $1`,
          [links[0]!.organisation_id],
        );
        expect(rows[0]).toEqual({
          slug: `evexcon-${s}-2`,
          title: `evexcon ${s}`,
        });
      });
    });

    it("#4609: a draft organisation with the same title is not matched; a new published one is created", async () => {
      await inRewoundTransaction(async (c) => {
        const s = suffix();
        const draft = await insertOrganisation(
          c,
          `BIOTEHNOS ${s}`,
          "draft",
          `biotehnos-${s}`,
        );
        const event = await insertEvent(c, `Biotehnos ${s}`);
        await apply(c, STATEMENTS);

        const links = await linksOf(c, event);
        expect(links).toHaveLength(1);
        expect(links[0]!.organisation_id).not.toBe(draft);
        const { rows } = await c.query(
          `SELECT "slug", "title", "status"::text FROM "organisations" WHERE "id" = $1`,
          [links[0]!.organisation_id],
        );
        expect(rows[0]).toEqual({
          slug: `biotehnos-${s}-2`,
          title: `Biotehnos ${s}`,
          status: "published",
        });
        // The draft is left as it was: no role was added to it.
        const { rows: roles } = await c.query(
          `SELECT 1 FROM "organisation_role_assignments" WHERE "organisation_id" = $1`,
          [draft],
        );
        expect(roles).toHaveLength(0);
      });
    });

    it("#4609: an event with no text, an empty text or only commas and spaces gets no link", async () => {
      await inRewoundTransaction(async (c) => {
        const none = await insertEvent(c, null);
        const empty = await insertEvent(c, "");
        const blank = await insertEvent(c, " , ,  ");
        await apply(c, STATEMENTS);
        for (const event of [none, empty, blank]) {
          expect(await linksOf(c, event)).toEqual([]);
        }
      });
    });

    it("#4609: the six production texts give one link per name, and a re-run creates nothing new", async () => {
      await inRewoundTransaction(async (c) => {
        const s = suffix();
        const texts = [
          `Промомед ${s}`,
          `Нижфарм ${s}, EGIS ${s}`,
          `BIOTEHNOS ${s}`,
          `Evexcon ${s}`,
          `BBM.Academy ${s}`,
          `BBM ${s}`,
        ];
        const events = [];
        for (const text of texts) events.push(await insertEvent(c, text));
        await apply(c, STATEMENTS);

        const names = texts.flatMap((t) => t.split(",")).length;
        const count = async (sql: string): Promise<number> => {
          const { rows } = await c.query<{ n: string }>(sql);
          return Number(rows[0]!.n);
        };
        const linkCount = async (): Promise<number> => {
          const { rows } = await c.query<{ n: string }>(
            `SELECT count(*) AS n FROM "event_organisations" WHERE "event_id" = ANY($1::uuid[])`,
            [events],
          );
          return Number(rows[0]!.n);
        };
        expect(await linkCount()).toBe(names);
        const before = {
          organisations: await count(
            `SELECT count(*) AS n FROM "organisations"`,
          ),
          roles: await count(
            `SELECT count(*) AS n FROM "organisation_role_assignments"`,
          ),
          links: await count(
            `SELECT count(*) AS n FROM "event_organisations"`,
          ),
        };

        await apply(c, CARRY);

        expect(await linkCount()).toBe(names);
        expect({
          organisations: await count(
            `SELECT count(*) AS n FROM "organisations"`,
          ),
          roles: await count(
            `SELECT count(*) AS n FROM "organisation_role_assignments"`,
          ),
          links: await count(
            `SELECT count(*) AS n FROM "event_organisations"`,
          ),
        }).toEqual(before);
        // Exactly one primary per event, the first name.
        const two = await linksOf(c, events[1]!);
        expect(two.map((l) => [l.title, l.is_primary])).toEqual([
          [`Нижфарм ${s}`, true],
          [`EGIS ${s}`, false],
        ]);
      });
    });
  },
);
