import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CLEANSING_FEEDS } from "../../src/old-platform-migration/cleansing/feeds.js";
import {
  CleansingRefusal,
  OldPlatformCleansing,
  type CleansingReport,
} from "../../src/old-platform-migration/cleansing/cleansing.service.js";

/**
 * #4604 ADR-0016 design §2.20 — the cleansing run against real Postgres:
 * synthetic raw tables under a per-process schema prefix, a few synthetic
 * GAR settlements, FRMO organisations and Minzdrav specialties → `value_crosswalk` rows and the
 * reconciliation report; a second run prints the same numbers and writes
 * nothing; a reviewer's row is never overwritten; raw is never modified.
 * Every value is synthetic (made-up places, organisations and specialties).
 */
const PREFIX = `cleanse_${process.pid}_`;

const REGION_A = "Тестовая область 4604";
const REGION_B = "Пробная область 4604";

/** Raw rows per table (column → cell); every other feed column is ''. */
const RAW: Readonly<Record<string, readonly Record<string, string>[]>> = {
  "bubble.users": [
    {
      city: "Квазиградск",
      city_text: "",
      work_places: "ГБУЗ «ГКБ № 1 им. Тестова», ООО Квазиклиника",
      specialties: "Квазилогия, Врач-квазилог",
      positions: "главный врач",
      associations: "РОО «Общество тестологов»",
    },
    {
      city: "г. квазиградск",
      city_text: "нет",
      work_places: "гкб №1 им Тестова",
      specialties: "квазилогия",
      positions: "Главный  врач",
      associations: "",
    },
    {
      city: "Дубльвиль",
      city_text: "Квазиградк",
      work_places: "",
      specialties: "Зюзюкание",
      positions: "главный врач",
      associations: "",
    },
  ],
  "bubble.events": [{ main_specialties: "Квазилогия", other_specialties: "" }],
  "directual.all_users": [
    {
      city: "Дубльвиль, Пробная обл.",
      work_places: "Квазибольница, корпус 3",
      positions: "Зав. отделением",
    },
  ],
  "directual.city": [
    { fullName: "Щуквырдск" },
    { fullName: "—" },
    { fullName: "Двугород" },
  ],
  "directual.webuser": [
    {
      city_text: "Квазиградск",
      work_places: "Квазиклиника, филиал 2, ООО Квазиклиника",
    },
  ],
  "directual.work_place": [
    { title: "ООО Квазиклиника" },
    { title: "Квазиклиника, филиал 2" },
    { title: "ООО «Двуклиника»" },
    { title: "ООО Закрытая квазиклиника" },
    { title: "ООО Квазитёзка" },
    { title: "БСМП" },
    { title: "ИП" },
  ],
  "directual.speciality": [{ title: "Квазилогия" }],
  "directual.position": [{ title: "Главный врач" }],
  "directual.association": [
    { title: "Общество тестологов" },
    { title: "РОО «Квазиассоциация-4608»" },
    { title: "Квазисоюз-4608 на пенсии" },
    { title: "Квазиинвестор-4608" },
    { title: "ГП2" },
  ],
};

/** What a plain comma split would cut «Квазиклиника, филиал 2» and «Квазибольница, корпус 3» into. */
const COMMA_TITLE_FRAGMENTS = [
  "Квазиклиника",
  "филиал 2",
  "Квазибольница",
  "корпус 3",
];

const SOURCE_VALUES = [
  ...new Set(
    Object.values(RAW).flatMap((rows) => rows.flatMap((r) => Object.values(r))),
  ),
  "ГБУЗ «ГКБ № 1 им. Тестова»",
  "ООО Квазиклиника",
  "Врач-квазилог",
];

describe.skipIf(!process.env.DATABASE_URL)(
  "#4604 old-platform cleansing run (e2e)",
  () => {
    let pool: pg.Pool;
    let cleansing: OldPlatformCleansing;
    const ids = {
      regionA: randomUUID(),
      regionB: randomUUID(),
      kvazigradsk: randomUUID(),
      dublA: randomUUID(),
      dublB: randomUUID(),
      dvuA: randomUUID(),
      dvuB: randomUUID(),
      kvazilogia: randomUUID(),
    };
    /** Synthetic FRMO organisations, by role. */
    const orgs = {
      clinic: randomUUID(),
      hospital: randomUUID(),
      twinA: randomUUID(),
      twinB: randomUUID(),
      closed: randomUUID(),
      namesake: randomUUID(),
      closedNamesake: randomUUID(),
      generic: randomUUID(),
    };
    /** Synthetic organisations: an association, a retired one, one of another kind. */
    const associations = {
      draft: randomUUID(),
      retired: randomUUID(),
      investor: randomUUID(),
    };

    async function cleanup(): Promise<void> {
      await pool.query(
        `DELETE FROM value_crosswalk WHERE source_value = ANY($1::text[])`,
        [[...SOURCE_VALUES, ...COMMA_TITLE_FRAGMENTS]],
      );
      for (const s of ["bubble", "directual"])
        await pool.query(`DROP SCHEMA IF EXISTS "${PREFIX}${s}" CASCADE`);
    }

    async function crosswalk(domain: string, sourceValue: string) {
      const { rows } = await pool.query(
        `SELECT normalised_key, target_id, target_value, method,
                confidence::float8 AS confidence, review_status
           FROM value_crosswalk WHERE domain = $1 AND source_value = $2`,
        [domain, sourceValue],
      );
      return rows[0];
    }

    async function rawSnapshot(): Promise<string> {
      const out: string[] = [];
      for (const table of Object.keys(RAW)) {
        const [schema, name] = table.split(".");
        const { rows } = await pool.query(
          `SELECT t.* FROM "${PREFIX}${schema}"."${name}" t ORDER BY t::text`,
        );
        out.push(JSON.stringify(rows));
      }
      return out.join("\n");
    }

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      cleansing = new OldPlatformCleansing(pool);
      await cleanup();
      await pool.query(
        `INSERT INTO regions (id, fias_id, title) VALUES ($1, $2, $3), ($4, $5, $6)`,
        [
          ids.regionA,
          randomUUID(),
          REGION_A,
          ids.regionB,
          randomUUID(),
          REGION_B,
        ],
      );
      await pool.query(
        `INSERT INTO settlements (id, fias_id, title, kind, region_id) VALUES
           ($1, $2, 'Квазиградск', 'г', $3),
           ($4, $5, 'Дубльвиль', 'г', $3),
           ($6, $7, 'Дубльвиль', 'с', $8),
           ($9, $10, 'Двугород', 'г', $3),
           ($11, $12, 'Двугород', 'г', $8)`,
        [
          ids.kvazigradsk,
          randomUUID(),
          ids.regionA,
          ids.dublA,
          randomUUID(),
          ids.dublB,
          randomUUID(),
          ids.regionB,
          ids.dvuA,
          randomUUID(),
          ids.dvuB,
          randomUUID(),
        ],
      );
      await pool.query(
        `INSERT INTO specialties_minzdrav (id, code, name) VALUES ($1, 'kvazilogiya-4604', 'Квазилогия')`,
        [ids.kvazilogia],
      );
    });

    beforeAll(async () => {
      const book: readonly [string, string, string | null, boolean, string?][] =
        [
          [
            orgs.clinic,
            'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "КВАЗИКЛИНИКА"',
            "ООО Квазиклиника",
            false,
          ],
          // No short name: the full one is the key.
          [orgs.hospital, 'ГБУЗ "ГКБ №1 ИМ.ТЕСТОВА"', null, false],
          [orgs.twinA, "Двуклиника первая", 'ООО "ДВУКЛИНИКА"', false],
          [orgs.twinB, 'ООО "Двуклиника"', 'ООО "Двуклиника"', false],
          [orgs.closed, "ООО Закрытая квазиклиника", null, true],
          [orgs.namesake, "ООО Квазитёзка", null, false, "7700000001"],
          [orgs.closedNamesake, "ООО Квазитёзка", null, true, "6600000001"],
          [orgs.generic, "Квазиградская больница 4607", "БСМП", false],
        ];
      for (const [id, title, shortTitle, retired, inn] of book)
        await pool.query(
          `INSERT INTO med_organisations (id, frmo_id, title, short_title, retired_at, inn)
           VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END, $6)`,
          [id, `cleanse-4607-${id}`, title, shortTitle, retired, inn ?? null],
        );
    });

    beforeAll(async () => {
      for (const [id, title, retired, kind] of [
        [
          associations.draft,
          "Квазиассоциация-4608",
          false,
          "professional-association",
        ],
        [
          associations.retired,
          "Квазисоюз-4608 на пенсии",
          true,
          "professional-association",
        ],
        [associations.investor, "Квазиинвестор-4608", false, "investor"],
      ] as const) {
        await pool.query(
          `INSERT INTO organisations (id, slug, title, status, deleted_at)
           VALUES ($1, $2, $3, CASE WHEN $4 THEN 'retired' ELSE 'draft' END::taxonomy_status,
                   CASE WHEN $4 THEN now() END)`,
          [id, `cleanse-4608-${id}`, title, retired],
        );
        await pool.query(
          `INSERT INTO organisation_role_assignments (organisation_id, role_id)
           SELECT $1, id FROM organisation_roles WHERE slug = $2`,
          [id, kind],
        );
      }
    });

    beforeEach(async () => {
      await pool.query(
        `DELETE FROM value_crosswalk WHERE source_value = ANY($1::text[])`,
        [[...SOURCE_VALUES, ...COMMA_TITLE_FRAGMENTS]],
      );
      for (const s of ["bubble", "directual"]) {
        await pool.query(`DROP SCHEMA IF EXISTS "${PREFIX}${s}" CASCADE`);
        await pool.query(`CREATE SCHEMA "${PREFIX}${s}"`);
      }
      const columns = new Map<string, Set<string>>();
      for (const f of CLEANSING_FEEDS) {
        const t = `${f.schema}.${f.table}`;
        columns.set(t, (columns.get(t) ?? new Set()).add(f.column));
      }
      for (const [table, cols] of columns) {
        const [schema, name] = table.split(".");
        const list = [...cols];
        await pool.query(
          `CREATE TABLE "${PREFIX}${schema}"."${name}" (${list.map((c) => `"${c}" text NOT NULL DEFAULT ''`).join(", ")})`,
        );
        for (const row of RAW[table] ?? [])
          await pool.query(
            `INSERT INTO "${PREFIX}${schema}"."${name}" (${list.map((c) => `"${c}"`).join(", ")})
             VALUES (${list.map((_, i) => `$${i + 1}`).join(", ")})`,
            list.map((c) => row[c] ?? ""),
          );
      }
    });

    afterAll(async () => {
      await cleanup();
      await pool.query(
        `DELETE FROM med_organisations WHERE id = ANY($1::uuid[])`,
        [Object.values(orgs)],
      );
      await pool.query(
        `DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1::uuid[])`,
        [Object.values(associations)],
      );
      await pool.query(`DELETE FROM organisations WHERE id = ANY($1::uuid[])`, [
        Object.values(associations),
      ]);
      await pool.query(`DELETE FROM specialties_minzdrav WHERE id = $1`, [
        ids.kvazilogia,
      ]);
      await pool.query(`DELETE FROM settlements WHERE id = ANY($1::uuid[])`, [
        [ids.kvazigradsk, ids.dublA, ids.dublB, ids.dvuA, ids.dvuB],
      ]);
      await pool.query(`DELETE FROM regions WHERE id = ANY($1::uuid[])`, [
        [ids.regionA, ids.regionB],
      ]);
      await pool.end();
    });

    const run = (dryRun = false) =>
      cleansing.run({ rawPrefix: PREFIX, dryRun });

    it("#4862: the term the book prints in a name is no part of the specialty — the title without it matches", async () => {
      const rename = (name: string) =>
        pool.query(`UPDATE specialties_minzdrav SET name = $2 WHERE id = $1`, [
          ids.kvazilogia,
          name,
        ]);
      await rename("Квазилогия (сохраняется до 1 сентября 2028 г.)");
      try {
        await run();
        expect(await crosswalk("specialty", "Квазилогия")).toMatchObject({
          target_id: ids.kvazilogia,
          method: "normalised-key",
          review_status: "auto-applied",
        });
      } finally {
        await rename("Квазилогия");
        await pool.query(
          `DELETE FROM value_crosswalk WHERE source_value = ANY($1)`,
          [SOURCE_VALUES],
        );
      }
    });

    it("#4604 §2.20: settlements and specialties match exact / normalised-key (auto-applied), of namesakes the one in the named region or the only city is taken and the rest stay queued, a similar spelling is queued with its candidate, junk is dropped", async () => {
      const report = await run();

      expect(await crosswalk("settlement", "Квазиградск")).toEqual({
        normalised_key: "квазиградск",
        target_id: ids.kvazigradsk,
        target_value: null,
        method: "exact",
        confidence: 1,
        review_status: "auto-applied",
      });
      expect(await crosswalk("settlement", "г. квазиградск")).toMatchObject({
        normalised_key: "квазиградск",
        target_id: ids.kvazigradsk,
        method: "normalised-key",
        confidence: 0.95,
        review_status: "auto-applied",
      });
      expect(await crosswalk("settlement", "Дубльвиль")).toMatchObject({
        target_id: ids.dublA,
        method: "normalised-key",
        confidence: 0.9,
        review_status: "auto-applied",
      });
      expect(await crosswalk("settlement", "Двугород")).toMatchObject({
        target_id: null,
        method: null,
        review_status: "queued",
      });
      expect(
        await crosswalk("settlement", "Дубльвиль, Пробная обл."),
      ).toMatchObject({
        normalised_key: "дубльвиль",
        target_id: ids.dublB,
        method: "normalised-key",
        review_status: "auto-applied",
      });
      const similar = await crosswalk("settlement", "Квазиградк");
      expect(similar).toMatchObject({
        target_id: ids.kvazigradsk,
        method: "similarity",
        review_status: "queued",
      });
      expect(similar.confidence).toBeGreaterThanOrEqual(0.6);
      expect(await crosswalk("settlement", "Щуквырдск")).toMatchObject({
        target_id: null,
        review_status: "queued",
      });
      expect(await crosswalk("settlement", "нет")).toBeUndefined();
      expect(await crosswalk("settlement", "—")).toBeUndefined();

      expect(await crosswalk("specialty", "Квазилогия")).toMatchObject({
        target_id: ids.kvazilogia,
        method: "exact",
        review_status: "auto-applied",
      });
      expect(await crosswalk("specialty", "квазилогия")).toMatchObject({
        target_id: ids.kvazilogia,
        method: "normalised-key",
        review_status: "auto-applied",
      });
      expect(await crosswalk("specialty", "Врач-квазилог")).toMatchObject({
        normalised_key: "квазилог",
        target_id: ids.kvazilogia,
        method: "similarity",
        review_status: "queued",
      });

      expect(report.domains.settlement).toMatchObject({
        distinct: 9,
        groups: 5,
        autoApplied: 4,
        queued: 3,
        dropped: { serviceJunk: 2 },
        reviewed: { confirmed: 0, rejected: 0 },
      });
      expect(report.domains.settlement.outcomes).toMatchObject({
        exact: 1,
        "normalised-key": 2,
        "only-city": 1,
        ambiguous: 1,
        similarity: 1,
        unmatched: 1,
      });
      expect(
        report.feeds.find((f) => f.feed === "raw_bubble.users.work_places"),
      ).toEqual({
        feed: "raw_bubble.users.work_places",
        domain: "med-organisation",
        cells: 2,
        values: 3,
        dictionaryItems: 0,
      });
    });

    it("#4604 §2.20: a list cell holding a known comma-bearing work-place title keeps it whole, and (#4860) so does a cell with no part in the FRMO book — no fragment rows", async () => {
      const report = await run();
      expect(
        report.feeds.find(
          (f) => f.feed === "raw_directual.webuser.work_places",
        ),
      ).toEqual({
        feed: "raw_directual.webuser.work_places",
        domain: "med-organisation",
        cells: 1,
        values: 2,
        dictionaryItems: 1,
      });
      expect(
        await crosswalk("med-organisation", "Квазиклиника, филиал 2"),
      ).toMatchObject({
        normalised_key: "квазиклиника филиал 2",
        review_status: "queued",
      });
      expect(
        await crosswalk("med-organisation", "Квазибольница, корпус 3"),
      ).toMatchObject({ normalised_key: "квазибольница корпус 3" });
      for (const fragment of COMMA_TITLE_FRAGMENTS)
        expect(
          await crosswalk("med-organisation", fragment),
          fragment,
        ).toBeUndefined();
    });

    it("#4604 §2.20: positions get the normalised value auto-applied; associations are grouped by key and queued with no target", async () => {
      await run();
      for (const v of ["главный врач", "Главный  врач", "Главный врач"])
        expect(await crosswalk("position", v)).toEqual({
          normalised_key: "главный врач",
          target_id: null,
          target_value: "Главный врач",
          method: "normalised-key",
          confidence: 0.95,
          review_status: "auto-applied",
        });
      expect(await crosswalk("position", "Зав. отделением")).toMatchObject({
        normalised_key: "зав отделением",
        target_value: "Зав. отделением",
      });
      expect(
        await crosswalk("association", "РОО «Общество тестологов»"),
      ).toMatchObject({
        normalised_key: "общество тестологов",
        review_status: "queued",
      });
      expect(
        await crosswalk("association", "Общество тестологов"),
      ).toMatchObject({ normalised_key: "общество тестологов" });
    });

    it("#4608 §2.20: an association links to the organisation of its name that has the kind and is not retired; a clinic among the associations gets no row", async () => {
      const report = await run();
      expect(
        await crosswalk("association", "РОО «Квазиассоциация-4608»"),
      ).toEqual({
        normalised_key: "квазиассоциация-4608",
        target_id: associations.draft,
        target_value: null,
        method: "normalised-key",
        confidence: 0.95,
        review_status: "auto-applied",
      });
      for (const v of [
        "Общество тестологов",
        "Квазисоюз-4608 на пенсии",
        "Квазиинвестор-4608",
      ])
        expect(await crosswalk("association", v), v).toMatchObject({
          target_id: null,
          method: null,
          review_status: "queued",
        });
      expect(await crosswalk("association", "ГП2")).toBeUndefined();
      expect(report.domains.association).toMatchObject({
        distinct: 6,
        autoApplied: 1,
        queued: 4,
        outcomes: { "normalised-key": 1, unmatched: 4, "no-reference-book": 0 },
        dropped: { serviceJunk: 1 },
      });
    });

    it("#4607 §2.20: a workplace links to the one open FRMO organisation of its short or full name; every other one is queued with no target", async () => {
      const report = await run();
      expect(await crosswalk("med-organisation", "ООО Квазиклиника")).toEqual({
        normalised_key: "ооо квазиклиника",
        target_id: orgs.clinic,
        target_value: null,
        method: "exact",
        confidence: 1,
        review_status: "auto-applied",
      });
      expect(
        await crosswalk("med-organisation", "ГБУЗ «ГКБ № 1 им. Тестова»"),
      ).toEqual({
        normalised_key: "гбуз гкб 1 им тестова",
        target_id: orgs.hospital,
        target_value: null,
        method: "normalised-key",
        confidence: 0.95,
        review_status: "auto-applied",
      });
      for (const v of [
        "гкб №1 им Тестова",
        "ООО «Двуклиника»",
        "ООО Закрытая квазиклиника",
        "ООО Квазитёзка",
        "БСМП",
      ])
        expect(await crosswalk("med-organisation", v), v).toMatchObject({
          target_id: null,
          target_value: null,
          method: null,
          confidence: null,
          review_status: "queued",
        });
      expect(await crosswalk("med-organisation", "ИП")).toBeUndefined();
      expect(report.domains["med-organisation"]).toMatchObject({
        distinct: 10,
        autoApplied: 2,
        queued: 7,
        outcomes: {
          exact: 1,
          "normalised-key": 1,
          ambiguous: 2,
          "too-generic": 1,
          unmatched: 4,
          "no-reference-book": 0,
        },
        dropped: { serviceJunk: 1 },
      });
    });

    it("#4604 §2.20: a second run over the same raw prints the same numbers and writes nothing; raw is never modified", async () => {
      const before = await rawSnapshot();
      const first = await run();
      const second = await run();
      const strip = (r: CleansingReport) => ({ ...r, rows: undefined });
      expect(strip(second)).toEqual(strip(first));
      expect(first.rows.written).toBeGreaterThan(0);
      expect(second.rows).toEqual({
        written: 0,
        updated: 0,
        unchanged: first.rows.written,
        keptReviewed: 0,
      });
      expect(await rawSnapshot()).toBe(before);
      expect(Object.keys(first.rules)).toEqual(
        expect.arrayContaining([
          "whitespace",
          "quotes-dashes",
          "look-alike",
          "service-junk",
          "case",
          "yo",
          "settlement-forms",
        ]),
      );
      // Counts and rule ids only: no source value reaches the report.
      const printed = JSON.stringify(first);
      for (const v of SOURCE_VALUES.filter((s) => s.length > 3))
        expect(printed.includes(v), v).toBe(false);
    });

    it("#4604 §2.20: a confirmed or rejected row is never overwritten by a run and is counted as reviewed", async () => {
      await run();
      await pool.query(
        `UPDATE value_crosswalk SET review_status = 'confirmed', target_id = $1, method = 'manual', confidence = 1
          WHERE domain = 'settlement' AND source_value = 'Дубльвиль'`,
        [ids.dublA],
      );
      await pool.query(
        `UPDATE value_crosswalk SET review_status = 'rejected', target_id = NULL, method = NULL, confidence = NULL
          WHERE domain = 'specialty' AND source_value = 'Квазилогия'`,
      );
      const report = await run();
      expect(await crosswalk("settlement", "Дубльвиль")).toMatchObject({
        target_id: ids.dublA,
        method: "manual",
        review_status: "confirmed",
      });
      expect(await crosswalk("specialty", "Квазилогия")).toMatchObject({
        target_id: null,
        review_status: "rejected",
      });
      expect(report.rows).toMatchObject({
        written: 0,
        updated: 0,
        keptReviewed: 2,
      });
      expect(report.domains.settlement.reviewed).toEqual({
        confirmed: 1,
        rejected: 0,
      });
      expect(report.domains.specialty.reviewed).toEqual({
        confirmed: 0,
        rejected: 1,
      });
    });

    it("#4604: a dry run prints the report the real run would print and writes nothing", async () => {
      const dry = await run(true);
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM value_crosswalk WHERE source_value = ANY($1::text[])`,
        [SOURCE_VALUES],
      );
      expect(rows[0].n).toBe(0);
      const real = await run();
      expect({ ...dry, dryRun: false }).toEqual(real);
    });

    it("#4852: the statement limit is raised inside the cleansing transaction only", async () => {
      const bounded = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        statement_timeout: 5_000,
      });
      try {
        const limit = async (q: pg.Pool | pg.PoolClient) =>
          (await q.query("SHOW statement_timeout")).rows[0].statement_timeout;
        const client = await bounded.connect();
        const query = client.query.bind(client) as (
          ...args: unknown[]
        ) => Promise<unknown>;
        const seen: string[] = [];
        const watched = {
          query: async (...args: unknown[]) => {
            if (args[0] === "ROLLBACK")
              seen.push(await limit(client), await limit(bounded));
            return query(...args);
          },
          release: () => undefined,
        };
        await new OldPlatformCleansing({
          connect: async () => watched,
        } as unknown as pg.Pool).run({ rawPrefix: PREFIX, dryRun: true });
        expect(seen).toEqual(["2min", "5s"]);
        expect(await limit(client)).toBe("5s");
        client.release();
      } finally {
        await bounded.end();
      }
    });

    it("#4604: a raw layer missing a feed column is refused before anything is written", async () => {
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble"."users" DROP COLUMN "positions"`,
      );
      await expect(run()).rejects.toThrow(CleansingRefusal);
      await expect(run()).rejects.toThrow(/raw_bubble\.users\.positions/);
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM value_crosswalk WHERE source_value = ANY($1::text[])`,
        [SOURCE_VALUES],
      );
      expect(rows[0].n).toBe(0);
    });
  },
);
