import type pg from "pg";

import { listDictionary } from "../../src/old-platform-migration/cleansing/reference-level.js";
import type { AccountRow } from "../../src/old-platform-migration/people/people-plan.js";
import { RAW_PEOPLE_TABLES } from "../../src/old-platform-migration/people/raw-people.js";
import type {
  RawSchema,
  RawTable,
} from "../../src/old-platform-migration/raw-layer.js";
import type {
  RawPeople,
  ReferenceLinks,
  SourceRecord,
} from "../../src/old-platform-migration/people/source-records.js";

/** #4490 — synthetic builders of the people import specs; every value is made up. */
export const rawPeople = (over: Partial<RawPeople> = {}): RawPeople => ({
  bubbleUsers: [],
  webUsers: [],
  allUsers: [],
  newUsers: [],
  looseUsers: [],
  exchange: [],
  response: [],
  cities: [],
  specialities: [],
  positions: [],
  workPlaces: [],
  associations: [],
  additionalEmails: [],
  additionalPhones: [],
  supplierCards: [],
  speakers: [],
  ...over,
});

/** «Mar 28, 2023 3:47 pm» in an export of zone +07. */
const CREATED = "2023-03-28T08:47:00Z";
/** A Bubble `unique id`: its first 13 digits are the creation instant in ms. */
export const bubbleId = (name: string, createdAt = CREATED) =>
  `${Date.parse(createdAt)}x${name}`;

export const links = (
  settlements: Record<string, string> = {},
  specialties: Record<string, string> = {},
  titles: string[] = [],
  over: Partial<ReferenceLinks> = {},
): ReferenceLinks => ({
  settlements: new Map(Object.entries(settlements)),
  settlementCandidates: new Map(),
  settlementsByFias: new Map(),
  specialties: new Map(Object.entries(specialties)),
  specialtyTitles: listDictionary(titles),
  positions: new Map(),
  positionTitles: listDictionary([]),
  medOrganisationTitles: listDictionary([]),
  inMedOrganisationBook: () => false,
  associationTitles: listDictionary([]),
  ...over,
});

/** One cleansed source record; the id is `<entity>:<sourceId>`. */
export function record(
  entity: SourceRecord["entity"],
  sourceId: string,
  over: Partial<SourceRecord> = {},
): SourceRecord {
  const id = `${entity}:${sourceId}`;
  return {
    id,
    system: entity.split(":")[0] as SourceRecord["system"],
    entity,
    sourceId,
    email: "",
    invalidEmail: false,
    phone: "",
    extraEmails: [],
    extraPhones: [],
    name: null,
    birthDate: null,
    gender: null,
    settlement: null,
    social: {},
    specialtyIds: [],
    unmatchedSpecialties: [],
    workplaces: [],
    associations: [],
    createdAt: null,
    payloads: [],
    modifiedAt: null,
    deleted: false,
    blocked: false,
    test: false,
    ...over,
    oldIds: [id, ...(over.oldIds ?? [])],
  };
}

export const account = (
  id: string,
  over: Partial<AccountRow> = {},
): AccountRow => ({
  id,
  email: null,
  phone: null,
  emailVerified: false,
  phoneVerified: false,
  displayName: null,
  birthDate: null,
  active: true,
  ...over,
});

/** Rows of the raw people tables; a table left out is empty, a cell left out is null. */
export type RawLayer = Readonly<
  Partial<
    Record<keyof typeof RAW_PEOPLE_TABLES, readonly Record<string, string>[]>
  >
>;

export async function dropRawLayer(pool: pg.Pool, prefix: string) {
  for (const s of ["bubble", "directual", "supabase"])
    await pool.query(`DROP SCHEMA IF EXISTS "${prefix}${s}" CASCADE`);
}

/** The raw tables (the people ones by default) under `<prefix>bubble` / `<prefix>directual`, made anew. */
export async function loadRawLayer(
  pool: pg.Pool,
  prefix: string,
  raw: Readonly<Record<string, readonly Record<string, string>[]>>,
  reverse = false,
  tables: Readonly<Record<string, RawTable<RawSchema>>> = RAW_PEOPLE_TABLES,
) {
  await dropRawLayer(pool, prefix);
  for (const s of ["bubble", "directual", "supabase"])
    await pool.query(`CREATE SCHEMA "${prefix}${s}"`);
  for (const [key, t] of Object.entries(tables)) {
    const name = `"${prefix}${t.schema}"."${t.table}"`;
    const columns = [...t.columns, ...(t.json ? [t.json.column] : [])];
    await pool.query(
      // The dump of Supabase has its own column types.
      `CREATE TABLE ${name} (${columns.map((c) => `"${c}" ${c === "created_at" ? "timestamptz" : "text"}`).join(", ")})`,
    );
    const rows = [...(raw[key] ?? [])];
    for (const row of reverse ? rows.reverse() : rows)
      await pool.query(
        `INSERT INTO ${name} VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        columns.map((c) => row[c] ?? null),
      );
  }
}
