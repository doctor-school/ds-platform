import { listDictionary } from "../../src/old-platform-migration/cleansing/reference-level.js";
import type { AccountRow } from "../../src/old-platform-migration/people/people-plan.js";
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
  exchangeLinked: 0,
  response: [],
  cities: [],
  specialities: [],
  additionalEmails: [],
  additionalPhones: [],
  supplierCards: [],
  speakers: [],
  ...over,
});

export const links = (
  settlements: Record<string, string> = {},
  specialties: Record<string, string> = {},
  titles: string[] = [],
): ReferenceLinks => ({
  settlements: new Map(Object.entries(settlements)),
  specialties: new Map(Object.entries(specialties)),
  specialtyTitles: listDictionary(titles),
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
    createdAt: null,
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
