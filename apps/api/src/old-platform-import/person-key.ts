import type { JoinedField, JoinedPerson } from "./join.js";
import { byLatestFirst } from "../old-platform-migration/cleansing/source-dates.js";
import {
  email as emailRule,
  emailKey,
} from "../old-platform-migration/cleansing/value-rules.js";

/**
 * 043 EARS-3 — the person key: the primary e-mail trimmed and lower-cased —
 * the cleansing step's e-mail key (#4604, `value-rules.ts`). EARS-2 joins an
 * unjoined `WebUser` row to a Bubble user on it; EARS-3 groups the people of
 * the union by it. An empty address has no key.
 */
export function personKey(email: string): string | null {
  const key = emailKey(email);
  return key === "" ? null : key;
}

/** One account-to-be: the people of the union that share one person key. */
export interface KeyedPerson {
  readonly key: string;
  /** The folded people, the latest `Modified Date` first (EARS-3). */
  readonly members: readonly JoinedPerson[];
  /** Per field: the first member's non-empty value, in `members` order. */
  readonly fields: Readonly<Record<JoinedField, string>>;
  /** The earliest creation date over the members. */
  readonly createdAt: Date | null;
  /** The latest modification date over the members (EARS-13). */
  readonly modifiedAt: Date | null;
  /** The members' Bubble user ids and `WebUser` ids, in `members` order. */
  readonly bubbleUserIds: readonly string[];
  readonly webUserIds: readonly string[];
}

export type KeySkipReason = "no-email" | "invalid-email";

export interface KeyResult {
  readonly persons: readonly KeyedPerson[];
  /** People folded into another of the same key: n − 1 per group of n. */
  readonly mergedByKey: number;
  /** People not imported (EARS-4), one count each. */
  readonly skipped: Readonly<Record<KeySkipReason, number>>;
}

const pick = (dates: (Date | null)[], later: boolean): Date | null =>
  dates.reduce<Date | null>(
    (m, d) => (d === null ? m : m === null || (later ? d > m : d < m) ? d : m),
    null,
  );

function fold(key: string, group: readonly JoinedPerson[]): KeyedPerson {
  // EARS-3: the latest `Modified Date` first; equal dates keep input order.
  const members = group
    .map((p, i) => ({ p, i }))
    .sort((a, b) => byLatestFirst(a.p.modifiedAt, b.p.modifiedAt) || a.i - b.i)
    .map((r) => r.p);

  const fields = {} as Record<JoinedField, string>;
  for (const field of Object.keys(members[0]!.fields) as JoinedField[])
    // The others fill only fields still empty.
    fields[field] =
      members.map((m) => m.fields[field]).find((v) => v !== "") ?? "";

  return {
    key,
    members,
    fields,
    createdAt: pick(
      members.map((m) => m.createdAt),
      false,
    ),
    modifiedAt: pick(
      members.map((m) => m.modifiedAt),
      true,
    ),
    bubbleUserIds: members.flatMap((m) =>
      m.bubbleUserId === null ? [] : [m.bubbleUserId],
    ),
    webUserIds: members.flatMap((m) => m.webUserIds),
  };
}

/**
 * 043 EARS-4 then EARS-3 — decides per person, before any grouping, whether
 * they are imported: no key → `no-email`, a key the 003 e-mail schema refuses
 * → `invalid-email` (a phone never stands in; such a person never folds).
 * The remaining people are grouped by key, each group folded into one person.
 * Writes nothing: the plan and apply steps (EARS-5/6) consume `persons`.
 */
export function keyPeople(people: readonly JoinedPerson[]): KeyResult {
  const skipped: Record<KeySkipReason, number> = {
    "no-email": 0,
    "invalid-email": 0,
  };
  const groups = new Map<string, JoinedPerson[]>();
  for (const p of people) {
    // The cleansing e-mail rule: `empty` → no key, `invalid` → the 003
    // e-mail schema refuses the key.
    const { result: key, reason } = emailRule(p.fields.email);
    if (reason === "empty") skipped["no-email"]++;
    else if (reason === "invalid") skipped["invalid-email"]++;
    else {
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [p]);
      else group.push(p);
    }
  }

  const persons = [...groups].map(([key, group]) => fold(key, group));
  return {
    persons,
    mergedByKey:
      people.length -
      persons.length -
      skipped["no-email"] -
      skipped["invalid-email"],
    skipped,
  };
}
