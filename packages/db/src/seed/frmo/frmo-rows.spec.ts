import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readCsvRecords } from "./csv.js";
import { FRMO_COLUMNS, frmoAddress, type FrmoSource } from "./frmo-rows.js";

// ADR-0016 design §2.16 (#4605) — reading FRMO's CSV; the loader itself is
// proven over a real Postgres in `apps/api/test/med-organisations`.

async function parse(content: string): Promise<string[][]> {
  const dir = await mkdtemp(join(tmpdir(), "frmo-csv-"));
  try {
    const path = join(dir, "x.csv");
    await writeFile(path, content);
    const records: string[][] = [];
    for await (const batch of readCsvRecords(path)) records.push(...batch);
    return records;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("FRMO CSV reader", () => {
  it("reads quotes, separators and line breaks inside a field, with and without a BOM", async () => {
    const expected = [
      ["a", "b"],
      ['ООО "Ёлка"; филиал\n2', ""],
      ["", "x"],
    ];
    const content = 'a;b\r\n"ООО ""Ёлка""; филиал\n2";""\r\n;x';
    expect(await parse(content)).toEqual(expected);
    expect(await parse(`\uFEFF${content}\n`)).toEqual(expected);
  });

  it("keeps characters and fields whole across the chunks of a large file", async () => {
    const name = "я".repeat(333);
    const rows = Array.from({ length: 5000 }, (_, i) => `"${name}${i}";${i}`);
    const records = await parse(rows.join("\n"));
    expect(records).toHaveLength(5000);
    expect(records.every((r, i) => r[0] === `${name}${i}`)).toBe(true);
  });

  it("refuses text after a closing quote and a file that ends inside a field", async () => {
    await expect(parse('a\n"b"c;d\n')).rejects.toThrow("line 2");
    await expect(parse('a;"b')).rejects.toThrow("cut short");
  });
});

describe("FRMO address line", () => {
  const address = (fields: Partial<FrmoSource>) =>
    frmoAddress({
      ...(Object.fromEntries(FRMO_COLUMNS.map((c) => [c, ""])) as FrmoSource),
      ...fields,
    });

  it("joins what is filled and is empty below the region", () => {
    expect(
      address({
        addrRegionName: "Область",
        areaName: "Место",
        prefixArea: "с",
        streetName: "Первая",
        prefixStreet: "ул",
        house: "5А",
        building: "корп. 2",
        struct: "1",
      }),
    ).toBe("Область, с Место, ул Первая, д. 5А, корп. 2, стр. 1");
    expect(address({ addrRegionName: "Область" })).toBeNull();
    expect(
      address({
        addrRegionName: "г Город",
        areaName: "Город",
        prefixArea: "г",
      }),
    ).toBe("г Город");
  });
});
