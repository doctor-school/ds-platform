import { EXPERT_CREDENTIALS_MAX } from "@ds/db";

import {
  cleanseText,
  comparisonKey,
  words,
  type FullName,
} from "../cleansing/value-rules.js";
import { byCodeUnit } from "../people/source-records.js";
import type { NameProblem, Speaker } from "./speaker-records.js";

/**
 * #4611 — old speakers + the experts and accounts in DS → what each expert
 * lacks: a new draft, empty fields, the account link, a crosswalk row, pairs
 * for the review. Pure; the result does not depend on the order of the input.
 * Rules: ADR-0016 design §2.10.
 */

export interface AccountRow {
  /** The account that stands now, after any merge. */
  readonly id: string;
  readonly surname: string;
  readonly given: string;
  /** Neither deactivated nor retired. */
  readonly open: boolean;
}

export interface ExpertRow {
  readonly id: string;
  /** Null only after an editorial removal. */
  readonly familyName: string | null;
  readonly givenName: string | null;
  readonly patronymic: string | null;
  readonly credentials: string | null;
  readonly status: "draft" | "published" | "retired";
  readonly version: number;
  /** The linked account that stands now, after any merge. */
  readonly accountId: string | null;
}

export interface PlanInput {
  readonly speakers: readonly Speaker[];
  /** Bubble user id → its account. */
  readonly accounts: ReadonlyMap<string, AccountRow>;
  /** Every expert, retired ones included. */
  readonly experts: readonly ExpertRow[];
  /** Speakers an earlier run carried, by speaker id. */
  readonly carried: ReadonlyMap<
    string,
    { readonly expertId: string; readonly modifiedAt: Date | null }
  >;
  /** Experts that had an account link at any time, by the audit ledger. */
  readonly linkedBefore: ReadonlySet<string>;
}

export const CONFLICTS = [
  "expert-retired",
  "expert-linked-elsewhere",
  "link-cleared",
  "account-linked-elsewhere",
  "account-shared",
  "several-accounts",
  "surname-differs",
] as const;
export type Conflict = (typeof CONFLICTS)[number];

export const WITHOUT_ACCOUNT = [
  "no-user",
  "user-not-found",
  "no-account",
  "account-closed",
] as const;
export type WithoutAccount = (typeof WITHOUT_ACCOUNT)[number];

/** Links that stand and are worth an editor's look. */
export const CHECKS = ["given-name-differs"] as const;
export type Check = (typeof CHECKS)[number];

/** What became of one speaker and of its account link; exactly one state. */
export interface Outcome {
  readonly speaker: string;
  readonly carried: "created" | "reused" | "carried" | "not-carried";
  readonly state:
    "linked" | "confirmed" | "conflict" | "without-account" | "not-carried";
  readonly reason: Conflict | WithoutAccount | Check | NameProblem | null;
  /** Null — not carried, or a new draft. */
  readonly expertId: string | null;
  readonly accountId: string | null;
}

export interface TargetPlan {
  /** Null — a new draft. */
  readonly expert: ExpertRow | null;
  /** The new draft's name; null for an existing expert. */
  readonly name: FullName | null;
  /** The new draft's regalia. */
  readonly credentials: string | null;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
  /** Empty fields of a reused draft. */
  readonly fill: {
    readonly patronymic?: string;
    readonly credentials?: string;
  };
  /** The account link to write. */
  readonly link: string | null;
  /** Speakers that get their crosswalk row. */
  readonly traces: readonly { id: string; modifiedAt: Date | null }[];
}

export interface PlannedPair {
  /** Indexes in `targets`. */
  readonly a: number;
  readonly b: number;
  readonly rule: string;
  readonly confidence: number;
  readonly held: string;
}

export interface SpeakersPlan {
  /** Experts with something to write, and the two sides of every pair. */
  readonly targets: readonly TargetPlan[];
  readonly pairs: readonly PlannedPair[];
  readonly outcomes: readonly Outcome[];
  /** Crosswalk rows whose source date moved. */
  readonly touched: readonly { id: string; modifiedAt: Date }[];
  readonly credentialsTooLong: number;
}

// ── names ─────────────────────────────────────────────────────────────────────

const key = (v: string | null) =>
  comparisonKey(cleanseText(v ?? "").value).value;
const folded = (n: FullName): FullName => ({
  surname: key(n.surname),
  given: key(n.given),
  patronymic: key(n.patronymic),
});
/** Same surname and given name; "full" when the patronymics are there and equal, "open" when one is missing. */
function sameName(a: FullName, b: FullName): "full" | "open" | null {
  const [x, y] = [folded(a), folded(b)];
  if (x.surname !== y.surname || x.given !== y.given) return null;
  if (x.patronymic === "" || y.patronymic === "") return "open";
  return x.patronymic === y.patronymic ? "full" : null;
}
const turned = (n: FullName): FullName => ({
  ...n,
  surname: n.given,
  given: n.surname,
});
/** The stronger match of the two orders of surname and given name. */
const eitherOrder = (a: FullName, b: FullName) =>
  sameInOrder([a, turned(a)], [b]);
/** Two given names that cannot be one: an empty one and a fitting initial can. */
function otherGiven(a: string, b: string): boolean {
  const [x, y] = [words(key(a))[0], words(key(b))[0]];
  if (x === undefined || y === undefined) return false;
  return x.length === 1 || y.length === 1 ? x[0] !== y[0] : x !== y;
}
const expertName = (e: ExpertRow): FullName | null =>
  e.familyName === null || e.givenName === null
    ? null
    : {
        surname: e.familyName,
        given: e.givenName,
        patronymic: e.patronymic ?? "",
      };

// ── the plan ──────────────────────────────────────────────────────────────────

/** A speaker with what its old user leads to. */
interface Claim {
  readonly speaker: Speaker;
  /** The name in the account's order. */
  readonly name: FullName | null;
  /** The title has the other order, so both are this person's name. */
  readonly exchanged: boolean;
  readonly account: AccountRow | null;
  /** The account, else the old user, so two old users stay two people. */
  readonly owner: string | null;
}

/** Speakers that are one person by the source alone. */
interface Unit {
  readonly claims: readonly Claim[];
  readonly name: FullName;
  readonly account: AccountRow | null;
  readonly owner: string | null;
}

/** One expert of the result: a row or a draft to make. */
interface Target {
  readonly expert: ExpertRow | null;
  readonly name: FullName | null;
  readonly fresh: Claim[];
  readonly carried: Claim[];
}

/** The name, and its exchanged form where an account confirms the exchange. */
const ordersOf = (name: FullName, claims: readonly Claim[]): FullName[] =>
  claims.some((c) => c.exchanged && eitherOrder(c.name!, name) !== null)
    ? [name, turned(name)]
    : [name];
/** The stronger match of two names in the orders known to be right. */
function sameInOrder(a: readonly FullName[], b: readonly FullName[]) {
  const found = a.flatMap((x) => b.map((y) => sameName(x, y)));
  return found.includes("full")
    ? "full"
    : (found.find((m) => m !== null) ?? null);
}
const ordersOfTarget = (t: Target) =>
  t.name === null ? [] : ordersOf(t.name, [...t.carried, ...t.fresh]);

const owners = (t: Target) =>
  new Set(
    [...t.carried, ...t.fresh].flatMap((c) =>
      c.owner === null ? [] : [c.owner],
    ),
  );

/** Two known owners that are not the same. */
function contradicts(u: Unit, t: Target): boolean {
  const linked = t.expert?.accountId ?? null;
  if (u.account !== null && linked !== null && linked !== u.account.id)
    return true;
  const held = owners(t);
  return u.owner !== null && held.size > 0 && !held.has(u.owner);
}

function claimOf(s: Speaker, accounts: PlanInput["accounts"]): Claim {
  const account =
    s.bubbleUser === null ? null : (accounts.get(s.bubbleUser) ?? null);
  const exchanged =
    s.name !== null &&
    account !== null &&
    sameName(turned(s.name), {
      surname: account.surname,
      given: account.given,
      patronymic: "",
    }) !== null;
  return {
    speaker: s,
    name: exchanged ? turned(s.name!) : s.name,
    exchanged,
    account,
    owner:
      account?.id ?? (s.bubbleUser === null ? null : `bubble:${s.bubbleUser}`),
  };
}

const groupBy = <T>(rows: readonly T[], of: (row: T) => string): T[][] => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = of(row);
    const g = groups.get(k);
    if (g === undefined) groups.set(k, [row]);
    else g.push(row);
  }
  return [...groups.values()];
};

/** Newest first, then by id. */
const newest = (claims: readonly Claim[]) =>
  [...claims].sort(
    (a, b) =>
      (b.speaker.modifiedAt?.getTime() ?? 0) -
        (a.speaker.modifiedAt?.getTime() ?? 0) ||
      byCodeUnit(a.speaker.id, b.speaker.id),
  );

function unitOf(claims: readonly Claim[]): Unit {
  const ordered = newest(claims);
  const named = ordered.find((c) => c.name!.patronymic !== "") ?? ordered[0]!;
  const { account, owner } = claims[0]!;
  return { claims, name: named.name!, account, owner };
}

function unitsOf(claims: readonly Claim[]): Unit[] {
  // One owner: the owner is the proof, so a missing patronymic does not part
  // them, unless two different ones are there to choose from.
  const owned = groupBy(
    claims.filter((c) => c.owner !== null),
    (c) => {
      const n = folded(c.name!);
      return JSON.stringify([c.owner, n.surname, n.given]);
    },
  ).flatMap((g) =>
    new Set(g.map((c) => folded(c.name!).patronymic).filter((p) => p !== ""))
      .size > 1
      ? groupBy(g, (c) => folded(c.name!).patronymic)
      : [g],
  );
  // No owner: only the same full name is one person.
  const alone = groupBy(
    claims.filter((c) => c.owner === null),
    (c) => {
      const n = folded(c.name!);
      return JSON.stringify(
        n.patronymic === "" ? [c.speaker.id] : Object.values(n),
      );
    },
  );
  return [...owned, ...alone].map(unitOf);
}

/** Every uncarried speaker gets its target: an existing expert or a new draft. */
function settle(
  units: readonly Unit[],
  targets: Target[],
  claims: readonly Claim[],
): void {
  const join = (u: Unit, t: Target) => void t.fresh.push(...u.claims);
  const draft = (u: Unit) =>
    void targets.push({
      expert: null,
      name: u.name,
      fresh: [...u.claims],
      carried: [],
    });

  // 1. The expert of the same owner, unless it bears another name or may be
  // another person of that owner.
  const named = groupBy(
    claims.filter((c) => c.owner !== null && c.name !== null),
    (c) => c.owner!,
  );
  const namesOf = new Map(
    named.map((g) => [g[0]!.owner, g.map((c) => c.name!)]),
  );
  const isOwners = (u: Unit, held: FullName | null) => {
    const match = held === null ? "open" : eitherOrder(u.name, held);
    if (match !== "open") return match === "full";
    // A patronymic is missing: the owner is the proof only when its speakers
    // and the expert are one person.
    const all = namesOf.get(u.owner)!;
    const kin = all.filter((n) =>
      eitherOrder({ ...n, patronymic: "" }, u.name),
    );
    if (held === null && kin.length < all.length) return false;
    const known = [...kin, ...(held === null ? [] : [held])]
      .map((n) => key(n.patronymic))
      .filter((p) => p !== "");
    return new Set(known).size <= 1;
  };
  const ofOwner = (u: Unit) => {
    const mine = targets.filter((t) => {
      if (t.expert === null) return false;
      const linked = u.account !== null && t.expert.accountId === u.account.id;
      if (!linked && (u.owner === null || !owners(t).has(u.owner)))
        return false;
      return isOwners(u, t.name);
    });
    const account = u.account?.id;
    return (
      mine.find(
        (t) => account !== undefined && t.expert!.accountId === account,
      ) ?? mine[0]
    );
  };
  const byOwner = units.map((u) => [u, ofOwner(u)] as const);
  for (const [u, t] of byOwner) if (t !== undefined) join(u, t);

  // 2. The only expert of the same full name nobody else claims.
  const rest = byOwner.filter(([, t]) => t === undefined).map(([u]) => u);
  const sameFull = (u: Unit) => namesakes(ordersOf(u.name, u.claims), targets);
  const found = rest
    .filter((u) => u.owner !== null)
    .map((u) => [u, sameFull(u).filter((t) => !contradicts(u, t))] as const);
  for (const [u, free] of found) {
    const rivals = found.filter(([, f]) => f.includes(free[0]!)).length;
    if (free.length === 1 && rivals === 1) join(u, free[0]!);
    else draft(u);
  }

  // 3. A speaker with no old user: the one expert of its full name, the drafts included.
  for (const u of rest.filter((r) => r.owner === null)) {
    const same = sameFull(u);
    if (same.length === 1) join(u, same[0]!);
    else draft(u);
  }
}

/** The experts of the same full name, in an order known to be right; the retired ones only when there is no other. */
function namesakes(
  orders: readonly FullName[],
  targets: readonly Target[],
): Target[] {
  const same = targets.filter(
    (t) => sameInOrder(orders, ordersOfTarget(t)) === "full",
  );
  const active = same.filter((t) => t.expert?.status !== "retired");
  return active.length > 0 ? active : same;
}

export function planSpeakers(input: PlanInput): SpeakersPlan {
  const claims = [...input.speakers]
    .sort((a, b) => byCodeUnit(a.id, b.id))
    .map((s) => claimOf(s, input.accounts));
  const targets: Target[] = [...input.experts]
    .sort((a, b) => byCodeUnit(a.id, b.id))
    .map((expert) => ({
      expert,
      name: expertName(expert),
      fresh: [],
      carried: [],
    }));
  const byId = new Map(targets.map((t) => [t.expert!.id, t]));
  const isNew = (c: Claim) => !input.carried.has(c.speaker.id);
  for (const c of claims)
    if (!isNew(c))
      byId.get(input.carried.get(c.speaker.id)!.expertId)!.carried.push(c);

  settle(
    unitsOf(claims.filter((c) => isNew(c) && c.name !== null)),
    targets,
    claims,
  );

  const targetOf = new Map<Claim, Target>();
  for (const t of targets)
    for (const c of [...t.carried, ...t.fresh]) targetOf.set(c, t);

  const pairs = pairRegister(targets);
  for (const t of targets)
    if (t.expert === null) {
      const same = namesakes(
        ordersOfTarget(t),
        targets.filter((o) => o !== t),
      );
      for (const other of targets) {
        if (other === t || other.name === null) continue;
        if (same.includes(other)) {
          const apart = [...owners(t)].some((o) => {
            const held = owners(other);
            if (other.expert?.accountId) held.add(other.expert.accountId);
            return held.size > 0 && !held.has(o);
          });
          pairs.add(t, other, {
            rule: "same-full-name",
            confidence: 0.9,
            held: apart ? "another-account" : "several-of-one-name",
          });
          continue;
        }
        const known = sameInOrder(ordersOfTarget(t), ordersOfTarget(other));
        // Of one full name and not among `same`: retired, with an active one there.
        if (known === "full") continue;
        const match = known ?? sameName(turned(t.name!), other.name);
        if (
          match === "full" ||
          (match === "open" && other.expert?.status !== "retired")
        )
          pairs.add(t, other, {
            rule: "same-name",
            confidence: 0.6,
            held: known === null ? "name-exchanged" : "patronymic-missing",
          });
      }
    }

  // Two experts of one old owner.
  const byOwner = new Map<string, Set<Target>>();
  for (const [c, t] of targetOf)
    if (c.owner !== null)
      byOwner.set(c.owner, (byOwner.get(c.owner) ?? new Set()).add(t));
  const ONE_ACCOUNT = {
    rule: "same-account",
    confidence: 0.5,
    held: "one-account",
  };
  for (const group of byOwner.values())
    for (const a of group)
      for (const b of group) if (a !== b) pairs.add(a, b, ONE_ACCOUNT);

  const links = new Map<Target, string>();
  const outcomes = claims.map((c): Outcome => {
    const t = targetOf.get(c);
    const base = {
      speaker: c.speaker.id,
      expertId: t?.expert?.id ?? null,
      accountId: c.account?.id ?? null,
    };
    if (t === undefined)
      return {
        ...base,
        carried: "not-carried",
        state: "not-carried",
        reason: c.speaker.problem,
      };
    const carried = !isNew(c)
      ? "carried"
      : t.expert === null && t.fresh[0] === c
        ? "created"
        : "reused";
    const without = (reason: WithoutAccount): Outcome => ({
      ...base,
      carried,
      state: "without-account",
      reason,
    });
    const conflict = (reason: Conflict): Outcome => ({
      ...base,
      carried,
      state: "conflict",
      reason,
    });
    if (c.account === null)
      return without(
        c.speaker.bubbleUser !== null
          ? "no-account"
          : c.speaker.hasUser
            ? "user-not-found"
            : "no-user",
      );
    const { account } = c;
    const linked = t.expert?.accountId ?? null;
    const sameSurname = key(account.surname) === key(c.name?.surname ?? "");
    const check: Check | null =
      c.name !== null && sameSurname && otherGiven(account.given, c.name.given)
        ? "given-name-differs"
        : null;
    if (linked === account.id)
      return { ...base, carried, state: "confirmed", reason: check };
    if (!account.open) return without("account-closed");
    if (t.expert?.status === "retired") return conflict("expert-retired");
    if (linked !== null) return conflict("expert-linked-elsewhere");
    if (t.expert !== null && input.linkedBefore.has(t.expert.id))
      return conflict("link-cleared");
    const holders = targets.filter((o) => o.expert?.accountId === account.id);
    if (holders.length > 0) {
      for (const h of holders) pairs.add(t, h, ONE_ACCOUNT);
      return conflict("account-linked-elsewhere");
    }
    if (byOwner.get(account.id)!.size > 1) return conflict("account-shared");
    const claimed = [...t.carried, ...t.fresh].flatMap((o) =>
      o.account === null ? [] : [o.account.id],
    );
    if (new Set(claimed).size > 1) return conflict("several-accounts");
    if (key(account.surname) !== "" && !sameSurname)
      return conflict("surname-differs");
    links.set(t, account.id);
    return { ...base, carried, state: "linked", reason: check };
  });
  // An expert a run already reached: an empty field there is the editor's.
  const reached = new Set([...input.carried.values()].map((r) => r.expertId));

  let credentialsTooLong = 0;
  const planned = (t: Target): TargetPlan => {
    const fresh = newest(t.fresh);
    const fillable = t.expert?.status === "draft" && !reached.has(t.expert.id);
    const editable = t.expert === null || fillable;
    const credentials = fresh.find((c) => c.speaker.credentials !== "")?.speaker
      .credentials;
    const fits =
      credentials !== undefined &&
      [...credentials].length <= EXPERT_CREDENTIALS_MAX;
    const wanted = editable && !t.expert?.credentials;
    if (wanted && credentials !== undefined && !fits) credentialsTooLong++;
    const patronymic = fresh.find((c) => c.name!.patronymic !== "")?.name!
      .patronymic;
    const times = (pick: (s: Speaker) => Date | null) =>
      fresh.flatMap((c) => pick(c.speaker)?.getTime() ?? []);
    const created = times((s) => s.createdAt);
    const updated = times((s) => s.modifiedAt ?? s.createdAt);
    return {
      expert: t.expert,
      name: t.expert === null ? t.name : null,
      credentials: t.expert === null && fits ? credentials : null,
      createdAt:
        t.expert === null && created.length > 0
          ? new Date(Math.min(...created))
          : null,
      updatedAt:
        t.expert === null && updated.length > 0
          ? new Date(Math.max(...updated))
          : null,
      fill: fillable
        ? {
            ...(!t.expert!.patronymic && patronymic !== undefined
              ? { patronymic }
              : {}),
            ...(wanted && fits ? { credentials } : {}),
          }
        : {},
      link: links.get(t) ?? null,
      traces: t.fresh
        .map(({ speaker: { id, modifiedAt } }) => ({ id, modifiedAt }))
        .sort((a, b) => byCodeUnit(a.id, b.id)),
    };
  };
  const kept = targets.filter(
    (t) => t.fresh.length > 0 || links.has(t) || pairs.has(t),
  );
  const index = new Map(kept.map((t, i) => [t, i]));
  return {
    targets: kept.map(planned),
    pairs: pairs.list(index),
    outcomes,
    touched: claims.flatMap(({ speaker: s }) => {
      const held = input.carried.get(s.id);
      return held === undefined ||
        s.modifiedAt === null ||
        held.modifiedAt?.getTime() === s.modifiedAt.getTime()
        ? []
        : [{ id: s.id, modifiedAt: s.modifiedAt }];
    }),
    credentialsTooLong,
  };
}

type PairReason = Omit<PlannedPair, "a" | "b">;

/** One pair per two experts, however many rules say it: the strongest one names it. */
function pairRegister(targets: readonly Target[]) {
  const order = new Map(targets.map((t, i) => [t, i]));
  const held = new Map<string, { a: Target; b: Target; reason: PairReason }>();
  return {
    add(x: Target, y: Target, reason: PairReason) {
      const [a, b] = order.get(x)! < order.get(y)! ? [x, y] : [y, x];
      const k = `${order.get(a)} ${order.get(b)}`;
      const before = held.get(k);
      if (before === undefined || before.reason.confidence < reason.confidence)
        held.set(k, { a, b, reason });
    },
    has: (t: Target) => [...held.values()].some((p) => p.a === t || p.b === t),
    list: (index: ReadonlyMap<Target, number>): PlannedPair[] =>
      [...held.values()].map(({ a, b, reason }) => ({
        a: index.get(a)!,
        b: index.get(b)!,
        ...reason,
      })),
  };
}
