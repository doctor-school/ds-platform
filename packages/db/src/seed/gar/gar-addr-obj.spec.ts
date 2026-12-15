import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import {
  garRegionTitle,
  garShortType,
  readGarRegions,
  scanGarObjects,
  type GarRegionBatch,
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

/** Runs `use` over an archive root whose one region folder (50) holds `xml`. */
async function withRegionFile<T>(
  xml: string,
  use: (root: string) => Promise<T>,
): Promise<T> {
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
    return await use(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
    const folders = await collect(readGarRegions(GAR_FIXTURE_DIR.initial));
    const regions = folders.filter(
      (f): f is GarRegionBatch => !("skipped" in f),
    );
    const byCode = new Map(regions.map((r) => [r.regionCode, r]));
    expect([...byCode.keys()].sort()).toEqual([
      "15",
      "16",
      "50",
      "77",
      "86",
      "99",
    ]);

    const moscowOblast = byCode.get("50")!;
    expect(moscowOblast.region).toEqual({
      fiasId: "29251dcf-00a1-4e34-98d4-5c47484a36d4",
      title: "Московская область",
    });
    // Levels 5 (city) and 6 (populated place) only; a historic version
    // (ISACTUAL=0), an inactive object (ISACTIVE=0) and the level-3 municipal
    // district are not settlements. The kind is GAR's short type without its
    // trailing dot («г.» → «г», «д.» → «д»).
    expect(
      moscowOblast.settlements.map((s) => `${s.kind} ${s.title}`).sort(),
    ).toEqual(["г Королёв", "д Ивановка", "рп Октябрьский"]);

    // A federal city (`г.` at level 1) is a subject AND a settlement of itself.
    const moscow = byCode.get("77")!;
    expect(moscow.region.title).toBe("Москва");
    expect(
      moscow.settlements.map((s) => `${s.fiasId} ${s.kind} ${s.title}`).sort(),
    ).toEqual([
      "0c5b2444-70a0-4932-980c-b4dc0d3f02b5 г Москва",
      "ec44c0ee-bf24-41c8-9e1c-76136ab05cbf г Зеленоград",
    ]);
    // A federal city with no level-5/6 object of its own still loads.
    const baikonur = byCode.get("99")!;
    expect(baikonur.region.title).toBe("Байконур");
    expect(baikonur.settlements).toEqual([
      {
        fiasId: baikonur.region.fiasId,
        title: "Байконур",
        kind: "г",
      },
    ]);

    expect(byCode.get("16")!.region.title).toBe("Республика Татарстан");
    expect(byCode.get("15")!.region.title).toBe(
      "Республика Северная Осетия — Алания",
    );
    const yugra = byCode.get("86")!;
    expect(yugra.region.title).toBe("Ханты-Мансийский автономный округ — Югра");
    // The same type with and without its dot lands as one kind.
    expect(yugra.settlements.map((s) => `${s.kind} ${s.title}`).sort()).toEqual(
      ["г Сургут", "д Берёзовка", "д Сосновка"],
    );
  });

  it("skips a region folder holding only retired objects and reports it", async () => {
    const folders = await collect(readGarRegions(GAR_FIXTURE_DIR.initial));
    expect(folders.filter((f) => "skipped" in f)).toEqual([
      { regionCode: "80", skipped: true },
    ]);
  });

  it("composes the region display title from GAR NAME and TYPENAME", () => {
    // The real export: lower-case dotted short types.
    const real: [string, string, string][] = [
      ["Адыгея", "респ.", "Республика Адыгея"],
      ["Московская", "обл.", "Московская область"],
      ["Краснодарский", "край", "Краснодарский край"],
      ["Москва", "г.", "Москва"],
      ["Санкт-Петербург", "г.", "Санкт-Петербург"],
      ["Саха (Якутия)", "респ.", "Республика Саха (Якутия)"],
      [
        "Северная Осетия - Алания",
        "респ.",
        "Республика Северная Осетия — Алания",
      ],
      [
        "Чувашская Республика - Чувашия",
        "респ.",
        "Чувашская Республика — Чувашия",
      ],
      // The real 08.12.2026 record: GAR puts the name's second half into
      // TYPENAME, so the hyphen ends NAME and the dash joins the composition.
      ["Чувашская Республика -", "Чувашия", "Чувашская Республика — Чувашия"],
      ["Кабардино-Балкарская", "респ.", "Кабардино-Балкарская Республика"],
      ["Удмуртская", "респ.", "Удмуртская Республика"],
      ["Донецкая Народная", "респ.", "Донецкая Народная Республика"],
      [
        "Кемеровская область - Кузбасс",
        "обл.",
        "Кемеровская область — Кузбасс",
      ],
      [
        "Ханты-Мансийский Автономный округ - Югра",
        "а.окр.",
        "Ханты-Мансийский автономный округ — Югра",
      ],
      ["Ненецкий", "а.окр.", "Ненецкий автономный округ"],
      ["Еврейская", "а.обл.", "Еврейская автономная область"],
    ];
    for (const [name, type, title] of real) {
      expect(garRegionTitle(name, type), `${name} ${type}`).toBe(title);
    }

    // The older upper-case short forms keep working.
    expect(garRegionTitle("Московская", "обл")).toBe("Московская область");
    expect(garRegionTitle("Татарстан", "Респ")).toBe("Республика Татарстан");
    expect(garRegionTitle("Удмуртская", "Респ")).toBe("Удмуртская Республика");
    expect(garRegionTitle("Санкт-Петербург", "г")).toBe("Санкт-Петербург");
    expect(garRegionTitle("Ямало-Ненецкий", "АО")).toBe(
      "Ямало-Ненецкий автономный округ",
    );
    expect(garRegionTitle("Еврейская", "Аобл")).toBe(
      "Еврейская автономная область",
    );
  });

  it("normalises a GAR short type: trimmed, one trailing dot dropped, inner dots kept", () => {
    expect(garShortType("г.")).toBe("г");
    expect(garShortType(" д. ")).toBe("д");
    expect(garShortType("д")).toBe("д");
    expect(garShortType("а.окр.")).toBe("а.окр");
    expect(garShortType("г.о.")).toBe("г.о");
    expect(garShortType("Респ")).toBe("Респ");
  });

  it("#4789: an active level-2 city is a settlement; a level-2 district, «у.» and a retired city are not", async () => {
    const object = (n: number, name: string, type: string, level: string) =>
      `<OBJECT OBJECTGUID="3b1c2d4e-5f60-4718-8a9b-0c1d2e3f4a0${n}" NAME="${name}" TYPENAME="${type}" LEVEL="${level}" ISACTUAL="1" ISACTIVE="1" />`;
    const xml = [
      "<ADDRESSOBJECTS>",
      object(1, "Тестовая", "обл.", "1"),
      object(2, "Тестоград", "г.", "2"),
      object(3, "Пробоград", "г", "2"),
      object(4, "Тестовский", "р-н", "2"),
      object(5, "Пробный", "у.", "2"),
      object(6, "Бывший", "г.", "2").replace('ISACTIVE="1"', 'ISACTIVE="0"'),
      object(7, "Окружной", "г.", "3"),
      "</ADDRESSOBJECTS>",
    ].join("");
    const [folder] = await withRegionFile(xml, (root) =>
      collect(readGarRegions(root)),
    );
    expect(folder).toMatchObject({
      region: { title: "Тестовая область" },
      settlements: [
        { title: "Тестоград", kind: "г" },
        { title: "Пробоград", kind: "г" },
      ],
    });
    expect((folder as GarRegionBatch).settlements).toHaveLength(2);
  });

  it("refuses a region folder without exactly one active subject", async () => {
    const xml =
      '<ADDRESSOBJECTS><OBJECT OBJECTGUID="3b1c2d4e-5f60-4718-8a9b-0c1d2e3f4a02" NAME="Королёв" TYPENAME="г" LEVEL="5" ISACTUAL="1" ISACTIVE="1" /></ADDRESSOBJECTS>';
    await withRegionFile(xml, (root) =>
      expect(collect(readGarRegions(root))).rejects.toThrow(
        /region folder 50: expected exactly one active level-1 subject, found 0/,
      ),
    );
  });
});
