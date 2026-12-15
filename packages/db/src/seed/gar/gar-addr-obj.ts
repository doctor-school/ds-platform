import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

// ADR-0016 design §2.15 (#4603) — the reader of GAR address objects.
//
// GAR (ГАР, «государственный адресный реестр») is the Federal Tax Service's
// state address register, published as open data at https://fias.nalog.ru
// («Выгрузка ГАР», the full XML archive `gar_xml.zip`; format: the GAR XSD set
// «Сведения об адресообразующих элементах», `AS_ADDR_OBJ_2_251_01_04_01_01.xsd`).
// What this reader relies on:
//
// - The archive holds one folder per region code (`01`…`99`); each holds the
//   address objects of that region in `AS_ADDR_OBJ_<YYYYMMDD>_<guid>.XML`
//   (the `AS_ADDR_OBJ_DIVISION_*` / `AS_ADDR_OBJ_PARAMS_*` files beside it are
//   other tables and are skipped). The region's own subject is in its folder.
// - The file is UTF-8 `<ADDRESSOBJECTS>` of self-closing `<OBJECT …/>` records
//   whose attributes include `OBJECTGUID` (the FIAS code — the same GUID the
//   old FIAS `AOGUID` and DaData's `fias_id` carry), `NAME`, `TYPENAME`,
//   `LEVEL`, `ISACTUAL` (1 = the current version of the object's history) and
//   `ISACTIVE` (1 = the object is not retired).
// - `TYPENAME` is a short type, lower case and mostly dotted. Subjects carry
//   exactly `респ.`, `обл.`, `край`, `г.` (a federal city), `а.обл.`,
//   `а.окр.`; settlement types come with and without the dot within one
//   region folder (`д` and `д.`, `с` and `с.`, `п` and `п.`, `г`, `дп`, `снт`,
//   …). `garShortType` reads every one as the same type: trimmed, one
//   trailing dot dropped, inner dots kept (`г.о.` → `г.о`); that form is the
//   stored settlement `kind`. Older upper-case forms (`Респ`, `обл`, `АО`,
//   `Аобл`) are read too.
// - Some subject `NAME`s spell their type out, joined by a spaced hyphen
//   («Кемеровская область - Кузбасс», «Ханты-Мансийский Автономный округ -
//   Югра»). Chuvashia's is split across both attributes: `NAME`
//   «Чувашская Республика -», `TYPENAME` «Чувашия».
// - A region folder may hold only retired objects — a subject merged into
//   another (folders 80–88) — and then has no active subject and no active
//   settlement: it is skipped and reported, never loaded.
// - `LEVEL` follows GAR's object-level table (`AS_OBJECT_LEVELS`): 1 subject
//   of the federation, 2 administrative district, 3 municipal district,
//   4 rural/urban municipal settlement (a municipality, not a place),
//   5 city, 6 populated place, 7 planning-structure element, 8 street, ….
//   Level 2 also holds cities: in the export of 2026-12-08 its active objects
//   are `р-н` (1879), `у.` (33) and `г.` (28), and none of those 28 cities has
//   an active level-5 object of its name in its region.
//
// Two levels land in DS (§2.15): the region (level 1) and the settlement —
// levels 5 and 6, plus the cities (`TYPENAME` `г.`) GAR holds elsewhere: the
// federal ones at level 1, as subjects, and those of level 2. Only the current, active version of an object is
// read (`ISACTUAL="1"` and `ISACTIVE="1"`).
//
// A full region file runs to hundreds of megabytes, so it is streamed and
// scanned record by record; nothing beyond the kept rows is held in memory.

export const GAR_REGION_LEVEL = "1";
export const GAR_SETTLEMENT_LEVELS: ReadonlySet<string> = new Set(["5", "6"]);
/** Administrative districts; an object of the city type here is a settlement. */
const GAR_DISTRICT_LEVEL = "2";
/** The city short type, as `garShortType` lower-cased gives it. */
const GAR_CITY_TYPE = "г";

const REGION_FOLDER = /^\d{2}$/;
const ADDR_OBJ_FILE =
  /^AS_ADDR_OBJ_\d{8}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.XML$/i;

export interface GarRegion {
  fiasId: string;
  title: string;
}

export interface GarSettlement {
  fiasId: string;
  title: string;
  kind: string;
}

export interface GarRegionBatch {
  /** The region folder's code (`77`, `50`, …). */
  regionCode: string;
  region: GarRegion;
  settlements: GarSettlement[];
}

/** A region folder holding only retired objects: nothing to load. */
export interface GarSkippedRegionFolder {
  regionCode: string;
  skipped: true;
}

export type GarRegionFolder = GarRegionBatch | GarSkippedRegionFolder;

const ENTITIES: Record<string, string> = {
  quot: '"',
  amp: "&",
  apos: "'",
  lt: "<",
  gt: ">",
};

function unescapeXml(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, ref: string) => {
      if (ref[0] === "#") {
        const code =
          ref[1] === "x" || ref[1] === "X"
            ? Number.parseInt(ref.slice(2), 16)
            : Number.parseInt(ref.slice(1), 10);
        return String.fromCodePoint(code);
      }
      return ENTITIES[ref] ?? whole;
    },
  );
}

const OBJECT_TAG = /<OBJECT\s([^>]*?)\/?>/g;
const ATTRIBUTE = /([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g;

/**
 * Yields every `<OBJECT …>` record of a GAR address-object stream as its
 * attribute map. Chunk boundaries may split a tag or a multi-byte character.
 */
export async function* scanGarObjects(
  input: AsyncIterable<Buffer | string>,
): AsyncGenerator<Record<string, string>> {
  const decoder = new StringDecoder("utf8");
  let buffer = "";
  for await (const chunk of input) {
    buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
    let consumed = 0;
    OBJECT_TAG.lastIndex = 0;
    for (let m = OBJECT_TAG.exec(buffer); m; m = OBJECT_TAG.exec(buffer)) {
      yield parseAttributes(m[1] ?? "");
      consumed = OBJECT_TAG.lastIndex;
    }
    // Keep only the tail that may hold an incomplete record.
    const open = buffer.lastIndexOf("<", buffer.length);
    buffer = open >= consumed ? buffer.slice(open) : "";
  }
  buffer += decoder.end();
  OBJECT_TAG.lastIndex = 0;
  for (let m = OBJECT_TAG.exec(buffer); m; m = OBJECT_TAG.exec(buffer)) {
    yield parseAttributes(m[1] ?? "");
  }
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTRIBUTE.lastIndex = 0;
  for (let m = ATTRIBUTE.exec(source); m; m = ATTRIBUTE.exec(source)) {
    attrs[m[1]!] = unescapeXml(m[2]!);
  }
  return attrs;
}

/**
 * A GAR short type in one form however the export writes it: trimmed, a
 * single trailing dot dropped, inner dots kept — `г.` and `г` → `г`,
 * `а.окр.` → `а.окр`, `г.о.` → `г.о`. Case is kept; compare lower-cased.
 */
export function garShortType(typeName: string): string {
  const trimmed = typeName.trim();
  return trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
}

/**
 * The display title of a subject of the federation, from GAR `NAME` and its
 * short `TYPENAME`: «Московская» + `обл.` → «Московская область»,
 * «Адыгея» + `респ.` → «Республика Адыгея». A name that already spells its
 * type out keeps it; an unknown type is appended verbatim («Чувашская
 * Республика -» + `Чувашия`). The composed title sets a spaced hyphen as an
 * em dash and a spelled-out «Автономный округ» in lower case
 * («Ханты-Мансийский автономный округ — Югра», «Чувашская Республика —
 * Чувашия»).
 */
export function garRegionTitle(name: string, typeName: string): string {
  return composeGarRegionTitle(name.trim(), typeName)
    .replace(/\s+-\s+/g, " — ")
    .replace(/автономн(ый|ая) (округ|область)/gi, (m) => m.toLowerCase());
}

function composeGarRegionTitle(trimmed: string, typeName: string): string {
  const lower = trimmed.toLowerCase();
  const spelled = (full: string) => lower.includes(full);
  const type = garShortType(typeName);
  switch (type.toLowerCase()) {
    case GAR_CITY_TYPE:
      return trimmed;
    case "обл":
      return spelled("область") ? trimmed : `${trimmed} область`;
    case "край":
      return spelled("край") ? trimmed : `${trimmed} край`;
    case "а.окр":
    case "ао":
      return spelled("округ") ? trimmed : `${trimmed} автономный округ`;
    case "а.обл":
    case "аобл":
      return spelled("область") ? trimmed : `${trimmed} автономная область`;
    case "респ":
      if (spelled("республика")) return trimmed;
      // An adjective name («Удмуртская», «Донецкая Народная») takes the type
      // after it; a noun name («Адыгея», «Саха (Якутия)») takes it before.
      return /ая$/.test(lower)
        ? `${trimmed} Республика`
        : `Республика ${trimmed}`;
    default:
      return `${trimmed} ${typeName.trim()}`.trim();
  }
}

const isCityType = (typeName: string) =>
  garShortType(typeName).toLowerCase() === GAR_CITY_TYPE;

function isCurrent(attrs: Record<string, string>): boolean {
  return attrs.ISACTUAL === "1" && attrs.ISACTIVE === "1";
}

function required(
  attrs: Record<string, string>,
  name: string,
  file: string,
): string {
  const value = attrs[name]?.trim();
  if (!value) {
    throw new Error(`${file}: OBJECT ${attrs.OBJECTID ?? "?"} has no ${name}`);
  }
  return value;
}

async function readRegionFolder(
  root: string,
  regionCode: string,
): Promise<GarRegionFolder> {
  const folder = join(root, regionCode);
  const files = (await readdir(folder)).filter((f) => ADDR_OBJ_FILE.test(f));
  if (files.length === 0) {
    throw new Error(
      `region folder ${regionCode}: no AS_ADDR_OBJ_<date>_<guid>.XML file`,
    );
  }

  const subjects: GarRegion[] = [];
  const settlements = new Map<string, GarSettlement>();
  for (const file of files.sort()) {
    const path = join(folder, file);
    for await (const attrs of scanGarObjects(createReadStream(path))) {
      if (!isCurrent(attrs)) continue;
      const level = attrs.LEVEL;
      const isRegion = level === GAR_REGION_LEVEL;
      const isSettlement =
        level !== undefined &&
        (GAR_SETTLEMENT_LEVELS.has(level) ||
          ((isRegion || level === GAR_DISTRICT_LEVEL) &&
            isCityType(attrs.TYPENAME ?? "")));
      if (!isRegion && !isSettlement) continue;

      const fiasId = required(attrs, "OBJECTGUID", path).toLowerCase();
      const name = required(attrs, "NAME", path);
      const typeName = required(attrs, "TYPENAME", path);
      const kind = garShortType(typeName);
      if (isRegion) {
        subjects.push({ fiasId, title: garRegionTitle(name, typeName) });
      }
      if (isSettlement) {
        settlements.set(fiasId, { fiasId, title: name, kind });
      }
    }
  }

  const distinct = new Map(subjects.map((s) => [s.fiasId, s]));
  // A folder of a retired subject (merged into another) holds nothing active.
  if (distinct.size === 0 && settlements.size === 0) {
    return { regionCode, skipped: true };
  }
  if (distinct.size !== 1) {
    throw new Error(
      `region folder ${regionCode}: expected exactly one active level-1 subject, found ${distinct.size}`,
    );
  }
  const [region] = [...distinct.values()];
  return {
    regionCode,
    region: region!,
    settlements: [...settlements.values()],
  };
}

/**
 * Reads an extracted GAR archive (or the region folders of one): yields one
 * batch per two-digit region folder, in folder order — or a skipped marker
 * for a folder that holds nothing active. Root-level files (the GAR
 * dictionaries) and other folders are ignored.
 */
export async function* readGarRegions(
  root: string,
): AsyncGenerator<GarRegionFolder> {
  const entries = await readdir(root, { withFileTypes: true });
  const codes = entries
    .filter((e) => e.isDirectory() && REGION_FOLDER.test(e.name))
    .map((e) => e.name)
    .sort();
  if (codes.length === 0) {
    throw new Error(`${root}: no GAR region folders (01…99)`);
  }
  for (const code of codes) yield readRegionFolder(root, code);
}
