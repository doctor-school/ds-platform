import { randomUUID } from "node:crypto";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplicationContext } from "@nestjs/common";
import { OldPlatformImportReportSchema } from "@ds/schemas";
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
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { FakeMailer } from "../../src/mailer/mailer.fake.js";
import { MAILER } from "../../src/mailer/mailer.types.js";
import { runOldPlatformImportCli } from "../../src/old-platform-import/old-platform-import.cli.js";
import { OldPlatformImport } from "../../src/old-platform-import/old-platform-import.service.js";

/**
 * 043 EARS-1 — the run contract against the real `apps/api` → Postgres stack
 * with the fake identity provider: a refused run writes nothing; a dry run
 * prints the report the real run would print and writes nothing to the
 * database, calls no identity-provider write and stores no object. Fixtures
 * are synthetic (`./fixtures/minimal`).
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "minimal",
);

/** Every row count of the public schema — a write anywhere moves one. */
async function snapshot(pool: pg.Pool): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`,
  );
  const out: Record<string, number> = {};
  for (const { t } of rows) {
    const r = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM "${t.replace(/"/g, '""')}"`,
    );
    out[t] = Number(r.rows[0]!.n);
  }
  return out;
}

/** Spies on every mutating method of the fake identity provider. */
function spyIdpWrites(idp: FakeIdpClient) {
  const proto = Object.getPrototypeOf(idp) as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter(
      (m) =>
        m !== "constructor" &&
        typeof proto[m] === "function" &&
        /^(create|update|set|add|remove|delete|deactivate|verify|grant|revoke)/.test(
          m,
        ),
    )
    .map((m) => vi.spyOn(idp as never, m as never));
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "043 EARS-1 — old-platform import run contract (e2e)",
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

    const cli = (argv: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const open = vi.fn(async () => ({
        importer: app.get(OldPlatformImport),
        close: async () => {},
      }));
      return {
        out,
        err,
        open,
        run: () =>
          runOldPlatformImportCli(argv, {
            open,
            stdout: (s) => void out.push(s),
            stderr: (s) => void err.push(s),
          }),
      };
    };

    it("EARS-1: when a required file is missing, the run exits non-zero and writes nothing", async () => {
      const dir = await mkdtemp(join(tmpdir(), "old-platform-import-e2e-"));
      dirs.push(dir);
      await cp(FIXTURE, dir, { recursive: true });
      await unlink(
        join(
          dir,
          "bubble",
          "export_All-additionalUserPhones_2026-01-01_00-00-00.csv",
        ),
      );
      const writes = spyIdpWrites(idp);
      const before = await snapshot(pool);

      const c = cli(["--source", dir]);
      expect(await c.run()).not.toBe(0);

      expect(c.open).not.toHaveBeenCalled();
      expect(c.out).toEqual([]);
      expect(c.err.join("")).toContain("missing-file: additionalPhones");
      expect(await snapshot(pool)).toEqual(before);
      for (const w of writes) expect(w).not.toHaveBeenCalled();
    });

    it("EARS-1: with --dry-run the run prints the report the real run prints, with zero database writes, zero IdP writes and zero stored objects", async () => {
      // A copy with unique e-mails and old-platform ids: the real run below
      // creates its accounts, so a re-run on the same database must not meet
      // them (an earlier process's fake IdP no longer holds them).
      const source = await mkdtemp(join(tmpdir(), "old-platform-import-e2e-"));
      dirs.push(source);
      await cp(FIXTURE, source, { recursive: true });
      const tag = randomUUID().slice(0, 8);
      for (const sub of ["bubble", "directual"]) {
        for (const name of await readdir(join(source, sub))) {
          const file = join(source, sub, name);
          const text = await readFile(file, "utf8");
          await writeFile(
            file,
            text
              .replace(/example\.test/gi, `r${tag}.example.test`)
              .replace(/\bw-000/g, `w-${tag}-000`)
              .replace(/1700000000000x/g, `${tag}x`),
          );
        }
      }
      const writes = spyIdpWrites(idp);
      const before = await snapshot(pool);

      const dry = cli(["--", "--source", source, "--dry-run"]);
      expect(await dry.run()).toBe(0);
      expect(dry.out).toHaveLength(1);
      const dryReport = OldPlatformImportReportSchema.parse(
        JSON.parse(dry.out[0]!),
      );
      expect(dryReport.dryRun).toBe(true);
      expect(dryReport.read).toEqual({
        bubbleUsers: 2,
        webUsers: 4,
        additionalEmails: 1,
        additionalPhones: 1,
        bubbleSpecialties: 1,
        directualSpecialities: 2,
      });

      expect(await snapshot(pool)).toEqual(before);
      for (const w of writes) expect(w).not.toHaveBeenCalled();
      // Object storage: the import holds no storage client until #4369 (EARS-12)
      // wires the photo writer; the module's provider graph proves it.
      expect(dryReport.photo.stored).toBe(0);

      const real = cli(["--source", source]);
      expect(await real.run()).toBe(0);
      const realReport = OldPlatformImportReportSchema.parse(
        JSON.parse(real.out[0]!),
      );
      expect({ ...dryReport, dryRun: false }).toEqual(realReport);
    });

    it("EARS-2: the dry run over the real stack reports the WebUser rows joined by bubble_id, by e-mail and on their own, the people of the union and the folded WebUser rows", async () => {
      const dry = cli(["--source", FIXTURE, "--dry-run"]);
      expect(await dry.run()).toBe(0);
      const report = OldPlatformImportReportSchema.parse(
        JSON.parse(dry.out[0]!),
      );
      // Fixture: w-0001 + w-0003 carry Bubble user 1's id (two rows on one
      // user, one merge); w-0004 has no bubble_id and Bubble user 2's address
      // in another case and with spaces; w-0002 matches no Bubble user.
      expect(report.joined).toEqual({
        byBubbleId: 2,
        byEmail: 1,
        webUserOnly: 1,
      });
      expect(report.union).toBe(3);
      expect(report.merged).toEqual({ webUserRows: 1, byKey: 0 });
      expect(dry.out[0]).not.toMatch(
        /example\.test|Синтетиков|1700000000000x|w-000/,
      );
    });
  },
);
