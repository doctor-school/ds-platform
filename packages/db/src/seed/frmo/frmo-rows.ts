import { readCsvRecords } from "./csv.js";

// ADR-0016 design §2.16 (#4605) — FRMO's CSV → the fields the book keeps.

/** One FRMO record reduced to what the loader writes or resolves by. */
export interface FrmoRow {
  oid: string;
  title: string;
  shortTitle: string | null;
  ogrn: string | null;
  inn: string | null;
  type: string | null;
  address: string | null;
  /** FIAS code of the address's settlement or district, lower-case. */
  areaFiasId: string | null;
  /** Subject-of-the-federation code of the address. */
  regionCode: string | null;
  /** The settlement the address names, or null when it names none. */
  place: FrmoPlace | null;
  /** The parent's `oid`. */
  parentOid: string | null;
  closed: boolean;
}

/** What a settlement must be to match the address's place name. */
export interface FrmoPlace {
  /** The name, folded like `settlements.search_title`. */
  key: string;
  /** The only `settlements.kind` values that may match; null — any. */
  kinds: readonly string[] | null;
  /** The kind that wins when several settlements have the name; null — none. */
  preferred: string | null;
}

/** The columns the loader reads; a file without one of them is refused. */
export const FRMO_COLUMNS = [
  "oid",
  "nameFull",
  "nameShort",
  "parentId",
  "medicalSubjectName",
  "inn",
  "ogrn",
  "deleteDate",
  "moAgencyKind",
  "aoidArea",
  "addrRegionId",
  "addrRegionName",
  "areaName",
  "prefixArea",
  "streetName",
  "prefixStreet",
  "house",
  "building",
  "struct",
] as const;
type FrmoColumn = (typeof FRMO_COLUMNS)[number];
export type FrmoSource = Record<FrmoColumn, string>;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const clean = (value: string): string => value.replace(/\s+/g, " ").trim();
const orNull = (value: string): string | null => clean(value) || null;

const CITY = "г";
const TOWNSHIPS = ["пгт", "рп", "гп"];

/** `prefixArea` of a municipal unit that is named after its city or township. */
const URBAN_UNITS = new Set(["г.о", "г.п", "м.о"]);

/** `prefixArea` of a populated place other than a city. */
const SETTLEMENT_TYPES = new Set(
  "пгт рп гп кп дп сп п с д х ст-ца аул аал сл у м м-ко г-к нп починок ст п/ст"
    .split(" ")
    .concat("п. ст", "ж/д ст", "ж/д_ст", "п. ж/д ст"),
);

// «город-курорт Анапа», «ЗАТО город …», «город областного значения …»
const NAMED_CITY = /^(?:зато )?(?:город(?:-[а-я]+| [а-я]+ого значения)?|г\.?) /;
// «рабочий поселок (поселок городского типа) …», «пгт …»
const NAMED_TOWNSHIP =
  /^(?:(?:рабочий |дачный |курортный )?поселок(?: городского типа)?(?: \(поселок городского типа\))?|пгт\.?|рп\.?) /;

/**
 * Which settlement an address's place name may mean. A district or a territory
 * is no settlement, whatever its name; an unknown type counts as one of those,
 * because an empty link is better than a wrong one.
 */
export function frmoPlace(
  prefixArea: string,
  areaName: string,
): FrmoPlace | null {
  const key = clean(areaName).toLowerCase().replaceAll("ё", "е");
  const type = clean(prefixArea).toLowerCase().replace(/\.$/, "");
  if (!key) return null;
  if (!type) return { key, kinds: null, preferred: CITY };
  if (type === CITY) return { key, kinds: [CITY], preferred: CITY };
  if (URBAN_UNITS.has(type)) {
    const city = key.replace(NAMED_CITY, "");
    if (city !== key) return { key: city, kinds: [CITY], preferred: CITY };
    const township = key.replace(NAMED_TOWNSHIP, "");
    if (township !== key) {
      return { key: township, kinds: TOWNSHIPS, preferred: null };
    }
    return { key, kinds: [CITY, ...TOWNSHIPS], preferred: CITY };
  }
  return SETTLEMENT_TYPES.has(type)
    ? { key, kinds: null, preferred: type }
    : null;
}

/** «5» → «д. 5»; a value that already carries its own word stays as it is. */
function numbered(label: string, value: string): string | null {
  const text = clean(value);
  return /^\d/.test(text) ? `${label} ${text}` : text || null;
}

/**
 * The address as one line: region, place, street, house. Empty when FRMO gives
 * nothing below the region.
 */
export function frmoAddress(row: FrmoSource): string | null {
  const place = clean(`${row.prefixArea} ${row.areaName}`);
  const local = [
    clean(row.areaName) ? place : null,
    clean(row.streetName)
      ? clean(`${row.prefixStreet} ${row.streetName}`)
      : null,
    numbered("д.", row.house),
    numbered("корп.", row.building),
    numbered("стр.", row.struct),
  ].filter((part): part is string => part !== null);
  if (local.length === 0) return null;
  const region = orNull(row.addrRegionName);
  return [...(region && region !== local[0] ? [region] : []), ...local].join(
    ", ",
  );
}

export function toFrmoRow(row: FrmoSource): FrmoRow {
  const oid = clean(row.oid);
  const shortTitle = orNull(row.nameShort);
  const title = orNull(row.nameFull) ?? shortTitle;
  if (!oid || !title) {
    throw new Error(`FRMO record without an oid or a name (oid «${oid}»)`);
  }
  const areaFiasId = clean(row.aoidArea).toLowerCase();
  return {
    oid,
    title,
    shortTitle,
    ogrn: orNull(row.ogrn),
    inn: orNull(row.inn),
    type: orNull(row.moAgencyKind) ?? orNull(row.medicalSubjectName),
    address: frmoAddress(row),
    areaFiasId: UUID.test(areaFiasId) ? areaFiasId : null,
    regionCode: orNull(row.addrRegionId),
    place: frmoPlace(row.prefixArea, row.areaName),
    parentOid: orNull(row.parentId),
    closed: clean(row.deleteDate) !== "",
  };
}

/** Streams the records of an extracted FRMO CSV, in batches. */
export async function* readFrmoRows(
  path: string,
): AsyncGenerator<FrmoRow[], void, undefined> {
  let header: string[] | undefined;
  let columns: [FrmoColumn, number][] = [];
  let count = 0;
  for await (const records of readCsvRecords(path)) {
    const rows: FrmoRow[] = [];
    for (const record of records) {
      if (!header) {
        header = record.map(clean);
        const missing = FRMO_COLUMNS.filter((name) => !header!.includes(name));
        if (missing.length > 0) {
          throw new Error(`FRMO CSV has no column ${missing.join(", ")}`);
        }
        columns = FRMO_COLUMNS.map((name) => [name, header!.indexOf(name)]);
        continue;
      }
      count += 1;
      if (record.length !== header.length) {
        throw new Error(
          `FRMO CSV record ${count} has ${record.length} fields, the header has ${header.length}`,
        );
      }
      rows.push(
        toFrmoRow(
          Object.fromEntries(
            columns.map(([name, at]) => [name, record[at]!]),
          ) as FrmoSource,
        ),
      );
    }
    if (rows.length > 0) yield rows;
  }
  if (count === 0) throw new Error("FRMO CSV holds no records");
}
