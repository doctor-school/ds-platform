import { bubbleExport, parsePayloadDate } from "../cleansing/source-dates.js";
import {
  nameEvidence,
  nameOrder,
  nameShift,
  payloadOrder,
} from "../cleansing/name-order.js";
import {
  personByExactKey,
  type MigrationSourceSystem,
} from "../cleansing/people-level.js";
import {
  domainKey,
  splitList,
  splitListPlaces,
  type InBook,
  type ListDictionary,
} from "../cleansing/reference-level.js";
import {
  cleanseText,
  email as emailRule,
  emailKey,
  serviceJunk,
  type DateSource,
  type FullName,
} from "../cleansing/value-rules.js";
import { responseEntries } from "./response-entries.js";
import {
  birthDateCell,
  contactEntries,
  contactList,
  emailCell,
  genderCell,
  idList,
  mainEmail,
  nameCells,
  ofAgeAt,
  payloadCity,
  payloadSites,
  phoneCell,
  socialCells,
  systemDate,
  Tally,
  type CodedPlace,
  type ListedContact,
  type PersonGender,
  type SocialKey,
  type SocialLinks,
} from "./source-fields.js";

/**
 * #4490 — the raw person rows → one cleansed `SourceRecord` per row. Pure: the
 * rows and the reference lookups come in, records and counts go out, and the
 * result does not depend on the order of the rows.
 */

/** A raw row: every selected column as text, NULL read as ''. */
export type RawRow = Readonly<Record<string, string>>;

/** The people-domain raw rows, only the columns of `raw-people.ts`. */
export interface RawPeople {
  readonly bubbleUsers: readonly RawRow[];
  readonly webUsers: readonly RawRow[];
  readonly allUsers: readonly RawRow[];
  readonly newUsers: readonly RawRow[];
  readonly looseUsers: readonly RawRow[];
  readonly exchange: readonly RawRow[];
  readonly response: readonly RawRow[];
  readonly cities: readonly RawRow[];
  readonly specialities: readonly RawRow[];
  readonly positions: readonly RawRow[];
  readonly workPlaces: readonly RawRow[];
  readonly associations: readonly RawRow[];
  readonly additionalEmails: readonly RawRow[];
  readonly additionalPhones: readonly RawRow[];
  readonly supplierCards: readonly RawRow[];
  readonly speakers: readonly RawRow[];
}

/** What the reference level already decided, by source value. */
export interface ReferenceLinks {
  /** `null`: the crosswalk holds the value, but queued or rejected. */
  readonly settlements: ReadonlyMap<string, string | null>;
  /** The settlement a queued value of those is proposed for. */
  readonly settlementCandidates: ReadonlyMap<string, string>;
  /** FIAS id → settlement, for the codes of the intake payload the book holds. */
  readonly settlementsByFias: ReadonlyMap<string, string>;
  readonly specialties: ReadonlyMap<string, string>;
  /** The known comma-bearing specialty titles of `splitList`. */
  readonly specialtyTitles: ListDictionary;
  /** Source title → the normalised one; `null`: a reviewer rejected the value. */
  readonly positions: ReadonlyMap<string, string | null>;
  /** The known comma-bearing titles of the three domains, as the cleansing step has them. */
  readonly positionTitles: ListDictionary;
  readonly medOrganisationTitles: ListDictionary;
  /** Is a text an organisation of the FRMO book? Where a workplace list is split. */
  readonly inMedOrganisationBook: InBook;
  readonly associationTitles: ListDictionary;
}

/** The raw tables whose rows are persons, in report order. */
export const PERSON_ENTITIES = [
  "bubble:users",
  "directual:webuser",
  "intake-2024:all_users",
  "intake-2024:new_users",
  "intake-2024:loose_users",
  "intake-2024:exchange_datawebhookdata",
  "intake-2024:response",
] as const;
export type PersonEntity = (typeof PERSON_ENTITIES)[number];

/** Why a row of `exchange_datawebhookdata` is no person of its own. */
export const PAYLOAD_REASONS = [
  "linked-to-all-users",
  "loose-users-payload",
  "known-email",
  "no-email",
] as const;
export type PayloadReason = (typeof PAYLOAD_REASONS)[number];

/** The settlement as one unit: the source text and the link of that very text. */
export interface SettlementUnit {
  readonly text: string;
  readonly id: string | null;
  /** The source decides no link: the crosswalk row of the text is queued or rejected, or the book does not hold the code. */
  readonly unapplied?: true;
  /** The settlement a queued crosswalk row of the text proposes: no link of its own. */
  readonly candidate?: string;
  /** The place the source names with a FIAS id. */
  readonly place?: CodedPlace;
}

/** A workplace and the position held there; one of the two may be missing. */
export interface WorkplacePair {
  /** The workplace title as written; `null`: a position with no workplace. */
  readonly text: string | null;
  /** The normalised position title. */
  readonly position: string | null;
  /** The source names a position the crosswalk does not hold (cleansing not run) or holds as `queued`. */
  readonly undecided?: true;
}

export interface SourceRecord {
  /** `<system>:<entity>:<source id>`. */
  readonly id: string;
  readonly system: MigrationSourceSystem;
  readonly entity: PersonEntity;
  readonly sourceId: string;
  readonly oldIds: readonly string[];
  /** The person's own main e-mail — the sign-in address and a matching key; '' when there is none. */
  readonly email: string;
  /** The primary e-mail cell is filled and is no address. */
  readonly invalidEmail: boolean;
  /** The primary phone in E.164, '' when there is none. */
  readonly phone: string;
  /** Contacts only, never a matching key. */
  readonly extraEmails: readonly string[];
  readonly extraPhones: readonly string[];
  readonly name: FullName | null;
  /**
   * The name as written, for the matching only: `name-shift` found no surname,
   * and two records that say the same shifted name must stay one person.
   */
  readonly matchedName?: FullName;
  readonly birthDate: string | null;
  readonly gender: PersonGender | null;
  readonly settlement: SettlementUnit | null;
  readonly social: SocialLinks;
  /** The linked specialties in source order. */
  readonly specialtyIds: readonly string[];
  readonly unmatchedSpecialties: readonly string[];
  /** In source order. */
  readonly workplaces: readonly WorkplacePair[];
  /** The association titles as written, in source order; junk and repeats are dropped. */
  readonly associations: readonly string[];
  /** The earliest of the row's own date and the registration date its payload carries. */
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
  /** The source marks the row deleted. */
  readonly deleted: boolean;
  /** The old platform's staff blocked the person (`WebUser.isBlocked`). */
  readonly blocked: boolean;
  /** A `response` entry that carries a test marker. */
  readonly test: boolean;
  /**
   * What the intake payload states of this person: sources of the winning
   * values with their own time, never evidence of the matching.
   */
  readonly payloads: readonly SourceRecord[];
}

export interface SourceRecords {
  /** Sorted by id. */
  readonly records: readonly SourceRecord[];
  readonly rowsRead: Readonly<Record<PersonEntity, number>>;
  readonly payloadRows: Readonly<Record<PayloadReason, number>>;
  readonly tally: Tally;
  /** `WebUser` rows the old platform's staff blocked (`isBlocked`). */
  readonly blockedRows: number;
  /** Supplier cards that lead to no person of Bubble `Users`. */
  readonly supplierCardsUnresolved: number;
  /** `all_users` rows that stay as written although their payload names other parts or another order. */
  readonly payloadNamesNotTaken: number;
}

/** The people cannot be planned; nothing is written. The message carries table, column and field names only. */
export class PeopleRefusal extends Error {
  override readonly name = "PeopleRefusal";
}

export const byCodeUnit = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;
const cell = (r: RawRow, column: string) => r[column] ?? "";
const isTrue = (v: string) => v.trim().toLowerCase() === "true";
const unique = (values: readonly string[]) => [
  ...new Set(values.filter((v) => v !== "")),
];
const recordId = (entity: PersonEntity, sourceId: string) =>
  `${entity}:${sourceId}`;
const zeroes = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** The earlier of two dates, the known one when the other is missing. */
export const earliest = (a: Date | null, b: Date | null): Date | null =>
  a === null || b === null ? (a ?? b) : b < a ? b : a;

/** A row id of the old platform, known or not: 13 digits of ms, `x`, digits. */
const ROW_ID = /^\d{13}x\d+$/;

/** The cells of one person row, before any rule. */
interface PersonCells {
  readonly entity: PersonEntity;
  readonly sourceId: string;
  readonly oldIds?: readonly string[];
  readonly email?: string;
  readonly phone?: string;
  readonly extraEmails?: readonly string[];
  readonly extraPhones?: readonly string[];
  readonly name?: FullName;
  readonly birthDate?: string;
  readonly gender?: string;
  /** The settlement titles in the order they are tried. */
  readonly settlement?: readonly string[];
  /** The settlement named with its code, in place of `settlement`. */
  readonly place?: CodedPlace | null;
  readonly social?: Readonly<Record<SocialKey, string>>;
  readonly specialties?: readonly string[];
  readonly workPlaces?: readonly string[];
  /** Position titles; '' keeps the place of a lost one. */
  readonly positions?: readonly string[];
  /** Association titles. */
  readonly associations?: readonly string[];
  readonly created: string;
  /** The registration date in the row's payload. */
  readonly registered?: Date | null;
  readonly modified: string;
  readonly deleted?: boolean;
  readonly blocked?: boolean;
  readonly test?: boolean;
  readonly payloads?: readonly SourceRecord[];
}

const linkColumns = (r: RawRow): Record<SocialKey, string> => ({
  telegram: cell(r, "telegram_link"),
  instagram: cell(r, "instagram_link"),
  youtube: cell(r, "youtube_link"),
  website: cell(r, "website_link"),
});

/** A `dadata_code` may also be another register's id, or a name. */
const FIAS_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * The settlement of a row: by the FIAS id it names, else by the crosswalk row
 * of the text. A payload's text that no crosswalk row holds is not applied.
 */
function settlementUnit(
  c: PersonCells,
  links: ReferenceLinks,
): SettlementUnit | null {
  const text =
    c.place?.name ??
    (c.settlement ?? []).find((v) => cleanseText(v).value !== "");
  if (text === undefined) return null;
  const coded = c.place && FIAS_ID.test(c.place.code) ? c.place : null;
  const held = links.settlements.get(text);
  const link = coded
    ? (links.settlementsByFias.get(coded.code) ?? null)
    : held === undefined && c.place
      ? null
      : held;
  const candidate = coded ? undefined : links.settlementCandidates.get(text);
  return {
    text,
    id: link ?? null,
    ...(link === null ? { unapplied: true } : {}),
    ...(candidate === undefined ? {} : { candidate }),
    ...(coded ? { place: coded } : {}),
  };
}

/**
 * Workplaces and positions pair in source order, before junk is dropped, so a
 * placeholder does not move the others. What the cleansing step drops as junk
 * (an empty key) is empty here. One workplace written twice with the same
 * position is one pair: the first spelling stays. Inside one record a title
 * is the same with a space in it or without, and of those spellings the one
 * the organisation book holds stands; the crosswalk keys keep spaces.
 *
 * Then a pair that adds nothing is dropped: a workplace with no position where
 * the same workplace stands with one, and a position with no workplace where
 * another pair holds it. The first pair of a workplace that has a position
 * takes the place of the dropped one, so the first workplace stays first.
 */
function workplacePairs(
  workPlaces: readonly string[],
  positions: readonly string[],
  links: ReferenceLinks,
): WorkplacePair[] {
  interface Keyed {
    readonly place: string;
    /** '' when the pair has no position. */
    readonly held: string;
    readonly pair: WorkplacePair;
  }
  const placeOf = (text: string) =>
    text === ""
      ? ""
      : domainKey("med-organisation", text).key.replaceAll(" ", "");
  const inBook = links.inMedOrganisationBook;
  const spelling = (text: string) =>
    inBook(text)
      ? text
      : (workPlaces.find((w) => inBook(w) && placeOf(w) === placeOf(text)) ??
        text);
  const pairs = new Map<string, Keyed>();
  for (let i = 0; i < Math.max(workPlaces.length, positions.length); i++) {
    const text = workPlaces[i] ?? "";
    const title = positions[i] ?? "";
    const place = placeOf(text);
    const named = title !== "" && domainKey("position", title).key !== "";
    const known = links.positions.get(title);
    const position = (named ? known : null) ?? null;
    const undecided = named && known === undefined;
    if (place === "" && position === null && !undecided) continue;
    const held =
      undecided || position !== null
        ? JSON.stringify([undecided ? title : null, position])
        : "";
    const key = JSON.stringify([place, held]);
    if (!pairs.has(key))
      pairs.set(key, {
        place,
        held,
        pair: {
          text: place === "" ? null : spelling(text),
          position,
          ...(undecided ? { undecided: true } : {}),
        },
      });
  }
  const all = [...pairs.values()];
  const kept = new Set<WorkplacePair>();
  for (const { place, held, pair } of all) {
    if (place === "" && all.some((o) => o.place !== "" && o.held === held))
      continue;
    const fuller =
      held === ""
        ? all.find((o) => o.place === place && o.held !== "")
        : undefined;
    kept.add(fuller?.pair ?? pair);
  }
  return [...kept];
}

/**
 * The association marks of one list. What the cleansing step drops as junk (an
 * empty key) is no mark; titles of one key are one mark: the first spelling stays.
 */
function associationMarks(titles: readonly string[]): string[] {
  const marks = new Map<string, string>();
  for (const title of titles) {
    const { key } = domainKey("association", title);
    if (key !== "" && !marks.has(key)) marks.set(key, title);
  }
  return [...marks.values()];
}

function toRecord(
  c: PersonCells,
  dates: DateSource,
  links: ReferenceLinks,
  tally: Tally,
): SourceRecord {
  const system = c.entity.split(":")[0] as MigrationSourceSystem;
  const createdAt = earliest(
    systemDate(dates, c.created, tally),
    c.registered ?? null,
  );
  let birthDate = birthDateCell(c.birthDate ?? "", dates, tally);
  if (
    birthDate !== null &&
    createdAt !== null &&
    !ofAgeAt(birthDate, createdAt)
  ) {
    tally.unparsedField("birth-date-under-age");
    birthDate = null;
  }
  const primary = emailCell(c.email ?? "", tally, "email");
  const phone = phoneCell(c.phone ?? "", tally, "phone");
  const titles = (c.specialties ?? []).filter(
    (t) => serviceJunk(t).result !== "",
  );
  return {
    id: recordId(c.entity, c.sourceId),
    system,
    entity: c.entity,
    sourceId: c.sourceId,
    oldIds: unique([recordId(c.entity, c.sourceId), ...(c.oldIds ?? [])]),
    email: primary.value,
    invalidEmail: primary.invalid,
    phone,
    extraEmails: unique(
      (c.extraEmails ?? []).map(
        (v) => emailCell(v, tally, "additional-email").value,
      ),
    ).filter((v) => v !== primary.value),
    extraPhones: unique(
      (c.extraPhones ?? []).map((v) => phoneCell(v, tally, "additional-phone")),
    ).filter((v) => v !== phone),
    name: c.name === undefined ? null : nameCells(c.name, tally),
    birthDate,
    gender: genderCell(c.gender ?? "", tally),
    settlement: settlementUnit(c, links),
    social: c.social === undefined ? {} : socialCells(c.social, tally),
    specialtyIds: unique(titles.map((t) => links.specialties.get(t) ?? "")),
    unmatchedSpecialties: unique(
      titles.filter((t) => !links.specialties.has(t)),
    ),
    workplaces: workplacePairs(c.workPlaces ?? [], c.positions ?? [], links),
    associations: associationMarks(c.associations ?? []),
    createdAt,
    modifiedAt: systemDate(dates, c.modified, tally),
    deleted: c.deleted ?? false,
    blocked: c.blocked ?? false,
    test: c.test ?? false,
    payloads: c.payloads ?? [],
  };
}

const validEmails = (values: readonly string[]) =>
  unique(values.map((v) => emailRule(v).result));

/**
 * The Bubble user a `speakers.user` cell names: the cell holds the user's id or
 * e-mail. Two users with one e-mail: the lower id.
 */
export function bubbleUserFinder(
  bubbleUsers: readonly RawRow[],
): (user: string) => string | undefined {
  const byId = new Set(bubbleUsers.map((r) => cell(r, "unique id")));
  const byEmail = new Map<string, string>();
  for (const r of bubbleUsers) {
    const k = emailKey(cell(r, "email"));
    const id = cell(r, "unique id");
    const held = byEmail.get(k);
    if (k !== "" && (held === undefined || id < held)) byEmail.set(k, id);
  }
  return (user) => {
    const value = user.trim();
    if (value === "") return undefined;
    return byId.has(value) ? value : byEmail.get(emailKey(value));
  };
}

/**
 * The supplier cards' contacts per Bubble user id: card → speaker → the
 * speaker's `user`, which holds the Bubble user's id or e-mail.
 */
function supplierContacts(raw: RawPeople) {
  const bubbleUser = bubbleUserFinder(raw.bubbleUsers);
  const speakerUser = new Map(
    raw.speakers.map((r) => [cell(r, "unique id"), cell(r, "user")]),
  );
  const contacts = new Map<string, { emails: string[]; phones: string[] }>();
  let unresolved = 0;
  for (const card of raw.supplierCards) {
    const owner = bubbleUser(
      speakerUser.get(cell(card, "supplier").trim()) ?? "",
    );
    if (owner === undefined) {
      unresolved++;
      continue;
    }
    const c = contacts.get(owner) ?? { emails: [], phones: [] };
    contacts.set(owner, c);
    c.emails.push(cell(card, "email"));
    c.phones.push(cell(card, "phone"));
  }
  return { contacts, unresolved };
}

/**
 * Whose statement a payload row is, one order of keys for every field of it:
 * the `all_users` row of `all_user_link`, else of `ids`; else the
 * `loose_users` rows of that `ids`; `null` — no record of the raw layer.
 */
function payloadOwner(raw: RawPeople): (r: RawRow) => string | null {
  const allUserIds = new Set(raw.allUsers.map((r) => cell(r, "id")));
  const looseIds = new Set(raw.looseUsers.map((r) => cell(r, "ids").trim()));
  return (r) => {
    const ids = cell(r, "ids").trim();
    const allUser = [cell(r, "all_user_link").trim(), ids].find((id) =>
      allUserIds.has(id),
    );
    if (allUser !== undefined) return allUserKey(allUser);
    return ids !== "" && looseIds.has(ids) ? looseKey(ids) : null;
  };
}
const allUserKey = (id: string) => recordId("intake-2024:all_users", id);
/** By `ids`, not by the row's own id. */
const looseKey = (ids: string) => `loose-ids:${ids}`;

export function buildSourceRecords(
  raw: RawPeople,
  links: ReferenceLinks,
): SourceRecords {
  const tally = new Tally();
  const rowsRead = zeroes(PERSON_ENTITIES);
  const payloadRows = zeroes(PAYLOAD_REASONS);
  const records: SourceRecord[] = [];
  const bubble = bubbleExport(
    "raw_bubble.users",
    raw.bubbleUsers,
    PeopleRefusal,
  );
  const read = (c: PersonCells) =>
    toRecord(
      c,
      c.entity === "bubble:users" ? bubble : "directual",
      links,
      tally,
    );
  const push = (c: PersonCells) => records.push(read(c));

  const lookup = (rows: readonly RawRow[], value: string) =>
    new Map(rows.map((r) => [cell(r, "id"), cell(r, value)]));
  const cities = lookup(raw.cities, "fullName");
  const specialities = lookup(raw.specialities, "title");
  const positionTitles = lookup(raw.positions, "title");
  const associationTitles = lookup(raw.associations, "title");
  const extraEmail = lookup(raw.additionalEmails, "email");
  const extraPhone = lookup(raw.additionalPhones, "phone");
  /** The values behind a cell of row ids; an id with no row is counted. */
  const behind = (
    map: ReadonlyMap<string, string>,
    ids: string,
    field: string,
  ) =>
    idList(ids).map((id) => {
      const v = map.get(id);
      if (v === undefined) tally.unparsedField(field);
      return v ?? "";
    });
  /** The titles of a cell of row ids; some rows hold titles instead, as typed. */
  const idsOrTitles = (
    map: ReadonlyMap<string, string>,
    dictionary: ListDictionary,
    v: string,
    field: string,
  ) =>
    splitList(v, dictionary).items.flatMap((item) => {
      const words = idList(item);
      const ids = words.filter((w) => map.has(w) || ROW_ID.test(w));
      if (ids.length === 0) return [item];
      const typed = words.filter((w) => !ids.includes(w)).join(" ");
      return [
        ...behind(map, ids.join(" "), field),
        ...(typed === "" ? [] : [typed]),
      ];
    });
  const titles = (v: string) => splitList(v, links.specialtyTitles).items;
  const workPlaces = (v: string) =>
    splitList(v, links.medOrganisationTitles, links.inMedOrganisationBook)
      .items;
  const associations = (v: string) =>
    splitList(v, links.associationTitles).items;
  // An empty item keeps its place: the next position belongs to the next workplace.
  const positions = (v: string) =>
    splitListPlaces(v, links.positionTitles).items;

  const ownerOf = payloadOwner(raw);
  const exchange = [...raw.exchange].sort((a, b) =>
    byCodeUnit(cell(a, "id"), cell(b, "id")),
  );
  const registeredIn = (r: RawRow): Date | null => {
    const text = cell(r, "body.created_at");
    const at = text === "" ? null : parsePayloadDate(text);
    if (text !== "" && at === null) tally.unparsedField("payload-date");
    return at;
  };
  /** The cells of a payload row but for its name and its main address. */
  const payloadCells = (r: RawRow) => {
    const phones = contactList(cell(r, "phones"));
    return {
      entity: "intake-2024:exchange_datawebhookdata",
      sourceId: cell(r, "id"),
      extraEmails: contactList(cell(r, "emails")),
      phone: phones[0] ?? "",
      extraPhones: phones.slice(1),
      birthDate: cell(r, "body.birth_date"),
      gender: cell(r, "sex"),
      place: payloadCity(cell(r, "city")),
      social: payloadSites(cell(r, "body.sites")),
      registered: registeredIn(r),
      modified: cell(r, "@dateChanged"),
    } as const;
  };
  const payloadName = (r: RawRow): FullName => ({
    surname: cell(r, "family_name"),
    given: cell(r, "first_name"),
    patronymic: cell(r, "second_name"),
  });
  const payloads = new Map<string, SourceRecord[]>();
  const payloadNames = new Map<string, FullName[]>();
  for (const r of exchange) {
    const owner = ownerOf(r);
    if (owner === null) continue;
    const held = payloads.get(owner) ?? [];
    payloads.set(owner, held);
    held.push(read({ ...payloadCells(r), created: "" }));
    payloadNames.set(owner, [
      ...(payloadNames.get(owner) ?? []),
      payloadName(r),
    ]);
  }
  /** The payloads of a record and the earliest registration date they carry. */
  const stated = (owner: string) => {
    const own = payloads.get(owner) ?? [];
    return {
      payloads: own,
      registered: own.map((p) => p.createdAt).reduce(earliest, null),
    };
  };
  const suppliers = supplierContacts(raw);
  const bubbleIds = new Set(raw.bubbleUsers.map((r) => cell(r, "unique id")));
  rowsRead["bubble:users"] = raw.bubbleUsers.length;
  for (const r of raw.bubbleUsers) {
    const card = suppliers.contacts.get(cell(r, "unique id"));
    push({
      entity: "bubble:users",
      sourceId: cell(r, "unique id"),
      email: cell(r, "email"),
      phone: cell(r, "phone"),
      extraEmails: [
        ...contactList(cell(r, "add_emails")),
        ...(card?.emails ?? []),
      ],
      extraPhones: [
        ...contactList(cell(r, "add_phones")),
        ...(card?.phones ?? []),
      ],
      name: {
        surname: cell(r, "lastName"),
        given: cell(r, "firstName"),
        patronymic: cell(r, "middleName"),
      },
      birthDate: cell(r, "birthday"),
      gender: cell(r, "gender"),
      settlement: [cell(r, "city"), cell(r, "city_text")],
      social: linkColumns(r),
      specialties: titles(cell(r, "specialties")),
      workPlaces: workPlaces(cell(r, "work_places")),
      positions: positions(cell(r, "positions")),
      associations: associations(cell(r, "associations")),
      created: cell(r, "Creation Date"),
      modified: cell(r, "Modified Date"),
    });
  }

  let blockedRows = 0;
  rowsRead["directual:webuser"] = raw.webUsers.length;
  for (const r of raw.webUsers) {
    const blocked = isTrue(cell(r, "isBlocked"));
    if (blocked) blockedRows++;
    const bubbleId = cell(r, "bubble_id").trim();
    const mirrors = bubbleIds.has(bubbleId);
    if (bubbleId !== "" && !mirrors) tally.unparsedField("bubble-id");
    push({
      entity: "directual:webuser",
      sourceId: cell(r, "id"),
      oldIds: mirrors ? [recordId("bubble:users", bubbleId)] : [],
      email: cell(r, "email"),
      phone: cell(r, "phone"),
      extraEmails: behind(
        extraEmail,
        cell(r, "add_emails"),
        "additional-email-id",
      ),
      extraPhones: behind(
        extraPhone,
        cell(r, "add_phones"),
        "additional-phone-id",
      ),
      name: {
        surname: cell(r, "lastName"),
        given: cell(r, "firstName"),
        patronymic: cell(r, "middleName"),
      },
      birthDate: cell(r, "birth_date"),
      gender: cell(r, "gender"),
      settlement: [
        ...behind(cities, cell(r, "city"), "settlement-id"),
        cell(r, "city_text"),
      ],
      social: linkColumns(r),
      specialties: idsOrTitles(
        specialities,
        links.specialtyTitles,
        cell(r, "specialties"),
        "specialty-id",
      ),
      workPlaces: workPlaces(cell(r, "work_places")),
      positions: behind(positionTitles, cell(r, "positions"), "position-id"),
      associations: behind(
        associationTitles,
        cell(r, "associations"),
        "association-id",
      ),
      created: cell(r, "@dateCreated_2"),
      modified: cell(r, "@dateChanged_2"),
      deleted: isTrue(cell(r, "delete")),
      blocked,
    });
  }

  rowsRead["intake-2024:all_users"] = raw.allUsers.length;
  let payloadNamesNotTaken = 0;
  for (const r of raw.allUsers) {
    const bubbleId = cell(r, "unique_id").trim();
    const written: FullName = {
      surname: cell(r, "surname"),
      given: cell(r, "name"),
      patronymic: cell(r, "middle"),
    };
    const { name, taken } = payloadOrder(
      written,
      payloadNames.get(allUserKey(cell(r, "id"))) ?? [],
    );
    if (name !== written) tally.correction("payload-order");
    if (!taken) payloadNamesNotTaken++;
    push({
      entity: "intake-2024:all_users",
      sourceId: cell(r, "id"),
      oldIds: bubbleIds.has(bubbleId)
        ? [recordId("bubble:users", bubbleId)]
        : [],
      email: cell(r, "email"),
      phone: cell(r, "phone"),
      extraEmails: contactList(cell(r, "add_emails")),
      extraPhones: contactList(cell(r, "add_phones")),
      name,
      birthDate: cell(r, "birthday"),
      gender: cell(r, "gender"),
      settlement: [cell(r, "city")],
      social: linkColumns(r),
      specialties: titles(cell(r, "specialties")),
      workPlaces: workPlaces(
        cell(r, "work_places").trim() === ""
          ? cell(r, "work_places_kate")
          : cell(r, "work_places"),
      ),
      positions: positions(cell(r, "positions")),
      associations: associations(cell(r, "associations")),
      created: cell(r, "@dateCreated"),
      ...stated(allUserKey(cell(r, "id"))),
      modified: cell(r, "@dateChanged"),
    });
  }

  rowsRead["intake-2024:new_users"] = raw.newUsers.length;
  for (const r of raw.newUsers)
    push({
      entity: "intake-2024:new_users",
      sourceId: cell(r, "id"),
      email: cell(r, "email"),
      created: cell(r, "@dateCreated"),
      modified: cell(r, "@dateChanged"),
    });

  // Every PRIMARY address of the bases above: an unlinked payload naming one is
  // no person of its own. It is never a key of the payload's person. An
  // additional address is a contact and proves no person (ADR-0016 design
  // §2.20), so a payload naming one stays a person.
  const known = new Set<string>();
  for (const r of records) if (r.email !== "") known.add(r.email);

  const payloadEmails = new Map<string, ListedContact[]>();
  const own: RawRow[] = [];
  for (const r of exchange) {
    const owner = ownerOf(r);
    const ids = cell(r, "ids").trim();
    if (owner !== null && owner !== looseKey(ids)) {
      payloadRows["linked-to-all-users"]++;
      continue;
    }
    const emails = contactEntries(cell(r, "emails"));
    const valid = validEmails(emails.map((c) => c.value));
    if (owner !== null) {
      payloadRows["loose-users-payload"]++;
      const list = payloadEmails.get(ids) ?? [];
      payloadEmails.set(ids, list);
      list.push(...emails);
    } else if (valid.length === 0) payloadRows["no-email"]++;
    else if (valid.some((v) => known.has(v))) payloadRows["known-email"]++;
    else own.push(r);
  }

  /** The main address of a list; several candidates give none and are counted. */
  const mainOf = (listed: readonly ListedContact[]) => {
    const m = mainEmail(listed);
    if (m.several) tally.unparsedField("main-email");
    return m.value;
  };

  // `loose_users` has no e-mail column: an address stands in `fail_mail` or in
  // the payload of the same `ids`; `fail_mail` mostly holds the phone.
  const allUserIds = new Set(raw.allUsers.map((r) => cell(r, "id")));
  rowsRead["intake-2024:loose_users"] = raw.looseUsers.length;
  for (const r of raw.looseUsers) {
    const fail = cell(r, "fail_mail").trim();
    const failIsEmail = fail.includes("@");
    const ids = cell(r, "ids").trim();
    const payload = payloadEmails.get(ids) ?? [];
    const failMail = failIsEmail ? (validEmails([fail])[0] ?? "") : "";
    // The payload's own main address, else the one of `fail_mail`.
    const inPayload = emailRule(mainEmail(payload).value).result !== "";
    const email =
      failMail !== "" && !inPayload
        ? failMail
        : mainOf(payload) || (failIsEmail ? fail : "");
    const phone = cell(r, "phone");
    const usable = phoneCell(phone, new Tally(), "phone") !== "";
    push({
      entity: "intake-2024:loose_users",
      sourceId: cell(r, "id"),
      // `ids` is the id space of `all_users`.
      oldIds: allUserIds.has(ids) ? [allUserKey(ids)] : [],
      email,
      extraEmails: validEmails([failMail, ...payload.map((c) => c.value)]),
      phone: usable || failIsEmail || fail === "" ? phone : fail,
      name: {
        surname: cell(r, "lastName"),
        given: cell(r, "firstName"),
        patronymic: cell(r, "secondName"),
      },
      created: cell(r, "@dateCreated_2"),
      ...stated(looseKey(ids)),
      modified: cell(r, "@dateChanged_2"),
    });
  }

  rowsRead["intake-2024:exchange_datawebhookdata"] = raw.exchange.length;
  for (const r of own) {
    push({
      ...payloadCells(r),
      email: mainOf(contactEntries(cell(r, "emails"))),
      name: payloadName(r),
      created: cell(r, "@dateCreated"),
    });
  }

  for (const r of raw.response) {
    if (cell(r, "response").trim() === "") continue;
    const entries = responseEntries(cell(r, "response"));
    if (entries === null)
      throw new PeopleRefusal(
        "raw_directual.response.response holds no list of entries",
      );
    rowsRead["intake-2024:response"] += entries.length;
    entries.forEach((e, i) =>
      push({
        entity: "intake-2024:response",
        sourceId: `${cell(r, "id")}#${i + 1}`,
        email: mainOf(e.emails),
        extraEmails: e.emails.map((c) => c.value),
        phone: e.phones[0] ?? "",
        extraPhones: e.phones.slice(1),
        name: e.name,
        gender: e.gender,
        settlement: [e.city],
        created: cell(r, "@dateCreated"),
        modified: cell(r, "@dateChanged"),
        test: e.test,
      }),
    );
  }

  records.sort((a, b) => byCodeUnit(a.id, b.id));
  const bad = records.find(
    (r, i) => r.sourceId === "" || r.id === records[i - 1]?.id,
  );
  if (bad !== undefined)
    throw new PeopleRefusal(`an empty or repeated source id in ${bad.entity}`);

  // A row the source marks deleted takes part in nothing: it is no evidence.
  const standing = records.filter((r) => !r.deleted);
  const personOf = personByExactKey(
    standing.map((r) => ({
      id: r.id,
      oldIds: r.oldIds,
      emails: [r.email],
      birthDate: r.birthDate,
      source: r.system,
      modifiedAt: r.modifiedAt,
    })),
  );
  const evidence = nameEvidence(
    standing.map((r) => ({ person: personOf.get(r.id)!, name: r.name })),
  );
  return {
    records: records.map((r) => {
      if (r.name === null) return r;
      for (const rule of [nameOrder, nameShift]) {
        const t = rule(r.name, evidence);
        if (t.result === r.name) continue;
        tally.correction(t.rule);
        return {
          ...r,
          name: t.result,
          ...(t.result.surname === "" ? { matchedName: r.name } : {}),
        };
      }
      return r;
    }),
    rowsRead,
    payloadRows,
    tally,
    blockedRows,
    supplierCardsUnresolved: suppliers.unresolved,
    payloadNamesNotTaken,
  };
}
