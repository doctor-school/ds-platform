import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import { loadFrmoFile } from "@ds/db/seed/frmo";
import { GAR_FIXTURE_DIR, loadGarArchive } from "@ds/db/seed/gar";
import { MedOrganisationSearchResultSchema } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import {
  clearGarFixture,
  GAR_FIXTURE_FIAS_IDS as GAR,
} from "../addresses/gar-fixture-rows.js";
import {
  clearFrmoFixture,
  FRMO_BASE,
  frmoCsv,
  insertExtraSettlements,
  withCsvFile,
} from "./frmo-fixture.js";

// ADR-0016 design §2.16 (#4605) — the medical organisation type-ahead read over
// the real stack: Fastify + Postgres + the invented register loaded by the real
// loader.
describe.skipIf(!process.env.DATABASE_URL)(
  "medical organisation type-ahead read (e2e)",
  () => {
    let app: NestFastifyApplication;
    let handle: DrizzleHandle;

    beforeAll(async () => {
      handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
      await clearFrmoFixture(handle.pool);
      await clearGarFixture(handle.pool);
      await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
      await insertExtraSettlements(handle.pool);
      await withCsvFile(frmoCsv(FRMO_BASE), (path) =>
        loadFrmoFile(handle.db, path),
      );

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
      await clearFrmoFixture(handle.pool);
      await clearGarFixture(handle.pool);
      await handle.pool.end();
    });

    async function search(q: string, filter: Record<string, string> = {}) {
      const res = await app.inject({
        method: "GET",
        url: "/v1/public/med-organisations/search",
        query: { q, ...filter },
      });
      expect(res.statusCode).toBe(200);
      return MedOrganisationSearchResultSchema.parse(res.json()).items;
    }
    const names = (items: { title: string; shortTitle: string | null }[]) =>
      items.map((i) => i.shortTitle ?? i.title);

    async function idOf(table: "settlements" | "regions", fiasId: string) {
      const res = await handle.pool.query<{ id: string }>(
        `SELECT id FROM ${table} WHERE fias_id = $1`,
        [fiasId],
      );
      return res.rows[0]!.id;
    }

    it("finds an organisation by the beginning of a word of the short name, with its settlement and region", async () => {
      const [first] = await search("Звёздная пол");
      expect(first).toMatchObject({
        title: "ООО «ЗВЁЗДНАЯ ПОЛИКЛИНИКА»",
        shortTitle: "ООО «Звёздная поликлиника»",
        type: "Поликлиника",
        address: "г. Москва, г Зеленоград",
        settlement: {
          fiasId: GAR.zelenograd,
          title: "Зеленоград",
          region: { fiasId: GAR.moscow, title: "Москва" },
        },
      });
    });

    it("finds by the full name, whatever the punctuation, case and «ё»", async () => {
      for (const q of [
        "клинико-диагностическая больница №7",
        "ДИАГНОСТИЧЕСКАЯ БОЛЬНИЦА № 7",
        'гбу "лунная кдб 7',
      ]) {
        expect(names(await search(q)), q).toContain('ГБУ "Лунная КДБ № 7"');
      }
      expect(names(await search("звездная"))).toContain(
        "ООО «Звёздная поликлиника»",
      );
    });

    it("finds by a misspelling within a settlement", async () => {
      const settlementId = await idOf("settlements", GAR.korolev);
      expect(names(await search("Луная КДП", { settlementId }))).toEqual([
        'ГБУ "Лунная КДБ № 7"',
      ]);
      expect(names(await search("Звездная", { settlementId }))).toEqual([]);
    });

    it("filters by region", async () => {
      const everywhere = names(await search("Лунная"));
      expect(everywhere).toContain("Лунная поликлиника Казанская");
      expect(everywhere).toContain('ГБУ "Лунная КДБ № 7"');
      const regionId = await idOf("regions", GAR.tatarstan);
      expect(names(await search("Лунная", { regionId }))).toEqual([
        "Лунная поликлиника Казанская",
      ]);
    });

    it("puts names that begin with the query first and honours the limit", async () => {
      expect(names(await search("Лунная", { limit: "1" }))).toEqual([
        "Лунная поликлиника Казанская",
      ]);
    });

    it("returns an organisation of unknown settlement, with its address", async () => {
      const [item] = await search("ФАП Двусмысленный");
      expect(item).toMatchObject({
        settlement: null,
        address: "Московская область, с Двойное, д. 3",
      });
    });

    it("does not offer a retired organisation and reads LIKE wildcards literally", async () => {
      expect(names(await search("Лунная лечебница"))).not.toContain(
        "Лунная лечебница закрытая",
      );
      expect(await search("%")).toEqual([]);
      expect(await search("_")).toEqual([]);
    });

    it("refuses a bad query and has no mutating route", async () => {
      const url = "/v1/public/med-organisations/search";
      for (const query of [
        {},
        { q: " " },
        { q: "а".repeat(201) },
        { q: "а", limit: "0" },
        { q: "а", settlementId: "1" },
        { q: "а", regionId: "1" },
      ]) {
        const res = await app.inject({ method: "GET", url, query });
        expect(res.statusCode, JSON.stringify(query)).toBe(400);
      }
      const post = await app.inject({ method: "POST", url, payload: {} });
      expect(post.statusCode).toBe(404);
    });
  },
);
