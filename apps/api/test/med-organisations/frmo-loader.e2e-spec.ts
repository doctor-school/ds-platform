import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import { FRMO_COLUMNS, loadFrmoFile } from "@ds/db/seed/frmo";
import { GAR_FIXTURE_DIR, loadGarArchive } from "@ds/db/seed/gar";
import { clearGarFixture } from "../addresses/gar-fixture-rows.js";
import {
  clearFrmoFixture,
  FRMO_BASE,
  FRMO_HEADER,
  FRMO_PLACES,
  frmoCsv,
  frmoOid,
  insertExtraSettlements,
  withCsvFile,
  type FrmoRecord,
} from "./frmo-fixture.js";

// ADR-0016 design §2.16 (#4605) — the FRMO loader over a real Postgres, on an
// invented register in FRMO's own CSV shape (no network fetch).
describe.skipIf(!process.env.DATABASE_URL)("FRMO loader (e2e)", () => {
  let handle: DrizzleHandle;

  // The loader refuses a file that misses over 1 % of the book, so retiring one
  // absent organisation needs a book of more than a hundred.
  const FILLER: FrmoRecord[] = Array.from({ length: 200 }, (_, i) => ({
    oid: frmoOid(1000 + i),
    nameFull: `ВЫДУМАННЫЙ КАБИНЕТ ${i}`,
    nameShort: `Выдуманный кабинет ${i}`,
  }));
  const BASE = [...FRMO_BASE, ...FILLER];
  const replace = (n: number, change: Record<string, string>) =>
    BASE.map((r) => (r.oid === frmoOid(n) ? { ...r, ...change } : r));

  const load = (records: readonly FrmoRecord[]) =>
    withCsvFile(frmoCsv(records), (path) => loadFrmoFile(handle.db, path));

  async function row(n: number) {
    const res = await handle.pool.query<Record<string, unknown>>(
      `SELECT m.title, m.short_title, m.inn, m.ogrn, m.type, m.address,
              m.retired_at IS NOT NULL AS retired,
              s.title AS settlement, s.kind, p.frmo_id AS parent
         FROM med_organisations m
         LEFT JOIN settlements s ON s.id = m.settlement_id
         LEFT JOIN med_organisations p ON p.id = m.parent_id
        WHERE m.frmo_id = $1`,
      [frmoOid(n)],
    );
    return res.rows[0];
  }

  /** Every stored value of the book, `updated_at` included. */
  async function book() {
    const res = await handle.pool.query(
      `SELECT * FROM med_organisations ORDER BY frmo_id`,
    );
    return res.rows;
  }

  beforeAll(async () => {
    handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
    await clearFrmoFixture(handle.pool);
    await clearGarFixture(handle.pool);
    await loadGarArchive(handle.db, GAR_FIXTURE_DIR.initial);
    await insertExtraSettlements(handle.pool);
  });

  afterAll(async () => {
    await clearFrmoFixture(handle.pool);
    await clearGarFixture(handle.pool);
    await handle.pool.end();
  });

  it("loads the register and reports each settlement rule and the parents", async () => {
    expect(await load(BASE)).toEqual({
      rows: { total: 209, closed: 1 },
      organisations: { inserted: 209, updated: 0, retired: 0 },
      settlements: { byCode: 3, byCityRegion: 1, byName: 2, unresolved: 202 },
      parents: { set: 1, outsideFile: 1 },
    });
    expect(await row(1)).toEqual({
      title:
        'ГОСУДАРСТВЕННОЕ БЮДЖЕТНОЕ УЧРЕЖДЕНИЕ "ЛУННАЯ КЛИНИКО-ДИАГНОСТИЧЕСКАЯ БОЛЬНИЦА № 7"',
      short_title: 'ГБУ "Лунная КДБ № 7"',
      inn: "0000000001",
      ogrn: "0000000000001",
      type: "Городская больница",
      address: "Московская область, г Королёв, ул Лунная, д. 5, корп. 2",
      retired: false,
      settlement: "Королёв",
      kind: "г",
      parent: null,
    });
  });

  it("a region that is itself a city is the settlement; a blank kind falls back to the subject kind", async () => {
    expect(await row(3)).toMatchObject({
      settlement: "Москва",
      type: "Фармацевтическая организация",
      address: "г. Москва, вн.тер.г. муниципальный округ Небывалый, д. 1",
    });
  });

  it("finds the settlement by its name in the region, a city preferred; an ambiguous name stays empty with its address", async () => {
    expect(await row(4)).toMatchObject({
      settlement: "Октябрьский",
      kind: "рп",
    });
    expect(await row(6)).toMatchObject({ settlement: "Тройное", kind: "г" });
    expect(await row(5)).toMatchObject({
      settlement: null,
      address: "Московская область, с Двойное, д. 3",
    });
    expect(await row(7)).toMatchObject({
      settlement: null,
      address: null,
      short_title: null,
    });
  });

  it("links a parent by its oid, one later in the file too; a parent outside the file stays empty", async () => {
    expect((await row(4))?.parent).toBe(frmoOid(6));
    expect((await row(5))?.parent).toBeNull();
  });

  it("a second run on the same file changes nothing", async () => {
    const before = await book();
    const again = await load(BASE);
    expect(again.organisations).toEqual({
      inserted: 0,
      updated: 0,
      retired: 0,
    });
    expect(await book()).toEqual(before);
  });

  it("updates, retires a closed and an absent organisation, and takes both back", async () => {
    const changed = replace(2, { nameShort: "Звёздная поликлиника" })
      .map((r) =>
        r.oid === frmoOid(6) ? { ...r, deleteDate: "01.12.2026" } : r,
      )
      .filter((r) => r.oid !== frmoOid(7));
    expect((await load(changed)).organisations).toEqual({
      inserted: 0,
      updated: 1,
      retired: 2,
    });
    expect(await row(2)).toMatchObject({ short_title: "Звёздная поликлиника" });
    expect(await row(6)).toMatchObject({ retired: true });
    expect(await row(7)).toMatchObject({ retired: true });
    expect((await load(changed)).organisations).toEqual({
      inserted: 0,
      updated: 0,
      retired: 0,
    });

    expect((await load(BASE)).organisations).toEqual({
      inserted: 0,
      updated: 3,
      retired: 0,
    });
    expect(await row(6)).toMatchObject({ retired: false });
    expect(await row(7)).toMatchObject({ retired: false });
  });

  it("counts a changed parent as an update", async () => {
    const moved = replace(4, { parentId: frmoOid(1) });
    expect((await load(moved)).organisations).toEqual({
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    expect((await row(4))?.parent).toBe(frmoOid(1));
    // Once, when its own fields change in the same run.
    const back = replace(4, { nameShort: "Амбулатория" });
    expect((await load(back)).organisations.updated).toBe(1);
    expect((await load(BASE)).organisations.updated).toBe(1);
  });

  it("refuses a defective or partial file and leaves the book as it was", async () => {
    const before = await book();
    const whole = frmoCsv(BASE);
    const utf8 = Buffer.from(whole, "utf8");
    const refused: [string, string | Buffer, RegExp][] = [
      ["empty", "", /no records/],
      ["header only", frmoCsv([]), /no records/],
      [
        "cut inside a field",
        whole.slice(0, -60),
        /quoted field|has \d+ fields/,
      ],
      [
        "cut between fields",
        whole.slice(0, whole.lastIndexOf('"";"";') + 2),
        /fields/,
      ],
      ["cut between records", frmoCsv(BASE.slice(0, 150)), /partial/],
      [
        "cut inside a character",
        utf8.subarray(0, 900 + oddCut(utf8, 900)),
        /./,
      ],
      [
        "no oid",
        frmoCsv([...BASE, { oid: "", nameFull: "X" }]),
        /without an oid/,
      ],
      ...FRMO_COLUMNS.map((name): [string, string, RegExp] => [
        `no column ${name}`,
        frmoCsv(
          BASE,
          FRMO_HEADER.filter((c) => c !== name),
        ),
        new RegExp(`no column ${name}`),
      ]),
    ];
    for (const [what, content, message] of refused) {
      await expect(
        withCsvFile(content, (path) => loadFrmoFile(handle.db, path)),
        what,
      ).rejects.toThrow(message);
    }
    expect(await book()).toEqual(before);
  });

  it("matches a place name only with a settlement its type allows", async () => {
    const places = FRMO_PLACES.map(([prefixArea, areaName], i) => ({
      oid: frmoOid(2000 + i),
      nameFull: `ВЫДУМАННЫЙ ПУНКТ ${i}`,
      addrRegionId: "50",
      prefixArea,
      areaName,
    }));
    await load([...BASE, ...places]);
    const linked = await Promise.all(
      places.map(async (p, i) => [
        p.prefixArea,
        p.areaName,
        (await row(2000 + i))?.kind,
      ]),
    );
    expect(linked).toEqual(FRMO_PLACES);
  });
});

/** The offset from `at` to the middle of the next two-byte character. */
function oddCut(bytes: Buffer, at: number): number {
  let i = at;
  while ((bytes[i]! & 0xe0) !== 0xc0) i += 1;
  return i + 1 - at;
}
