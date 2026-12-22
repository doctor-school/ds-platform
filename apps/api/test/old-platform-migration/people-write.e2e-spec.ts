import { randomUUID } from "node:crypto";

import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AppModule } from "../../src/app.module.js";
import { FAKE_VALID_CODE, FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import {
  IDP_CLIENT,
  IdpInvalidArgumentError,
  IdpUnavailableError,
} from "../../src/auth/idp/idp.types.js";
import { PasswordlessAccounts } from "../../src/auth/passwordless-accounts.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { domainKey } from "../../src/old-platform-migration/cleansing/reference-level.js";
import { runPeopleCli } from "../../src/old-platform-migration/people/people.cli.js";
import { OldPlatformPeopleModule } from "../../src/old-platform-migration/people/people.module.js";
import {
  MISSING_IDP_SETTINGS,
  OldPlatformPeople,
  PEOPLE_LOCK,
} from "../../src/old-platform-migration/people/people.service.js";
import { ACCOUNT_REPAIR_LIMIT } from "../../src/old-platform-migration/people/people-account-check.js";
import type { PeopleReport } from "../../src/old-platform-migration/people/people-report.js";
import {
  REPEATED_FAILURES_TO_STOP,
  UNAVAILABLE_FAILURES_TO_STOP,
} from "../../src/old-platform-migration/people/people-writer.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { hostLogin, Jar, withSignInHost } from "../setup/storefront-harness.js";
import {
  bubbleId,
  dropRawLayer,
  loadRawLayer,
  type RawLayer,
} from "./people-fixtures.js";

/**
 * #4490 — the people import writing to a real Postgres with the fake IdP.
 * Synthetic raw tables under a per-process prefix; every account of a test
 * holds its `tag` in the e-mail. Every value is made up.
 */
const PREFIX = `pwrite_${process.pid}_`;

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "#4490 old-platform people import — writes (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let people: OldPlatformPeople;
    /** The import's own instance, not the API's. */
    let accounts: PasswordlessAccounts;
    const idp = new FakeIdpClient();
    const ids = {
      region: randomUUID(),
      settlement: randomUUID(),
      village: randomUUID(),
      specialties: [randomUUID(), randomUUID()] as const,
    };
    const CITY = `Тестоград ${ids.settlement}`;
    const TITLES = ids.specialties.map((id) => `Специальность ${id}`);
    let tag = "";
    const mail = (who: string) => `${who}.${tag}@x.example`;
    const phone = (n: number) =>
      `+7916${String(parseInt(tag.slice(0, 5), 16) + n).padStart(7, "0")}`;

    const bubble = (id: string, over: Record<string, string> = {}) => ({
      "unique id": bubbleId(`${tag}-${id}`),
      "Creation Date": "Mar 28, 2023 3:47 pm",
      "Modified Date": "Mar 28, 2024 3:47 pm",
      email: mail(id),
      ...over,
    });
    const full = () =>
      bubble("full", {
        phone: phone(1),
        add_emails: mail("extra"),
        lastName: "Пробникова",
        firstName: "Анна",
        middleName: "Тестовна",
        birthday: "Jan 5, 1970 9:00 am",
        gender: "Женщина",
        city: CITY,
        telegram_link: "https://t.me/probnikova",
        specialties: TITLES.join(", "),
      });
    const load = (raw: RawLayer) => loadRawLayer(pool, PREFIX, raw);
    const run = (over: Partial<Parameters<typeof people.run>[0]> = {}) =>
      people.run({ rawPrefix: PREFIX, dryRun: false, ...over });

    const addUser = async (
      who: string,
      over: Record<string, unknown> = {},
    ): Promise<string> => {
      const row = {
        id: randomUUID(),
        zitadel_sub: `sub-${randomUUID()}`,
        email: mail(who),
        ...over,
      };
      const columns = Object.keys(row);
      await pool.query(
        `INSERT INTO users (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
      return row.id;
    };
    const userOf = async (who: string) =>
      (
        await pool.query<Record<string, unknown> & { id: string }>(
          `SELECT *, birth_date::text AS birth_date FROM users WHERE email = $1`,
          [mail(who)],
        )
      ).rows[0]!;
    const subOf = async (who: string) =>
      (await idp.findUserByEmail(mail(who)))!;
    const ledger = async (sub: string) =>
      (
        await pool.query(
          `SELECT 1 FROM audit_ledger
            WHERE subject_id = $1 AND event_type = 'auth.register'`,
          [sub],
        )
      ).rows;

    /** Every row the import may touch, of this test's accounts, and the ledger size. */
    const contents = async () => {
      const mine = `SELECT id FROM users WHERE email::text LIKE '%${tag}%'`;
      const out: Record<string, unknown> = {};
      for (const [table, column] of [
        ["users", "id"],
        ["user_contacts", "user_id"],
        ["doctor_specialties", "doctor_id"],
        ["doctor_workplaces", "doctor_id"],
        ["memberships", "person_id"],
        ["old_platform_people", "user_id"],
        ["migration_crosswalk", "target_id"],
        ["consent_records", "user_id"],
        ["merge_candidates", "left_id"],
      ] as const)
        out[table] = (
          await pool.query(
            `SELECT to_jsonb(t) AS row FROM ${table} t
              WHERE ${column} IN (${mine}) ORDER BY to_jsonb(t)::text`,
          )
        ).rows;
      out["audit_ledger"] = (
        await pool.query(`SELECT count(*)::int AS n FROM audit_ledger`)
      ).rows;
      return out;
    };
    /** A writing run's report as the dry run tells it: that run has no account check (#4894). */
    const asDry = (r: PeopleReport): PeopleReport => ({
      ...r,
      dryRun: true,
      run: { ...r.run, accounts: null },
    });
    const noWrites = (r: PeopleReport) => {
      expect(Object.values(r.run.writes).every((n) => n === 0)).toBe(true);
      expect(r.run).toMatchObject({
        persons: { created: 0, updated: 0, failed: 0, remaining: 0 },
        finished: 0,
        pairs: { queued: 0 },
        failures: {},
        stopped: null,
      });
    };

    beforeAll(async () => {
      const moduleRef = await withSignInHost(
        Test.createTestingModule({
          imports: [AppModule, OldPlatformPeopleModule],
        })
          .overrideProvider(IDP_CLIENT)
          .useValue(idp)
          .overrideProvider(MISSING_IDP_SETTINGS)
          .useValue([])
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      people = app.get(OldPlatformPeople);
      accounts = app
        .select(OldPlatformPeopleModule)
        .get(PasswordlessAccounts, { strict: true });
      await pool.query(
        `INSERT INTO regions (id, fias_id, title) VALUES ($1, $1, 'Тест')`,
        [ids.region],
      );
      await pool.query(
        `INSERT INTO settlements (id, fias_id, title, kind, region_id)
         VALUES ($1, $1, $2, 'г', $3), ($4, $4, $2, 'д', $3)`,
        [ids.settlement, CITY, ids.region, ids.village],
      );
      for (const [i, id] of ids.specialties.entries())
        await pool.query(
          `INSERT INTO specialties_minzdrav (id, code, name) VALUES ($1, $2, $3)`,
          [id, `t4490-${id}`, TITLES[i]],
        );
      for (const [domain, value, target] of [
        ["settlement", CITY, ids.settlement],
        ["specialty", TITLES[0], ids.specialties[0]],
        ["specialty", TITLES[1], ids.specialties[1]],
      ])
        await pool.query(
          `INSERT INTO value_crosswalk
             (domain, source_value, normalised_key, target_id, method, confidence, review_status)
           VALUES ($1, $2, $2, $3, 'exact', 1, 'auto-applied')`,
          [domain, value, target],
        );
    });

    beforeEach(() => {
      tag = randomUUID().slice(0, 8);
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      const { rows } = await pool.query<{ id: string; sub: string }>(
        `SELECT id, zitadel_sub AS sub FROM users WHERE email::text LIKE $1`,
        [`%${tag}%`],
      );
      const mine = rows.map((r) => r.id);
      await pool.query(
        `DELETE FROM merge_candidates
          WHERE left_id = ANY($1::uuid[]) OR right_id = ANY($1::uuid[])`,
        [mine],
      );
      await pool.query(
        `DELETE FROM sign_in_host_records WHERE subject = ANY($1)`,
        [rows.map((r) => r.sub)],
      );
      for (const [table, column] of [
        ["migration_crosswalk", "target_id"],
        ["old_platform_people", "user_id"],
        ["doctor_specialties", "doctor_id"],
        ["doctor_workplaces", "doctor_id"],
        ["memberships", "person_id"],
        ["user_contacts", "user_id"],
        ["consent_records", "user_id"],
        ["users", "id"],
      ])
        await pool.query(
          `DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`,
          [mine],
        );
    });

    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await pool.query(
        `DELETE FROM value_crosswalk WHERE target_id = ANY($1::uuid[])`,
        [[ids.settlement, ...ids.specialties]],
      );
      await pool.query(`DELETE FROM settlements WHERE id = ANY($1::uuid[])`, [
        [ids.settlement, ids.village],
      ]);
      await pool.query(`DELETE FROM regions WHERE id = $1`, [ids.region]);
      await pool.query(
        `DELETE FROM specialties_minzdrav WHERE id = ANY($1::uuid[])`,
        [ids.specialties],
      );
      await app.close();
    });

    it("#4490: a new person gets an account with every table filled, no users.phone and no consent row; the dry run told the same counts; the second run writes nothing", async () => {
      await load({
        bubbleUsers: [full()],
        webUsers: [
          {
            id: `${tag}-w`,
            bubble_id: bubbleId(`${tag}-full`),
            email: mail("second"),
            "@dateCreated_2": "Tue Mar 28 08:30:21 UTC 2023",
            "@dateChanged_2": "Tue Mar 28 08:30:21 UTC 2023",
          },
        ],
      });
      const dry = await run({ dryRun: true });
      expect(await userOf("full")).toBeUndefined();
      const report = await run();
      expect(asDry(report)).toEqual(dry);
      expect(report.run).toMatchObject({
        persons: { created: 1, updated: 0, unchanged: 0, failed: 0 },
        failures: {},
        stopped: null,
      });

      const u = await userOf("full");
      expect(u).toMatchObject({
        display_name: "Пробникова Анна",
        surname: "Пробникова",
        first_name: "Анна",
        patronymic: "Тестовна",
        birth_date: "1970-01-05",
        gender: "female",
        settlement_id: ids.settlement,
        settlement_source_text: CITY,
        social_links: { telegram: "https://t.me/probnikova" },
        phone: null,
        email_verified: false,
        phone_verified: false,
        role: "doctor_guest",
      });
      const rows = async (query: string) =>
        (await pool.query(query, [u.id])).rows;
      expect(
        await rows(
          `SELECT kind, value, is_primary, source FROM user_contacts
            WHERE user_id = $1 ORDER BY kind, value`,
        ),
      ).toEqual([
        ...[mail("extra"), mail("second")].map((value) => ({
          kind: "email",
          value,
          is_primary: false,
          source: "migration",
        })),
        {
          kind: "phone",
          value: phone(1),
          is_primary: true,
          source: "migration",
        },
      ]);
      expect(
        await rows(
          `SELECT specialty_id, role FROM doctor_specialties
            WHERE doctor_id = $1 ORDER BY role`,
        ),
      ).toEqual([
        { specialty_id: ids.specialties[0], role: "primary" },
        { specialty_id: ids.specialties[1], role: "additional" },
      ]);
      const [moved] = await rows(
        `SELECT consent_source, old_registered_at FROM old_platform_people WHERE user_id = $1`,
      );
      expect(moved).toEqual({
        consent_source: "form-checkbox",
        old_registered_at: new Date("2023-03-28T08:30:21.000Z"),
      });
      expect(
        await rows(
          `SELECT source_system, source_entity, source_id FROM migration_crosswalk
            WHERE target_table = 'users' AND target_id = $1 ORDER BY 1`,
        ),
      ).toEqual([
        {
          source_system: "bubble",
          source_entity: "users",
          source_id: bubbleId(`${tag}-full`),
        },
        {
          source_system: "directual",
          source_entity: "webuser",
          source_id: `${tag}-w`,
        },
      ]);
      expect(
        await rows(`SELECT 1 FROM consent_records WHERE user_id = $1`),
      ).toEqual([]);
      const sub = await subOf("full");
      expect(idp.grantedRoles(sub)).toEqual(["doctor_guest"]);
      expect(await ledger(sub)).toHaveLength(1);

      const before = await contents();
      const createUser = vi.spyOn(idp, "createUser");
      const grant = vi.spyOn(idp, "grantProjectRole");
      noWrites(await run());
      expect(await contents()).toEqual(before);
      expect(createUser).not.toHaveBeenCalled();
      expect(grant).not.toHaveBeenCalled();
    });

    it("#4490: a later source date updates the crosswalk row's dates; a record traced to another account is not re-pointed, that account gets its fields, and the two accounts are queued once", async () => {
      await load({ bubbleUsers: [full()] });
      await run();
      const other = await addUser("other", { email_verified: true });
      const { id } = await userOf("full");
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('directual', 'webuser', $1, 'users', $2, now(), now())`,
        [`${tag}-w`, other],
      );
      await load({
        bubbleUsers: [{ ...full(), "Modified Date": "Apr 1, 2024 3:47 pm" }],
        webUsers: [
          {
            id: `${tag}-w`,
            bubble_id: bubbleId(`${tag}-full`),
            email: mail("full"),
            gender: "Женщина",
          },
        ],
      });
      const report = await run();
      expect(report.persons.severalTargets).toBe(1);
      expect(report.run).toMatchObject({
        persons: { updated: 2 },
        writes: { crosswalkUpdated: 1, crosswalkAdded: 0, gender: 1 },
        pairs: { queued: 1 },
      });
      const filled = await pool.query(
        `SELECT gender::text AS gender FROM users WHERE id = $1`,
        [other],
      );
      expect(filled.rows).toEqual([{ gender: "female" }]);
      const traced = await pool.query(
        `SELECT target_id, source_modified_at, first_run_at < last_run_at AS again
           FROM migration_crosswalk WHERE source_id LIKE $1 ORDER BY source_system`,
        [`%${tag}%`],
      );
      expect(traced.rows).toEqual([
        {
          target_id: id,
          source_modified_at: new Date("2024-04-01T08:47:00.000Z"),
          again: true,
        },
        { target_id: other, source_modified_at: null, again: false },
      ]);
      const queued = await pool.query(
        `SELECT left_id, right_id, status FROM merge_candidates
          WHERE left_id = ANY($1::uuid[])`,
        [[id, other]],
      );
      const [left_id, right_id] = [id, other].sort();
      expect(queued.rows).toEqual([{ left_id, right_id, status: "queued" }]);
      noWrites(await run());
    });

    it("#4861: an additional e-mail that is another person's sign-in e-mail queues the two accounts once, with its own reason", async () => {
      await load({
        bubbleUsers: [full()],
        allUsers: [
          {
            id: `${tag}-add`,
            email: mail("add"),
            add_emails: mail("full"),
            "@dateCreated": "2024-02-01T00:00:00Z",
          },
        ],
      });
      expect(await run({ dryRun: true })).toMatchObject({
        additionalEmailPairs: 1,
        run: { pairs: { queued: 1 } },
      });
      expect((await run()).run.pairs).toMatchObject({ queued: 1 });
      const queued = await pool.query(
        `SELECT rule, hold_reason, status FROM merge_candidates
          WHERE $1 IN (left_id, right_id)`,
        [(await userOf("add")).id],
      );
      expect(queued.rows).toEqual([
        {
          rule: "same-email",
          hold_reason: "additional-email",
          status: "queued",
        },
      ]);
      const again = await run();
      noWrites(again);
      expect(again.run.pairs).toMatchObject({ queued: 0, registered: 1 });
    });

    it("#4490: 043 EARS-7 — a later run never changes a recorded consent source; the old registration date is filled only while empty", async () => {
      const bulk = {
        ...full(),
        "unique id": bubbleId(`${tag}-bulk`, "2023-08-13T08:47:00Z"),
        "Creation Date": "Aug 13, 2023 3:47 pm",
      };
      await load({ bubbleUsers: [full(), bulk] });
      await run();
      const { id } = await userOf("full");
      const moved = async () =>
        (
          await pool.query(
            `SELECT consent_source, old_registered_at FROM old_platform_people WHERE user_id = $1`,
            [id],
          )
        ).rows;
      await load({ bubbleUsers: [bulk] });
      const before = await moved();
      const report = await run();
      // The input alone now gives the other source.
      expect(report.consentSources).toMatchObject({ "no-evidence": 1 });
      noWrites(report);
      expect(await moved()).toEqual(before);

      await pool.query(
        `UPDATE old_platform_people SET old_registered_at = NULL WHERE user_id = $1`,
        [id],
      );
      expect((await run()).run.writes).toMatchObject({ oldRegisteredAt: 1 });
      expect(await moved()).toEqual([
        {
          consent_source: "form-checkbox",
          old_registered_at: new Date("2023-08-13T08:47:00.000Z"),
        },
      ]);
    });

    it("#4490: a settlement link that becomes known later is added beside the stored text", async () => {
      const city = `Новоград ${tag}`;
      await load({ bubbleUsers: [{ ...full(), city }] });
      await run();
      expect(await userOf("full")).toMatchObject({
        settlement_id: null,
        settlement_source_text: city,
      });
      await pool.query(
        `INSERT INTO value_crosswalk
           (domain, source_value, normalised_key, target_id, method, confidence, review_status)
         VALUES ('settlement', $1, $1, $2, 'exact', 1, 'confirmed')`,
        [city, ids.settlement],
      );
      expect((await run()).run).toMatchObject({
        persons: { updated: 1 },
        writes: { settlementLink: 1, settlementText: 0 },
      });
      expect(await userOf("full")).toMatchObject({
        settlement_id: ids.settlement,
        settlement_source_text: city,
      });
      noWrites(await run());
    });

    it("#4789: a corrected crosswalk reaches the link the import made from that text; a link beside another text stays", async () => {
      await load({ bubbleUsers: [full()] });
      await run();
      const id = (await userOf("full")).id;
      const link = async (settlement: string, text: string | null) =>
        pool.query(
          `UPDATE users SET settlement_id = $2, settlement_source_text = $3 WHERE id = $1`,
          [id, settlement, text],
        );

      await link(ids.village, CITY);
      const relinked = {
        persons: { updated: 1 },
        writes: { settlementRelinked: 1, settlementLink: 0, settlementText: 0 },
      };
      expect((await run({ dryRun: true })).run).toMatchObject(relinked);
      expect((await run()).run).toMatchObject(relinked);
      expect(await userOf("full")).toMatchObject({
        settlement_id: ids.settlement,
        settlement_source_text: CITY,
      });
      noWrites(await run());

      for (const text of ["Другой", null]) {
        await link(ids.village, text);
        noWrites(await run());
        expect(await userOf("full")).toMatchObject({
          settlement_id: ids.village,
          settlement_source_text: text,
        });
      }
    });

    it("#4789: a stored link whose text has lost its match is counted once per account and stays", async () => {
      await load({ bubbleUsers: [full()] });
      await run();
      const id = (await userOf("full")).id;
      const lost = `Утраченск ${tag}`;
      await pool.query(
        `UPDATE users SET settlement_source_text = $2 WHERE id = $1`,
        [id, lost],
      );
      await load({ bubbleUsers: [{ ...full(), city: lost }] });
      const counted = { settlementLinksUnsupported: 1 };
      expect((await run({ dryRun: true })).run).toMatchObject(counted);
      const report = await run();
      expect(report.run).toMatchObject(counted);
      noWrites(report);
      expect(await userOf("full")).toMatchObject({
        settlement_id: ids.settlement,
        settlement_source_text: lost,
      });
    });

    it("#4789: a link whose crosswalk row is queued or rejected now is cleared beside its text; applied again, it returns", async () => {
      const city = `Очередьград ${tag}`;
      await load({ bubbleUsers: [{ ...full(), city }] });
      const row = (status: string) =>
        pool.query(
          `INSERT INTO value_crosswalk
             (domain, source_value, normalised_key, target_id, method, confidence, review_status)
           VALUES ('settlement', $1, $1, $2, 'exact', 1, $3)
           ON CONFLICT (domain, source_value) DO UPDATE SET review_status = $3`,
          [city, ids.settlement, status],
        );
      const stored = async () => {
        const u = await userOf("full");
        return [u.settlement_id, u.settlement_source_text];
      };
      for (const status of ["queued", "rejected"]) {
        await row("auto-applied");
        await run();
        expect(await stored()).toEqual([ids.settlement, city]);
        await row(status);
        const cleared = {
          persons: { updated: 1 },
          writes: { settlementUnlinked: 1, settlementLink: 0 },
          settlementLinksUnsupported: 0,
        };
        expect((await run({ dryRun: true })).run).toMatchObject(cleared);
        expect((await run()).run).toMatchObject(cleared);
        expect(await stored()).toEqual([null, city]);
        noWrites(await run());
      }
    });

    it("#4895: a queued text takes the link of the payload's code when the crosswalk proposes that settlement; a rejected one does not", async () => {
      // The text and the coded place share no name: only the candidate links them.
      const city = `Старопробск ${tag}`;
      await load({
        bubbleUsers: [{ ...full(), city }],
        allUsers: [{ id: `a-${tag}`, email: mail("full") }],
        exchange: [
          {
            id: `x-${tag}`,
            ids: `a-${tag}`,
            city: JSON.stringify({
              name: "г Тестоград",
              dadata_code: ids.settlement,
            }),
          },
        ],
      });
      for (const [status, link] of [
        ["rejected", null],
        ["queued", ids.settlement],
      ]) {
        await pool.query(
          `INSERT INTO value_crosswalk
             (domain, source_value, normalised_key, target_id, method, confidence, review_status)
           VALUES ('settlement', $1, $1, $2, 'exact', 1, $3)
           ON CONFLICT (domain, source_value) DO UPDATE SET review_status = $3`,
          [city, ids.settlement, status],
        );
        await run();
        expect(await userOf("full")).toMatchObject({
          settlement_id: link,
          settlement_source_text: city,
        });
        noWrites(await run());
      }
    });

    describe("#4607 workplaces", () => {
      const far = { region: randomUUID(), settlement: randomUUID() };
      const orgs = {
        near: randomUUID(),
        other: randomUUID(),
        far: randomUUID(),
      };
      let alpha = "";
      let doctor = "";

      const decide = (
        domain: "med-organisation" | "position",
        value: string,
        target: { id?: string; value?: string },
        status = "auto-applied",
      ) =>
        pool.query(
          `INSERT INTO value_crosswalk
             (domain, source_value, normalised_key, target_id, target_value, method, confidence, review_status)
           VALUES ($1, $2, $2, $3, $4, 'exact', 1, $5)
           ON CONFLICT (domain, source_value)
           DO UPDATE SET target_id = $3, target_value = $4, review_status = $5`,
          [domain, value, target.id ?? null, target.value ?? null, status],
        );
      const stored = async (who = "full") =>
        (
          await pool.query<Record<string, unknown>>(
            `SELECT source_text, position, med_organisation_id, match_status,
                    is_primary, source, status, version
               FROM doctor_workplaces WHERE doctor_id = $1
              ORDER BY is_primary DESC, source_text NULLS LAST, position`,
            [(await userOf(who)).id],
          )
        ).rows;

      beforeAll(async () => {
        await pool.query(
          `INSERT INTO regions (id, fias_id, title) VALUES ($1, $1, 'Дальний')`,
          [far.region],
        );
        await pool.query(
          `INSERT INTO settlements (id, fias_id, title, kind, region_id)
           VALUES ($1, $1, 'Дальнеград', 'г', $2)`,
          [far.settlement, far.region],
        );
        for (const [id, settlement] of [
          [orgs.near, ids.settlement],
          [orgs.other, null],
          [orgs.far, far.settlement],
        ])
          await pool.query(
            `INSERT INTO med_organisations (id, frmo_id, title, settlement_id)
             VALUES ($1, $2, $2, $3)`,
            [id, `t4607-${id}`, settlement],
          );
      });

      beforeEach(async () => {
        alpha = `Клиника Альфа ${tag}`;
        doctor = `врач ${tag}`;
        await decide("med-organisation", alpha, { id: orgs.near });
        await decide("position", doctor, { value: `Врач ${tag}` });
      });

      afterEach(async () => {
        await pool.query(
          `DELETE FROM value_crosswalk WHERE source_value LIKE $1`,
          [`%${tag}%`],
        );
      });

      afterAll(async () => {
        await pool.query(
          `DELETE FROM med_organisations WHERE id = ANY($1::uuid[])`,
          [Object.values(orgs)],
        );
        await pool.query(`DELETE FROM settlements WHERE id = $1`, [
          far.settlement,
        ]);
        await pool.query(`DELETE FROM regions WHERE id = $1`, [far.region]);
      });

      it("#4607 §2.1: the list is written once — linked, with its string alone, and a position with no workplace; the dry run told the same counts; the second run writes nothing", async () => {
        const beta = `Клиника Бета ${tag}`;
        const lecturer = `доцент ${tag}`;
        await decide("position", lecturer, { value: `Доцент ${tag}` });
        const user = {
          ...full(),
          work_places: `${alpha} , Нет , ${beta}`,
          positions: `${doctor}, ${lecturer}`,
        };
        await load({ bubbleUsers: [user] });
        const dry = await run({ dryRun: true });
        const report = await run();
        expect(asDry(report)).toEqual(dry);
        expect(report.run).toMatchObject({
          writes: {
            workplaceAdded: 3,
            workplaceAddedLinked: 1,
            workplacePosition: 1,
            workplacePositionOnly: 1,
          },
          workplaceLinksRefused: 0,
          workplacesHeld: 0,
          failures: {},
        });
        const row = {
          source: "migration",
          status: "active",
          version: 1,
          med_organisation_id: null,
          match_status: "unmatched",
          is_primary: false,
        };
        expect(await stored()).toEqual([
          {
            ...row,
            source_text: alpha,
            position: `Врач ${tag}`,
            med_organisation_id: orgs.near,
            match_status: "matched",
            is_primary: true,
          },
          { ...row, source_text: beta, position: null },
          { ...row, source_text: null, position: `Доцент ${tag}` },
        ]);
        const before = await contents();
        noWrites(await run());
        expect(await contents()).toEqual(before);

        // A longer list in the source adds nothing to an account that has one.
        await load({
          bubbleUsers: [{ ...user, work_places: `${beta} , ${alpha} , Гамма` }],
        });
        noWrites(await run());
        expect(await contents()).toEqual(before);
      });

      it("#4607 §2.20: the link follows the crosswalk — replaced, refused by the region, cleared, set again; the string, the doctor's row and a retired row stay", async () => {
        await load({ bubbleUsers: [{ ...full(), work_places: alpha }] });
        await run();
        const { id } = await userOf("full");
        await pool.query(
          `INSERT INTO doctor_workplaces
             (doctor_id, med_organisation_id, source_text, source, match_status, status, deleted_at)
           VALUES ($1, $2, $3, 'doctor', 'matched', 'active', NULL),
                  ($1, $2, $3, 'migration', 'matched', 'retired', now())`,
          [id, orgs.far, alpha],
        );
        const others = async () =>
          (
            await pool.query(
              `SELECT to_jsonb(w) AS row FROM doctor_workplaces w
                WHERE doctor_id = $1 AND (source = 'doctor' OR status = 'retired')
                ORDER BY source`,
              [id],
            )
          ).rows;
        const untouched = await others();
        let version = 1;
        for (const [target, status, link, count, refused] of [
          [orgs.other, "confirmed", orgs.other, "workplaceRelinked", 0],
          [orgs.far, "auto-applied", null, "workplaceUnlinked", 1],
          [orgs.near, "auto-applied", orgs.near, "workplaceLink", 0],
          [orgs.near, "rejected", null, "workplaceUnlinked", 0],
        ] as const) {
          await decide("med-organisation", alpha, { id: target }, status);
          const expected = {
            persons: { updated: 1 },
            writes: {
              workplaceAdded: 0,
              workplaceLink: 0,
              workplaceRelinked: 0,
              workplaceUnlinked: 0,
              [count]: 1,
            },
            workplaceLinksRefused: refused,
          };
          expect((await run({ dryRun: true })).run).toMatchObject(expected);
          expect((await run()).run).toMatchObject(expected);
          expect((await stored())[0]).toMatchObject({
            source_text: alpha,
            med_organisation_id: link,
            match_status: link === null ? "unmatched" : "matched",
            version: ++version,
          });
          const again = await run();
          noWrites(again);
          expect(again.run.workplaceLinksRefused).toBe(refused);
        }
        expect(await others()).toEqual(untouched);

        // The crosswalk forgets the string: nothing is cleared.
        await decide("med-organisation", alpha, { id: orgs.near });
        await run();
        await pool.query(
          `DELETE FROM value_crosswalk WHERE source_value = $1`,
          [alpha],
        );
        noWrites(await run());
        expect((await stored())[0]).toMatchObject({
          med_organisation_id: orgs.near,
        });
      });

      it("#4853: a settlement of the intake payload is linked by its FIAS code, its region refuses the workplace link, a place that left the book loses the link", async () => {
        const { city: _, ...noCity } = full();
        await load({
          bubbleUsers: [{ ...noCity, work_places: alpha }],
          allUsers: [{ id: `a-${tag}`, email: mail("full") }],
          exchange: [
            {
              id: `x-${tag}`,
              ids: `a-${tag}`,
              city: JSON.stringify({
                name: "г Дальнеград",
                dadata_code: far.settlement,
              }),
            },
          ],
        });
        const dry = await run({ dryRun: true });
        const report = await run();
        expect(asDry(report)).toEqual(dry);
        expect(report.run.workplaceLinksRefused).toBe(1);
        expect(await userOf("full")).toMatchObject({
          settlement_id: far.settlement,
          settlement_source_text: "г Дальнеград",
        });
        noWrites(await run());
        const retire = (at: string) =>
          pool.query(
            `UPDATE settlements SET retired_at = ${at} WHERE id = $1`,
            [far.settlement],
          );
        await retire("now()");
        try {
          await run();
          expect(await userOf("full")).toMatchObject({
            settlement_id: null,
            settlement_source_text: "г Дальнеград",
          });
        } finally {
          await retire("NULL");
        }
      });

      it("#4860 §2.20: a name of several organisations links to the one of the doctor's region — a new row and a stored one; a second one in the region clears it; a re-run writes nothing and the doctor's row stays", async () => {
        const title = `ООО Квазитёзка ${tag}`;
        const key = domainKey("med-organisation", title).key;
        const rename = (id: string, to: string) =>
          pool.query(`UPDATE med_organisations SET title = $2 WHERE id = $1`, [
            id,
            to,
          ]);
        await pool.query(
          `INSERT INTO value_crosswalk (domain, source_value, normalised_key, review_status)
           VALUES ('med-organisation', $1, $2, 'queued')`,
          [title, key],
        );
        await load({ bubbleUsers: [{ ...full(), work_places: title }] });
        try {
          await rename(orgs.near, title);
          await rename(orgs.far, title);
          expect((await run()).run).toMatchObject({
            writes: { workplaceAdded: 1, workplaceAddedLinked: 1 },
            workplaceLinksRefused: 0,
          });
          expect(await stored()).toMatchObject([
            {
              source_text: title,
              med_organisation_id: orgs.near,
              match_status: "matched",
            },
          ]);
          const { id } = await userOf("full");
          await pool.query(
            `INSERT INTO doctor_workplaces
               (doctor_id, med_organisation_id, source_text, source, match_status, status)
             VALUES ($1, NULL, $2, 'doctor', 'unmatched', 'active')`,
            [id, title],
          );
          noWrites(await run());

          const settle = (settlement: string | null) =>
            pool.query(
              `UPDATE med_organisations SET settlement_id = $2 WHERE id = $1`,
              [orgs.other, settlement],
            );
          await rename(orgs.other, title);
          await settle(ids.settlement);
          try {
            expect((await run()).run.writes.workplaceUnlinked).toBe(1);
            noWrites(await run());
          } finally {
            await settle(null);
          }
          // Its region is unknown now: it may still be the one meant.
          noWrites(await run());
          await rename(orgs.other, `t4607-${orgs.other}`);
          expect((await run()).run.writes.workplaceLink).toBe(1);
          noWrites(await run());
          const rows = await pool.query(
            `SELECT source, med_organisation_id, version FROM doctor_workplaces
              WHERE doctor_id = $1 ORDER BY source`,
            [id],
          );
          expect(rows.rows).toEqual([
            { source: "doctor", med_organisation_id: null, version: 1 },
            {
              source: "migration",
              med_organisation_id: orgs.near,
              version: 3,
            },
          ]);
        } finally {
          for (const id of Object.values(orgs)) await rename(id, `t4607-${id}`);
        }
      });

      it("#4860 §2.20: a settlement known only from the intake payload gives the region and the town — a state institution links in the region, a company only in that town", async () => {
        const company = `ООО Квазитёзка ${tag}`;
        const state = `ГБУЗ Квазибольница ${tag}`;
        const place = (id: string, title: string, settlement: string | null) =>
          pool.query(
            `UPDATE med_organisations SET title = $2, settlement_id = $3 WHERE id = $1`,
            [id, title, settlement],
          );
        for (const title of [company, state])
          await pool.query(
            `INSERT INTO value_crosswalk (domain, source_value, normalised_key, review_status)
             VALUES ('med-organisation', $1, $2, 'queued')`,
            [title, domainKey("med-organisation", title).key],
          );
        const { city: _, ...noCity } = full();
        await load({
          bubbleUsers: [{ ...noCity, work_places: `${company} , ${state}` }],
          allUsers: [{ id: `a-${tag}`, email: mail("full") }],
          exchange: [
            {
              id: `x-${tag}`,
              ids: `a-${tag}`,
              // No crosswalk row links to the village.
              city: JSON.stringify({
                name: "д Тестоград",
                dadata_code: ids.village,
              }),
            },
          ],
        });
        const links = async () =>
          (await stored()).map((r) => [r.source_text, r.med_organisation_id]);
        try {
          await place(orgs.near, company, ids.settlement);
          await place(orgs.far, company, far.settlement);
          await place(orgs.other, state, ids.settlement);
          const dry = await run({ dryRun: true });
          const report = await run();
          expect(asDry(report)).toEqual(dry);
          expect(report.run.writes).toMatchObject({
            workplaceAdded: 2,
            workplaceAddedLinked: 1,
          });
          expect(await userOf("full")).toMatchObject({
            settlement_id: ids.village,
          });
          expect(await links()).toEqual([
            [company, null],
            [state, orgs.other],
          ]);
          noWrites(await run());

          await place(orgs.near, company, ids.village);
          expect((await run()).run.writes.workplaceLink).toBe(1);
          expect(await links()).toEqual([
            [company, orgs.near],
            [state, orgs.other],
          ]);
          noWrites(await run());
        } finally {
          await place(orgs.near, `t4607-${orgs.near}`, ids.settlement);
          await place(orgs.far, `t4607-${orgs.far}`, far.settlement);
          await place(orgs.other, `t4607-${orgs.other}`, null);
        }
      });

      it("#4607 §2.20: a retired organisation gives no link — a new row is unlinked, a link the import made is cleared", async () => {
        const retire = (id: string, at: string | null) =>
          pool.query(
            `UPDATE med_organisations SET retired_at = $2 WHERE id = $1`,
            [id, at],
          );
        await load({ bubbleUsers: [{ ...full(), work_places: alpha }] });
        try {
          await retire(orgs.near, "2026-12-01");
          expect((await run()).run).toMatchObject({
            writes: { workplaceAdded: 1, workplaceAddedLinked: 0 },
          });
          expect(await stored()).toMatchObject([
            { source_text: alpha, med_organisation_id: null },
          ]);
          noWrites(await run());

          await retire(orgs.near, null);
          expect((await run()).run.writes.workplaceLink).toBe(1);
          await retire(orgs.near, "2026-12-01");
          expect((await run()).run).toMatchObject({
            writes: { workplaceUnlinked: 1 },
            workplaceLinksRefused: 0,
          });
          expect(await stored()).toMatchObject([
            {
              source_text: alpha,
              med_organisation_id: null,
              match_status: "unmatched",
            },
          ]);
          noWrites(await run());
        } finally {
          await retire(orgs.near, null);
        }
      });

      it("#4607: a position the crosswalk does not hold keeps the person's workplaces back, every run counts it, and the run after the cleansing step writes the whole list", async () => {
        const unknown = `тестолог ${tag}`;
        await load({
          bubbleUsers: [
            {
              ...full(),
              work_places: `${alpha} , Клиника Бета`,
              positions: `${doctor}, ${unknown}`,
            },
          ],
        });
        expect((await run()).run).toMatchObject({
          persons: { created: 1 },
          writes: { workplaceAdded: 0 },
          workplacesHeld: 1,
        });
        expect(await stored()).toEqual([]);
        const again = await run();
        noWrites(again);
        expect(again.run.workplacesHeld).toBe(1);

        await decide("position", unknown, { value: `Тестолог ${tag}` });
        expect((await run()).run).toMatchObject({
          persons: { updated: 1 },
          writes: { workplaceAdded: 2, workplacePosition: 2 },
          workplacesHeld: 0,
        });
        expect(await stored()).toHaveLength(2);
        noWrites(await run());
      });
    });

    describe("#4608 association memberships", () => {
      const orgs = {
        a: randomUUID(),
        b: randomUUID(),
        c: randomUUID(),
      };
      let alpha = "";
      let beta = "";

      const decide = (
        title: string,
        target: string | null,
        status = "auto-applied",
      ) =>
        pool.query(
          `INSERT INTO value_crosswalk
             (domain, source_value, normalised_key, target_id, method, confidence, review_status)
           VALUES ('association', $1, $1, $2, 'exact', 1, $3)
           ON CONFLICT (domain, source_value)
           DO UPDATE SET target_id = $2, review_status = $3`,
          [title, target, status],
        );
      const add = async (row: Record<string, unknown>) => {
        const columns = Object.keys(row);
        await pool.query(
          `INSERT INTO memberships (${columns.join(", ")})
           VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(row),
        );
      };
      /** The rows the import follows: active, its own. */
      const stored = async () =>
        (
          await pool.query<Record<string, unknown>>(
            `SELECT source_text, organisation_id, role_in_organisation, version
               FROM memberships
              WHERE person_id = $1 AND source = 'migration' AND revoked_at IS NULL
              ORDER BY source_text`,
            [(await userOf("full")).id],
          )
        ).rows;
      const mark = (
        source_text: string,
        organisation_id: string | null,
        version = 1,
      ) => ({
        source_text,
        organisation_id,
        role_in_organisation: "association-member",
        version,
      });
      const marked = (...titles: string[]) =>
        load({
          bubbleUsers: [{ ...full(), associations: titles.join(", ") }],
        });
      /** A dry run and a run that tell the same; then a run that writes nothing and counts the same state. */
      const settle = async (
        writes: Record<string, number>,
        membershipLinksTaken = 0,
      ) => {
        const expected = {
          persons: { failed: 0 },
          writes: {
            membershipAdded: 0,
            membershipAddedLinked: 0,
            membershipLink: 0,
            membershipRelinked: 0,
            membershipUnlinked: 0,
            ...writes,
          },
          membershipLinksTaken,
          failures: {},
        };
        expect((await run({ dryRun: true })).run).toMatchObject(expected);
        expect((await run()).run).toMatchObject(expected);
        const before = await contents();
        const again = await run();
        noWrites(again);
        expect(again.run.membershipLinksTaken).toBe(membershipLinksTaken);
        expect(await contents()).toEqual(before);
      };

      beforeAll(async () => {
        // Drafts, as the loader adds them.
        for (const id of Object.values(orgs))
          await pool.query(
            `INSERT INTO organisations (id, slug, title) VALUES ($1, $2, $2)`,
            [id, `t4608-${id}`],
          );
      });

      beforeEach(async () => {
        alpha = `Общество Альфа ${tag}`;
        beta = `Общество Бета ${tag}`;
        await decide(alpha, orgs.a);
        await decide(beta, orgs.b);
      });

      afterEach(async () => {
        await pool.query(
          `DELETE FROM value_crosswalk WHERE source_value LIKE $1`,
          [`%${tag}%`],
        );
      });

      afterAll(async () => {
        await pool.query(
          `DELETE FROM organisations WHERE id = ANY($1::uuid[])`,
          [Object.values(orgs)],
        );
      });

      it("#4608 §2.4: the list is written once — linked to a draft, queued and unknown marks with their text alone; a later list adds nothing", async () => {
        const queued = `Общество Гамма ${tag}`;
        const unknown = `Общество Дельта ${tag}`;
        await decide(queued, orgs.c, "queued");
        await marked(alpha, "12", queued, unknown);
        await settle({ membershipAdded: 3, membershipAddedLinked: 1 });
        const rows = [
          mark(alpha, orgs.a),
          mark(queued, null),
          mark(unknown, null),
        ];
        expect(await stored()).toEqual(rows);

        await marked(beta, alpha);
        await settle({});
        expect(await stored()).toEqual(rows);

        // Late decisions reach the stored rows.
        await decide(queued, orgs.c, "confirmed");
        await decide(unknown, orgs.b);
        await settle({ membershipLink: 2 });
        expect(await stored()).toEqual([
          mark(alpha, orgs.a),
          mark(queued, orgs.c, 2),
          mark(unknown, orgs.b, 2),
        ]);
      });

      it("#4608 §2.4: a staff row does not count as an association mark; a revoked mark does", async () => {
        const id = await addUser("full", {
          email_verified: true,
          display_name: "Пробникова Анна",
        });
        const staff = {
          person_id: id,
          organisation_id: orgs.a,
          role_in_organisation: "admin",
          source: "organisation",
        };
        await add(staff);
        await marked(alpha);
        await settle({ membershipAdded: 1, membershipAddedLinked: 1 });

        await pool.query(
          `UPDATE memberships SET revoked_at = now()
            WHERE person_id = $1 AND role_in_organisation = 'association-member'`,
          [id],
        );
        await settle({});
        expect(await stored()).toEqual([]);
      });

      it("#4608 §2.20: the link follows the crosswalk — replaced, cleared, set again, cleared for a retired organisation; a forgotten text clears nothing; the doctor's, the organisation's, a revoked and a staff row stay", async () => {
        await marked(alpha);
        await run();
        const { id } = await userOf("full");
        const other = {
          person_id: id,
          organisation_id: orgs.c,
          role_in_organisation: "association-member",
        };
        await add({ ...other, source: "doctor", source_text: alpha });
        await add({
          ...other,
          organisation_id: orgs.b,
          source: "migration",
          source_text: alpha,
          revoked_at: new Date(),
        });
        await add({
          ...other,
          organisation_id: orgs.a,
          role_in_organisation: "finance",
          source: "organisation",
        });
        const others = async () =>
          (
            await pool.query(
              `SELECT to_jsonb(m) AS row FROM memberships m
                WHERE person_id = $1
                  AND (source <> 'migration' OR revoked_at IS NOT NULL)
                ORDER BY id`,
              [id],
            )
          ).rows;
        const untouched = await others();
        expect(untouched).toHaveLength(3);
        await decide(alpha, orgs.b, "confirmed");
        await settle({ membershipRelinked: 1 });
        expect(await stored()).toEqual([mark(alpha, orgs.b, 2)]);
        await decide(alpha, orgs.b, "rejected");
        await settle({ membershipUnlinked: 1 });
        expect(await stored()).toEqual([mark(alpha, null, 3)]);
        await decide(alpha, orgs.b);
        await settle({ membershipLink: 1 });
        const retire = (retired: boolean) =>
          pool.query(
            `UPDATE organisations
                SET status = $2::taxonomy_status,
                    deleted_at = CASE WHEN $3 THEN now() END
              WHERE id = $1`,
            [orgs.b, retired ? "retired" : "draft", retired],
          );
        try {
          await retire(true);
          await settle({ membershipUnlinked: 1 });
          expect(await stored()).toEqual([mark(alpha, null, 5)]);
        } finally {
          await retire(false);
        }
        await settle({ membershipLink: 1 });
        await pool.query(
          `DELETE FROM value_crosswalk WHERE source_value = $1`,
          [alpha],
        );
        await settle({});
        expect(await stored()).toEqual([mark(alpha, orgs.b, 6)]);
        expect(await others()).toEqual(untouched);
      });

      it("#4608 §2.4: a link another active row of the doctor holds is not set, the state is counted on every run; once the doctor's row is revoked the link comes", async () => {
        await decide(beta, null, "queued");
        await marked(alpha, beta);
        await settle({ membershipAdded: 2, membershipAddedLinked: 1 });
        const { id } = await userOf("full");
        await add({
          person_id: id,
          organisation_id: orgs.c,
          role_in_organisation: "association-member",
          source: "doctor",
        });
        // Both marks lead to the doctor's organisation.
        await decide(alpha, orgs.c);
        await decide(beta, orgs.c);
        await settle({ membershipUnlinked: 1 }, 2);
        expect(await stored()).toEqual([
          mark(alpha, null, 2),
          mark(beta, null),
        ]);

        await pool.query(
          `UPDATE memberships SET revoked_at = now()
            WHERE person_id = $1 AND source = 'doctor'`,
          [id],
        );
        await settle({ membershipLink: 1 }, 1);
        expect(await stored()).toEqual([
          mark(alpha, orgs.c, 3),
          mark(beta, null),
        ]);
      });

      it("#4608 §2.4: two marks of a new list matched to one organisation — both are written, the second with its text alone and counted; once its match is corrected it gets its own link", async () => {
        await decide(beta, orgs.a);
        await marked(beta, alpha);
        await settle({ membershipAdded: 2, membershipAddedLinked: 1 }, 1);
        expect(await stored()).toEqual([mark(alpha, null), mark(beta, orgs.a)]);

        await decide(alpha, orgs.b);
        await settle({ membershipLink: 1 });
        expect(await stored()).toEqual([
          mark(alpha, orgs.b, 2),
          mark(beta, orgs.a),
        ]);
      });

      it("#4608: two rows exchange organisations in one run, and a row takes the one another row leaves", async () => {
        await marked(alpha, beta);
        await settle({ membershipAdded: 2, membershipAddedLinked: 2 });
        await decide(alpha, orgs.b);
        await decide(beta, orgs.a);
        await settle({ membershipRelinked: 2 });
        expect(await stored()).toEqual([
          mark(alpha, orgs.b, 2),
          mark(beta, orgs.a, 2),
        ]);
        await decide(alpha, orgs.a);
        await decide(beta, orgs.a, "rejected");
        await settle({ membershipRelinked: 1, membershipUnlinked: 1 });
        expect(await stored()).toEqual([
          mark(alpha, orgs.a, 3),
          mark(beta, null, 3),
        ]);
      });

      it("#4608: a closed account gets no mark and no link change", async () => {
        const close = () =>
          pool.query(
            `UPDATE users SET deactivated_at = now() WHERE email = $1`,
            [mail("full")],
          );
        await load({ bubbleUsers: [full()] });
        await run();
        await close();
        await marked(alpha);
        await settle({});
        expect((await run()).run.persons.closed).toBe(1);
        expect(await stored()).toEqual([]);

        await pool.query(
          `UPDATE users SET deactivated_at = NULL WHERE email = $1`,
          [mail("full")],
        );
        await settle({ membershipAdded: 1, membershipAddedLinked: 1 });
        await close();
        await decide(alpha, orgs.b);
        await settle({});
        expect(await stored()).toEqual([mark(alpha, orgs.a)]);
      });
    });

    it("#4490: a given name that reads as a patronymic is kept on the create path; the dry run told the same counts", async () => {
      const odd = [
        ["odd1", "Анна", "Абрамович", "Ивановна"],
        ["odd2", "Иванов", "Петрович", "Иван"],
        ["odd3", "Мамедов", "Али Вагиф оглы", "Вагиф"],
      ] as const;
      await addUser("live", {
        email_verified: true,
        display_name: "Анна Абрамович",
      });
      await addUser("other", {
        email_verified: true,
        display_name: "Пробова Анна Львовна",
      });
      const named = (
        id: string,
        lastName: string,
        firstName: string,
        middleName: string,
      ) => bubble(id, { lastName, firstName, middleName });
      await load({
        bubbleUsers: [
          full(),
          ...odd.map((o) => named(...o)),
          named("live", "Абрамович", "Анна", "Ивановна"),
          named("other", "Пробова", "Анна", "Ильинична"),
        ],
      });
      const dry = await run({ dryRun: true });
      const report = await run();
      expect(asDry(report)).toEqual(dry);
      expect(report.run).toMatchObject({
        persons: { created: 4, updated: 2, failed: 0 },
        nameConflicts: 1,
      });
      const names = async (who: string) => {
        const u = await userOf(who);
        return [u["surname"], u["first_name"], u["patronymic"]];
      };
      for (const [who, ...parts] of odd)
        expect(await names(who)).toEqual(parts);
      expect(await names("live")).toEqual(["Абрамович", "Анна", "Ивановна"]);
      expect(await names("other")).toEqual([null, null, null]);
    });

    // ── accounts the IdP made and does not list (#4894) ─────────────────────

    /** The CLI over this file's import, with no waits between the re-reads. */
    const cli = async (argv: readonly string[]) => {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const args = argv.some((a) => /^--(check|restore)-account/.test(a))
        ? argv
        : [`--raw-prefix=${PREFIX}`, ...argv];
      const code = await runPeopleCli(args, {
        open: async () => ({
          people: {
            run: (o) => people.run({ ...o, checkWaits: [] }),
            checkAccounts: (o) =>
              people.checkAccounts({ ...o, checkWaits: [] }),
            restoreAccount: (id, o) =>
              people.restoreAccount(id, { ...o, checkWaits: [] }),
          },
          close: async () => undefined,
        }),
        stdout: (s) => void stdout.push(s),
        stderr: (s) => void stderr.push(s),
      });
      // A refusal prints no report line.
      const out = stdout.length === 0 ? null : JSON.parse(stdout.join(""));
      return { code, out, err: stderr.join("") };
    };
    /** The IdP makes every user and never lists the first `times` it makes for `who`. */
    const unlisted = (who: string, times = Infinity) => {
      const create = idp.createUser.bind(idp);
      let left = times;
      vi.spyOn(idp, "createUser").mockImplementation(async (input) => {
        const made = await create(input);
        if (input.email === mail(who) && left-- > 0)
          idp.hideFromSearch(made.sub);
        return made;
      });
    };

    it("4894: an account the IdP made and does not list, whose repair the IdP refuses, is reported and fails the exit", async () => {
      await load({ bubbleUsers: [full()] });
      unlisted("full");
      vi.spyOn(idp, "deleteUser").mockRejectedValue(
        new IdpInvalidArgumentError("not found", 404),
      );
      const { code, out, err } = await cli([]);
      expect(code).toBe(1);
      expect(err).toContain(
        "1 accounts the import made are missing at the IdP, 1 not repaired",
      );
      const report = out as PeopleReport;
      expect(report.run.persons).toMatchObject({ created: 1, failed: 0 });
      expect(report.run.accounts).toEqual({
        checked: 1,
        missing: 1,
        repaired: 0,
        removed: 0,
        notRepaired: 1,
        failures: { "delete:IdpInvalidArgumentError": 1 },
      });
    });

    it("4894: a writing run that lost its run lock skips the account check: nothing is deleted at the IdP and the exit stays non-zero", async () => {
      await load({ bubbleUsers: [full()] });
      // The run lock is the first connection the run takes.
      const connect = pool.connect.bind(pool);
      let lock: pg.PoolClient | undefined;
      vi.spyOn(pool, "connect").mockImplementationOnce((async () => {
        lock = await connect();
        return lock;
      }) as never);
      const create = idp.createUser.bind(idp);
      vi.spyOn(idp, "createUser").mockImplementation(async (input) => {
        const made = await create(input);
        idp.hideFromSearch(made.sub);
        lock?.emit("error", new Error("connection lost"));
        return made;
      });
      const del = vi.spyOn(idp, "deleteUser");
      const { code, out, err } = await cli([]);
      expect(code).toBe(1);
      expect(err).toContain("STOPPED (lock-lost)");
      expect((out as PeopleReport).run).toMatchObject({
        stopped: "lock-lost",
        accounts: null,
        failures: { "accounts:skipped": 1 },
      });
      expect(del).not.toHaveBeenCalled();
    });

    it("4894: --repair-limit on a writing run reaches the account check: a miss over the default limit is repaired", async () => {
      // Every account is made and unlisted once, more than the default limit.
      const n = ACCOUNT_REPAIR_LIMIT + 1;
      await load({
        bubbleUsers: [
          bubble("kept"),
          ...Array.from({ length: n }, (_, i) => bubble(`p${i}`)),
        ],
      });
      const create = idp.createUser.bind(idp);
      const hidden = new Set<string>();
      vi.spyOn(idp, "createUser").mockImplementation(async (input) => {
        const made = await create(input);
        if (input.email !== mail("kept") && !hidden.has(input.email)) {
          hidden.add(input.email);
          idp.hideFromSearch(made.sub);
        }
        return made;
      });
      const refused = await cli([]);
      expect(refused.code).toBe(1);
      expect((refused.out as PeopleReport).run.accounts).toEqual({
        checked: n + 1,
        missing: n,
        repaired: 0,
        removed: 0,
        notRepaired: n,
        failures: { "refused:over-limit": n },
      });
      expect(refused.err).toContain("REFUSED (refused:over-limit) — ");
      const repaired = await cli(["--check-accounts", `--repair-limit=${n}`]);
      expect(repaired.code).toBe(0);
      expect(repaired.out.accounts).toMatchObject({ missing: n, repaired: n });
    });

    it("4894: the run repairs it — a new IdP user, the account rebound to it, granted, registered once, found — and exits 0", async () => {
      await load({ bubbleUsers: [full(), bubble("other")] });
      unlisted("full", 1);
      const { code, out } = await cli([]);
      expect(code).toBe(0);
      expect((out as PeopleReport).run.accounts).toEqual({
        checked: 2,
        missing: 1,
        repaired: 1,
        removed: 0,
        notRepaired: 0,
        failures: {},
      });
      const sub = await subOf("full");
      const account = await userOf("full");
      expect(account).toMatchObject({ zitadel_sub: sub, deactivated_at: null });
      expect(await idp.listUsersBySub([sub])).toHaveLength(1);
      expect(idp.grantedRoles(sub)).toEqual(["doctor_guest"]);
      expect(await ledger(sub)).toHaveLength(1);
      // The repaired account is finished: the next run writes nothing to it.
      vi.restoreAllMocks();
      noWrites(await run({ checkWaits: [] }));
    });

    it("4894: --check-accounts repairs the account of an earlier run the sweep closed and opens it again; another closed account stays closed", async () => {
      await load({ bubbleUsers: [full(), bubble("other")] });
      expect((await run()).run.accounts).toMatchObject({ missing: 0 });
      const lost = await userOf("full");
      const closedOther = await userOf("other");
      idp.hideFromSearch(lost.zitadel_sub as string);
      await pool.query(
        `UPDATE users SET deactivated_at = now() WHERE id = ANY($1::uuid[])`,
        [[lost.id, closedOther.id]],
      );
      const write = vi.spyOn(
        people as unknown as { write: () => void },
        "write",
      );
      const { code, out } = await cli(["--check-accounts"]);
      expect(write).not.toHaveBeenCalled();
      // The database is shared: accounts other suites left, unknown to this
      // file's IdP, are missing too, and count as removed there.
      const { checked, missing, repaired, removed, notRepaired } = out.accounts;
      expect(checked).toBeGreaterThanOrEqual(2);
      expect([repaired, missing - removed - notRepaired]).toEqual([1, 1]);
      expect(code).toBe(notRepaired > 0 ? 1 : 0);
      const account = await userOf("full");
      expect(account.id).toBe(lost.id);
      expect(account.zitadel_sub).not.toBe(lost.zitadel_sub);
      expect(account.zitadel_sub).toBe(await subOf("full"));
      expect(account.deactivated_at).toBeNull();
      expect((await userOf("other")).deactivated_at).not.toBeNull();
      expect(await idp.getUser(lost.zitadel_sub as string)).toBeNull();
    });

    // ── accounts deleted at the IdP on purpose (#4904) ──────────────────────

    /** An imported account whose IdP user is lost, beside a listed one. */
    const lostAccount = async () => {
      await load({ bubbleUsers: [full(), bubble("other")] });
      await run({ checkWaits: [] });
      const lost = await userOf("full");
      await pool.query(
        `UPDATE users SET deactivated_at = now() WHERE id = $1`,
        [lost.id],
      );
      return { id: lost.id, sub: lost.zitadel_sub as string };
    };

    it("4904: --check-accounts does not create an account deleted at the IdP again; its users row stays as it is, closed", async () => {
      const { sub } = await lostAccount();
      await idp.deleteUser(sub);
      const before = await userOf("full");
      const create = vi.spyOn(idp, "createUser");
      const { code, out, err } = await cli(["--check-accounts"]);
      expect(out.accounts).toMatchObject({ repaired: 0, notRepaired: 0 });
      expect(out.accounts.removed).toBeGreaterThanOrEqual(1);
      expect(code).toBe(0);
      expect(err).toContain("removed at the IdP");
      expect(create).not.toHaveBeenCalled();
      expect(before.deactivated_at).not.toBeNull();
      expect(await userOf("full")).toEqual(before);
    });

    it("4904: a create that fails after the repair's delete names the users.id and exits 1; the printed command restores that one account", async () => {
      const { id, sub } = await lostAccount();
      idp.hideFromSearch(sub);
      vi.spyOn(idp, "createUser").mockRejectedValueOnce(
        new IdpUnavailableError("down"),
      );
      const failed = await cli(["--check-accounts"]);
      expect(failed.code).toBe(1);
      expect(failed.out.accounts.failures).toEqual({
        "create:IdpUnavailableError": 1,
      });
      expect(failed.err).toContain(`account ${id}: deleting`);
      expect(failed.err).toContain(`--restore-account ${id}\n`);
      expect(failed.err).not.toContain(tag);
      expect((await userOf("full")).deactivated_at).not.toBeNull();

      const command = /--restore-account \S+/.exec(failed.err)![0].split(" ");
      const restored = await cli(command);
      expect(restored).toEqual({
        code: 0,
        out: { restored: true, failure: null },
        err: "",
      });
      const made = await subOf("full");
      expect(made).not.toBe(sub);
      expect(await userOf("full")).toMatchObject({
        id,
        zitadel_sub: made,
        deactivated_at: null,
      });
      expect(idp.grantedRoles(made)).toEqual(["doctor_guest"]);
      expect(await ledger(made)).toHaveLength(1);

      const again = await cli(command);
      expect(again).toMatchObject({ code: 1, out: null });
      expect(again.err).toContain("the IdP lists this account");
    });

    it("4904: --restore-account refuses an id that is no imported account, or one whose record is not active; nothing is made", async () => {
      const { id, sub } = await lostAccount();
      await idp.deleteUser(sub);
      const create = vi.spyOn(idp, "createUser");
      const own = await addUser("own");
      await pool.query(
        `UPDATE users SET record_status = 'retired', deleted_at = now()
          WHERE id = $1`,
        [id],
      );
      for (const refused of [randomUUID(), own, id]) {
        const { code, out, err } = await cli(["--restore-account", refused]);
        expect([code, out]).toEqual([1, null]);
        expect(err).toContain("no active account the import owns");
      }
      expect(create).not.toHaveBeenCalled();
    });

    // ── interruption ──────────────────────────────────────────────────────────

    /** The account of `full` after an interrupted run and the next one. */
    const completed = async (report: PeopleReport) => {
      expect(report.run).toMatchObject({
        persons: { created: 0, updated: 1, failed: 0, remaining: 0 },
        finished: 1,
        failures: {},
      });
      const sub = await subOf("full");
      expect(await userOf("full")).toMatchObject({
        zitadel_sub: sub,
        surname: "Пробникова",
        display_name: "Пробникова Анна",
        settlement_id: ids.settlement,
      });
      expect(idp.grantedRoles(sub)).toEqual(["doctor_guest"]);
      expect(await ledger(sub)).toHaveLength(1);
      const grant = vi.spyOn(idp, "grantProjectRole");
      grant.mockClear();
      const before = await contents();
      noWrites(await run());
      expect(await contents()).toEqual(before);
      expect(grant).not.toHaveBeenCalled();
    };

    it("#4490: killed after the IdP create — the next run attaches the IdP user, grants once and writes one Registered row", async () => {
      await load({ bubbleUsers: [full()] });
      const create = idp.createUser.bind(idp);
      vi.spyOn(idp, "createUser").mockImplementationOnce(async (input) => {
        await create(input);
        throw new Error("killed");
      });
      expect((await run()).run).toMatchObject({
        persons: { created: 0, failed: 1 },
        failures: { Error: 1 },
      });
      expect(await userOf("full")).toBeUndefined();
      const report = await run();
      expect(report.run.foundAtIdp).toBe(1);
      await completed(report);
    });

    it("#4490: killed after the IdP create and the account sync wrote the users row — the next run completes that account", async () => {
      await load({ bubbleUsers: [full()] });
      await idp.createUser({ email: mail("full"), credential: "none" });
      await addUser("full", { zitadel_sub: await subOf("full") });
      const dry = await run({ dryRun: true });
      expect(dry.run).toMatchObject({ persons: { updated: 1 }, finished: 1 });
      await completed(await run());
    });

    it("#4490: thrown inside the account transaction — no row stays, and the next run completes the account", async () => {
      await load({ bubbleUsers: [full()] });
      const create = accounts.createPasswordlessAccount.bind(accounts);
      vi.spyOn(accounts, "createPasswordlessAccount").mockImplementationOnce(
        (input, write) =>
          create(input, async (...args) => {
            await write(...args);
            throw new Error("killed");
          }),
      );
      expect((await run()).run.persons).toMatchObject({ failed: 1 });
      expect(await userOf("full")).toBeUndefined();
      await completed(await run());
    });

    it("#4490: killed before the grant, then between the grant and the ledger row — the next run completes the account", async () => {
      await load({ bubbleUsers: [full()] });
      vi.spyOn(idp, "grantProjectRole").mockRejectedValueOnce(
        new Error("killed"),
      );
      expect((await run()).run.persons).toMatchObject({ failed: 1 });
      expect(await userOf("full")).toBeDefined();
      expect(idp.grantedRoles(await subOf("full"))).toEqual([]);
      vi.spyOn(accounts, "completePasswordlessAccount").mockImplementationOnce(
        async (sub) => {
          await idp.grantProjectRole(sub, "doctor_guest");
          throw new Error("killed");
        },
      );
      expect((await run()).run.persons).toMatchObject({ failed: 1 });
      await completed(await run());
    });

    it.each([{ deactivated: "before the run" }, { deactivated: "during it" }])(
      "#4490: an unfinished account deactivated $deactivated gets nothing, is counted and fails the exit; a run after the reactivation completes it",
      async ({ deactivated }) => {
        await load({ bubbleUsers: [full()] });
        vi.spyOn(idp, "grantProjectRole").mockRejectedValueOnce(
          new Error("killed"),
        );
        expect((await run()).run.persons).toMatchObject({ failed: 1 });
        const { id } = await userOf("full");
        const deactivate = () =>
          pool.query(`UPDATE users SET deactivated_at = now() WHERE id = $1`, [
            id,
          ]);
        if (deactivated === "before the run") await deactivate();
        // The record changed since: an active account would get the new date.
        await load({
          bubbleUsers: [{ ...full(), "Modified Date": "Apr 1, 2024 3:47 pm" }],
        });
        const before = (await contents())["migration_crosswalk"];
        const grant = vi.spyOn(idp, "grantProjectRole");
        grant.mockClear();
        const stdout: string[] = [];
        const stderr: string[] = [];
        const code = await runPeopleCli([`--raw-prefix=${PREFIX}`], {
          open: async () => ({
            people: {
              run: async (o) => {
                if (deactivated === "during it") {
                  // After the plan and the bulk read, before the first write.
                  const inner = people as unknown as {
                    write: (...a: unknown[]) => Promise<unknown>;
                  };
                  const write = inner.write.bind(people);
                  vi.spyOn(inner, "write").mockImplementationOnce(
                    async (...a) => {
                      await deactivate();
                      return write(...a);
                    },
                  );
                }
                return people.run(o);
              },
              checkAccounts: () => people.checkAccounts({ checkWaits: [] }),
            },
            close: async () => undefined,
          }),
          stdout: (s) => void stdout.push(s),
          stderr: (s) => void stderr.push(s),
        });
        expect(code).toBe(1);
        expect(stderr.join("")).toContain("1 unfinished accounts");
        const report = JSON.parse(stdout.join("")) as PeopleReport;
        expect(report.run).toMatchObject({
          persons: { created: 0, updated: 0, unchanged: 0, closed: 1 },
          finished: 0,
          closedUnfinished: 1,
          failures: {},
          stopped: null,
        });
        expect(Object.values(report.run.writes).every((n) => n === 0)).toBe(
          true,
        );
        expect((await contents())["migration_crosswalk"]).toEqual(before);
        expect(grant).not.toHaveBeenCalled();

        await pool.query(
          `UPDATE users SET deactivated_at = NULL WHERE id = $1`,
          [id],
        );
        await completed(await run());
      },
    );

    it.each([{ path: "create" }, { path: "fill" }])(
      "#4490: a registration that commits while the import waits for the account keeps it ($path path)",
      async ({ path }) => {
        await load({ bubbleUsers: [full()] });
        const create = idp.createUser.bind(idp);
        const bare = async () => {
          await create({ email: mail("full"), credential: "none" });
          return addUser("full", { zitadel_sub: await subOf("full") });
        };
        const registration = await pool.connect();
        try {
          // The registration's own order: the `users` row, then the consent row.
          const open = async (id: string) => {
            await registration.query("BEGIN");
            await registration.query(
              `UPDATE users SET updated_at = now() WHERE id = $1`,
              [id],
            );
          };
          let id = "";
          if (path === "fill") {
            id = await bare();
            await open(id);
          } else
            vi.spyOn(idp, "createUser").mockImplementationOnce(
              async (input) => {
                id = await bare();
                await open(id);
                return create(input);
              },
            );
          const running = run();
          await vi.waitFor(
            async () => {
              const { rows } = await pool.query(
                `SELECT 1 FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock'`,
              );
              expect(rows).toHaveLength(1);
            },
            { timeout: 20_000, interval: 50 },
          );
          await registration.query(
            `INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, 'tos', '1')`,
            [id],
          );
          await registration.query("COMMIT");
          expect((await running).run).toMatchObject({
            persons: { created: 0, updated: 0, failed: 1 },
            failures: { AccountClaimed: 1 },
          });
        } finally {
          await registration.query("ROLLBACK");
          registration.release();
        }
        expect(await userOf("full")).toMatchObject({ surname: null });
        expect(idp.grantedRoles(await subOf("full"))).toEqual([]);
        expect(await ledger(await subOf("full"))).toEqual([]);
      },
    );

    // ── live accounts ─────────────────────────────────────────────────────────

    it("#4490: a live account keeps its values, role, verification, consents and grants; only its empty fields are filled", async () => {
      const id = await addUser("full", {
        email_verified: true,
        phone: phone(9),
        phone_verified: true,
        role: "doctor",
        display_name: "Анна Пробникова",
        birth_date: "1970-01-05",
        gender: "male",
      });
      await pool.query(
        `INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, 'tos', '1')`,
        [id],
      );
      await pool.query(
        `INSERT INTO doctor_specialties (doctor_id, specialty_id, role, status, deleted_at)
         VALUES ($1, $2, 'primary', 'retired', now())`,
        [id, ids.specialties[1]],
      );
      const before = await userOf("full");
      const consents = (await contents())["consent_records"];
      await load({ bubbleUsers: [full()] });
      const grant = vi.spyOn(idp, "grantProjectRole");
      const createUser = vi.spyOn(idp, "createUser");
      const report = await run();
      expect(report.run).toMatchObject({
        persons: { created: 0, updated: 1 },
        finished: 0,
        nameConflicts: 0,
        writes: { birthDate: 0, gender: 0, surname: 1, specialtyPrimary: 0 },
      });
      expect(await userOf("full")).toEqual({
        ...before,
        surname: "Пробникова",
        first_name: "Анна",
        patronymic: "Тестовна",
        settlement_id: ids.settlement,
        settlement_source_text: CITY,
        social_links: { telegram: "https://t.me/probnikova" },
        updated_at: expect.any(Date) as Date,
      });
      expect((await contents())["consent_records"]).toEqual(consents);
      expect(
        (
          await pool.query(
            `SELECT specialty_id, role, status FROM doctor_specialties
              WHERE doctor_id = $1 ORDER BY status`,
            [id],
          )
        ).rows,
      ).toEqual([
        {
          specialty_id: ids.specialties[0],
          role: "additional",
          status: "active",
        },
        {
          specialty_id: ids.specialties[1],
          role: "primary",
          status: "retired",
        },
      ]);
      expect(await ledger(before["zitadel_sub"] as string)).toEqual([]);
      // Without a Registered row of its own it is still not taken for unfinished.
      noWrites(await run());
      expect(grant).not.toHaveBeenCalled();
      expect(createUser).not.toHaveBeenCalled();
    });

    it("#4490: a name conflict writes no name part and is counted", async () => {
      await addUser("full", { email_verified: true, surname: "Тестова" });
      await load({ bubbleUsers: [full()] });
      expect((await run()).run).toMatchObject({
        nameConflicts: 1,
        writes: { surname: 0, firstName: 0, patronymic: 0 },
      });
      expect(await userOf("full")).toMatchObject({
        surname: "Тестова",
        first_name: null,
        patronymic: null,
      });
    });

    it("#4490: an unverified account somebody registered is not touched: its person is email-held", async () => {
      const id = await addUser("full");
      await pool.query(
        `INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, 'tos', '1')`,
        [id],
      );
      await load({ bubbleUsers: [full()] });
      const before = await contents();
      const report = await run();
      expect(report.persons.skipped["email-held"]).toBe(1);
      noWrites(report);
      expect(await contents()).toEqual(before);
    });

    it.each([{ verified: false }, { verified: true }])(
      "#4490: an account registered between the plan and the write (verified: $verified) is not written to; the next run judges it",
      async ({ verified }) => {
        await load({ bubbleUsers: [full()] });
        const create = idp.createUser.bind(idp);
        let before: unknown;
        vi.spyOn(idp, "createUser").mockImplementationOnce(async (input) => {
          await create({ email: mail("full"), credential: "none" });
          const id = await addUser("full", {
            zitadel_sub: await subOf("full"),
            email_verified: verified,
            gender: "male",
          });
          await pool.query(
            `INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, 'tos', '1')`,
            [id],
          );
          before = await contents();
          return create(input);
        });
        const grant = vi.spyOn(idp, "grantProjectRole");
        expect((await run()).run).toMatchObject({
          persons: { created: 0, updated: 0, unchanged: 0, failed: 1 },
          finished: 0,
          failures: { AccountClaimed: 1 },
          stopped: null,
        });
        expect(await contents()).toEqual(before);
        expect(grant).not.toHaveBeenCalled();

        const next = await run();
        if (verified) {
          expect(next.run).toMatchObject({
            persons: { created: 0, updated: 1, failed: 0 },
            finished: 0,
            failures: {},
          });
          expect(await userOf("full")).toMatchObject({
            gender: "male",
            surname: "Пробникова",
            settlement_id: ids.settlement,
          });
        } else {
          expect(next.persons.skipped["email-held"]).toBe(1);
          noWrites(next);
          expect(await contents()).toEqual(before);
        }
        expect(grant).not.toHaveBeenCalled();
        expect(await ledger(await subOf("full"))).toEqual([]);
      },
    );

    it("#4490: two live accounts sharing a phone are not merged: one queued pair, once", async () => {
      const live = [
        await addUser("live-a", {
          phone: phone(2),
          phone_verified: true,
          display_name: "Пробова Вера",
        }),
        await addUser("live-b", {
          phone: phone(2).replace("+7", "8"),
          phone_verified: true,
          display_name: "Пробова Вера",
        }),
      ];
      await load({});
      const pairs = async () =>
        (
          await pool.query(
            `SELECT left_id, right_id, status FROM merge_candidates
              WHERE left_id = ANY($1::uuid[]) OR right_id = ANY($1::uuid[])`,
            [live],
          )
        ).rows;
      await run();
      const [left_id, right_id] = [...live].sort();
      expect(await pairs()).toEqual([{ left_id, right_id, status: "queued" }]);
      noWrites(await run());
      expect(await pairs()).toHaveLength(1);
      const active = await pool.query(
        `SELECT 1 FROM users WHERE id = ANY($1::uuid[]) AND record_status = 'active'`,
        [live],
      );
      expect(active.rowCount).toBe(2);
    });

    // ── the run ───────────────────────────────────────────────────────────────

    it("#4490: one address of two persons makes one account; one failing person does not stop the rest, and nothing printed holds a value of a person", async () => {
      await load({
        bubbleUsers: [
          { ...full(), email: mail("full") },
          bubble("bad", { lastName: "Пробникова", firstName: "Вера" }),
          bubble("good"),
        ],
        allUsers: [
          { id: `${tag}-a`, email: mail("full"), birthday: "1980-01-05" },
        ],
      });
      const create = idp.createUser.bind(idp);
      vi.spyOn(idp, "createUser").mockImplementation((input) =>
        input.email === mail("bad")
          ? Promise.reject(new IdpInvalidArgumentError(mail("bad")))
          : create(input),
      );
      const printed: string[] = [];
      const stdout: string[] = [];
      const streams = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, "write").mockImplementation((s) => {
          printed.push(String(s));
          return true;
        }),
      );
      const code = await runPeopleCli([`--raw-prefix=${PREFIX}`], {
        open: async () => ({ people, close: async () => undefined }),
        stdout: (s) => void stdout.push(s),
        stderr: (s) => void printed.push(s),
      });
      for (const s of streams) s.mockRestore();
      expect(code).toBe(1);
      const report = JSON.parse(stdout.join("")) as PeopleReport;
      expect(report.run).toMatchObject({
        persons: { created: 2, failed: 1, remaining: 0 },
        failures: { BadRequestException: 1 },
        stopped: null,
      });
      expect(report.persons.skipped["email-held"]).toBe(1);
      expect(await userOf("good")).toBeDefined();
      expect(await userOf("full")).toBeDefined();
      expect([...printed, ...stdout].join("")).not.toMatch(
        new RegExp(`${tag}|x\\.example|Пробников|Анна|\\+7916`),
      );
    });

    it("#4490: --limit writes the first n persons that need a write and counts the rest; the run that leaves none queues the pairs", async () => {
      await load({
        bubbleUsers: ["a", "b", "c"].map((id) =>
          bubble(id, {
            phone: phone(3),
            lastName: "Пробникова",
            firstName: "Анна",
          }),
        ),
      });
      expect((await run({ limit: 2 })).run).toMatchObject({
        persons: { created: 2, remaining: 1 },
        pairs: { queued: 0, postponed: true },
      });
      expect(await userOf("c")).toBeUndefined();
      expect((await run({ limit: 2 })).run).toMatchObject({
        persons: { created: 1, unchanged: 2, remaining: 0 },
        pairs: { queued: 3, postponed: false },
      });
      noWrites(await run());
    });

    it("#4490: an unreachable IdP stops the run after a few failures in a row; the rest remain and the next run makes them", async () => {
      const n = UNAVAILABLE_FAILURES_TO_STOP + 3;
      await load({
        bubbleUsers: Array.from({ length: n }, (_, i) => bubble(`p${i}`)),
      });
      const down = vi
        .spyOn(idp, "createUser")
        .mockRejectedValue(new IdpUnavailableError());
      expect((await run({ concurrency: 1 })).run).toMatchObject({
        persons: {
          created: 0,
          failed: UNAVAILABLE_FAILURES_TO_STOP,
          remaining: 3,
        },
        stopped: "unavailable",
      });
      down.mockRestore();
      expect((await run()).run.persons).toMatchObject({
        created: n,
        failed: 0,
      });
    });

    it("#4490: a role grant refused to everyone stops the run after a bounded number of accounts; the next run completes them", async () => {
      const n = REPEATED_FAILURES_TO_STOP + 3;
      await load({
        bubbleUsers: Array.from({ length: n }, (_, i) => bubble(`p${i}`)),
      });
      const refused = vi
        .spyOn(idp, "grantProjectRole")
        .mockRejectedValue(
          new Error("zitadel grant project role failed: HTTP 403"),
        );
      expect((await run({ concurrency: 1 })).run).toMatchObject({
        persons: {
          created: 0,
          failed: REPEATED_FAILURES_TO_STOP,
          remaining: 3,
        },
        stopped: "repeated:Error",
      });
      refused.mockRestore();
      expect((await run()).run).toMatchObject({
        persons: { created: 3, updated: REPEATED_FAILURES_TO_STOP, failed: 0 },
        finished: REPEATED_FAILURES_TO_STOP,
      });
    });

    it("#4490: persons the IdP refuses for their own data never stop a run: those behind them are written, in every run", async () => {
      const n = REPEATED_FAILURES_TO_STOP + 5;
      const bad = Array.from({ length: n }, (_, i) => `a${i}`);
      const good = ["y", "z"];
      await load({ bubbleUsers: [...bad, ...good].map((id) => bubble(id)) });
      const create = idp.createUser.bind(idp);
      const refused = new Set(bad.map(mail));
      vi.spyOn(idp, "createUser").mockImplementation((input) =>
        refused.has(input.email!)
          ? Promise.reject(new IdpInvalidArgumentError())
          : create(input),
      );
      expect((await run({ concurrency: 1, limit: n })).run).toMatchObject({
        persons: { created: 0, failed: n, remaining: good.length },
        stopped: null,
      });
      const printed: string[] = [];
      const code = await runPeopleCli(
        [`--raw-prefix=${PREFIX}`, "--concurrency=1"],
        {
          open: async () => ({ people, close: async () => undefined }),
          stdout: (s) => void printed.push(s),
          stderr: () => undefined,
        },
      );
      expect(code).toBe(1);
      expect((JSON.parse(printed.join("")) as PeopleReport).run).toMatchObject({
        persons: { created: good.length, failed: n, remaining: 0 },
        failures: { BadRequestException: n },
        stopped: null,
      });
      for (const id of good) expect(await userOf(id)).toBeDefined();
      expect(await userOf("a0")).toBeUndefined();
    });

    it("#4490: a refusal of the import itself — a rejected service token — stops the run like any repeated failure", async () => {
      const n = REPEATED_FAILURES_TO_STOP + 3;
      await load({
        bubbleUsers: Array.from({ length: n }, (_, i) => bubble(`p${i}`)),
      });
      vi.spyOn(idp, "createUser").mockRejectedValue(
        new IdpInvalidArgumentError("HTTP 401", 401),
      );
      expect((await run({ concurrency: 1 })).run).toMatchObject({
        persons: { failed: REPEATED_FAILURES_TO_STOP, remaining: 3 },
        stopped: "repeated:BadRequestException",
      });
    });

    it("#4490: a run beside a running one is refused, and so is a run with a blocked person; nothing is written", async () => {
      await load({
        webUsers: [
          { id: `${tag}-w`, email: mail("blocked"), isBlocked: "true" },
        ],
      });
      const before = await contents();
      await expect(run()).rejects.toThrow(/1 persons with a blocked record/);
      const holder = await pool.connect();
      try {
        await holder.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [
          PEOPLE_LOCK,
        ]);
        await expect(run()).rejects.toThrow(/another people import/);
      } finally {
        await holder.query(`SELECT pg_advisory_unlock_all()`);
        holder.release();
      }
      expect(await contents()).toEqual(before);
    });

    it("#4490: a created account signs in with the 003 e-mail code", async () => {
      await load({ bubbleUsers: [full()] });
      await run();
      await idp.requestEmailLoginCode(mail("full"), "login");
      const res = await hostLogin(app, new Jar(), mail("full"), {
        code: FAKE_VALID_CODE,
        channel: "email",
      });
      expect(res.statusCode, res.body).toBe(200);
      expect((await userOf("full"))["email_verified"]).toBe(true);
      // Signing in makes it a live account; the next run still changes nothing.
      noWrites(await run());
    });
  },
);
