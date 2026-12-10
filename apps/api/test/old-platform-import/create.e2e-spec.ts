import { randomUUID } from "node:crypto";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplicationContext } from "@nestjs/common";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import {
  IDP_CLIENT,
  type CreateUserInput,
} from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { readOldPlatformExports } from "../../src/old-platform-import/export-reader.js";
import { OldPlatformImport } from "../../src/old-platform-import/old-platform-import.service.js";
import { crosswalkOf } from "./crosswalk.js";

/**
 * 043 EARS-5 — a person whose key belongs to no DS Platform account is created
 * through `AuthService.createPasswordlessAccount` (the 044 path), against the
 * real `apps/api` → Postgres stack with the fake identity provider.
 *
 * Every test imports its own copy of the synthetic `./fixtures/minimal` export
 * with the e-mail domain and the old-platform ids made unique, so a re-run on
 * the same database (and the run-contract spec, which imports the fixture
 * as-is) never meets an account or a provenance row of an earlier run.
 * Fixture people: synthetic.one (Bubble user 1 + WebUser w-0001/w-0003),
 * synthetic.two (Bubble user 2 + WebUser w-0004), synthetic.three (WebUser
 * w-0002 only).
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "minimal",
);

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "043 EARS-5 — old-platform import creates the password-less account (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    const idp = new FakeIdpClient(new FakeMailer());
    const dirs: string[] = [];

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(idp)
        .overrideProvider(MAILER)
        .useValue(new FakeMailer())
        .compile();
      app = await moduleRef.init();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      for (const d of dirs) await rm(d, { recursive: true, force: true });
      await app?.close();
    });

    /** A copy of the fixture whose e-mails and old-platform ids are unique. */
    async function uniqueExport() {
      const tag = randomUUID().slice(0, 8);
      const dir = await mkdtemp(join(tmpdir(), "old-platform-import-create-"));
      dirs.push(dir);
      await cp(FIXTURE, dir, { recursive: true });
      for (const sub of ["bubble", "directual"]) {
        for (const name of await readdir(join(dir, sub))) {
          const file = join(dir, sub, name);
          const text = await readFile(file, "utf8");
          await writeFile(
            file,
            text
              .replace(/example\.test/gi, `c${tag}.example.test`)
              .replace(/\bw-000/g, `w-${tag}-000`)
              .replace(/1700000000000x/g, `${tag}x`),
          );
        }
      }
      return {
        exports: await readOldPlatformExports(dir),
        email: (local: string) => `${local}@c${tag}.example.test`,
        webUser: (n: string) => `w-${tag}-000${n}`,
        bubbleUser: (n: string) => `${tag}x${n.padStart(18, "0")}`,
      };
    }

    const usersOf = async (emails: string[]) =>
      (
        await pool.query<{
          id: string;
          email: string;
          email_verified: boolean;
          role: string;
          phone: string | null;
          display_name: string | null;
          created_at: Date;
        }>(
          `SELECT id, email, email_verified, role, phone, display_name, created_at
             FROM users WHERE email = ANY($1) ORDER BY email`,
          [emails],
        )
      ).rows;

    it("043 EARS-5: a dry run counts the people whose key no account holds as created, and creates no account, provenance row or IdP user", async () => {
      const x = await uniqueExport();
      const createUser = vi.spyOn(idp, "createUser");

      const report = await app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });

      expect(report.created).toBe(3);
      expect(createUser).not.toHaveBeenCalled();
      const emails = ["synthetic.one", "synthetic.two", "synthetic.three"].map(
        x.email,
      );
      expect(await usersOf(emails)).toEqual([]);
      const prov = await pool.query(
        `SELECT 1 FROM migration_crosswalk
          WHERE source_system = 'directual' AND source_entity = 'webuser'
            AND source_id = ANY($1)`,
        [["1", "2", "3", "4"].map(x.webUser)],
      );
      expect(prov.rowCount).toBe(0);
    });

    it("043 EARS-5: a person whose key belongs to no account gets an IdP user with no credential and no phone, an unverified doctor_guest users row created at the import time, the old_platform_people row and no consent row", async () => {
      const x = await uniqueExport();
      const createUser = vi.spyOn(idp, "createUser");
      const emails = ["synthetic.one", "synthetic.three", "synthetic.two"].map(
        x.email,
      );

      const dbNow = async () =>
        (await pool.query<{ t: Date }>(`SELECT clock_timestamp() AS t`))
          .rows[0]!.t;
      const dbBefore = await dbNow();
      const before = new Date();
      const report = await app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      const after = new Date();
      const dbAfter = await dbNow();

      expect(report.created).toBe(3);

      // The identity provider: one credential-less user per person, no phone,
      // no password and no carried name (the no-name placeholder profile).
      const calls = createUser.mock.calls.map(([input]) => input);
      expect(calls.map((c) => c.email).sort()).toEqual(emails);
      for (const c of calls as CreateUserInput[]) {
        expect(c).toMatchObject({ credential: "none" });
        expect(c).not.toHaveProperty("password");
        expect(c.phone).toBeUndefined();
        expect(c).not.toHaveProperty("profile");
        const sub = await idp.findUserByEmail(c.email!);
        expect(sub).not.toBeNull();
        expect(await idp.userHasPassword(sub!)).toBe(false);
      }

      const rows = await usersOf(emails);
      expect(rows.map((r) => r.email)).toEqual(emails);
      for (const r of rows) {
        expect(r).toMatchObject({
          email_verified: false,
          role: "doctor_guest",
          phone: null,
          display_name: null,
        });
        // `created_at` is the database clock of the account transaction, so
        // it is bracketed by the database clock read around the run.
        expect(r.created_at.getTime()).toBeGreaterThanOrEqual(
          dbBefore.getTime(),
        );
        expect(r.created_at.getTime()).toBeLessThanOrEqual(dbAfter.getTime());
      }

      // Every created account has its old_platform_people row; the old ids,
      // the source dates and the run times are traced in migration_crosswalk
      // (ADR-0016 §2.20), one row per old-platform record — a merged person
      // keeps every old id. The deprecated old-id columns stay unwritten.
      const prov = await pool.query<{
        email: string;
        webuser_id: string | null;
        bubble_user_id: string | null;
      }>(
        `SELECT u.email, p.webuser_id, p.bubble_user_id
           FROM old_platform_people p JOIN users u ON u.id = p.user_id
          WHERE u.email = ANY($1) ORDER BY u.email`,
        [emails],
      );
      expect(prov.rows).toEqual(
        emails.map((email) => ({
          email,
          webuser_id: null,
          bubble_user_id: null,
        })),
      );
      const [oneId, threeId, twoId] = rows.map((r) => r.id);
      const traced = async (id: string) =>
        (await crosswalkOf(pool, id)).map((r) => [r.source, r.sourceId]);
      expect(await traced(oneId!)).toEqual([
        ["bubble/users", x.bubbleUser("1")],
        ["directual/webuser", x.webUser("1")],
        ["directual/webuser", x.webUser("3")],
      ]);
      expect(await traced(twoId!)).toEqual([
        ["bubble/users", x.bubbleUser("2")],
        ["directual/webuser", x.webUser("4")],
      ]);
      expect(await traced(threeId!)).toEqual([
        ["directual/webuser", x.webUser("2")],
      ]);
      // Each record carries its own last change in the source.
      const [, w1, w3] = await crosswalkOf(pool, oneId!);
      expect(w1!.sourceModifiedAt?.toISOString()).toBe(
        "2023-09-01T10:00:00.000Z",
      );
      expect(w3!.sourceModifiedAt?.toISOString()).toBe(
        "2024-10-02T10:00:00.000Z",
      );
      for (const id of [oneId!, twoId!, threeId!])
        for (const r of await crosswalkOf(pool, id)) {
          expect(r.sourceModifiedAt).not.toBeNull();
          expect(r.firstRunAt.getTime()).toBe(r.lastRunAt.getTime());
          expect(r.firstRunAt.getTime()).toBeGreaterThanOrEqual(
            before.getTime(),
          );
          expect(r.firstRunAt.getTime()).toBeLessThanOrEqual(after.getTime());
        }

      const consent = await pool.query(
        `SELECT 1 FROM consent_records WHERE user_id = ANY($1)`,
        [rows.map((r) => r.id)],
      );
      expect(consent.rowCount).toBe(0);

      // A second run finds every account: nothing more is created (what it
      // does to an existing account is EARS-6, existing-account.e2e-spec.ts).
      const again = await app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(again.created).toBe(0);
      expect(again.unchanged).toBe(3);
      expect((await usersOf(emails)).map((r) => r.id)).toEqual(
        rows.map((r) => r.id),
      );
    });

    it("043 EARS-7: a created person's old_platform_people row records one consent source — no-evidence for a Bubble Creation Date on 2023-08-13/14 Moscow, form-checkbox otherwise and for a WebUser-only person — and the earliest creation date over its rows; no consent row; the report counts the sources", async () => {
      const x = await uniqueExport();
      const emails = ["synthetic.one", "synthetic.three", "synthetic.two"].map(
        x.email,
      );

      const dry = await app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });
      expect(dry.consentSource).toEqual({
        "form-checkbox": 2,
        "no-evidence": 1,
      });

      const report = await app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report.created).toBe(3);
      expect(report.consentSource).toEqual({
        "form-checkbox": 2,
        "no-evidence": 1,
      });

      const prov = await pool.query<{
        email: string;
        user_id: string;
        consent_source: string;
        old_registered_at: Date | null;
      }>(
        `SELECT u.email, p.user_id, p.consent_source, p.old_registered_at
           FROM old_platform_people p JOIN users u ON u.id = p.user_id
          WHERE u.email = ANY($1) ORDER BY u.email`,
        [emails],
      );
      expect(
        prov.rows.map((r) => ({
          email: r.email,
          source: r.consent_source,
          registered: r.old_registered_at?.toISOString(),
        })),
      ).toEqual([
        // Bubble "Aug 13, 2023 10:00 am" (UTC) — 13:00 Moscow; the WebUser
        // rows of 2023-08-28 and 2024-02-07 are later and prove no checkbox.
        {
          email: emails[0],
          source: "no-evidence",
          registered: "2023-08-13T10:00:00.000Z",
        },
        // WebUser-only: form-checkbox, its WebUser @dateCreated.
        {
          email: emails[1],
          source: "form-checkbox",
          registered: "2024-01-02T10:00:00.000Z",
        },
        // Bubble "Jan 05, 2024 09:30 pm"; its WebUser row (18:00 UTC) is
        // earlier, so it is the registration date.
        {
          email: emails[2],
          source: "form-checkbox",
          registered: "2024-01-05T18:00:00.000Z",
        },
      ]);

      const consent = await pool.query(
        `SELECT 1 FROM consent_records WHERE user_id = ANY($1)`,
        [prov.rows.map((r) => r.user_id)],
      );
      expect(consent.rowCount).toBe(0);
    });

    it("043 EARS-5: when the provenance write fails — an old id already traced to another account — the person's users row is rolled back with it and the run fails", async () => {
      const x = await uniqueExport();
      // A crosswalk row already tracing synthetic.three's WebUser id to
      // another account: the create callback's crosswalk write refuses it.
      const holder = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email, role)
         VALUES ($1, $2, 'doctor_guest') RETURNING id`,
        [`holder-${randomUUID()}`, x.email("holder")],
      );
      const holderId = holder.rows[0]!.id;
      await pool.query(
        `INSERT INTO old_platform_people (user_id, consent_source)
         VALUES ($1, 'form-checkbox')`,
        [holderId],
      );
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id,
            first_run_at, last_run_at)
         VALUES ('directual', 'webuser', $2, 'users', $1, now(), now())`,
        [holderId, x.webUser("2")],
      );

      await expect(
        app.get(OldPlatformImport).run(x.exports, { dryRun: false }),
      ).rejects.toThrow();

      expect(await usersOf([x.email("synthetic.three")])).toEqual([]);
      const prov = await pool.query<{ target_id: string }>(
        `SELECT target_id FROM migration_crosswalk
          WHERE source_system = 'directual' AND source_entity = 'webuser'
            AND source_id = $1`,
        [x.webUser("2")],
      );
      expect(prov.rows).toEqual([{ target_id: holderId }]);
    });
  },
);
