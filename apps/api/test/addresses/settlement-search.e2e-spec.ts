import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import { GAR_FIXTURE_DIR, loadGarArchive } from "@ds/db/seed/gar";
import { SettlementSearchResultSchema } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { clearGarFixture, GAR_FIXTURE_FIAS_IDS } from "./gar-fixture-rows.js";

// ADR-0016 design §2.15 (#4603) — the settlement type-ahead read over the real
// stack: Fastify + Postgres + the GAR fixture loaded by the real loader.
// Settlements are found by word prefix and by a misspelling, each with its
// region; a retired settlement is not offered.
describe.skipIf(!process.env.DATABASE_URL)(
  "settlement type-ahead read (e2e)",
  () => {
    let app: NestFastifyApplication;
    let handle: DrizzleHandle;

    beforeAll(async () => {
      handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
      await clearGarFixture(handle.pool);
      await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
      // Retire «Ивановка» the way GAR does: a refresh without it.
      await loadGarArchive(handle.db, GAR_FIXTURE_DIR.refresh);

      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    }, 60_000);

    afterAll(async () => {
      await app?.close();
      await clearGarFixture(handle.pool);
      await handle.pool.end();
    });

    async function search(q: string, extra = "") {
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/settlements/search?q=${encodeURIComponent(q)}${extra}`,
      });
      expect(res.statusCode).toBe(200);
      return SettlementSearchResultSchema.parse(res.json()).items;
    }

    it("finds a settlement by the prefix of its title, with its region", async () => {
      const items = await search("Корол");
      const korolev = items.find(
        (i) => i.fiasId === GAR_FIXTURE_FIAS_IDS.korolev,
      );
      expect(korolev).toMatchObject({
        title: "Королёв",
        kind: "г",
        region: {
          fiasId: GAR_FIXTURE_FIAS_IDS.moscowOblast,
          title: "Московская область",
        },
      });
    });

    it("finds by the prefix of a later word and folds «ё»", async () => {
      const byWord = await search("челн");
      expect(byWord.map((i) => i.fiasId)).toContain(
        GAR_FIXTURE_FIAS_IDS.naberezhnyeChelny,
      );
      const folded = await search("королев");
      expect(folded.map((i) => i.fiasId)).toContain(
        GAR_FIXTURE_FIAS_IDS.korolev,
      );
    });

    it("finds by a misspelling", async () => {
      const items = await search("Казнь");
      const kazan = items.find((i) => i.fiasId === GAR_FIXTURE_FIAS_IDS.kazan);
      expect(kazan?.region.title).toBe("Республика Татарстан");
      const zelenograd = await search("Зеленаград");
      expect(zelenograd.map((i) => i.fiasId)).toContain(
        GAR_FIXTURE_FIAS_IDS.zelenograd,
      );
    });

    it("ranks prefix matches above similar spellings and honours the limit", async () => {
      const items = await search("Моск", "&limit=1");
      expect(items).toHaveLength(1);
      expect(items[0]?.title.toLowerCase().startsWith("моск")).toBe(true);
    });

    it("matches LIKE wildcards in the query literally", async () => {
      expect(await search("%")).toEqual([]);
      expect(await search("_")).toEqual([]);
    });

    it("does not offer a retired settlement", async () => {
      const items = await search("Ивановка");
      expect(items.map((i) => i.fiasId)).not.toContain(
        GAR_FIXTURE_FIAS_IDS.ivanovka,
      );
    });

    it("refuses an empty or over-long query and has no mutating route", async () => {
      for (const url of [
        "/v1/public/settlements/search",
        "/v1/public/settlements/search?q=%20",
        `/v1/public/settlements/search?q=${"а".repeat(101)}`,
        "/v1/public/settlements/search?q=a&limit=0",
      ]) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode, url).toBe(400);
      }
      const post = await app.inject({
        method: "POST",
        url: "/v1/public/settlements/search",
        payload: {},
      });
      expect(post.statusCode).toBe(404);
    });
  },
);
