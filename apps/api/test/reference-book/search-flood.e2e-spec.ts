import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import { AppModule } from "../../src/app.module.js";
import { InMemoryRateLimitStore } from "../../src/auth/rate-limit/rate-limit.store.fake.js";
import { RATE_LIMIT_STORE } from "../../src/auth/rate-limit/rate-limit.store.js";
import {
  DEFAULT_RATE_LIMIT_THRESHOLDS,
  RATE_LIMIT_THRESHOLDS,
} from "../../src/auth/rate-limit/rate-limit.types.js";

// ADR-0016 design §2.15, §2.16 (#4790) — the two public reference-book searches
// over the real stack: a flood of them leaves the rest of the API its database
// connections, one address has a ceiling, and a person typing meets neither.

const SETTLEMENTS = "/v1/public/settlements/search";
const MED_ORGANISATIONS = "/v1/public/med-organisations/search";
/** The shared per-address ceiling, lowered so a test can reach it. */
const CEILING = 100;

describe.skipIf(!process.env.DATABASE_URL)(
  "reference-book searches under load (e2e)",
  () => {
    let app: NestFastifyApplication;
    let handle: DrizzleHandle;

    beforeAll(async () => {
      handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue({
          ...DEFAULT_RATE_LIMIT_THRESHOLDS,
          scopedPerIpPer15Min: { "reference-book:search": CEILING },
        })
        .overrideProvider(RATE_LIMIT_STORE)
        .useValue(new InMemoryRateLimitStore())
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    }, 60_000);

    afterAll(async () => {
      await app?.close();
      await handle.pool.end();
    });

    const search = (url: string, remoteAddress: string, q = "Моск") =>
      app.inject({ method: "GET", url, query: { q }, remoteAddress });
    /** Alternates the two reads: they share one ceiling and one cap. */
    const either = (i: number) => (i % 2 ? MED_ORGANISATIONS : SETTLEMENTS);

    it("a flood of searches is queued or refused while another database read answers", async () => {
      // Both searches read `settlements`, so this lock keeps every running one
      // on its connection until the test lets go.
      const lock = await handle.pool.connect();
      const settled: Awaited<ReturnType<typeof search>>[] = [];
      let flood: Promise<unknown>;
      try {
        await lock.query("BEGIN");
        await lock.query("LOCK TABLE settlements IN ACCESS EXCLUSIVE MODE");
        flood = Promise.all(
          Array.from({ length: 60 }, async (_, i) =>
            settled.push(await search(either(i), "198.51.100.1")),
          ),
        );

        // 4 run, 40 wait, the rest are refused at once.
        await vi.waitFor(() => expect(settled).toHaveLength(16), 3_000);
        await vi.waitFor(async () => {
          const res = await handle.pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_locks
              WHERE relation = 'settlements'::regclass AND NOT granted
                AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
          );
          expect(res.rows[0]!.n).toBe(4);
        }, 3_000);

        const other = await app.inject({
          method: "GET",
          url: "/v1/public/specialties",
        });
        expect(other.statusCode).toBe(200);
        // It answered during the flood, not after it.
        expect(settled).toHaveLength(16);
      } finally {
        await lock.query("ROLLBACK");
        lock.release();
      }

      // The released searches push into `settled` too: only the 16 refusals count.
      for (const res of settled.slice(0, 16)) {
        expect(res.statusCode).toBe(429);
        expect(res.json()).toMatchObject({
          message: "too many requests, please try again later",
        });
        expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
        // The route's `public, max-age=300` must not make a refusal stick.
        expect(res.headers["cache-control"]).toBe("no-store");
      }
      await flood;
      expect(settled.slice(16).map((r) => r.statusCode)).toEqual(
        Array.from({ length: 44 }, () => 200),
      );
    }, 20_000);

    it("normal typing is never refused", async () => {
      for (let i = 0; i < 30; i++) {
        const res = await search(either(i), "198.51.100.2");
        expect(res.statusCode).toBe(200);
      }
      const together = await Promise.all(
        Array.from({ length: 10 }, (_, i) => search(either(i), "198.51.100.2")),
      );
      expect(together.map((r) => r.statusCode)).toEqual(
        Array.from({ length: 10 }, () => 200),
      );
    });

    it("one address has one ceiling for both reads", async () => {
      for (let i = 0; i < CEILING; i++) {
        // An invalid query counts too and needs no database.
        await search(either(i), "198.51.100.3", "");
      }
      for (const url of [SETTLEMENTS, MED_ORGANISATIONS]) {
        const res = await search(url, "198.51.100.3");
        expect(res.statusCode).toBe(429);
        expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
      }
      expect((await search(SETTLEMENTS, "198.51.100.4")).statusCode).toBe(200);
    });

    it("refuses a NUL in the query on both reads", async () => {
      for (const url of [SETTLEMENTS, MED_ORGANISATIONS]) {
        const res = await search(url, "198.51.100.5", "Мос\0ква");
        expect(res.statusCode, url).toBe(400);
      }
    });
  },
);
