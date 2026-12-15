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
import {
  RECONCILE_STATE_STORE,
  type ReconcileStateStore,
} from "../../src/auth/reconcile-state.store.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";

// Mirror sync (EARS-19): the change pass follows the IdP's event log, and the
// full sweep closes whatever divergence is left.

describe.skipIf(!process.env.DATABASE_URL)("Mirror sync (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let fake: FakeIdpClient;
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
  });

  afterEach(async () => {
    for (const sub of subs.splice(0))
      await deleteUserFixture(pool, "zitadel_sub", sub);
  });

  afterAll(async () => {
    await app.close();
  });

  it("003 EARS-19: when Zitadel's event log names a user, the change pass shall follow it into the mirror", async () => {
    const sub = `log-${runId}`;
    subs.push(sub);
    const state = app.get<ReconcileStateStore>(RECONCILE_STATE_STORE);
    const reconcile = app.get(ReconcileService);
    // The newest seconds of the log wait for the next pass, so each pass runs
    // a minute after the change.
    const passAMinuteLater = async () => {
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
      try {
        await reconcile.followChanges();
      } finally {
        vi.restoreAllMocks();
      }
      const { rows } = await pool.query(
        "SELECT email, role, deactivated_at FROM users WHERE zitadel_sub = $1",
        [sub],
      );
      return rows[0];
    };
    await state.advance({ bookmark: Date.now() });
    fake.seedUser({ sub, email: `log-${runId}@ds.test` });
    expect(await passAMinuteLater()).toMatchObject({
      role: "doctor_guest",
      deactivated_at: null,
    });
    expect(fake.grantedRoles(sub)).toContain("doctor_guest");

    fake.setIdentity(sub, { email: `log2-${runId}@ds.test` });
    expect((await passAMinuteLater()).email).toBe(`log2-${runId}@ds.test`);

    fake.removeUser(sub);
    expect((await passAMinuteLater()).deactivated_at).not.toBeNull();
  });

  it("003 EARS-19: when the daily full sweep runs, the system shall create the missing mirror row and ensure the doctor_guest grant", async () => {
    const sub = `recon-${runId}`;
    subs.push(sub);
    // A Zitadel user the mirror has never seen.
    fake.seedUser({ sub, email: `recon-${runId}@ds.test` });

    const before = await pool.query(
      "SELECT 1 FROM users WHERE zitadel_sub = $1",
      [sub],
    );
    expect(before.rows).toHaveLength(0);

    const reconcile = app.get(ReconcileService);
    await reconcile.sweep();

    const { rows } = await pool.query(
      "SELECT role FROM users WHERE zitadel_sub = $1",
      [sub],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe("doctor_guest");
  });
});
