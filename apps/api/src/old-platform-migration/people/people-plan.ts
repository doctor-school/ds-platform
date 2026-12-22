import {
  matchPeople,
  sourceRank,
  survive,
  personSurvivorship,
  type FieldValue,
  type PeopleMatch,
  type PersonCandidate,
  type PersonPair,
  type RowPair,
  type UndoneMerge,
} from "../cleansing/people-level.js";
import {
  comparisonKey,
  emailKey,
  fullName,
  phone as phoneRule,
  type FullName,
} from "../cleansing/value-rules.js";
import {
  personConsentSource,
  type OldPlatformConsentSource,
} from "./consent-source.js";
import {
  namesPlace,
  ofAgeAt,
  SOCIAL_KEYS,
  type PersonGender,
  type SocialLinks,
} from "./source-fields.js";
import {
  byCodeUnit,
  earliest,
  type SettlementUnit,
  type SourceRecord,
  type WorkplacePair,
} from "./source-records.js";

/**
 * #4490 — source records + the accounts already in DS → one plan per person:
 * create an account, use an existing one, or skip with a reason. Pure and
 * deterministic; nothing here reads or writes a database. Grouping and the
 * winning values are the people level of the cleansing step
 * (`../cleansing/people-level.ts`, ADR-0016 design §2.20).
 */

/** One `users` row, every lifecycle state included (`users.email` is unique over all of them). */
export interface AccountRow {
  readonly id: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly emailVerified: boolean;
  readonly phoneVerified: boolean;
  readonly displayName: string | null;
  readonly birthDate: string | null;
  /** `record_status = 'active'` and not deactivated at the IdP. */
  readonly active: boolean;
  /**
   * The mirror of an IdP user nobody registered or signed in to (the
   * `unclaimed` condition of `./people-state.ts`): what is left when a run
   * stopped between the IdP create and its own transaction and the account
   * sync wrote the `users` row.
   */
  readonly unclaimed?: boolean;
}

export interface PlanInput {
  readonly records: readonly SourceRecord[];
  readonly accounts: readonly AccountRow[];
  /** `migration_crosswalk` rows into `users`: source record id → `users.id`. */
  readonly crosswalk: ReadonlyMap<string, string>;
  /** Undone person merges and rejected pairs, by `users.id`. */
  readonly undoneMerges?: readonly UndoneMerge[];
  readonly rejectedPairs?: readonly RowPair[];
}

/** Why a person gets no account. */
export const SKIP_REASONS = [
  "phone-only",
  "no-identifier",
  "invalid-email",
  "test-record",
  "source-deleted",
  "email-held",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export type PlanTarget =
  | { readonly kind: "create" }
  | { readonly kind: "existing"; readonly userId: string }
  | { readonly kind: "skip"; readonly reason: SkipReason };

export const NAME_PARTS = ["surname", "given", "patronymic"] as const;
export type NamePart = (typeof NAME_PARTS)[number];

export interface PlannedContact {
  readonly kind: "email" | "phone";
  readonly value: string;
  /** The person's winning phone, or with no primary phone anywhere the first additional one; an e-mail contact is never primary. */
  readonly isPrimary: boolean;
}

/**
 * One person. The values are the winners over the source records only: for an
 * existing account they fill its empty fields and never replace a filled one.
 */
export interface PersonPlan {
  readonly target: PlanTarget;
  /** The account's e-mail: the winning one, or the existing account's own; null without one. */
  readonly email: string | null;
  readonly name: FullName | null;
  /** The parts of `name` taken from an agreeing record, not from the winning one. */
  readonly nameFilled: readonly NamePart[];
  /** The parts of `name` left empty although a disagreeing record holds one. */
  readonly nameLeftEmpty: readonly NamePart[];
  readonly birthDate: string | null;
  readonly gender: PersonGender | null;
  readonly settlement: SettlementUnit | null;
  readonly social: SocialLinks;
  /** Linked specialties: the first is the primary one, the rest additional. */
  readonly specialtyIds: readonly string[];
  readonly unmatchedSpecialties: readonly string[];
  /** The workplaces of the winning record in source order; then, at times, another record's positions. */
  readonly workplaces: readonly WorkplacePair[];
  /** The association marks of the winning record, in source order. */
  readonly associations: readonly string[];
  readonly contacts: readonly PlannedContact[];
  readonly consentSource: OldPlatformConsentSource;
  readonly registeredAt: Date | null;
  /** A record of the person is blocked: `users.deactivated_at` (the mapping register). */
  readonly blocked: boolean;
  /** The person's source records, best source first. */
  readonly records: readonly SourceRecord[];
}

export interface PeoplePlan {
  /** Sorted by the id of the first record. */
  readonly persons: readonly PersonPlan[];
  readonly match: PeopleMatch;
  readonly candidates: number;
  /** Accounts passed to the matcher as live. */
  readonly liveAccounts: number;
  /** `email-held` persons that hold another primary e-mail nobody owns. */
  readonly heldWithFreeEmail: number;
  /** Groups of records that the crosswalk ties to more than one account: one person per account. */
  readonly severalTargets: number;
  /** The accounts of one such group, by `users.id`: the first one and each other. */
  readonly accountsApart: readonly (readonly [string, string])[];
  /**
   * An additional e-mail of one person is the sign-in e-mail of another, one
   * pair per two persons, by candidate id. Found over the finished persons: it
   * joins nobody and keeps nobody apart.
   */
  readonly additionalEmailPairs: readonly PersonPair[];
  /** Accounts that more than one person of this plan resolves to. */
  readonly sharedTargets: number;
}

const LIVE_PREFIX = "ds:users:";
const present = (v: string | null): string[] =>
  v === null || v === "" ? [] : [v];

/** The best record first: source priority, then the newer one, then the id. */
function recordOrder(x: SourceRecord, y: SourceRecord): number {
  return (
    sourceRank(x.system) - sourceRank(y.system) ||
    (y.modifiedAt?.getTime() ?? -Infinity) -
      (x.modifiedAt?.getTime() ?? -Infinity) ||
    byCodeUnit(x.id, y.id)
  );
}

function recordCandidate(r: SourceRecord): PersonCandidate {
  return {
    id: r.id,
    oldIds: r.oldIds,
    emails: present(r.email),
    phones: present(r.phone),
    name: r.name,
    birthDate: r.birthDate,
    gender: r.gender,
    settlementId: r.settlement?.id ?? null,
    specialtyIds: r.specialtyIds,
    source: r.system,
    modifiedAt: r.modifiedAt,
    hasIdpSubject: false,
    verifiedEmails: [],
    verifiedPhones: [],
    confirmed: [],
  };
}

/** A live account as the matcher sees it: only its IdP-verified contacts are verified. */
export function liveCandidate(a: AccountRow): PersonCandidate {
  // `users.phone` is free text; the records hold E.164.
  const phones = present(phoneRule(a.phone ?? "").result);
  return {
    id: `${LIVE_PREFIX}${a.id}`,
    oldIds: [],
    emails: present(a.email),
    phones,
    name: fullName(a.displayName ?? "").result,
    birthDate: a.birthDate,
    gender: null,
    settlementId: null,
    specialtyIds: [],
    source: "external",
    modifiedAt: null,
    hasIdpSubject: true,
    verifiedEmails: a.emailVerified ? present(a.email) : [],
    verifiedPhones: a.phoneVerified ? phones : [],
    confirmed: [],
  };
}

/**
 * The live accounts: an active `users` row this migration did not create (no
 * crosswalk row points to it), or any active row with a contact verified at
 * the IdP. A row the migration created and nobody has signed in to is not one:
 * its source records stand for it and the person resolves to it.
 */
export function liveAccounts(
  accounts: readonly AccountRow[],
  crosswalk: ReadonlyMap<string, string>,
): AccountRow[] {
  const migrated = new Set(crosswalk.values());
  return accounts.filter(
    (a) =>
      a.active && (!migrated.has(a.id) || a.emailVerified || a.phoneVerified),
  );
}

// ── the winning values ────────────────────────────────────────────────────────

/**
 * The winning name with its empty parts filled from the other names of the
 * person, in rank order. Only a name that agrees gives a part: for a
 * patronymic the same surname and given name, for a surname or a given name
 * the same other one, and no filled part that differs. A name that differs
 * only by the order of surname and given name agrees too, and gives its
 * patronymic only. Parts of disagreeing names are never combined.
 */
function fillName(winner: FullName, others: readonly FullName[]) {
  const key = (v: string) => comparisonKey(v).value;
  const name = { ...winner };
  const swapped = (o: FullName) =>
    name.surname !== "" &&
    name.given !== "" &&
    key(o.surname) === key(name.given) &&
    key(o.given) === key(name.surname);
  const filled: NamePart[] = [];
  const leftEmpty: NamePart[] = [];
  for (const part of NAME_PARTS) {
    if (name[part] !== "") continue;
    const needed = (["surname", "given"] as const).filter((p) => p !== part);
    const holders = others.filter((o) => o[part] !== "");
    const giver = holders.find(
      (o) =>
        (part === "patronymic" && swapped(o)) ||
        (needed.every((p) => name[p] !== "" && o[p] !== "") &&
          NAME_PARTS.every(
            (p) => name[p] === "" || o[p] === "" || key(name[p]) === key(o[p]),
          )),
    );
    if (giver !== undefined) {
      name[part] = giver[part];
      filled.push(part);
    } else if (holders.length > 0) leftEmpty.push(part);
  }
  return { name, filled, leftEmpty };
}

/**
 * The workplaces with their own positions are one unit of one record: lists are
 * never united, and the winner is chosen among the records that name a
 * workplace. Where it names no position, the positions of the best record that
 * names one stand as rows with no workplace: to pair them across two records
 * would be a guess. With no workplace anywhere only those positions are left.
 */
function workplacesOf(records: readonly SourceRecord[]): WorkplacePair[] {
  const hasPosition = (w: WorkplacePair) =>
    w.position !== null || w.undecided === true;
  const best = (holds: (w: WorkplacePair) => boolean) =>
    survive<readonly WorkplacePair[]>(
      records.map((r) => ({
        value: r.workplaces,
        confirmed: false,
        modifiedAt: r.modifiedAt,
        source: r.system,
        rowId: r.id,
      })),
      {
        key: (v) => JSON.stringify(v),
        completeness: (v) =>
          v.filter((w) => w.text !== null).length +
          v.filter(hasPosition).length,
        isEmpty: (v) => !v.some(holds),
      },
    ).winner?.value ?? [];
  const listed = best((w) => w.text !== null);
  if (listed.some(hasPosition)) return [...listed];
  const alone = new Map(
    best(hasPosition)
      .filter(hasPosition)
      .map((w) => [w.position, { ...w, text: null }]),
  );
  return [...listed, ...alone.values()];
}

/**
 * One unit: the link never stands beside another source's text. But where the
 * winning text has no link and names the same place as a source with a code,
 * the code only says which of the namesakes is meant, so it gives the link. So
 * it does where the crosswalk proposes that very settlement for the text.
 */
function settlementOf(
  values: readonly FieldValue<SettlementUnit>[],
): SettlementUnit | null {
  const best = (of: readonly FieldValue<SettlementUnit>[]) =>
    survive(of, {
      key: (v) => JSON.stringify([v.text, v.id]),
      completeness: (v) => (v.id === null ? 0 : 1),
      isEmpty: () => false,
    }).winner?.value ?? null;
  const won = best(values);
  if (won === null || won.id !== null || won.place !== undefined) return won;
  const coded = best(
    values.filter(
      ({ value: { id, place } }) =>
        id !== null &&
        place !== undefined &&
        (id === won.candidate || namesPlace(won.text, place)),
    ),
  );
  return coded === null ? won : { text: won.text, id: coded.id };
}

function winners(records: readonly SourceRecord[]) {
  const of = <T>(
    pick: (r: SourceRecord) => T | null | undefined,
  ): FieldValue<T>[] =>
    records.flatMap((r) => {
      const value = pick(r);
      return value === null || value === undefined
        ? []
        : [
            {
              value,
              confirmed: false,
              modifiedAt: r.modifiedAt,
              source: r.system,
              rowId: r.id,
            },
          ];
    });
  const text = {
    key: (v: string) => v,
    completeness: () => 0,
    isEmpty: (v: string) => v === "",
  };
  const base = personSurvivorship(records.map(recordCandidate));
  const social: SocialLinks = {};
  for (const k of SOCIAL_KEYS) {
    const v = survive(
      of((r) => r.social[k]),
      text,
    ).winner?.value;
    if (v !== undefined) social[k] = v;
  }
  const specialties = survive(
    of((r) => r.specialtyIds),
    {
      key: (v) => v.join(","),
      completeness: (v) => v.length,
      isEmpty: (v) => v.length === 0,
    },
  );
  const name =
    base.name.winner === null
      ? { name: null, filled: [], leftEmpty: [] }
      : fillName(
          base.name.winner.value,
          base.name.losers.map((l) => l.value),
        );
  return {
    emails: base.email,
    // A source may hold a phone only among the additional ones.
    phone:
      base.phone.winner?.value ??
      records.flatMap((r) => r.extraPhones).find((v) => v !== ""),
    name,
    birthDate: base.birthDate.winner?.value ?? null,
    gender:
      survive<PersonGender>(
        of((r) => r.gender),
        { key: (v) => v, completeness: () => 0, isEmpty: () => false },
      ).winner?.value ?? null,
    settlement: settlementOf(of((r) => r.settlement)),
    social,
    workplaces: workplacesOf(records),
    // One unit of one record: lists are never united.
    associations:
      survive<readonly string[]>(
        of((r) => r.associations),
        {
          key: (v) => JSON.stringify(v),
          completeness: (v) => v.length,
          isEmpty: (v) => v.length === 0,
        },
      ).winner?.value ?? [],
    // A set: the winning record's specialties first, then every other's.
    specialtyIds: [
      ...new Set(
        [
          ...(specialties.winner === null ? [] : [specialties.winner]),
          ...specialties.losers,
        ].flatMap((v) => v.value),
      ),
    ],
  };
}

/**
 * One number written two ways is one contact: ten digits behind a `+8` or a
 * bare `+` are the +7 number of the person that ends in them. Behind another
 * country's code they are a number of that country, and it stays.
 */
function samePhone(phones: readonly string[]): (phone: string) => string {
  const russian = new Set(phones.filter((v) => /^\+7\d{10}$/.test(v)));
  return (phone) => {
    const national = `+7${phone.slice(-10)}`;
    return /^\+8?\d{10}$/.test(phone) && russian.has(national)
      ? national
      : phone;
  };
}

function contactsOf(
  records: readonly SourceRecord[],
  accountEmail: string | null,
  primaryPhone: string | undefined,
): PlannedContact[] {
  const distinct = (pick: (r: SourceRecord) => readonly string[]) =>
    [...new Set(records.flatMap(pick))]
      .filter((v) => v !== "")
      .sort(byCodeUnit);
  const phones = distinct((r) => [r.phone, ...r.extraPhones]);
  const same = samePhone(phones);
  const primary = primaryPhone === undefined ? undefined : same(primaryPhone);
  const own = accountEmail === null ? "" : emailKey(accountEmail);
  return [
    ...distinct((r) => [r.email, ...r.extraEmails])
      .filter((v) => v !== own)
      .map((value) => ({ kind: "email" as const, value, isPrimary: false })),
    ...[...new Set(phones.map(same))].map((value) => ({
      kind: "phone" as const,
      value,
      isPrimary: value === primary,
    })),
  ];
}

/** Why a group with no usable primary e-mail gets no account. */
function reasonWithoutEmail(records: readonly SourceRecord[]): SkipReason {
  if (records.some((r) => r.invalidEmail)) return "invalid-email";
  if (records.some((r) => r.phone !== "")) return "phone-only";
  return "no-identifier";
}

/** The score of an additional e-mail that is another person's sign-in address: no rule of the matcher stands behind it. */
export const ADDITIONAL_EMAIL_CONFIDENCE = 0.5;

/**
 * The persons, and the accounts outside the plan, whose sign-in e-mail is a
 * contact of another person. A person with no account has neither.
 */
function additionalEmailPairs(
  persons: readonly PersonPlan[],
  accounts: readonly AccountRow[],
  rejected: readonly RowPair[],
): PersonPair[] {
  interface Holder {
    readonly id: string;
    readonly userId: string | null;
  }
  const holderOf = (p: PersonPlan): Holder => ({
    id: p.records[0]!.id,
    userId: p.target.kind === "existing" ? p.target.userId : null,
  });
  const carried = persons.filter((p) => p.target.kind !== "skip");
  const signIn = new Map<string, Holder>();
  for (const a of accounts)
    if (a.active)
      for (const e of present(a.email))
        signIn.set(emailKey(e), { id: `${LIVE_PREFIX}${a.id}`, userId: a.id });
  for (const p of carried)
    if (p.email !== null) signIn.set(emailKey(p.email), holderOf(p));

  const key = (a: string, b: string) => JSON.stringify([a, b].sort(byCodeUnit));
  const decided = new Set(rejected.map((r) => key(r.a, r.b)));
  const pairs = new Map<string, PersonPair>();
  for (const p of carried) {
    const own = holderOf(p);
    for (const c of p.contacts) {
      const other = c.kind === "email" ? signIn.get(c.value) : undefined;
      if (other === undefined || other.id === own.id) continue;
      if (
        own.userId !== null &&
        other.userId !== null &&
        (own.userId === other.userId ||
          decided.has(key(own.userId, other.userId)))
      )
        continue;
      const [a, b] = [own.id, other.id].sort(byCodeUnit) as [string, string];
      pairs.set(key(a, b), {
        a,
        b,
        rule: "same-email",
        confidence: ADDITIONAL_EMAIL_CONFIDENCE,
        decision: "queued",
        held: "additional-email",
      });
    }
  }
  return [...pairs.values()].sort(
    (x, y) => byCodeUnit(x.a, y.a) || byCodeUnit(x.b, y.b),
  );
}

// ── the plan ──────────────────────────────────────────────────────────────────

interface Group {
  readonly records: readonly SourceRecord[];
  readonly liveUserId: string | null;
}

export function planPeople(input: PlanInput): PeoplePlan {
  const { crosswalk } = input;
  // A row the source marks deleted takes part in nothing.
  const taking = input.records.filter((r) => !r.deleted);
  // An unclaimed account that holds a person's main address is that person's
  // unfinished account, not a live one: the person resolves to it.
  const mainEmails = new Set(taking.map((r) => r.email));
  const migrated = new Set(crosswalk.values());
  const unclaimed = new Map<string, string>();
  for (const a of input.accounts)
    if (a.unclaimed === true && a.active && !migrated.has(a.id))
      for (const e of present(a.email))
        if (mainEmails.has(emailKey(e))) unclaimed.set(emailKey(e), a.id);
  const unfinished = new Set(unclaimed.values());
  const live = liveAccounts(input.accounts, crosswalk).filter(
    (a) => !unfinished.has(a.id),
  );
  const byId = new Map(taking.map((r) => [r.id, r]));

  // The register and the merge log speak of `users` rows: a row's pair holds
  // for the live account or for every source record that became it.
  const standsFor = new Map<string, string[]>();
  for (const a of live) standsFor.set(a.id, [`${LIVE_PREFIX}${a.id}`]);
  for (const r of taking) {
    const userId = crosswalk.get(r.id);
    if (userId === undefined) continue;
    standsFor.set(userId, [...(standsFor.get(userId) ?? []), r.id]);
  }
  const across = (a: string, b: string): [string, string][] =>
    (standsFor.get(a) ?? []).flatMap((x) =>
      (standsFor.get(b) ?? []).map((y): [string, string] => [x, y]),
    );

  const candidates = [
    ...taking.map((r) =>
      recordCandidate({ ...r, name: r.matchedName ?? r.name }),
    ),
    ...live.map(liveCandidate),
  ];
  const match = matchPeople(candidates, {
    undoneMerges: (input.undoneMerges ?? []).flatMap((u) =>
      across(u.survivorId, u.mergedId).map(([survivorId, mergedId]) => ({
        ...u,
        survivorId,
        mergedId,
      })),
    ),
    rejectedPairs: (input.rejectedPairs ?? []).flatMap((p) =>
      across(p.a, p.b).map(([a, b]) => ({ a, b })),
    ),
  });

  const groups: Group[] = [];
  const grouped = new Set<string>();
  const addGroup = (ids: readonly string[]) => {
    const records = ids.flatMap((id) => byId.get(id) ?? []).sort(recordOrder);
    const liveId = ids.find((id) => id.startsWith(LIVE_PREFIX));
    if (records.length > 0)
      groups.push({
        records,
        liveUserId: liveId?.slice(LIVE_PREFIX.length) ?? null,
      });
  };
  for (const g of match.groups) {
    const ids = [g.survivorId, ...g.merges.map((m) => m.mergedId)];
    for (const id of ids) grouped.add(id);
    addGroup(ids);
  }
  for (const r of taking) if (!grouped.has(r.id)) addGroup([r.id]);
  // The order settles which of two new persons keeps a shared e-mail.
  groups.sort((x, y) => recordOrder(x.records[0]!, y.records[0]!));

  const accountById = new Map(input.accounts.map((a) => [a.id, a]));
  const owned = new Set<string>();
  for (const a of input.accounts)
    for (const e of present(a.email)) owned.add(emailKey(e));

  const persons: PersonPlan[] = [];
  const resolvedTo = new Map<string, number>();
  const heldGroups: Group[] = [];
  const accountsApart: [string, string][] = [];
  let severalTargets = 0;

  const add = (
    records: readonly SourceRecord[],
    decide: (email: string | null) => PlanTarget,
  ) => {
    const registeredAt = records.map((r) => r.createdAt).reduce(earliest, null);
    const sources = records.flatMap((r) => [r, ...r.payloads]);
    // A birth date is judged by the person's registration, not only by its own record's.
    const w = winners(
      sources.map((r) =>
        registeredAt === null ||
        r.birthDate === null ||
        ofAgeAt(r.birthDate, registeredAt)
          ? r
          : { ...r, birthDate: null },
      ),
    );
    const winner = w.emails.winner?.value ?? null;
    const target = decide(winner);
    const email =
      target.kind === "existing"
        ? (accountById.get(target.userId)?.email ?? null)
        : winner;
    persons.push({
      target,
      email,
      name: w.name.name,
      nameFilled: w.name.filled,
      nameLeftEmpty: w.name.leftEmpty,
      birthDate: w.birthDate,
      gender: w.gender,
      settlement: w.settlement,
      social: w.social,
      specialtyIds: w.specialtyIds,
      unmatchedSpecialties: [
        ...new Set(records.flatMap((r) => r.unmatchedSpecialties)),
      ],
      workplaces: w.workplaces,
      associations: w.associations,
      contacts: contactsOf(sources, email, w.phone),
      consentSource: personConsentSource(records),
      registeredAt,
      blocked: records.some((r) => r.blocked),
      records,
    });
  };

  const addExisting = (records: readonly SourceRecord[], userId: string) => {
    resolvedTo.set(userId, (resolvedTo.get(userId) ?? 0) + 1);
    add(records, () => ({ kind: "existing", userId }));
  };
  for (const g of groups) {
    const targets = new Set([
      ...present(g.liveUserId),
      ...g.records.flatMap((r) => crosswalk.get(r.id) ?? []),
    ]);
    const [userId, ...others] = targets;
    if (userId !== undefined) {
      // Two accounts are never joined here, so each goes on with the records
      // traced to it; a record traced to none goes to the first, and is traced
      // to it from then on: the next run splits the group the same way.
      if (others.length > 0) severalTargets++;
      for (const other of others) accountsApart.push([userId, other]);
      for (const target of targets) {
        const own = g.records.filter(
          (r) => (crosswalk.get(r.id) ?? userId) === target,
        );
        if (own.length > 0) addExisting(own, target);
      }
      continue;
    }
    add(g.records, (email) => {
      const skip = (reason: SkipReason): PlanTarget => ({
        kind: "skip",
        reason,
      });
      if (
        g.records.some((r) => r.test) &&
        g.records.every((r) => r.entity === "intake-2024:response")
      )
        return skip("test-record");
      if (email === null) return skip(reasonWithoutEmail(g.records));
      const own = unclaimed.get(email);
      if (own !== undefined) {
        unclaimed.delete(email);
        resolvedTo.set(own, 1);
        return { kind: "existing", userId: own };
      }
      if (owned.has(email)) {
        heldGroups.push(g);
        return skip("email-held");
      }
      owned.add(email);
      return { kind: "create" };
    });
  }
  for (const r of input.records)
    if (r.deleted) add([r], () => ({ kind: "skip", reason: "source-deleted" }));

  persons.sort((x, y) => byCodeUnit(x.records[0]!.id, y.records[0]!.id));
  return {
    persons,
    match,
    candidates: candidates.length,
    liveAccounts: live.length,
    heldWithFreeEmail: heldGroups.filter((g) =>
      g.records.some((r) => r.email !== "" && !owned.has(r.email)),
    ).length,
    severalTargets,
    accountsApart,
    additionalEmailPairs: additionalEmailPairs(
      persons,
      input.accounts,
      input.rejectedPairs ?? [],
    ),
    sharedTargets: [...resolvedTo.values()].filter((n) => n > 1).length,
  };
}
