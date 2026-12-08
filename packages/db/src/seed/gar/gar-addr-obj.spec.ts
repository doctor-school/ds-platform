import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import {
  garRegionTitle,
  readGarRegions,
  scanGarObjects,
} from "./gar-addr-obj.js";
import { GAR_FIXTURE_DIR } from "./fixture.js";

// ADR-0016 design §2.15 (#4603) — the GAR address-object reader over the
// committed fixture, which is cut in GAR's own XML shape (per-region folders,
// `AS_ADDR_OBJ_<date>_<guid>.XML`, `<OBJECT …/>` records).

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

describe("GAR address-object reader", () => {
  it("scans OBJECT records across chunk boundaries and unescapes attribute values", async () => {
    const xml =
      '<?xml version="1.0" encoding="utf-8"?><ADDRESSOBJECTS>' +
      '<OBJECT OBJECTGUID="a" NAME="Новое &quot;Село&quot; &amp; Ко" LEVEL="6" />' +
      '<OBJECT OBJECTGUID="b" NAME="Б" LEVEL="5"/></ADDRESSOBJECTS>';
    // 7-byte chunks split both tags and a two-byte Cyrillic character.
    const bytes = Buffer.from(xml, "utf8");
    const chunks: Buffer[] = [];
    for (let i = 0; i < bytes.length; i += 7)
      chunks.push(bytes.subarray(i, i + 7));
    const objects = await collect(scanGarObjects(Readable.from(chunks)));
    expect(objects).toEqual([
      { OBJECTGUID: "a", NAME: 'Новое "Село" & Ко', LEVEL: "6" },
      { OBJECTGUID: "b", NAME: "Б", LEVEL: "5" },
    ]);
  });

  it("reads one region per region folder with its actual, active settlements only", async () => {
    const regions = await collect(readGarRegions(GAR_FIXTURE_DIR.initial));
    const byCode = new Map(regions.map((r) => [r.regionCode, r]));
    expect([...byCode.keys()].sort()).toEqual(["16", "50", "77"]);

    const moscowOblast = byCode.get("50")!;
    expect(moscowOblast.region).toEqual({
      fiasId: "29251dcf-00a1-4e34-98d4-5c47484a36d4",
      title: "Московская область",
    });
    // Levels 5 (city) and 6 (populated place) only; a historic version
    // (ISACTUAL=0), an inactive object (ISACTIVE=0) and the level-3 municipal
    // district are not settlements.
    expect(
      moscowOblast.settlements.map((s) => `${s.kind} ${s.title}`).sort(),
    ).toEqual(["г Королёв", "д Ивановка", "рп Октябрьский"]);

    // A federal city is a subject (level 1) AND a settlement of itself.
    const moscow = byCode.get("77")!;
    expect(moscow.region.title).toBe("Москва");
    expect(moscow.settlements.map((s) => s.fiasId).sort()).toEqual([
      "0c5b2444-70a0-4932-980c-b4dc0d3f02b5",
      "ec44c0ee-bf24-41c8-9e1c-76136ab05cbf",
    ]);

    expect(byCode.get("16")!.region.title).toBe("Республика Татарстан");
  });

  it("composes the region display title from GAR NAME and TYPENAME", () => {
    expect(garRegionTitle("Московская", "обл")).toBe("Московская область");
    expect(garRegionTitle("Краснодарский", "край")).toBe("Краснодарский край");
    expect(garRegionTitle("Татарстан", "Респ")).toBe("Республика Татарстан");
    expect(garRegionTitle("Удмуртская", "Респ")).toBe("Удмуртская Республика");
    expect(garRegionTitle("Санкт-Петербург", "г")).toBe("Санкт-Петербург");
    expect(garRegionTitle("Ямало-Ненецкий", "АО")).toBe(
      "Ямало-Ненецкий автономный округ",
    );
    expect(
      garRegionTitle("Ханты-Мансийский Автономный округ - Югра", "АО"),
    ).toBe("Ханты-Мансийский Автономный округ - Югра");
    expect(garRegionTitle("Еврейская", "Аобл")).toBe(
      "Еврейская автономная область",
    );
    expect(garRegionTitle("Чувашская Республика -", "Чувашия")).toBe(
      "Чувашская Республика - Чувашия",
    );
  });

  it("refuses a region folder without exactly one active subject", async () => {
    const xml =
      '<ADDRESSOBJECTS><OBJECT OBJECTGUID="3b1c2d4e-5f60-4718-8a9b-0c1d2e3f4a02" NAME="Королёв" TYPENAME="г" LEVEL="5" ISACTUAL="1" ISACTIVE="1" /></ADDRESSOBJECTS>';
    const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = await mkdtemp(join(tmpdir(), "gar-"));
    try {
      await mkdir(join(root, "50"));
      await writeFile(
        join(
          root,
          "50",
          "AS_ADDR_OBJ_20261201_7a5e4c73-9f3a-4e65-b12c-2c9d3e4f5a50.XML",
        ),
        xml,
      );
      await expect(collect(readGarRegions(root))).rejects.toThrow(
        /region folder 50: expected exactly one active level-1 subject, found 0/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
