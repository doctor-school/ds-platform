import {
  matchCounts,
  type PeopleMatchCounts,
} from "../cleansing/people-level.js";
import type { OldPlatformConsentSource } from "./consent-source.js";
import type { AccountCheckReport } from "./people-account-check.js";
import type { WriteCounts } from "./people-changes.js";
import {
  NAME_PARTS,
  SKIP_REASONS,
  type NamePart,
  type PeoplePlan,
  type PersonPlan,
  type SkipReason,
} from "./people-plan.js";
import {
  byCodeUnit,
  PeopleRefusal,
  PERSON_ENTITIES,
  type PayloadReason,
  type PersonEntity,
  type SourceRecords,
} from "./source-records.js";

/**
 * #4490 — the reconciliation report of the people import: counts, rule ids
 * and field names only, never a value of a person.
 */
export interface EntityReport {
  readonly rowsRead: number;
  /** Payload rows that are no person of their own (`payloadRows`). */
  readonly notPersons: number;
  readonly ofCreated: number;
  readonly ofExisting: number;
  readonly ofSkipped: number;
}

export interface PeoplePlanReport {
  readonly dryRun: boolean;
  readonly entities: Readonly<Record<PersonEntity, EntityReport>>;
  readonly payloadRows: Readonly<Record<PayloadReason, number>>;
  readonly persons: {
    readonly total: number;
    readonly create: number;
    readonly existing: number;
    readonly skipped: Readonly<Record<SkipReason, number>>;
    /** `email-held` persons with another primary e-mail nobody owns. */
    readonly heldWithFreeEmail: number;
    /** `phone-only` persons with a valid additional e-mail; the skip stands. */
    readonly phoneOnlyWithExtraEmail: number;
    /** `no-identifier` persons that hold several addresses, none of them marked main. */
    readonly noIdentifierSeveralEmails: number;
    /** Persons the crosswalk ties to several accounts: each account counts as a person of its own. */
    readonly severalTargets: number;
    readonly sharedTargets: number;
    /** Persons created or existing with a blocked record. */
    readonly blocked: number;
  };
  readonly liveAccounts: number;
  readonly match: PeopleMatchCounts;
  /** Pairs of persons queued because an additional e-mail of one is the sign-in e-mail of the other. */
  readonly additionalEmailPairs: number;
  /** Of the persons created or existing, as everything below. */
  readonly nameParts: {
    /** Empty parts of the winning name filled from an agreeing record. */
    readonly filled: Readonly<Record<NamePart, number>>;
    /** Parts left empty although a disagreeing record holds one. */
    readonly leftEmpty: Readonly<Record<NamePart, number>>;
  };
  readonly settlements: {
    readonly linked: number;
    readonly textOnly: number;
    readonly none: number;
  };
  readonly contacts: Readonly<
    Record<
      "email" | "phone",
      { readonly primary: number; readonly additional: number }
    >
  >;
  readonly specialties: {
    readonly primary: number;
    readonly additional: number;
    readonly unmatched: number;
  };
  readonly consentSources: Readonly<Record<OldPlatformConsentSource, number>>;
  /** Over every source record, per value rule. */
  readonly corrections: Readonly<Record<string, number>>;
  /** Filled cells that gave no value, per field. */
  readonly unparsed: Readonly<Record<string, number>>;
  readonly blockedRows: number;
  readonly supplierCardsUnresolved: number;
  readonly payloadNamesNotTaken: number;
}

/** What the run wrote; in a dry run, what it would write. */
export interface PeopleRunReport {
  /** Adds up to the persons with a target (`persons.create` + `persons.existing`). */
  readonly persons: {
    readonly created: number;
    readonly updated: number;
    readonly unchanged: number;
    /** The account is deactivated or retired: nothing is written to it. */
    readonly closed: number;
    readonly failed: number;
    /** Persons that need a write and were not reached: `--limit`, or the run stopped. */
    readonly remaining: number;
  };
  /** Of `finished`: the create call met the IdP user the interrupted run had left; a dry run cannot tell. */
  readonly foundAtIdp: number;
  /** Of `updated`: accounts an interrupted run left without their grant and `Registered` row. */
  readonly finished: number;
  /** Of `closed`: accounts an interrupted run left unfinished; a run after the reactivation completes them. */
  readonly closedUnfinished: number;
  readonly writes: Readonly<WriteCounts>;
  /** Persons whose account holds another name; no name part is written. */
  readonly nameConflicts: number;
  /** Accounts whose stored settlement link stands beside the plan's text, for which the crosswalk holds no row (cleansing not run); nothing is cleared. */
  readonly settlementLinksUnsupported: number;
  /** Workplaces with no link because the organisation lies in another region than the doctor's settlement. */
  readonly workplaceLinksRefused: number;
  /** Accounts whose workplaces are not written: the crosswalk does not hold one of the positions (cleansing not run) or holds it as `queued`. */
  readonly workplacesHeld: number;
  /** Association marks with no link because another active membership of the doctor holds their organisation. */
  readonly membershipLinksTaken: number;
  readonly pairs: {
    readonly queued: number;
    /** The two accounts are in the register already. */
    readonly registered: number;
    readonly sameAccount: number;
    readonly withoutAccount: number;
    readonly repeated: number;
    /** Persons remain: the run that leaves none queues the pairs. */
    readonly postponed: boolean;
  };
  /**
   * #4894: the accounts this run made or found at the IdP, looked up there again
   * by their id after the last person; null in a dry run.
   */
  readonly accounts: AccountCheckReport | null;
  readonly failures: Readonly<Record<string, number>>;
  /** Why the run ended before its last person; null when it did not. */
  readonly stopped: string | null;
}

export interface PeopleReport extends PeoplePlanReport {
  readonly run: PeopleRunReport;
}

export const sorted = (m: ReadonlyMap<string, number>) =>
  Object.fromEntries([...m].sort(([a], [b]) => byCodeUnit(a, b)));

/** Rows read = not persons + records of created + of existing + of skipped, per entity. */
function assertIdentity(entity: PersonEntity, e: EntityReport): void {
  const placed = e.notPersons + e.ofCreated + e.ofExisting + e.ofSkipped;
  if (placed !== e.rowsRead)
    throw new PeopleRefusal(
      `${entity}: ${e.rowsRead} rows read, ${placed} accounted for`,
    );
}

/** Every record id stands in exactly one person, and no person holds another id. */
function assertPlacedOnce(source: SourceRecords, plan: PeoplePlan): void {
  const placed = new Map<string, number>();
  for (const p of plan.persons)
    for (const r of p.records) placed.set(r.id, (placed.get(r.id) ?? 0) + 1);
  const wrong = new Map<PersonEntity, number>();
  const count = (e: PersonEntity) => wrong.set(e, (wrong.get(e) ?? 0) + 1);
  for (const r of source.records) {
    if (placed.get(r.id) !== 1) count(r.entity);
    placed.delete(r.id);
  }
  for (const p of plan.persons)
    for (const r of p.records) if (placed.has(r.id)) count(r.entity);
  if (wrong.size > 0)
    throw new PeopleRefusal(
      [...wrong]
        .map(([e, n]) => `${e}: ${n} record ids not placed exactly once`)
        .join("; "),
    );
}

export function peopleReport(
  source: SourceRecords,
  plan: PeoplePlan,
  dryRun: boolean,
): PeoplePlanReport {
  assertPlacedOnce(source, plan);
  const entities = {} as Record<PersonEntity, EntityReport>;
  const counts = new Map(
    PERSON_ENTITIES.map((e) => [e, { create: 0, existing: 0, skip: 0 }]),
  );
  for (const p of plan.persons)
    for (const r of p.records) counts.get(r.entity)![p.target.kind]++;
  const notPersons = Object.values(source.payloadRows).reduce(
    (a, b) => a + b,
    0,
  );
  for (const entity of PERSON_ENTITIES) {
    const c = counts.get(entity)!;
    entities[entity] = {
      rowsRead: source.rowsRead[entity],
      notPersons:
        entity === "intake-2024:exchange_datawebhookdata" ? notPersons : 0,
      ofCreated: c.create,
      ofExisting: c.existing,
      ofSkipped: c.skip,
    };
    assertIdentity(entity, entities[entity]);
  }

  const of = (pick: (p: PersonPlan) => boolean) =>
    plan.persons.filter(pick).length;
  const carried = plan.persons.filter((p) => p.target.kind !== "skip");
  const sum = (pick: (p: PersonPlan) => number) =>
    carried.reduce((n, p) => n + pick(p), 0);
  const parts = (pick: (p: PersonPlan) => readonly NamePart[]) =>
    Object.fromEntries(
      NAME_PARTS.map((part) => [
        part,
        sum((p) => (pick(p).includes(part) ? 1 : 0)),
      ]),
    ) as Record<NamePart, number>;
  const contacts = (kind: "email" | "phone") => ({
    primary: sum(
      (p) => p.contacts.filter((c) => c.kind === kind && c.isPrimary).length,
    ),
    additional: sum(
      (p) => p.contacts.filter((c) => c.kind === kind && !c.isPrimary).length,
    ),
  });
  return {
    dryRun,
    entities,
    payloadRows: source.payloadRows,
    persons: {
      total: plan.persons.length,
      create: of((p) => p.target.kind === "create"),
      existing: of((p) => p.target.kind === "existing"),
      skipped: Object.fromEntries(
        SKIP_REASONS.map((reason) => [
          reason,
          of((p) => p.target.kind === "skip" && p.target.reason === reason),
        ]),
      ) as Record<SkipReason, number>,
      heldWithFreeEmail: plan.heldWithFreeEmail,
      phoneOnlyWithExtraEmail: of(
        (p) =>
          p.target.kind === "skip" &&
          p.target.reason === "phone-only" &&
          p.records.some((r) => r.extraEmails.length > 0),
      ),
      noIdentifierSeveralEmails: of(
        (p) =>
          p.target.kind === "skip" &&
          p.target.reason === "no-identifier" &&
          new Set(p.records.flatMap((r) => r.extraEmails)).size > 1,
      ),
      severalTargets: plan.severalTargets,
      sharedTargets: plan.sharedTargets,
      blocked: sum((p) => (p.blocked ? 1 : 0)),
    },
    liveAccounts: plan.liveAccounts,
    match: matchCounts(plan.candidates, plan.match),
    additionalEmailPairs: plan.additionalEmailPairs.length,
    nameParts: {
      filled: parts((p) => p.nameFilled),
      leftEmpty: parts((p) => p.nameLeftEmpty),
    },
    settlements: {
      linked: sum((p) => ((p.settlement?.id ?? null) !== null ? 1 : 0)),
      textOnly: sum((p) => (p.settlement?.id === null ? 1 : 0)),
      none: sum((p) => (p.settlement === null ? 1 : 0)),
    },
    contacts: { email: contacts("email"), phone: contacts("phone") },
    specialties: {
      primary: sum((p) => (p.specialtyIds.length > 0 ? 1 : 0)),
      additional: sum((p) => Math.max(0, p.specialtyIds.length - 1)),
      unmatched: sum((p) => p.unmatchedSpecialties.length),
    },
    consentSources: {
      "form-checkbox": sum((p) =>
        p.consentSource === "form-checkbox" ? 1 : 0,
      ),
      "no-evidence": sum((p) => (p.consentSource === "no-evidence" ? 1 : 0)),
    },
    corrections: sorted(source.tally.corrections),
    unparsed: sorted(source.tally.unparsed),
    blockedRows: source.blockedRows,
    supplierCardsUnresolved: source.supplierCardsUnresolved,
    payloadNamesNotTaken: source.payloadNamesNotTaken,
  };
}
