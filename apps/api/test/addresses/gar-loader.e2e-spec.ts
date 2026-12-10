import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import { GAR_FIXTURE_DIR, loadGarArchive } from "@ds/db/seed/gar";
import { clearGarFixture, GAR_FIXTURE_FIAS_IDS } from "./gar-fixture-rows.js";

// ADR-0016 design §2.15 (#4603) — the GAR loader over a real Postgres, on the
// committed fixture cut in GAR's own XML shape (no network fetch).
//
// Acceptance: a second run on the same input changes nothing (0 inserted /
// 0 updated); a refresh archive inserts, updates and retires; a retired
// settlement is stamped, never deleted, and comes back when GAR shows it
// active again; a partial archive never retires the regions it does not hold.
describe.skipIf(!process.env.DATABASE_URL)("GAR loader (e2e)", () => {
  let handle: DrizzleHandle;

  async function settlementRow(fiasId: string) {
    const res = await handle.pool.query<{
      title: string;
      kind: string;
      retired: boolean;
      region_title: string;
    }>(
      `SELECT s.title, s.kind, s.retired_at IS NOT NULL AS retired, r.title AS region_title
         FROM settlements s JOIN regions r ON r.id = s.region_id
        WHERE s.fias_id = $1`,
      [fiasId],
    );
    return res.rows[0];
  }

  beforeAll(async () => {
    handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
    await clearGarFixture(handle.pool);
  });

  afterAll(async () => {
    await clearGarFixture(handle.pool);
    await handle.pool.end();
  });

  it("fills both tables on the first run, then a second run on the same input changes nothing", async () => {
    const first = await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
    expect(first).toEqual({
      regionCodes: ["15", "16", "50", "77", "86", "99"],
      skippedRegionCodes: ["80"],
      regions: { inserted: 6, updated: 0 },
      settlements: { inserted: 12, updated: 0, retired: 0 },
    });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.korolev)).toEqual({
      title: "Королёв",
      kind: "г",
      retired: false,
      region_title: "Московская область",
    });
    // The federal city is its own region's settlement.
    expect(
      (await settlementRow(GAR_FIXTURE_FIAS_IDS.moscow))?.region_title,
    ).toBe("Москва");
    // The real export writes dotted types («г.», «д.»): the kind is stored
    // without the dot, and a federal city with no level-5/6 objects loads too.
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.baikonur)).toEqual({
      title: "Байконур",
      kind: "г",
      retired: false,
      region_title: "Байконур",
    });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.sosnovka)).toEqual({
      title: "Сосновка",
      kind: "д",
      retired: false,
      region_title: "Ханты-Мансийский автономный округ — Югра",
    });

    const second = await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
    expect(second).toEqual({
      regionCodes: ["15", "16", "50", "77", "86", "99"],
      skippedRegionCodes: ["80"],
      regions: { inserted: 0, updated: 0 },
      settlements: { inserted: 0, updated: 0, retired: 0 },
    });
  });

  it("a refresh inserts, updates and retires within the loaded regions only, and is itself idempotent", async () => {
    const refresh = await loadGarArchive(handle.db, GAR_FIXTURE_DIR.refresh);
    expect(refresh).toEqual({
      regionCodes: ["50"],
      skippedRegionCodes: [],
      regions: { inserted: 0, updated: 0 },
      settlements: { inserted: 1, updated: 1, retired: 1 },
    });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.novoeSelo)).toMatchObject({
      title: 'Новое "Село"',
      retired: false,
    });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.oktyabrsky)).toMatchObject({
      kind: "пгт",
    });
    // Retired, not deleted.
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.ivanovka)).toMatchObject({
      retired: true,
    });
    // Regions 16 and 77 were not in the archive: nothing of theirs retires.
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.kazan)).toMatchObject({
      retired: false,
    });

    expect(await loadGarArchive(handle.db, GAR_FIXTURE_DIR.refresh)).toEqual({
      regionCodes: ["50"],
      skippedRegionCodes: [],
      regions: { inserted: 0, updated: 0 },
      settlements: { inserted: 0, updated: 0, retired: 0 },
    });
  });

  it("a settlement GAR shows active again comes back", async () => {
    const back = await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
    expect(back.settlements).toEqual({ inserted: 0, updated: 2, retired: 1 });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.ivanovka)).toMatchObject({
      retired: false,
    });
    expect(await settlementRow(GAR_FIXTURE_FIAS_IDS.novoeSelo)).toMatchObject({
      retired: true,
    });
  });
});
