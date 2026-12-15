import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { GAR_FIXTURE_FIAS_IDS as GAR } from "../addresses/gar-fixture-rows.js";

// ADR-0016 design §2.16 (#4605) — an INVENTED register in FRMO's own CSV shape
// (its full header, quoting and BOM). No real organisation is in it. Places come
// from the committed GAR fixture.

const HEADER =
  "id;oid;oldOid;nameFull;nameShort;parentId;medicalSubjectId;medicalSubjectName;inn;kpp;ogrn;regionId;regionName;organizationType;moDeptId;moDeptName;founder;deleteDate;deleteReason;createDate;modifyDate;moLevel;moAgencyKindId;moAgencyKind;profileAgencyKindId;profileAgencyKind;postIndex;cadastralNumber;latitude;longtitude;fiasVersion;aoidArea;aoidStreet;houseid;addrRegionId;addrRegionName;territoryCode;isFederalCity;areaName;prefixArea;streetName;prefixStreet;house;building;struct;parentOspOid;ospOid;childrenOspOid".split(
    ";",
  );

export type FrmoRecord = { oid: string } & Record<string, string>;

const OID = "9.9.4605.";
export const frmoOid = (n: number): string => `${OID}${n}`;

export function frmoCsv(
  records: readonly FrmoRecord[],
  columns: readonly string[] = HEADER,
): string {
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  return (
    "\uFEFF" +
    [
      columns.join(";"),
      ...records.map((r) => columns.map((c) => quote(r[c] ?? "")).join(";")),
    ].join("\r\n") +
    "\r\n"
  );
}
export const FRMO_HEADER: readonly string[] = HEADER;

const oblast = { addrRegionId: "50", addrRegionName: "Московская область" };
const moscow = { addrRegionId: "77", addrRegionName: "г. Москва" };

/**
 * The base register. Records 1–2 resolve by FIAS code and so tie subject codes
 * 50 and 77 to their regions for the other rules.
 */
export const FRMO_BASE: readonly FrmoRecord[] = [
  {
    oid: frmoOid(1),
    nameFull:
      'ГОСУДАРСТВЕННОЕ БЮДЖЕТНОЕ УЧРЕЖДЕНИЕ "ЛУННАЯ КЛИНИКО-ДИАГНОСТИЧЕСКАЯ БОЛЬНИЦА № 7"',
    nameShort: 'ГБУ "Лунная КДБ № 7"',
    inn: "0000000001",
    ogrn: "0000000000001",
    moAgencyKind: "Городская больница",
    medicalSubjectName: "Медицинская организация",
    ...oblast,
    aoidArea: GAR.korolev.toUpperCase(),
    areaName: "Королёв",
    prefixArea: "г",
    streetName: "Лунная",
    prefixStreet: "ул",
    house: "5",
    building: "2",
  },
  {
    oid: frmoOid(2),
    nameFull: "ООО «ЗВЁЗДНАЯ ПОЛИКЛИНИКА»",
    nameShort: "ООО «Звёздная поликлиника»",
    moAgencyKind: "Поликлиника",
    ...moscow,
    aoidArea: GAR.zelenograd,
    areaName: "Зеленоград",
    prefixArea: "г",
  },
  {
    // An inner-city district: its code is not in the book, the region is a city.
    oid: frmoOid(3),
    nameFull: "АПТЕКА ВЫДУМАННАЯ",
    nameShort: "Аптека Выдуманная",
    medicalSubjectName: "Фармацевтическая организация",
    ...moscow,
    aoidArea: "00000000-0000-4000-8000-000000004605",
    areaName: "муниципальный округ Небывалый",
    prefixArea: "вн.тер.г.",
    house: "д. 1",
  },
  {
    // The only active «Октябрьский» of the region. The parent stands later in
    // the file.
    oid: frmoOid(4),
    nameFull: "АМБУЛАТОРИЯ ВЫМЫШЛЕННАЯ",
    nameShort: "Амбулатория Вымышленная",
    ...oblast,
    areaName: "ОКТЯБРЬСКИЙ",
    prefixArea: "рп",
    parentId: frmoOid(6),
  },
  {
    // Two villages of one name: which of them is unknown.
    oid: frmoOid(5),
    nameFull: "ФАП ДВУСМЫСЛЕННЫЙ",
    nameShort: "ФАП Двусмысленный",
    ...oblast,
    areaName: "Двойное",
    prefixArea: "с",
    house: "3",
    parentId: "9.9.4605.404",
  },
  {
    // A city and a village of one name: the city.
    oid: frmoOid(6),
    nameFull: "СТАЦИОНАР ПРИДУМАННЫЙ",
    nameShort: "Стационар Придуманный",
    ...oblast,
    areaName: "Тройное",
    prefixArea: "г.о.",
  },
  {
    // No place at all.
    oid: frmoOid(7),
    nameFull: "САНАТОРИЙ БЕЗАДРЕСНЫЙ",
    nameShort: "",
    ...oblast,
  },
  {
    oid: frmoOid(8),
    nameFull: "ЛУННАЯ ЛЕЧЕБНИЦА ЗАКРЫТАЯ",
    nameShort: "Лунная лечебница закрытая",
    deleteDate: "01.02.2020",
    deleteReason: "Ликвидация",
    ...oblast,
    aoidArea: GAR.korolev,
  },
  {
    oid: frmoOid(9),
    nameFull: "ЛУННАЯ ПОЛИКЛИНИКА КАЗАНСКАЯ",
    nameShort: "Лунная поликлиника Казанская",
    addrRegionId: "16",
    addrRegionName: "Республика Татарстан",
    aoidArea: GAR.kazan,
  },
];

/**
 * What an address's type and place name (both as FRMO writes them, region 50)
 * must be linked to: the settlement's kind, or null for an empty link.
 */
export const FRMO_PLACES: readonly [
  prefixArea: string,
  areaName: string,
  kind: string | null,
][] = [
  // A city is never a village, even the only place of that name.
  ["г", "Лунево", null],
  ["Г.", "Звёздный", "г"],
  // A city district: urban kinds only, the city first.
  ["г.о.", "Лунево", null],
  ["г.о.", "Звездный", "г"],
  ["м.о.", "Кедровый", "пгт"],
  // … its name may carry the type of its centre, which must then hold.
  ["г.о.", "город Звёздный", "г"],
  ["г.о.", "ЗАТО город Звёздный", "г"],
  ["м.о.", "город-курорт Звёздный", "г"],
  ["г.о.", "Город-герой Звёздный", "г"],
  ["г.о.", "город областного значения Звёздный", "г"],
  ["г.о.", "город Кедровый", null],
  ["г.п.", "посёлок Звёздный", "рп"],
  ["г.п.", "рабочий поселок Звёздный", "рп"],
  ["г.п.", "поселок городского типа Кедровый", "пгт"],
  ["г.о.", "рабочий поселок (поселок городского типа) Кедровый", "пгт"],
  ["г.п.", "рп. Звёздный", "рп"],
  ["г.п.", "посёлок Парное", null],
  // A district or a territory does not name a settlement.
  ["р-н", "Кедровый", null],
  ["м.р-н", "Кедровый", null],
  ["вн.р-н", "Кедровый", null],
  ["с.п.", "Лунево", null],
  ["тер", "Лунево", null],
  ["мкр.", "Кедровый", null],
  ["межсел.тер.", "Лунево", null],
  // A settlement type: its own kind first, else the only place of that name.
  ["х", "Звёздный", "х"],
  ["рп.", "Звёздный", "рп"],
  ["с", "Лунево", "д"],
  ["с", "Звёздный", null],
  ["", "Звёздный", "г"],
  ["", "Лунево", "д"],
];

/** Settlements the rules need beyond the GAR fixture: one name, several places. */
export const EXTRA_SETTLEMENTS = [
  ["46050000-0000-4000-8000-000000000001", "Двойное", "с", false],
  ["46050000-0000-4000-8000-000000000002", "Двойное", "с", false],
  ["46050000-0000-4000-8000-000000000003", "Тройное", "г", false],
  ["46050000-0000-4000-8000-000000000004", "Тройное", "д", false],
  ["46050000-0000-4000-8000-000000000006", "Лунево", "д", false],
  ["46050000-0000-4000-8000-000000000007", "Звёздный", "г", false],
  ["46050000-0000-4000-8000-000000000008", "Звёздный", "рп", false],
  ["46050000-0000-4000-8000-000000000009", "Звёздный", "х", false],
  ["46050000-0000-4000-8000-000000000010", "Кедровый", "пгт", false],
  ["46050000-0000-4000-8000-000000000011", "Парное", "пгт", false],
  ["46050000-0000-4000-8000-000000000012", "Парное", "рп", false],
  // Retired: does not make «Октябрьский» ambiguous.
  ["46050000-0000-4000-8000-000000000005", "Октябрьский", "п", true],
] as const;

export async function insertExtraSettlements(pool: pg.Pool): Promise<void> {
  for (const [fiasId, title, kind, retired] of EXTRA_SETTLEMENTS) {
    await pool.query(
      `INSERT INTO settlements (fias_id, title, kind, region_id, retired_at)
       SELECT $1, $2, $3, id, CASE WHEN $4 THEN now() END
         FROM regions WHERE fias_id = $5`,
      [fiasId, title, kind, retired, GAR.moscowOblast],
    );
  }
}

/** Removes the fixture's own rows and nothing else. */
export async function clearFrmoFixture(pool: pg.Pool): Promise<void> {
  await pool.query(`DELETE FROM med_organisations WHERE frmo_id LIKE $1`, [
    `${OID}%`,
  ]);
}

/** Writes `content` to a file of its own for the duration of `use`. */
export async function withCsvFile<T>(
  content: string | Buffer,
  use: (path: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "frmo-"));
  try {
    const path = join(dir, "frmo.csv");
    await writeFile(path, content);
    return await use(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
