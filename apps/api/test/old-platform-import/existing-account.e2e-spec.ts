import { randomInt, randomUUID } from "node:crypto";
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
import { users } from "@ds/db";
import { and, eq, isNull, sql } from "drizzle-orm";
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
import { AuthService } from "../../src/auth/auth.service.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { readOldPlatformExports } from "../../src/old-platform-import/export-reader.js";
import {
  OLD_PLATFORM_FIELD_WRITERS,
  OLD_PLATFORM_FIELD_WRITER_LIST,
  type OldPlatformFieldWriter,
} from "../../src/old-platform-import/field-writers.js";
import { OldPlatformImport } from "../../src/old-platform-import/old-platform-import.service.js";
import { crosswalkOf } from "./crosswalk.js";

/**
 * 043 EARS-6 — a person whose key belongs to an existing DS Platform account:
 * the account wins, only empty fields are filled, the `old_platform_people`
 * row and the account's `migration_crosswalk` rows (ADR-0016 §2.20) are
 * written or updated, and the person is counted `updated` or
 * `unchanged` — against the real `apps/api` → Postgres stack with the fake
 * identity provider.
 *
 * Each test imports its own copy of the synthetic `./fixtures/minimal` export
 * with unique e-mails and old-platform ids (see `create.e2e-spec.ts`).
 * Fixture people: synthetic.one (Bubble user 1 + WebUser w-0001/w-0003),
 * synthetic.two (Bubble user 2 + WebUser w-0004), synthetic.three (WebUser
 * w-0002 only).
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "minimal",
);

/**
 * A TEST-LOCAL field writer — no carried field exists in production yet
 * (`OLD_PLATFORM_FIELD_WRITER_LIST` is empty) — that obeys the fill-only-empty
 * contract on `users.display_name`, so the `updated` branch is proven against
 * the real transaction.
 */
const TEST_DISPLAY_NAME = "Old Platform Name";
const displayNameWriter: OldPlatformFieldWriter = {
  field: "test-display-name",
  async wouldFill(db, userId) {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.displayName)));
    return rows.length > 0;
  },
  async fill(tx, userId) {
    const rows = await tx
      .update(users)
      .set({ displayName: TEST_DISPLAY_NAME })
      .where(and(eq(users.id, userId), isNull(users.displayName)))
      .returning({ id: users.id });
    return rows.length > 0;
  },
};

interface Harness {
  app: INestApplicationContext;
  pool: pg.Pool;
  idp: FakeIdpClient;
}

async function harness(
  writers: readonly OldPlatformFieldWriter[],
): Promise<Harness> {
  const idp = new FakeIdpClient(new FakeMailer());
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(IDP_CLIENT)
    .useValue(idp)
    .overrideProvider(MAILER)
    .useValue(new FakeMailer())
    .overrideProvider(OLD_PLATFORM_FIELD_WRITERS)
    .useValue(writers)
    .compile();
  const app = await moduleRef.init();
  return { app, pool: app.get<pg.Pool>(DRIZZLE_POOL), idp };
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "043 EARS-6 — old-platform import leaves an existing account's values and fills only empty fields (e2e)",
  () => {
    const dirs: string[] = [];
    let prod: Harness;
    let withWriter: Harness;

    beforeAll(async () => {
      prod = await harness(OLD_PLATFORM_FIELD_WRITER_LIST);
      withWriter = await harness([displayNameWriter]);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      for (const d of dirs) await rm(d, { recursive: true, force: true });
      await prod?.app.close();
      await withWriter?.app.close();
    });

    /** A copy of the fixture whose e-mails and old-platform ids are unique. */
    async function uniqueExport() {
      const tag = randomUUID().slice(0, 8);
      const dir = await mkdtemp(join(tmpdir(), "old-platform-import-exist-"));
      dirs.push(dir);
      await cp(FIXTURE, dir, { recursive: true });
      for (const sub of ["bubble", "directual"]) {
        for (const name of await readdir(join(dir, sub))) {
          const file = join(dir, sub, name);
          const text = await readFile(file, "utf8");
          await writeFile(
            file,
            text
              .replace(/example\.test/gi, `e${tag}.example.test`)
              .replace(/\bw-000/g, `w-${tag}-000`)
              .replace(/1700000000000x/g, `${tag}x`),
          );
        }
      }
      return {
        exports: await readOldPlatformExports(dir),
        email: (local: string) => `${local}@e${tag}.example.test`,
        webUser: (n: string) => `w-${tag}-000${n}`,
        bubbleUser: (n: string) => `${tag}x${n.padStart(18, "0")}`,
      };
    }

    /**
     * A 021-style account: registered through the IdP, e-mail verified, a
     * `doctor` role, a display name and phone, and consent rows. The mirror
     * row is upper-cased in its local part so the key match is proven
     * case-insensitive.
     */
    async function seed021(h: Harness, email: string): Promise<string> {
      const sub = `seed021-${randomUUID()}`;
      h.idp.seedUser({ sub, email });
      const { rows } = await h.pool.query<{ id: string }>(
        `INSERT INTO users
           (zitadel_sub, email, email_verified, phone, role, display_name)
         VALUES ($1, $2, true, $3, 'doctor', 'Registered Doctor')
         RETURNING id`,
        [
          sub,
          email.replace(/^[^@]+/, (l) => l.toUpperCase()),
          `+7999${String(randomInt(10_000_000)).padStart(7, "0")}`,
        ],
      );
      const userId = rows[0]!.id;
      for (const purpose of ["personal-data", "terms"])
        await h.pool.query(
          `INSERT INTO consent_records (user_id, purpose, version)
           VALUES ($1, $2, '2026-11.sha256-test')`,
          [userId, `${purpose}-${randomUUID().slice(0, 8)}`],
        );
      return userId;
    }

    /** A 044-style account: the congress intake's password-less path, named. */
    async function seed044(h: Harness, email: string): Promise<string> {
      const created = await h.app.get(AuthService).createPasswordlessAccount(
        {
          email,
          surname: "Congressova",
          firstName: "Anna",
          consent: [],
        },
        async (tx, userId) => {
          await tx.execute(
            sql`INSERT INTO consent_records (user_id, purpose, version)
                  VALUES (${userId}, ${`congress-${randomUUID().slice(0, 8)}`}, '2026-11.sha256-test')`,
          );
        },
      );
      return created.userId;
    }

    /** Every column of the account and its consent rows, as stored. */
    async function snapshot(h: Harness, userId: string) {
      const user = await h.pool.query(
        `SELECT to_jsonb(u) AS row FROM users u WHERE id = $1`,
        [userId],
      );
      const consent = await h.pool.query(
        `SELECT to_jsonb(c) AS row FROM consent_records c
          WHERE user_id = $1 ORDER BY id`,
        [userId],
      );
      return {
        user: user.rows[0]!.row as Record<string, unknown>,
        consent: consent.rows.map((r) => r.row as Record<string, unknown>),
      };
    }

    /** The account's crosswalk rows (#4604): its old ids, dates, run times. */
    const provenance = (h: Harness, userId: string) =>
      crosswalkOf(h.pool, userId);
    const traced = async (h: Harness, userId: string) =>
      (await provenance(h, userId)).map((r) => [r.source, r.sourceId]);
    const hasPersonRow = async (h: Harness, userId: string) =>
      (
        await h.pool.query(
          `SELECT 1 FROM old_platform_people WHERE user_id = $1`,
          [userId],
        )
      ).rowCount === 1;

    it("043 EARS-6: pre-seeded 021 and 044 accounts keep every column, role, verification and consent row byte-identical, get their old_platform_people row and count as unchanged; the dry run writes nothing", async () => {
      const x = await uniqueExport();
      const one = await seed021(prod, x.email("synthetic.one"));
      const two = await seed044(prod, x.email("synthetic.two"));
      const before = {
        one: await snapshot(prod, one),
        two: await snapshot(prod, two),
      };
      expect(before.one.consent).toHaveLength(2);
      expect(before.two.consent).toHaveLength(1);

      const dry = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });
      expect(dry).toMatchObject({ created: 1, updated: 0, unchanged: 2 });
      expect(await provenance(prod, one)).toEqual([]);
      expect(await provenance(prod, two)).toEqual([]);
      expect(await hasPersonRow(prod, one)).toBe(false);

      const runAt = new Date();
      const report = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report).toMatchObject({ created: 1, updated: 0, unchanged: 2 });

      expect(await snapshot(prod, one)).toEqual(before.one);
      expect(await snapshot(prod, two)).toEqual(before.two);

      expect(await hasPersonRow(prod, one)).toBe(true);
      expect(await hasPersonRow(prod, two)).toBe(true);
      expect(await traced(prod, one)).toEqual([
        ["bubble/users", x.bubbleUser("1")],
        ["directual/webuser", x.webUser("1")],
        ["directual/webuser", x.webUser("3")],
      ]);
      for (const p of await provenance(prod, one)) {
        expect(p.sourceModifiedAt).not.toBeNull();
        expect(p.firstRunAt.getTime()).toBeGreaterThanOrEqual(runAt.getTime());
      }
      expect(await traced(prod, two)).toEqual([
        ["bubble/users", x.bubbleUser("2")],
        ["directual/webuser", x.webUser("4")],
      ]);
    });

    it("043 EARS-6: a re-run updates the account's crosswalk — last_run_at moves, first_run_at and a recorded source date stay, an empty source date and a missing old id are filled — and counts the person unchanged", async () => {
      const x = await uniqueExport();
      const one = await seed021(prod, x.email("synthetic.one"));
      const first = new Date("2025-01-01T00:00:00Z");
      const recorded = new Date("2020-01-01T00:00:00Z");
      // An earlier run recorded the person, its Bubble id with no source date
      // and only the first of its two WebUser ids, with a source date.
      await prod.pool.query(
        `INSERT INTO old_platform_people (user_id, consent_source)
         VALUES ($1, 'no-evidence')`,
        [one],
      );
      await prod.pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id,
            source_modified_at, first_run_at, last_run_at)
         VALUES ('bubble', 'users', $2, 'users', $1, NULL, $4, $4),
                ('directual', 'webuser', $3, 'users', $1, $5, $4, $4)`,
        [one, x.bubbleUser("1"), x.webUser("1"), first, recorded],
      );
      const before = await snapshot(prod, one);

      const report = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report).toMatchObject({ created: 2, updated: 0, unchanged: 1 });
      expect(await snapshot(prod, one)).toEqual(before);

      const [bubble, w1, w3] = await provenance(prod, one);
      expect([bubble!.sourceId, w1!.sourceId, w3!.sourceId]).toEqual([
        x.bubbleUser("1"),
        x.webUser("1"),
        x.webUser("3"),
      ]);
      expect(bubble!.sourceModifiedAt).not.toBeNull();
      expect(w1!.sourceModifiedAt).toEqual(recorded);
      for (const p of [bubble!, w1!]) {
        expect(p.firstRunAt.getTime()).toBe(first.getTime());
        expect(p.lastRunAt.getTime()).toBeGreaterThan(first.getTime());
      }
      // The id no earlier run recorded is traced by this run.
      expect(w3!.firstRunAt.getTime()).toBe(w3!.lastRunAt.getTime());
      expect(w3!.firstRunAt.getTime()).toBeGreaterThan(first.getTime());
    });

    it("043 EARS-6: a field writer fills only an empty target — the account whose target is empty counts as updated, the one whose target holds a value stays byte-identical and counts as unchanged", async () => {
      const x = await uniqueExport();
      const named = await seed021(withWriter, x.email("synthetic.one"));
      // A 044 account created with no name: its display name is empty.
      const unnamed = (
        await withWriter.app
          .get(AuthService)
          .createPasswordlessAccount(
            { email: x.email("synthetic.two"), consent: [] },
            async () => {},
          )
      ).userId;
      const before = {
        named: await snapshot(withWriter, named),
        unnamed: await snapshot(withWriter, unnamed),
      };
      expect(before.unnamed.user.display_name).toBeNull();

      const dry = await withWriter.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });
      expect(dry).toMatchObject({ created: 1, updated: 1, unchanged: 1 });
      expect(
        (await snapshot(withWriter, unnamed)).user.display_name,
      ).toBeNull();

      const report = await withWriter.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report).toMatchObject({ created: 1, updated: 1, unchanged: 1 });

      expect(await snapshot(withWriter, named)).toEqual(before.named);
      const after = await snapshot(withWriter, unnamed);
      expect(after.user.display_name).toBe(TEST_DISPLAY_NAME);
      // Only the empty field moved: role, verification and consent rows stay.
      expect({ ...after.user, display_name: null }).toEqual(
        before.unnamed.user,
      );
      expect(after.consent).toEqual(before.unnamed.consent);
      expect(await hasPersonRow(withWriter, unnamed)).toBe(true);
      expect(await traced(withWriter, unnamed)).toEqual([
        ["bubble/users", x.bubbleUser("2")],
        ["directual/webuser", x.webUser("4")],
      ]);
      // The account the run created gets its empty targets filled as well.
      const fresh = await withWriter.pool.query<{ display_name: string }>(
        `SELECT display_name FROM users WHERE email = $1`,
        [x.email("synthetic.three")],
      );
      expect(fresh.rows).toEqual([{ display_name: TEST_DISPLAY_NAME }]);

      // The filled value is no longer empty: a re-run fills nothing.
      const again = await withWriter.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    });

    it("043 EARS-6: an account the identity provider holds while the users mirror does not — planned as created — gets its mirror row healed by the 044 path, its old_platform_people row written, and counts as an existing account", async () => {
      const x = await uniqueExport();
      const email = x.email("synthetic.three");
      const sub = `idp-only-${randomUUID()}`;
      prod.idp.seedUser({ sub, email });

      const dry = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });
      // The dry run sees the mirror only (043-design §2): three to create.
      expect(dry).toMatchObject({ created: 3, updated: 0, unchanged: 0 });

      const report = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report).toMatchObject({ created: 2, updated: 0, unchanged: 1 });

      const mirror = await prod.pool.query<{ id: string }>(
        `SELECT id FROM users WHERE zitadel_sub = $1`,
        [sub],
      );
      expect(mirror.rows).toHaveLength(1);
      expect(await hasPersonRow(prod, mirror.rows[0]!.id)).toBe(true);
      const prov = await provenance(prod, mirror.rows[0]!.id);
      expect(prov.map((r) => [r.source, r.sourceId])).toEqual([
        ["directual/webuser", x.webUser("2")],
      ]);
      expect(prov[0]!.firstRunAt.getTime()).toBe(prov[0]!.lastRunAt.getTime());
    });

    const consentRow = async (h: Harness, userId: string) =>
      (
        await h.pool.query<{
          consent_source: string;
          old_registered_at: Date | null;
        }>(
          `SELECT consent_source, old_registered_at
             FROM old_platform_people WHERE user_id = $1`,
          [userId],
        )
      ).rows;

    it("043 EARS-7: a later run never changes a recorded consent source, fills an empty old_registered_at, writes no consent row, and the report counts the recorded source", async () => {
      const x = await uniqueExport();
      const one = await seed021(prod, x.email("synthetic.one"));
      const consentBefore = (await snapshot(prod, one)).consent;
      // An earlier run recorded form-checkbox and no date; this export
      // computes no-evidence (Bubble "Aug 13, 2023 10:00 am").
      await prod.pool.query(
        `INSERT INTO old_platform_people (user_id, consent_source)
         VALUES ($1, 'form-checkbox')`,
        [one],
      );

      const dry = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: true });
      const report = await prod.app
        .get(OldPlatformImport)
        .run(x.exports, { dryRun: false });
      expect(report.consentSource).toEqual({
        "form-checkbox": 3,
        "no-evidence": 0,
      });
      // EARS-1: the dry run counts the recorded source too, so its report
      // equals the real run's.
      expect(dry.consentSource).toEqual(report.consentSource);
      const [row] = await consentRow(prod, one);
      expect(row!.consent_source).toBe("form-checkbox");
      expect(row!.old_registered_at?.toISOString()).toBe(
        "2023-08-13T10:00:00.000Z",
      );
      expect((await snapshot(prod, one)).consent).toEqual(consentBefore);
    });

    it("043 EARS-7: a recorded old_registered_at is kept even when a later export carries an earlier creation date", async () => {
      const x = await uniqueExport();
      const one = await seed021(prod, x.email("synthetic.one"));
      const recorded = new Date("2025-01-01T00:00:00Z");
      await prod.pool.query(
        `INSERT INTO old_platform_people
           (user_id, consent_source, old_registered_at)
         VALUES ($1, 'no-evidence', $2)`,
        [one, recorded],
      );

      await prod.app.get(OldPlatformImport).run(x.exports, { dryRun: false });

      const [row] = await consentRow(prod, one);
      expect(row).toEqual({
        consent_source: "no-evidence",
        old_registered_at: recorded,
      });
    });
  },
);
