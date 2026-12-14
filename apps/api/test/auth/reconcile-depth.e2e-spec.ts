import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { ReconcileService } from "../../src/auth/reconcile.service.js";
import { UserMirrorService } from "../../src/auth/user-mirror.service.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";

/**
 * #753 EARS-19 reconcile depth (design §11): the sweep soft-deletes the mirror
 * row of a user Zitadel reports inactive OR absent (hard-deleted), reactivates a
 * user that reappears active, and audits an `auth.reconcile.divergence` event
 * (field NAMES only) when it overwrites a diverged identity field (Zitadel-wins).
 *
 * Exercised end-to-end against real Postgres with the in-memory `FakeIdpClient`
 * standing in for Zitadel — the same fake/real split the F1 suites use. Each
 * test uses per-run-unique subs and cleans up its `users` rows (the append-only
 * `audit_ledger` rows are scoped by the unique subject and left in place).
 */
describe.skipIf(!process.env.DATABASE_URL)("Reconcile depth (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let fake: FakeIdpClient;
  let reconcile: ReconcileService;
  const runId = Date.now();
  const subs: string[] = [];

  beforeAll(async () => {
    fake = new FakeIdpClient();
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(IDP_CLIENT)
      .useValue(fake)
      .overrideProvider(RATE_LIMIT_THRESHOLDS)
      .useValue(RELAXED_RATE_LIMIT)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = app.get<pg.Pool>(DRIZZLE_POOL);
    reconcile = app.get(ReconcileService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const sub of subs.splice(0)) {
      fake.removeUser(sub); // reset fake state so later sweeps ignore it
      await deleteUserFixture(pool, "zitadel_sub", sub);
    }
  });

  afterAll(async () => {
    await app.close();
  });

  async function deactivatedAt(sub: string): Promise<Date | null> {
    const { rows } = await pool.query(
      "SELECT deactivated_at FROM users WHERE zitadel_sub = $1",
      [sub],
    );
    expect(rows).toHaveLength(1);
    return rows[0].deactivated_at as Date | null;
  }

  it("EARS-19: soft-deletes a mirror row for a user Zitadel reports inactive, and does not re-grant it", async () => {
    const sub = `depth-inactive-${runId}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `${sub}@ds.test` });

    await reconcile.sweep();
    expect(await deactivatedAt(sub)).toBeNull(); // active after first sweep

    fake.setActive(sub, false);
    const { deactivated } = await reconcile.sweep();

    expect(await deactivatedAt(sub)).toBeInstanceOf(Date);
    expect(deactivated).toBeGreaterThanOrEqual(1);
  });

  it("EARS-19: soft-deletes a mirror row for a user absent from the Zitadel enumeration", async () => {
    const sub = `depth-deleted-${runId}`;
    // A `keeper` stays present so the enumeration is non-empty after the target
    // is removed — the safety guard deliberately skips the absent-row pass on an
    // EMPTY enumeration (an outage must not read as "everyone was deleted").
    const keeper = `depth-keeper-${runId}`;
    subs.push(sub, keeper);
    fake.seedUser({ sub, email: `${sub}@ds.test` });
    fake.seedUser({ sub: keeper, email: `${keeper}@ds.test` });

    await reconcile.sweep();
    expect(await deactivatedAt(sub)).toBeNull();

    fake.removeUser(sub); // hard-deleted at the IdP — drops out of listUsers()
    await reconcile.sweep();

    expect(await deactivatedAt(sub)).toBeInstanceOf(Date);
    expect(await deactivatedAt(keeper)).toBeNull(); // present user untouched
  });

  it("EARS-19: reactivation clears deactivated_at when a soft-deleted user reappears active", async () => {
    const sub = `depth-reactivate-${runId}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `${sub}@ds.test` });

    await reconcile.sweep();
    fake.setActive(sub, false);
    await reconcile.sweep();
    expect(await deactivatedAt(sub)).toBeInstanceOf(Date); // soft-deleted

    fake.setActive(sub, true);
    await reconcile.sweep();

    expect(await deactivatedAt(sub)).toBeNull(); // reactivated
  });

  it("EARS-19: emits auth.reconcile.divergence naming only the changed fields when an identity field diverges (and none on an unchanged pass)", async () => {
    const sub = `depth-diverge-${runId}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `old-${sub}@ds.test` });

    await reconcile.sweep(); // brand-new row — no divergence event
    expect(await divergenceCount(sub)).toBe(0);

    fake.setIdentity(sub, { email: `new-${sub}@ds.test` });
    await reconcile.sweep(); // Zitadel-wins overwrite of email → one event

    const { rows } = await pool.query(
      "SELECT event_type, metadata FROM audit_ledger WHERE subject_id = $1 AND event_type = 'auth.reconcile.divergence'",
      [sub],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata.fields).toEqual(["email"]);
    // PII-minimal: the ledger row carries field NAMES only — no raw identifier.
    expect(JSON.stringify(rows[0].metadata)).not.toContain("@ds.test");

    // An unchanged re-sweep emits no further divergence row.
    await reconcile.sweep();
    expect(await divergenceCount(sub)).toBe(1);
  });

  async function row(sub: string) {
    const { rows } = await pool.query(
      "SELECT email, phone, phone_verified, deactivated_at, updated_at FROM users WHERE zitadel_sub = $1",
      [sub],
    );
    return rows[0] as Record<string, unknown>;
  }

  it("EARS-19 (#3330): a user already in step is not written — updated_at stays, the IdP is not asked again", async () => {
    const sub = `depth-same-${runId}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `${sub}@ds.test` });
    await reconcile.sweep();
    const before = await row(sub);

    const read = vi.spyOn(fake, "getUserOrThrow");
    await reconcile.sweep();
    await app
      .get(UserMirrorService)
      .upsert({ zitadelSub: sub, email: `${sub.toUpperCase()}@ds.test` });

    expect(await row(sub)).toEqual(before);
    expect(read.mock.calls.flat()).not.toContain(sub);
  });

  it("EARS-19 (#4757): a phone confirmed between the re-read and the write stays; the next pass takes the rest", async () => {
    const sub = `depth-confirm-${runId}`;
    const phone = `+999${String(runId).slice(-8)}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `old-${sub}@ds.test` });
    await reconcile.sweep();

    fake.setIdentity(sub, { email: `new-${sub}@ds.test` });
    const read = fake.getUserOrThrow.bind(fake);
    vi.spyOn(fake, "getUserOrThrow").mockImplementation(async (s) => {
      const answer = await read(s);
      if (s === sub && !answer?.phoneVerified) {
        fake.setIdentity(sub, { phone, phoneVerified: true });
        await pool.query(
          "UPDATE users SET phone = $2, phone_verified = true WHERE zitadel_sub = $1",
          [sub, phone],
        );
      }
      return answer;
    });
    await reconcile.sweep();
    expect(await row(sub)).toMatchObject({
      email: `old-${sub}@ds.test`,
      phone,
      phone_verified: true,
    });
    expect(await divergenceCount(sub)).toBe(0);

    await reconcile.sweep();
    expect(await row(sub)).toMatchObject({
      email: `new-${sub}@ds.test`,
      phone,
      phone_verified: true,
    });
    expect(await divergenceCount(sub)).toBe(1);
  });

  it("EARS-19 (#4757): a row created between the re-read and the write is not overwritten", async () => {
    const sub = `depth-created-${runId}`;
    subs.push(sub);
    fake.seedUser({ sub, email: `${sub}@ds.test` });
    const read = fake.getUserOrThrow.bind(fake);
    vi.spyOn(fake, "getUserOrThrow").mockImplementation(async (s) => {
      const answer = await read(s);
      if (s === sub) {
        await pool.query(
          "INSERT INTO users (zitadel_sub, email, email_verified) VALUES ($1, $2, true)",
          [sub, `${sub}@ds.test`],
        );
      }
      return answer;
    });
    await reconcile.sweep();
    const { rows } = await pool.query(
      "SELECT email_verified FROM users WHERE zitadel_sub = $1",
      [sub],
    );
    expect(rows).toEqual([{ email_verified: true }]);
  });

  async function divergenceCount(sub: string): Promise<number> {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM audit_ledger WHERE subject_id = $1 AND event_type = 'auth.reconcile.divergence'",
      [sub],
    );
    return rows[0].n as number;
  }
});
