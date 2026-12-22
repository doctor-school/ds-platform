import {
  comparisonKey,
  emailKey,
  isPlaceholderPhone,
  type FullName,
} from "./value-rules.js";

/**
 * #4604 ADR-0016 design §2.20 «The cleansing step», people level — pure and
 * deterministic: which DS person rows are one person (`matchPeople`) and which
 * value of each field survives a merge (`survive` / `personSurvivorship`).
 * The values come in already cleansed by the value rules (`./value-rules.ts`);
 * the matcher compares names on their comparison key (`comparisonKey`: case +
 * ё fold) and e-mails on `emailKey`, and re-implements no normalisation. The
 * merge itself (`merge_log`, retire, undo, the resolver) is
 * `./people-merge.service.ts`. Rules, thresholds and the grouping rule: the
 * README «People level».
 */

/** The source systems of `migration_crosswalk.source_system`. */
export type MigrationSourceSystem =
  | "bubble"
  | "directual"
  | "intake-2024"
  | "shared-folder-2026-12-08"
  | "getcourse"
  | "external";

/** A person field whose value can be confirmed (a confirmed value wins survivorship). */
export type PersonField =
  "email" | "phone" | "name" | "birthDate" | "settlementId";

/** One DS person row as the matcher sees it — the cleansed attributes only. */
export interface PersonCandidate {
  /** The DS `users.id`. */
  readonly id: string;
  /**
   * The source identity keys of the row (e.g. `bubble:users:<id>`): two rows
   * the crosswalk ties to one source record set carry the same key — a
   * Directual mirror row is keyed by the Bubble id it mirrors.
   */
  readonly oldIds: readonly string[];
  /** Normalised e-mails (`email` rule results). */
  readonly emails: readonly string[];
  /** E.164 phones (`phone` rule results). */
  readonly phones: readonly string[];
  /** `fullName` / `fullNameFields` result; null when there is none. */
  readonly name: FullName | null;
  /** `YYYY-MM-DD`. */
  readonly birthDate: string | null;
  /** Read only to tell the holders of one phone apart. */
  readonly gender: "female" | "male" | null;
  /** The matched GAR settlement id (`value_crosswalk.target_id`). */
  readonly settlementId: string | null;
  /** The matched Minzdrav specialty ids. */
  readonly specialtyIds: readonly string[];
  /** The source the row was made from. */
  readonly source: MigrationSourceSystem;
  /** The source record's last change; null when the source carries none. */
  readonly modifiedAt: Date | null;
  /**
   * The row is a live account (a real IdP identity). Required, no default: an
   * auto merge never retires a live account only because the caller says
   * which rows are live — `users.zitadel_sub` is set on every row, so the flag
   * cannot be read from the column. How the people transform derives it is
   * #4490 (comment 7577468112): source records are clustered before any
   * account exists, and every live account is passed with `true`.
   */
  readonly hasIdpSubject: boolean;
  /**
   * The e-mails verified at the IdP on this row: `users.email` when
   * `users.email_verified`; empty otherwise. Only IdP-verified contacts, never
   * a source's own «confirmed» flag (#4490, comment 7577468112).
   */
  readonly verifiedEmails: readonly string[];
  /**
   * The phones verified at the IdP on this row: `users.phone` when
   * `users.phone_verified`; empty otherwise. Only IdP-verified contacts (#4490).
   */
  readonly verifiedPhones: readonly string[];
  /** Fields whose value on this row is confirmed. */
  readonly confirmed: readonly PersonField[];
}

/** The merge rules, in their fixed order (the order breaks ties). */
export const PEOPLE_RULES = [
  "same-old-id",
  "same-email",
  "phone-surname",
  "full-name-birth-date",
  "full-name-settlement-specialty",
] as const;
export type PeopleRule = (typeof PEOPLE_RULES)[number];

/** Why a pair that is a match is held for review instead of auto-merged. */
export const HOLD_REASONS = [
  "shared-phone",
  "two-idp-subjects",
  "group-conflict",
  "unverified-identifier",
  "indirect-to-live-account",
  "undone-merge",
  "phone-name-conflict",
  "additional-email",
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/**
 * A person merge that was undone (`merge_log.undone_at` set): the pair, in
 * either direction, is never auto-merged again — it is queued `undone-merge`.
 */
export interface UndoneMerge {
  readonly survivorId: string;
  readonly mergedId: string;
  readonly rule: PeopleRule;
  readonly confidence: number;
}

/** One matched pair of rows, `a < b` by code unit. */
export interface PersonPair {
  readonly a: string;
  readonly b: string;
  readonly rule: PeopleRule;
  /** In [0, 1], three decimals (`merge_log.confidence`). */
  readonly confidence: number;
  readonly decision: "auto" | "queued";
  /** Set when `decision` is `queued`. */
  readonly held?: HoldReason;
}

/** A row folded into the survivor and the auto pair that brought it in. */
export interface PersonGroupMerge {
  readonly mergedId: string;
  readonly rule: PeopleRule;
  readonly confidence: number;
}

/** One group of `auto` pairs: the survivor and the rows merged into it. */
export interface PersonGroup {
  readonly survivorId: string;
  readonly merges: readonly PersonGroupMerge[];
}

/** A pair of rows by id, in either order. */
export interface RowPair {
  readonly a: string;
  readonly b: string;
}

export interface PeopleMatch {
  /** Every matched pair, sorted by `(a, b)`; queued pairs are for the register. */
  readonly pairs: readonly PersonPair[];
  /** The auto groups, sorted by `survivorId`. */
  readonly groups: readonly PersonGroup[];
  /** Rows whose full name is a placeholder (`PLACEHOLDER_NAME_MAX_HOLDERS`): it takes part in no rule. */
  readonly placeholderNameRows: number;
  /** Rows holding a placeholder phone (`isPlaceholderPhone`): that phone is no matching key; the value stays. */
  readonly placeholderPhoneRows: number;
  /** Pairs some rule matched that carry two different birth dates, with no phone and full name in common: provably two people, no pair. */
  readonly distinct: number;
}

// ── thresholds ────────────────────────────────────────────────────────────────

/**
 * Scores are integer thousandths, so a threshold compare is exact. A probable
 * rule at or above its threshold is `auto`; below it the two rows are no pair.
 *
 * phone + surname: a shared E.164 phone and an equal surname; 800 + 100 equal
 * given name + 50 equal patronymic − 400 differing given name − 200 differing
 * patronymic. At the threshold: the given name is equal too. With an equal
 * given name a differing patronymic or birth date (− 200 each) is a queued
 * pair (`phone-name-conflict`), not a match below the threshold.
 */
export const PHONE_SURNAME_THRESHOLD = 0.9;
/**
 * full name + birth date: equal surname and given name and an equal birth
 * date; 900 + 50 equal patronymic − 300 differing patronymic. At the
 * threshold: a patronymic missing on a side.
 */
export const FULL_NAME_BIRTH_DATE_THRESHOLD = 0.9;
/**
 * full name + settlement + specialty: equal surname and given name, the same
 * settlement and ≥ 1 shared specialty; 750 + 100 equal patronymic − 300
 * differing patronymic + 50 the same specialty set. At the threshold: an
 * equal patronymic and an overlapping specialty set.
 */
export const FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD = 0.85;
/**
 * A full name (surname + given name, in either order) carried by more rows
 * than this in one run is a placeholder, not a name: it is blank for every
 * rule and every block. Real namesakes stay far below it (the largest real
 * surname + given name group expected among the old platform's ~77 k person
 * clusters is a few dozen), a placeholder sits far above it (one placeholder
 * name sat on 1,441 clusters on stage raw), and a real name wrongly caught
 * only loses its name rules — a missed merge, never a wrong one.
 */
export const PLACEHOLDER_NAME_MAX_HOLDERS = 100;
/**
 * A phone held by more people than this is shared (never auto). Rows tied by an
 * exact key are one person (`phoneHolders`), and so are the holders of one full
 * name whom nothing contradicts (`oneNameHolders`), though a phone that only
 * this rule frees joins no two holders without a further field in common; for a
 * pair with a live account every row counts.
 */
export const SHARED_PHONE_MAX_HOLDERS = 2;

/**
 * The source priority that breaks survivorship and survivor ties: Bubble (the
 * system of record) > Directual (its mirror) > the 2024 intake > every other
 * source.
 */
export const SOURCE_PRIORITY: readonly MigrationSourceSystem[] = [
  "bubble",
  "directual",
  "intake-2024",
];

const milli = (n: number) => Math.round(n * 1000);
const THRESHOLD: Readonly<Record<PeopleRule, number>> = {
  "same-old-id": 1000,
  "same-email": 1000,
  "phone-surname": milli(PHONE_SURNAME_THRESHOLD),
  "full-name-birth-date": milli(FULL_NAME_BIRTH_DATE_THRESHOLD),
  "full-name-settlement-specialty": milli(
    FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD,
  ),
};

// ── helpers ───────────────────────────────────────────────────────────────────

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const RULE_ORDER = new Map(PEOPLE_RULES.map((r, i) => [r, i]));

export function sourceRank(source: MigrationSourceSystem): number {
  const i = SOURCE_PRIORITY.indexOf(source);
  return i === -1 ? SOURCE_PRIORITY.length : i;
}

type Agreement = "equal" | "absent" | "differ";

interface NameKey {
  readonly surname: string;
  readonly given: string;
  readonly patronymic: string;
}

function nameKey(name: FullName | null): NameKey {
  const k = (v: string | undefined) => comparisonKey(v ?? "").value;
  return {
    surname: k(name?.surname),
    given: k(name?.given),
    patronymic: k(name?.patronymic),
  };
}

function agree(x: string, y: string): Agreement {
  if (x === "" || y === "") return "absent";
  return x === y ? "equal" : "differ";
}

const intersects = (x: ReadonlySet<string>, y: ReadonlySet<string>) =>
  [...x].some((v) => y.has(v));

interface Row {
  readonly c: PersonCandidate;
  readonly oldIds: ReadonlySet<string>;
  readonly emails: ReadonlySet<string>;
  readonly phones: ReadonlySet<string>;
  readonly name: NameKey;
  readonly specialties: ReadonlySet<string>;
  readonly verifiedEmails: ReadonlySet<string>;
  readonly verifiedPhones: ReadonlySet<string>;
}

/** The name's identity regardless of part order; empty without both parts. */
const nameIdentity = (n: NameKey): string =>
  n.surname === "" || n.given === ""
    ? ""
    : [n.surname, n.given].sort(byCodeUnit).join("\u0000");

const BLANK_NAME: NameKey = { surname: "", given: "", patronymic: "" };

/** The name identities carried by more than `PLACEHOLDER_NAME_MAX_HOLDERS` candidates. */
function placeholderNames(candidates: readonly PersonCandidate[]): Set<string> {
  const holders = new Map<string, number>();
  for (const c of candidates) {
    const k = nameIdentity(nameKey(c.name));
    if (k !== "") holders.set(k, (holders.get(k) ?? 0) + 1);
  }
  return new Set(
    [...holders]
      .filter(([, n]) => n > PLACEHOLDER_NAME_MAX_HOLDERS)
      .map(([k]) => k),
  );
}

/** An E.164 phone (`+…`) that is a placeholder: no matching key. */
const placeholderPhone = (p: string) =>
  p !== "" && isPlaceholderPhone(p.replace(/^\+/, ""));

function toRow(c: PersonCandidate, placeholders: ReadonlySet<string>): Row {
  const name = nameKey(c.name);
  return {
    c,
    oldIds: new Set(c.oldIds.filter((v) => v !== "")),
    emails: new Set(c.emails.map(emailKey).filter((v) => v !== "")),
    phones: new Set(c.phones.filter((v) => v !== "" && !placeholderPhone(v))),
    name: placeholders.has(nameIdentity(name)) ? BLANK_NAME : name,
    specialties: new Set(c.specialtyIds),
    verifiedEmails: new Set(c.verifiedEmails.map(emailKey)),
    verifiedPhones: new Set(c.verifiedPhones),
  };
}

interface Hit {
  readonly rule: PeopleRule;
  readonly score: number;
  readonly held?: HoldReason;
}

/** Surname and given name of one row are the other's given name and surname. */
const swapped = (x: NameKey, y: NameKey) =>
  x.surname !== "" &&
  x.given !== "" &&
  x.surname === y.given &&
  x.given === y.surname;

/**
 * Two rows that are provably two people: both carry a birth date and the
 * dates differ. Rows tied by the same old id are excepted — one source record
 * is never two people.
 */
const twoPeople = (x: Row, y: Row) =>
  x.c.birthDate !== null &&
  y.c.birthDate !== null &&
  x.c.birthDate !== y.c.birthDate &&
  !intersects(x.oldIds, y.oldIds);

/**
 * Every rule that fires for one pair; `"distinct"` when the pair carries two
 * different birth dates (provably two people) and some rule other than the
 * same old id fired — the same old id is one source record, not evidence. One
 * phone and one full name with different patronymics or birth dates is the
 * exception: that may be a mistake of one record, so it is a held hit, unless
 * the exact keys prove the two rows one person (`samePerson`).
 */
function evaluate(
  x: Row,
  y: Row,
  phonesShared: SharedPhones,
  samePerson: boolean,
): Hit[] | "distinct" {
  const phoneShared = (p: string) =>
    x.c.hasIdpSubject || y.c.hasIdpSubject
      ? phonesShared.byRow.has(p)
      : phonesShared.byHolder.has(p) &&
        (phonesShared.byPerson.has(p) || !phonesShared.confirmed(p, x, y));
  const hits: Hit[] = [];
  const at = (rule: PeopleRule, score: number, held?: HoldReason) => {
    if (score >= THRESHOLD[rule])
      hits.push(held === undefined ? { rule, score } : { rule, score, held });
  };
  // Surname and given name swapped count as an equal name, scored as one.
  const swap = swapped(x.name, y.name);
  const surname = swap ? "equal" : agree(x.name.surname, y.name.surname);
  const given = swap ? "equal" : agree(x.name.given, y.name.given);
  const patronymic = agree(x.name.patronymic, y.name.patronymic);
  const fullName = surname === "equal" && given === "equal";

  const sameOldId = intersects(x.oldIds, y.oldIds);
  const sameEmail = intersects(x.emails, y.emails);
  const phones = [...x.phones].filter((p) => y.phones.has(p));
  const sameBirth = x.c.birthDate !== null && x.c.birthDate === y.c.birthDate;
  const sameSettlement =
    x.c.settlementId !== null && x.c.settlementId === y.c.settlementId;
  const sharedSpecialty = intersects(x.specialties, y.specialties);

  if (sameOldId) at("same-old-id", 1000);
  if (sameEmail) at("same-email", 1000);
  if (phones.length > 0 && surname === "equal") {
    const score =
      800 +
      (given === "equal" ? 100 : 0) +
      (patronymic === "equal" ? 50 : 0) -
      (given === "differ" ? 400 : 0) -
      (patronymic === "differ" ? 200 : 0);
    const shared = phones.every(phoneShared);
    at("phone-surname", score, shared ? "shared-phone" : undefined);
  }
  if (fullName && sameBirth)
    at(
      "full-name-birth-date",
      900 +
        (patronymic === "equal" ? 50 : 0) -
        (patronymic === "differ" ? 300 : 0),
    );
  if (fullName && sameSettlement && sharedSpecialty) {
    const sameSet =
      x.specialties.size === y.specialties.size &&
      [...x.specialties].every((s) => y.specialties.has(s));
    at(
      "full-name-settlement-specialty",
      750 +
        (patronymic === "equal" ? 100 : 0) -
        (patronymic === "differ" ? 300 : 0) +
        (sameSet ? 50 : 0),
    );
  }
  const distinct = twoPeople(x, y);
  if (
    phones.length > 0 &&
    fullName &&
    !samePerson &&
    (distinct || patronymic === "differ")
  ) {
    const conflict: Hit = {
      rule: "phone-surname",
      score:
        900 +
        (patronymic === "equal" ? 50 : 0) -
        (patronymic === "differ" ? 200 : 0) -
        (distinct ? 200 : 0),
      held: "phone-name-conflict",
    };
    if (distinct) return [conflict];
    hits.push(conflict);
  }
  if (distinct) return hits.length > 0 ? "distinct" : [];

  if (x.c.hasIdpSubject && y.c.hasIdpSubject)
    return hits.map((h) => ({ ...h, held: h.held ?? "two-idp-subjects" }));
  const live = x.c.hasIdpSubject ? x : y.c.hasIdpSubject ? y : null;
  if (live === null) return hits;
  // A live account is joined automatically only on a contact verified on it
  // at the IdP: same-email on a verified e-mail, phone-surname on a verified
  // phone that is not shared; every other rule into it is held.
  const verified = (rule: PeopleRule): boolean => {
    if (rule === "same-email")
      return [...x.emails].some(
        (e) => y.emails.has(e) && live.verifiedEmails.has(e),
      );
    if (rule === "phone-surname")
      return phones.some((p) => !phoneShared(p) && live.verifiedPhones.has(p));
    return false;
  };
  return hits.map((h) =>
    h.held !== undefined || verified(h.rule)
      ? h
      : { ...h, held: "unverified-identifier" },
  );
}

/** The pair's one result: an auto hit over a held one, then the score, then the rule order. */
function best(hits: readonly Hit[]): Hit | undefined {
  return [...hits].sort(
    (h, k) =>
      (h.held === undefined ? 0 : 1) - (k.held === undefined ? 0 : 1) ||
      k.score - h.score ||
      RULE_ORDER.get(h.rule)! - RULE_ORDER.get(k.rule)!,
  )[0];
}

/** The shared phones, counted three ways. */
interface SharedPhones {
  /** Holders as the exact keys prove them (`phoneHolders`). */
  readonly byHolder: ReadonlySet<string>;
  /** The holders of one full name whom nothing contradicts count once (`oneNameHolders`). */
  readonly byPerson: ReadonlySet<string>;
  /**
   * Two rows of one full name on the phone, whom something beside the phone and
   * the name ties. A phone shared `byHolder` and not `byPerson` is free for
   * such a pair only.
   */
  readonly confirmed: (phone: string, x: Row, y: Row) => boolean;
  /** Every row is a holder: read for a pair with a live account, so a hold on one never loosens. */
  readonly byRow: ReadonlySet<string>;
}

/**
 * The person behind each row, as far as an exact key proves it: the rows tied
 * by the same old id or the same e-mail — a tie to a live account only on an
 * e-mail verified on it, two live accounts never — and not `apart` (a rejected
 * or undone pair). A tied set with two different birth dates anywhere in it
 * proves nothing: each of its rows stands for itself. A row that
 * is not in the result is its own holder.
 */
function phoneHolders(
  blocked: readonly (readonly [Row, Row])[],
  apart: (a: string, b: string) => boolean,
): Map<Row, Row> {
  const setOf = new Map<Row, Row[]>();
  for (const [x, y] of blocked) {
    const live = x.c.hasIdpSubject ? x : y.c.hasIdpSubject ? y : null;
    const tied =
      live === null
        ? intersects(x.oldIds, y.oldIds) || intersects(x.emails, y.emails)
        : !(x.c.hasIdpSubject && y.c.hasIdpSubject) &&
          [...x.emails].some(
            (e) => y.emails.has(e) && live.verifiedEmails.has(e),
          );
    if (!tied || apart(x.c.id, y.c.id)) continue;
    const sx = setOf.get(x) ?? [x];
    const sy = setOf.get(y) ?? [y];
    if (sx === sy) continue;
    const joined = [...sx, ...sy];
    for (const r of joined) setOf.set(r, joined);
  }
  const holder = new Map<Row, Row>();
  for (const set of new Set(setOf.values())) {
    const split = set.some((x, i) =>
      set.some((y, j) => j > i && (twoPeople(x, y) || apart(x.c.id, y.c.id))),
    );
    if (!split) for (const r of set) holder.set(r, set[0]!);
  }
  return holder;
}

/**
 * Source records → the person behind each, by record id: the same tie as the
 * holders of a phone (`phoneHolders`), for a rule that counts people before the
 * matching. A record tied to no other is its own person.
 */
export function personByExactKey(
  records: readonly Pick<
    PersonCandidate,
    "id" | "oldIds" | "emails" | "birthDate" | "source" | "modifiedAt"
  >[],
): Map<string, string> {
  const rows = records.map((r) =>
    toRow(
      {
        ...r,
        // Only the exact keys pair the rows here.
        phones: [],
        name: null,
        gender: null,
        settlementId: null,
        specialtyIds: [],
        hasIdpSubject: false,
        verifiedEmails: [],
        verifiedPhones: [],
        confirmed: [],
      },
      new Set(),
    ),
  );
  const holders = phoneHolders(blockedPairs(rows), () => false);
  return new Map(rows.map((r) => [r.c.id, (holders.get(r) ?? r).c.id]));
}

/** The rows that have each phone. */
function rowsByPhone(rows: readonly Row[]): Map<string, Row[]> {
  const byPhone = new Map<string, Row[]>();
  for (const r of rows)
    for (const p of r.phones) {
      const list = byPhone.get(p);
      if (list === undefined) byPhone.set(p, [r]);
      else list.push(r);
    }
  return byPhone;
}

/**
 * The holders of a phone (`phoneHolders`) who all carry one full name on it,
 * surname and given name in either order: they count as one holder. What
 * contradicts keeps each of them a holder: two patronymics of that name, two
 * birth dates or two genders anywhere among their rows, or a pair that is
 * `apart` (rejected or undone). Each set comes split into the holders that a
 * patronymic or birth date in common ties, directly or
 * through another of the set: only those are joined by the phone.
 */
function oneNameHolders(
  rows: readonly Row[],
  holderOf: (r: Row) => Row,
  apart: (a: string, b: string) => boolean,
): (onPhone: readonly Row[]) => Row[][][] {
  const rowsOf = new Map<Row, Row[]>();
  for (const r of rows) {
    const h = holderOf(r);
    const list = rowsOf.get(h);
    if (list === undefined) rowsOf.set(h, [r]);
    else list.push(r);
  }
  const several = (values: readonly (string | null)[]) =>
    new Set(values.filter((v) => v !== null && v !== "")).size > 1;
  return (onPhone) => {
    const namesOf = new Map<Row, Set<string>>();
    for (const r of onPhone) {
      const h = holderOf(r);
      namesOf.set(h, (namesOf.get(h) ?? new Set()).add(nameIdentity(r.name)));
    }
    const holdersOf = new Map<string, Row[]>();
    for (const [h, names] of namesOf) {
      const [name] = names;
      if (names.size === 1 && name !== "")
        holdersOf.set(name!, [...(holdersOf.get(name!) ?? []), h]);
    }
    const sets: Row[][][] = [];
    for (const [name, holders] of holdersOf) {
      if (holders.length === 1) continue;
      const all = holders.flatMap((h) => rowsOf.get(h)!);
      const patronymicOf = (r: Row) =>
        nameIdentity(r.name) === name ? r.name.patronymic : "";
      const contradicted =
        several(all.map(patronymicOf)) ||
        several(all.map((r) => r.c.birthDate)) ||
        several(all.map((r) => r.c.gender)) ||
        all.some((x, i) => all.some((y, k) => k > i && apart(x.c.id, y.c.id)));
      if (contradicted) continue;
      const tied = (a: Row, b: Row) =>
        rowsOf
          .get(a)!
          .some((x) =>
            rowsOf
              .get(b)!
              .some(
                (y) =>
                  agree(patronymicOf(x), patronymicOf(y)) === "equal" ||
                  agree(x.c.birthDate ?? "", y.c.birthDate ?? "") === "equal",
              ),
          );
      let parts: Row[][] = [];
      for (const h of holders) {
        const mine = parts.filter((part) => part.some((o) => tied(h, o)));
        parts = [
          ...parts.filter((part) => !mine.includes(part)),
          [...mine.flat(), h],
        ];
      }
      sets.push(parts);
    }
    return sets;
  };
}

/** The phones that are shared, and the pairs a phone may join, by the holders of one name. */
function sharedPhones(
  rows: readonly Row[],
  holderOf: (r: Row) => Row,
  apart: (a: string, b: string) => boolean,
): SharedPhones {
  const oneName = oneNameHolders(rows, holderOf, apart);
  const byPhone = rowsByPhone(rows);
  const holdersOn = (hs: readonly Row[]) => new Set(hs.map(holderOf)).size;
  const byHolder = sharedPhoneSet(byPhone, (_, hs) => holdersOn(hs));
  const counted = new Map<string, number>();
  const partOf = new Map<string, Map<Row, number>>();
  for (const p of byHolder) {
    const hs = byPhone.get(p)!;
    const sets = oneName(hs);
    counted.set(
      p,
      sets.reduce((n, parts) => n - parts.flat().length + 1, holdersOn(hs)),
    );
    partOf.set(
      p,
      new Map(sets.flat().flatMap((part, i) => part.map((h) => [h, i]))),
    );
  }
  return {
    byHolder,
    byPerson: sharedPhoneSet(
      byPhone,
      (p, hs) => counted.get(p) ?? holdersOn(hs),
    ),
    confirmed: (p, x, y) => {
      const part = partOf.get(p)?.get(holderOf(x));
      return (
        holderOf(x) === holderOf(y) ||
        (part !== undefined && part === partOf.get(p)!.get(holderOf(y)))
      );
    },
    byRow: sharedPhoneSet(byPhone, (_, hs) => hs.length),
  };
}

/**
 * A phone is shared when more than `SHARED_PHONE_MAX_HOLDERS` holders have it,
 * or when two or more holders do and its rows carry ≥ 2 different surnames —
 * rows that all carry one full name, surname and given name swapped or not,
 * carry one name.
 */
function sharedPhoneSet(
  byPhone: ReadonlyMap<string, readonly Row[]>,
  holdersAmong: (phone: string, onPhone: readonly Row[]) => number,
): Set<string> {
  const shared = new Set<string>();
  for (const [p, hs] of byPhone) {
    const holders = holdersAmong(p, hs);
    const named = hs.filter((h) => h.name.surname !== "");
    const surnames = new Set(named.map((h) => h.name.surname)).size;
    const identities = new Set(named.map((h) => nameIdentity(h.name)));
    const oneName = identities.size === 1 && !identities.has("");
    if (
      holders > SHARED_PHONE_MAX_HOLDERS ||
      (holders >= 2 && surnames >= 2 && !oneName)
    )
      shared.add(p);
  }
  return shared;
}

/** The candidate pairs: rows sharing an old id, an e-mail, a phone or a surname + given name (in either order). */
function blockedPairs(rows: readonly Row[]): [Row, Row][] {
  const blocks = new Map<string, Row[]>();
  const put = (key: string, r: Row) =>
    blocks.set(key, [...(blocks.get(key) ?? []), r]);
  for (const r of rows) {
    for (const v of r.oldIds) put(`o\u0000${v}`, r);
    for (const v of r.emails) put(`e\u0000${v}`, r);
    for (const v of r.phones) put(`p\u0000${v}`, r);
    const name = nameIdentity(r.name);
    if (name !== "") put(`n\u0000${name}`, r);
  }
  const seen = new Set<string>();
  const out: [Row, Row][] = [];
  for (const members of blocks.values())
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) {
        const [x, y] =
          members[i]!.c.id < members[j]!.c.id
            ? [members[i]!, members[j]!]
            : [members[j]!, members[i]!];
        if (x.c.id === y.c.id) continue;
        const key = `${x.c.id}\u0000${y.c.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push([x, y]);
      }
  return out.sort(
    ([a1, b1], [a2, b2]) =>
      byCodeUnit(a1.c.id, a2.c.id) || byCodeUnit(b1.c.id, b2.c.id),
  );
}

/** Survivor order: an IdP subject, then the source priority, then the newer source record, then the smaller id. */
function survivorOrder(x: PersonCandidate, y: PersonCandidate): number {
  return (
    (y.hasIdpSubject ? 1 : 0) - (x.hasIdpSubject ? 1 : 0) ||
    sourceRank(x.source) - sourceRank(y.source) ||
    (y.modifiedAt?.getTime() ?? -Infinity) -
      (x.modifiedAt?.getTime() ?? -Infinity) ||
    byCodeUnit(x.id, y.id)
  );
}

// ── matching ──────────────────────────────────────────────────────────────────

/** Pair strength: confidence, then the rule order, then the ids. */
const strength = (p: PersonPair, q: PersonPair) =>
  q.confidence - p.confidence ||
  RULE_ORDER.get(p.rule)! - RULE_ORDER.get(q.rule)! ||
  byCodeUnit(p.a, q.a) ||
  byCodeUnit(p.b, q.b);

const touches = (p: PersonPair, id: string) => p.a === id || p.b === id;

/** The connected components of `ids` over `links` (both ends in `ids`), each sorted by id. */
function componentsOf(
  ids: ReadonlySet<string>,
  links: readonly PersonPair[],
): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of [...ids].sort(byCodeUnit)) {
    if (seen.has(start)) continue;
    const comp = [start];
    seen.add(start);
    for (let i = 0; i < comp.length; i++)
      for (const p of links) {
        if (!touches(p, comp[i]!)) continue;
        const other = p.a === comp[i] ? p.b : p.a;
        if (!ids.has(other) || seen.has(other)) continue;
        seen.add(other);
        comp.push(other);
      }
    out.push(comp.sort(byCodeUnit));
  }
  return out;
}

export interface MatchOptions {
  /** The undone person merges among the candidates (`merge_log`): queued `undone-merge`. */
  readonly undoneMerges?: readonly UndoneMerge[];
  /**
   * The pairs rejected in the merge-candidate register (`merge_candidates`,
   * status `rejected`): never returned again and never merged, and — like a
   * queued relation — never joined transitively.
   */
  readonly rejectedPairs?: readonly RowPair[];
}

/**
 * The people matcher. A full name carried by more than
 * `PLACEHOLDER_NAME_MAX_HOLDERS` rows is a placeholder and blank, a
 * placeholder phone (`isPlaceholderPhone`) is no key (both for matching only:
 * the candidate's values are untouched); a surname
 * and given name swapped count as an equal name. Pairs: the best firing rule
 * per pair (exact keys, probable rules at or above their thresholds — a bare
 * full name is no pair), with the never-auto rules applied; a pair with two
 * different birth dates is no pair (counted `distinct`; the same old id
 * excepted), unless one phone and one full name stand against them: that pair,
 * and one with two patronymics, is queued (`phone-name-conflict`); a pair with an undone merge is queued (`undone-merge`); a pair
 * rejected in the register is dropped. Groups: the `auto` pairs, strongest first (confidence,
 * rule order, ids), joined by a constrained union — a pair whose join would
 * put two rows with a queued relation, two rows with an IdP subject or two
 * rows with two different known birth dates (the same old id excepted) into
 * one group is demoted to `queued` / `group-conflict`. A pair into a row with
 * an IdP subject is `auto` only on a contact verified on that row
 * (`unverified-identifier` otherwise), and a live account's group keeps only
 * the rows with their own auto pair to it: the others are queued against it
 * (`indirect-to-live-account`) and group among themselves.
 */
export function matchPeople(
  candidates: readonly PersonCandidate[],
  options: MatchOptions = {},
): PeopleMatch {
  const placeholders = placeholderNames(candidates);
  const rows = [...candidates]
    .sort((x, y) => byCodeUnit(x.id, y.id))
    .map((c) => toRow(c, placeholders));
  const placeholderNameRows = rows.filter((r) => r.name === BLANK_NAME).length;
  const placeholderPhoneRows = candidates.filter((c) =>
    c.phones.some(placeholderPhone),
  ).length;
  const byId = new Map(rows.map((r) => [r.c.id, r.c]));
  const pairKey = (a: string, b: string) =>
    a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  const rejected = new Set(
    (options.rejectedPairs ?? []).map((p) => pairKey(p.a, p.b)),
  );
  const undoneKeys = new Set(
    (options.undoneMerges ?? []).map((u) => pairKey(u.survivorId, u.mergedId)),
  );
  const blocked = blockedPairs(rows);
  const apart = (a: string, b: string) => {
    const key = pairKey(a, b);
    return rejected.has(key) || undoneKeys.has(key);
  };
  const holders = phoneHolders(blocked, apart);
  const phonesShared = sharedPhones(rows, (r) => holders.get(r) ?? r, apart);

  const pairs: PersonPair[] = [];
  let distinct = 0;
  for (const [x, y] of blocked) {
    const holder = holders.get(x);
    const hits = evaluate(
      x,
      y,
      phonesShared,
      holder !== undefined && holder === holders.get(y),
    );
    if (hits === "distinct") {
      distinct++;
      continue;
    }
    const hit = best(hits);
    if (hit === undefined || rejected.has(pairKey(x.c.id, y.c.id))) continue;
    const base = {
      a: x.c.id,
      b: y.c.id,
      rule: hit.rule,
      confidence: hit.score / 1000,
    };
    pairs.push(
      hit.held === undefined
        ? { ...base, decision: "auto" }
        : { ...base, decision: "queued", held: hit.held },
    );
  }

  // An undone merge is never redone: its pair is queued, a pair of its own
  // when the two rows are no pair this run (the strongest undone row names it).
  const pairAt = (a: string, b: string) =>
    pairs.findIndex((p) => p.a === a && p.b === b);
  const undone = (options.undoneMerges ?? [])
    .filter(
      (u) =>
        u.survivorId !== u.mergedId &&
        byId.has(u.survivorId) &&
        byId.has(u.mergedId),
    )
    .map((u) => {
      const [a, b] = [u.survivorId, u.mergedId].sort(byCodeUnit) as [
        string,
        string,
      ];
      return { a, b, rule: u.rule, confidence: u.confidence };
    })
    .sort((p, q) =>
      strength({ ...p, decision: "auto" }, { ...q, decision: "auto" }),
    );
  for (const u of undone) {
    if (rejected.has(pairKey(u.a, u.b))) continue;
    const k = pairAt(u.a, u.b);
    if (k === -1)
      pairs.push({ ...u, decision: "queued", held: "undone-merge" });
    else pairs[k] = { ...pairs[k]!, decision: "queued", held: "undone-merge" };
  }

  // Constrained union of the auto pairs. Besides a queued (or rejected)
  // relation, two rows with two different known birth dates block a join —
  // the pair rule alone would let a row without a birth date bridge them.
  const rowOf = new Map(rows.map((r) => [r.c.id, r]));
  const queuedWith = new Map<string, Set<string>>();
  const relate = (a: string, b: string) => {
    queuedWith.set(a, (queuedWith.get(a) ?? new Set()).add(b));
    queuedWith.set(b, (queuedWith.get(b) ?? new Set()).add(a));
  };
  for (const p of pairs) if (p.decision === "queued") relate(p.a, p.b);
  for (const p of options.rejectedPairs ?? [])
    if (byId.has(p.a) && byId.has(p.b) && p.a !== p.b) relate(p.a, p.b);
  const component = new Map<string, Set<string>>();
  const members = (id: string) => component.get(id) ?? new Set([id]);
  const order = pairs
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.decision === "auto")
    .sort(({ p }, { p: q }) => strength(p, q));
  /** The accepted auto pairs, in union order (strongest first). */
  const accepted: PersonPair[] = [];
  for (const { p, i } of order) {
    const cx = members(p.a);
    const cy = members(p.b);
    if (cx === cy || cx.has(p.b)) {
      accepted.push(p);
      continue;
    }
    const idp = (c: Set<string>) =>
      [...c].some((id) => byId.get(id)!.hasIdpSubject);
    const conflict =
      (idp(cx) && idp(cy)) ||
      [...cx].some((u) =>
        [...cy].some(
          (v) =>
            queuedWith.get(u)?.has(v) ||
            twoPeople(rowOf.get(u)!, rowOf.get(v)!),
        ),
      );
    if (conflict) {
      pairs[i] = { ...p, decision: "queued", held: "group-conflict" };
      continue;
    }
    const joined = new Set([...cx, ...cy]);
    for (const id of joined) component.set(id, joined);
    accepted.push(p);
  }

  /** The accepted pairs per row, in union order — the groups read only their own rows' pairs. */
  const acceptedOf = new Map<string, PersonPair[]>();
  for (const p of accepted)
    for (const id of [p.a, p.b]) {
      const list = acceptedOf.get(id);
      if (list === undefined) acceptedOf.set(id, [p]);
      else list.push(p);
    }

  const groups: PersonGroup[] = [];
  /**
   * One group; each merged row carries its strongest accepted pair inside the
   * group — with a live survivor, its direct pair with the survivor.
   */
  const toGroup = (ids: readonly string[]) => {
    const inside = new Set(ids);
    const ordered = ids.map((id) => byId.get(id)!).sort(survivorOrder);
    const survivor = ordered[0]!;
    const merges = ordered
      .slice(1)
      .map((m) => {
        const via = acceptedOf
          .get(m.id)!
          .filter(
            (p) =>
              inside.has(p.a) &&
              inside.has(p.b) &&
              (!survivor.hasIdpSubject || touches(p, survivor.id)),
          )
          .sort(strength)[0]!;
        return { mergedId: m.id, rule: via.rule, confidence: via.confidence };
      })
      .sort((x, y) => byCodeUnit(x.mergedId, y.mergedId));
    groups.push({ survivorId: survivor.id, merges });
  };

  const done = new Set<Set<string>>();
  const components = [...component.values()]
    .filter((c) => !done.has(c) && done.add(c))
    .map((c) => [...c].sort(byCodeUnit))
    .sort((x, y) => byCodeUnit(x[0]!, y[0]!));
  for (const c of components) {
    const survivor = c.map((id) => byId.get(id)!).sort(survivorOrder)[0]!;
    const live = survivor.id;
    const direct = new Set(
      acceptedOf.get(live)!.map((p) => (p.a === live ? p.b : p.a)),
    );
    const held = new Set(c.filter((id) => id !== live && !direct.has(id)));
    if (!survivor.hasIdpSubject || held.size === 0) {
      toGroup(c);
      continue;
    }
    // A live account takes in only the rows with their own auto pair to it.
    if (direct.size > 0) toGroup([live, ...[...direct].sort(byCodeUnit)]);
    // Each held row's relation to it: the weakest link of the row's best path
    // to the live row — the pair whose join first connected them in the
    // union order (strongest first).
    const link = new Map<string, PersonPair>();
    const sets = new Map<string, Set<string>>();
    const setOf = (id: string) => sets.get(id) ?? new Set([id]);
    const inComponent = new Set(c);
    for (const p of accepted) {
      if (!inComponent.has(p.a)) continue;
      const sx = setOf(p.a);
      const sy = setOf(p.b);
      if (sx.has(p.b)) continue;
      const other = sx.has(live) ? sy : sy.has(live) ? sx : null;
      if (other !== null)
        for (const id of other) if (!link.has(id)) link.set(id, p);
      const joined = new Set([...sx, ...sy]);
      for (const id of joined) sets.set(id, joined);
    }
    for (const id of [...held].sort(byCodeUnit)) {
      const via = link.get(id)!;
      const [a, b] = [live, id].sort(byCodeUnit) as [string, string];
      if (rejected.has(pairKey(a, b))) continue;
      pairs.push({
        a,
        b,
        rule: via.rule,
        confidence: via.confidence,
        decision: "queued",
        held: "indirect-to-live-account",
      });
    }
    // An auto pair across the live group and a held row is not merged.
    const kept = new Set([live, ...direct]);
    pairs.forEach((p, i) => {
      if (
        p.decision === "auto" &&
        ((kept.has(p.a) && held.has(p.b)) || (kept.has(p.b) && held.has(p.a)))
      )
        pairs[i] = {
          ...p,
          decision: "queued",
          held: "indirect-to-live-account",
        };
    });
    for (const sub of componentsOf(
      held,
      accepted.filter((p) => held.has(p.a) && held.has(p.b)),
    ))
      if (sub.length > 1) toGroup(sub);
  }
  groups.sort((x, y) => byCodeUnit(x.survivorId, y.survivorId));
  pairs.sort((x, y) => byCodeUnit(x.a, y.a) || byCodeUnit(x.b, y.b));
  return { pairs, groups, placeholderNameRows, placeholderPhoneRows, distinct };
}

// ── survivorship ──────────────────────────────────────────────────────────────

/** One value of one field on one row, with what survivorship ranks it by. */
export interface FieldValue<T> {
  readonly value: T;
  readonly confirmed: boolean;
  readonly modifiedAt: Date | null;
  readonly source: MigrationSourceSystem;
  readonly rowId: string;
}

export interface Survived<T> {
  /** The winning value; null when every value is empty. */
  readonly winner: FieldValue<T> | null;
  /** Every other distinct value, in rank order — kept, not discarded. */
  readonly losers: readonly FieldValue<T>[];
}

export interface SurviveOptions<T> {
  /** Equality: values with one key are one value. */
  readonly key: (v: T) => string;
  /** More filled parts → higher. */
  readonly completeness: (v: T) => number;
  readonly isEmpty: (v: T) => boolean;
  /** A value that wins only where every other one is such too, whatever its time. */
  readonly isLastResort?: (v: T) => boolean;
}

const modifiedMs = (v: { readonly modifiedAt: Date | null }) =>
  v.modifiedAt?.getTime() ?? -Infinity;
/** A Bubble date has no seconds: sources are compared by the minute only. */
const modifiedMinute = (v: { readonly modifiedAt: Date | null }) =>
  Math.floor(modifiedMs(v) / 60_000);

/**
 * The winning value of one field: confirmed > newer (source modified time, by
 * the minute) > more complete > source priority (`SOURCE_PRIORITY`) > newer by
 * the second, inside one source > smaller row id. Empty values never take
 * part; a last-resort one ranks below every other; values equal by `key`
 * count once.
 */
export function survive<T>(
  values: readonly FieldValue<T>[],
  options: SurviveOptions<T>,
): Survived<T> {
  const lastResort = (v: FieldValue<T>) =>
    options.isLastResort?.(v.value) === true ? 1 : 0;
  const ranked = values
    .filter((v) => !options.isEmpty(v.value))
    .sort(
      (x, y) =>
        lastResort(x) - lastResort(y) ||
        (y.confirmed ? 1 : 0) - (x.confirmed ? 1 : 0) ||
        modifiedMinute(y) - modifiedMinute(x) ||
        options.completeness(y.value) - options.completeness(x.value) ||
        sourceRank(x.source) - sourceRank(y.source) ||
        modifiedMs(y) - modifiedMs(x) ||
        byCodeUnit(x.rowId, y.rowId) ||
        byCodeUnit(options.key(x.value), options.key(y.value)),
    );
  const seen = new Set<string>();
  const distinct = ranked.filter((v) => {
    const k = options.key(v.value);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { winner: distinct[0] ?? null, losers: distinct.slice(1) };
}

export interface PersonSurvivorship {
  readonly email: Survived<string>;
  readonly phone: Survived<string>;
  readonly name: Survived<FullName>;
  readonly birthDate: Survived<string>;
  readonly settlementId: Survived<string>;
}

/**
 * Survivorship over a group's rows, per field. The losing e-mails and phones
 * are the person's further contacts (the people transform writes them as
 * `user_contacts` rows); specialties are a set and are united, not chosen.
 */
export function personSurvivorship(
  members: readonly PersonCandidate[],
): PersonSurvivorship {
  const of = <T>(
    field: PersonField,
    pick: (c: PersonCandidate) => readonly T[],
  ): FieldValue<T>[] =>
    members.flatMap((c) =>
      pick(c).map((value) => ({
        value,
        confirmed: c.confirmed.includes(field),
        modifiedAt: c.modifiedAt,
        source: c.source,
        rowId: c.id,
      })),
    );
  const text: SurviveOptions<string> = {
    key: (v) => v,
    completeness: () => 0,
    isEmpty: (v) => v === "",
  };
  const opt = <T>(v: T | null): T[] => (v === null ? [] : [v]);
  return {
    email: survive(
      of("email", (c) => c.emails),
      { ...text, key: emailKey },
    ),
    phone: survive(
      of("phone", (c) => c.phones),
      text,
    ),
    name: survive(
      of("name", (c) => opt(c.name)),
      {
        key: (n) => {
          const k = nameKey(n);
          return `${k.surname}\u0000${k.given}\u0000${k.patronymic}`;
        },
        // A patronymic does not decide between two names: an agreeing name
        // fills it later, and one of a disagreeing name is not the person's.
        completeness: (n) =>
          [n.surname, n.given].filter((p) => p !== "").length,
        isEmpty: (n) =>
          n.surname === "" && n.given === "" && n.patronymic === "",
        // A patronymic alone names nobody.
        isLastResort: (n) => n.surname === "" && n.given === "",
      },
    ),
    birthDate: survive(
      of("birthDate", (c) => opt(c.birthDate)),
      text,
    ),
    settlementId: survive(
      of("settlementId", (c) => opt(c.settlementId)),
      text,
    ),
  };
}

/** Counts of a match for the report — no personal value. */
export interface PeopleMatchCounts {
  readonly candidates: number;
  readonly pairs: Readonly<
    Record<PeopleRule, { readonly auto: number; readonly queued: number }>
  >;
  readonly held: Readonly<Record<HoldReason, number>>;
  readonly groups: number;
  /** Rows whose full name was a placeholder. */
  readonly placeholderNameRows: number;
  /** Rows holding a placeholder phone (no matching key; the value kept). */
  readonly placeholderPhoneRows: number;
  /** Matched pairs with two different birth dates — no pair. */
  readonly distinct: number;
}

export function matchCounts(
  candidates: number,
  match: PeopleMatch,
): PeopleMatchCounts {
  const pairs = Object.fromEntries(
    PEOPLE_RULES.map((r) => [r, { auto: 0, queued: 0 }]),
  ) as Record<PeopleRule, { auto: number; queued: number }>;
  const held = Object.fromEntries(HOLD_REASONS.map((r) => [r, 0])) as Record<
    HoldReason,
    number
  >;
  for (const p of match.pairs) {
    pairs[p.rule][p.decision]++;
    if (p.held !== undefined) held[p.held]++;
  }
  return {
    candidates,
    pairs,
    held,
    groups: match.groups.length,
    placeholderNameRows: match.placeholderNameRows,
    placeholderPhoneRows: match.placeholderPhoneRows,
    distinct: match.distinct,
  };
}
