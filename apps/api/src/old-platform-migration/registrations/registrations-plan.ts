import type { AccountMatch, AccountMatcher } from "../account-match.js";
import { groupBy } from "../count-by.js";
import { ImportRefusal } from "../import-run.js";
import { byCodeUnit } from "../people/source-records.js";
import type { Authorship } from "../row-history.js";
import { touchedRecords, traceKey, type Carried } from "../source-traces.js";
import {
  VERDICTS,
  type BeatSum,
  type OldRegistration,
  type OldRegistrations,
  type PersonRef,
  type Verdict,
} from "./registration-records.js";

/** Why no event stands behind a row. */
export const EVENT_MISSING = [
  "event-empty",
  /** The old event it names was not carried. */
  "event-not-carried",
  /** Somebody retired the event in DS. */
  "event-retired",
] as const;
export type EventMissing = (typeof EVENT_MISSING)[number];
/** Why no account stands behind a row. */
export const ACCOUNT_MISSING = [
  "person-empty",
  "account-unknown",
  "address-shared",
  "account-erased",
] as const;
export type AccountMissing = (typeof ACCOUNT_MISSING)[number];
export const REGISTRATION_REFUSED = [
  ...EVENT_MISSING,
  ...ACCOUNT_MISSING,
  /** No row of the person and the event has a readable date. */
  "date-unreadable",
] as const;
export type RegistrationRefused = (typeof REGISTRATION_REFUSED)[number];
export type RowOutcome =
  /** The earliest row of its person and event: it became the registration. */
  | "created"
  /** Another row of the same person and event: only its crosswalk row. */
  | "repeat"
  /** The person is registered for the event in DS already: only its crosswalk row. */
  | "in-ds"
  /** Carried by an earlier run. */
  | "carried"
  | RegistrationRefused;

export type AccountFound =
  | { readonly accountId: string; readonly via: "source" | "email" | "contact" }
  | { readonly accountId: null; readonly reason: AccountMissing };
export type EventFound =
  | { readonly event: DsEvent }
  | { readonly event: null; readonly reason: EventMissing };

export interface DsEvent {
  readonly id: string;
  readonly startsAt: Date;
  readonly durationMin: number;
  readonly state: string;
  readonly retired: boolean;
}
export interface DsRegistration extends Authorship {
  readonly id: string;
  readonly userId: string;
  readonly eventId: string;
  readonly registeredAt: Date;
  readonly retired: boolean;
}
/** What the import says of a pair. */
export interface OutcomeValues {
  readonly attended: boolean;
  readonly completed: boolean;
  readonly minutes: number | null;
}
export interface DsOutcome extends OutcomeValues, Authorship {
  readonly id: string;
  readonly registrationId: string;
  readonly basis: "computed" | "migrated" | "corrected-manually";
}

export interface DsState {
  readonly events: readonly DsEvent[];
  readonly registrations: readonly DsRegistration[];
  readonly outcomes: readonly DsOutcome[];
  /** By the old users of each system. */
  readonly accounts: Readonly<Record<"bubble" | "directual", AccountMatcher>>;
  /** How many old users of each system have an account. */
  readonly oldUsers: Readonly<Record<"bubble" | "directual", number>>;
  readonly carried: {
    readonly events: ReadonlyMap<string, Carried>;
    readonly registrations: ReadonlyMap<string, Carried>;
  };
}

/** One registration of DS, stored or to be made, with the old rows that lead to it. */
export interface Target {
  /** Null: this run makes it. */
  readonly held: DsRegistration | null;
  readonly accountId: string;
  readonly event: DsEvent;
  /** The earliest first. */
  readonly rows: readonly OldRegistration[];
  /** Of the earliest row. */
  readonly registeredAt: Date | null;
  readonly verdict: Verdict;
  readonly outcome: OutcomeValues;
  readonly heldOutcome: DsOutcome | null;
}

export interface KeptRow {
  readonly table: "registrations" | "participation_outcomes";
  /** Of the registration. */
  readonly id: string;
  readonly fields: readonly string[];
}

export interface RegistrationsPlan {
  readonly old: OldRegistrations;
  readonly outcomes: ReadonlyMap<OldRegistration, RowOutcome>;
  readonly accountOf: ReadonlyMap<OldRegistration, AccountFound>;
  readonly eventOf: ReadonlyMap<OldRegistration, EventFound>;
  readonly targets: readonly Target[];
  readonly newRegistrations: readonly (Target & {
    readonly registeredAt: Date;
  })[];
  readonly registrationChanges: readonly {
    readonly id: string;
    readonly registeredAt: Date;
  }[];
  readonly newOutcomes: readonly Target[];
  readonly outcomeChanges: readonly (OutcomeValues & {
    readonly id: string;
  })[];
  readonly traces: readonly {
    readonly record: OldRegistration;
    readonly target: Target;
  }[];
  readonly touched: readonly OldRegistration[];
  /** What the source says otherwise and the run may not change. */
  readonly kept: readonly KeptRow[];
  /** Carried rows that name another person or event now; they stay where they are. */
  readonly moved: readonly OldRegistration[];
  readonly beats: BeatsCheck;
}

export const MINUTES_AGAINST_BEATS = [
  "same",
  "beatsMore",
  "minutesMore",
  "minutesEmpty",
] as const;
/** The beats of the old platform against its verdicts and minutes; nothing is written from it. */
export interface BeatsCheck {
  /** One per person and event of the log. */
  readonly pairs: readonly (
    | "with-registration"
    | "account-unknown"
    | "event-unknown"
    | "no-registration"
  )[];
  readonly registrations: readonly {
    readonly verdict: Verdict;
    /** Null: no beat, though the event started while the log was written. */
    readonly minutes: (typeof MINUTES_AGAINST_BEATS)[number] | null;
  }[];
}

const pairKey = (accountId: string, eventId: string) =>
  `${accountId} ${eventId}`;

function assertCarried(old: OldRegistrations, state: DsState): void {
  const events = old.expectedEvents.filter(
    (id) =>
      !state.carried.events.has(
        traceKey({ system: "bubble", entity: "events", id }),
      ),
  ).length;
  if (events > 0 || state.carried.events.size === 0)
    throw new ImportRefusal(
      `${events || "all"} old event(s) are not carried yet: run old-platform:events first`,
    );
  for (const system of ["bubble", "directual"] as const)
    if (
      state.oldUsers[system] === 0 &&
      old.registrations.some((r) => r.person?.system === system)
    )
      throw new ImportRefusal(
        `no old user of ${system} is carried yet: run old-platform:people first`,
      );
}

function findAccount(
  person: PersonRef,
  accounts: DsState["accounts"],
): AccountFound {
  if (person === null) return { accountId: null, reason: "person-empty" };
  const old: AccountMatch =
    person.oldUser === undefined
      ? { accountId: null, reason: "account-unknown" }
      : accounts[person.system].byOldUser(person.oldUser);
  const found =
    old.accountId === null &&
    old.reason === "account-unknown" &&
    person.system === "bubble"
      ? accounts.bubble.byAddress(person.address)
      : old;
  if (found.accountId !== null) return found;
  return {
    accountId: null,
    // The key is there; it is an id that leads to nobody.
    reason: found.reason === "no-address" ? "account-unknown" : found.reason,
  };
}

const earliestFirst = (a: OldRegistration, b: OldRegistration) =>
  (a.registeredAt?.getTime() ?? Infinity) <
  (b.registeredAt?.getTime() ?? Infinity)
    ? -1
    : a.registeredAt?.getTime() === b.registeredAt?.getTime()
      ? byCodeUnit(a.id, b.id) || byCodeUnit(a.system, b.system)
      : 1;

/** The outcome of all rows of one person and event (lead decision 1 of 2026-12-30). */
function outcomeOf(rows: readonly OldRegistration[]) {
  const verdict =
    VERDICTS[Math.max(...rows.map((r) => VERDICTS.indexOf(r.verdict)))]!;
  const minutes = rows.flatMap((r) => r.minutes ?? []);
  return {
    verdict,
    outcome: {
      attended: verdict !== "registered",
      completed: verdict === "completed",
      minutes: minutes.length === 0 ? null : Math.max(...minutes),
    },
  };
}

/** A row that is missing takes nothing away. */
const higher = (a: OutcomeValues, b: OutcomeValues): OutcomeValues => ({
  attended: a.attended || b.attended,
  completed: a.completed || b.completed,
  minutes:
    a.minutes === null || b.minutes === null
      ? (a.minutes ?? b.minutes)
      : Math.max(a.minutes, b.minutes),
});

const OUTCOME_FIELDS = ["attended", "completed", "minutes"] as const;

/**
 * The old registrations + the DS state → the rows to make and to change. Pure;
 * the result does not depend on the order of the rows.
 */
export function planRegistrations(
  old: OldRegistrations,
  state: DsState,
): RegistrationsPlan {
  assertCarried(old, state);
  const events = new Map(state.events.map((e) => [e.id, e]));
  const findEvent = (id: string): EventFound => {
    if (id === "") return { event: null, reason: "event-empty" };
    const carried =
      state.carried.events.get(
        traceKey({ system: "bubble", entity: "events", id }),
      ) ??
      state.carried.events.get(
        traceKey({ system: "directual", entity: "event", id }),
      );
    if (carried === undefined)
      return { event: null, reason: "event-not-carried" };
    const event = events.get(carried.targetId)!;
    return event.retired ? { event: null, reason: "event-retired" } : { event };
  };

  const stored = new Map(state.registrations.map((r) => [r.id, r]));
  const storedPair = new Map(
    state.registrations.map((r) => [pairKey(r.userId, r.eventId), r]),
  );
  const heldOutcomes = new Map(
    state.outcomes.map((o) => [o.registrationId, o]),
  );

  const registrations = [...old.registrations].sort(earliestFirst);
  const outcomes = new Map<OldRegistration, RowOutcome>();
  const accountOf = new Map<OldRegistration, AccountFound>();
  const eventOf = new Map<OldRegistration, EventFound>();
  const moved: OldRegistration[] = [];
  /** The person and the event of every row that has both, now or since an earlier run. */
  const placed: {
    row: OldRegistration;
    held: DsRegistration | null;
    accountId: string;
    eventId: string;
  }[] = [];
  for (const row of registrations) {
    const account = findAccount(row.person, state.accounts);
    const event = findEvent(row.eventId);
    accountOf.set(row, account);
    eventOf.set(row, event);
    const found =
      account.accountId !== null && event.event !== null
        ? { accountId: account.accountId, eventId: event.event.id }
        : null;
    const trace = state.carried.registrations.get(traceKey(row));
    if (trace !== undefined) {
      const held = stored.get(trace.targetId)!;
      const { userId: accountId, eventId } = held;
      if (
        found !== null &&
        pairKey(found.accountId, found.eventId) !== pairKey(accountId, eventId)
      )
        moved.push(row);
      outcomes.set(row, "carried");
      placed.push({ row, held, accountId, eventId });
    } else if (found === null)
      outcomes.set(
        row,
        event.event === null
          ? event.reason
          : (account as { reason: AccountMissing }).reason,
      );
    else
      placed.push({
        row,
        held: storedPair.get(pairKey(found.accountId, found.eventId)) ?? null,
        ...found,
      });
  }

  const targets: Target[] = [];
  const traces: { record: OldRegistration; target: Target }[] = [];
  const pairs = groupBy(placed, (p) => pairKey(p.accountId, p.eventId));
  for (const group of pairs.values()) {
    const { held, accountId, eventId } = group[0]!;
    const rows = group.map((p) => p.row);
    const registeredAt = rows[0]!.registeredAt;
    if (held === null && registeredAt === null) {
      for (const row of rows) outcomes.set(row, "date-unreadable");
      continue;
    }
    const target: Target = {
      held,
      accountId,
      event: events.get(eventId)!,
      rows,
      registeredAt,
      ...outcomeOf(rows),
      heldOutcome: held === null ? null : (heldOutcomes.get(held.id) ?? null),
    };
    targets.push(target);
    const carriedBefore = rows.some((r) => outcomes.has(r));
    for (const [i, row] of rows.entries()) {
      if (outcomes.has(row)) continue;
      traces.push({ record: row, target });
      outcomes.set(
        row,
        i > 0 || carriedBefore ? "repeat" : held === null ? "created" : "in-ds",
      );
    }
  }

  const kept: KeptRow[] = [];
  const registrationChanges: { id: string; registeredAt: Date }[] = [];
  const outcomeChanges: (OutcomeValues & { id: string })[] = [];
  const present = new Set(registrations.map(traceKey));
  /** Registrations that an old row led to and a newer export no longer has. */
  const incomplete = new Set(
    [...state.carried.registrations]
      .filter(([key]) => !present.has(key))
      .map(([, { targetId }]) => targetId),
  );
  for (const { held, heldOutcome, registeredAt, outcome } of targets) {
    if (held === null || held.retired) continue;
    if (
      held.made &&
      registeredAt !== null &&
      registeredAt.getTime() !== held.registeredAt.getTime()
    ) {
      if (
        held.edited.size === 0 &&
        !(incomplete.has(held.id) && registeredAt > held.registeredAt)
      )
        registrationChanges.push({ id: held.id, registeredAt });
      else
        kept.push({
          table: "registrations",
          id: held.id,
          fields: ["registeredAt"],
        });
    }
    if (heldOutcome === null) continue;
    // One whole: a field somebody set and one of the source may contradict each other.
    const follows =
      heldOutcome.basis === "migrated" &&
      heldOutcome.made &&
      heldOutcome.edited.size === 0;
    const next = !follows
      ? heldOutcome
      : incomplete.has(held.id)
        ? higher(heldOutcome, outcome)
        : outcome;
    const differs = (a: OutcomeValues, b: OutcomeValues) =>
      OUTCOME_FIELDS.filter((f) => a[f] !== b[f]);
    if (differs(next, heldOutcome).length > 0)
      outcomeChanges.push({ id: heldOutcome.id, ...next });
    const fields = differs(next, outcome);
    if (fields.length > 0)
      kept.push({ table: "participation_outcomes", id: held.id, fields });
  }

  return {
    old,
    outcomes,
    accountOf,
    eventOf,
    targets,
    newRegistrations: targets.filter(
      (t): t is Target & { registeredAt: Date } => t.held === null,
    ),
    registrationChanges,
    newOutcomes: targets.filter(
      (t) => t.held?.retired !== true && t.heldOutcome === null,
    ),
    outcomeChanges,
    traces,
    touched: touchedRecords(registrations, state.carried.registrations),
    kept,
    moved,
    beats: checkBeats(old.beats, targets, state.accounts, findEvent),
  };
}

function checkBeats(
  beats: readonly BeatSum[],
  targets: readonly Target[],
  accounts: DsState["accounts"],
  findEvent: (id: string) => EventFound,
): BeatsCheck {
  const targetOf = new Map(
    targets.map((t) => [pairKey(t.accountId, t.event.id), t]),
  );
  const minutesOf = new Map<Target, number>();
  let from = Infinity;
  let to = -Infinity;
  const pairs = beats.map((b): BeatsCheck["pairs"][number] => {
    from = Math.min(from, b.firstAt.getTime());
    to = Math.max(to, b.lastAt.getTime());
    const { accountId } = findAccount(b.person, accounts);
    if (accountId === null) return "account-unknown";
    const { event } = findEvent(b.eventId);
    if (event === null) return "event-unknown";
    const target = targetOf.get(pairKey(accountId, event.id));
    if (target === undefined) return "no-registration";
    minutesOf.set(target, (minutesOf.get(target) ?? 0) + b.minutes);
    return "with-registration";
  });
  const compare = (
    counted: number,
    minutes: number | null,
  ): (typeof MINUTES_AGAINST_BEATS)[number] =>
    minutes === null
      ? "minutesEmpty"
      : counted === minutes
        ? "same"
        : counted > minutes
          ? "beatsMore"
          : "minutesMore";
  return {
    pairs,
    registrations: targets.flatMap((t) => {
      const counted = minutesOf.get(t);
      const start = t.event.startsAt.getTime();
      return counted !== undefined
        ? {
            verdict: t.verdict,
            minutes: compare(counted, t.outcome.minutes),
          }
        : start >= from && start <= to
          ? { verdict: t.verdict, minutes: null }
          : [];
    }),
  };
}
