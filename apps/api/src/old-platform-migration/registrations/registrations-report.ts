import { countBy } from "../count-by.js";
import { DAY_MINUTES } from "../events/event-records.js";
import { assertSums, type Counts } from "../report-sums.js";
import {
  VERDICTS,
  type OldRegistration,
  type Verdict,
} from "./registration-records.js";
import {
  ACCOUNT_MISSING,
  EVENT_MISSING,
  MINUTES_AGAINST_BEATS,
  REGISTRATION_REFUSED,
  type AccountMissing,
  type EventMissing,
  type KeptRow,
  type RegistrationRefused,
  type RegistrationsPlan,
} from "./registrations-plan.js";

type Numbers<K extends string> = Readonly<Record<K, number>>;

/** `created + inDs + repeats + carried + mirrored + notCarried = read`. */
interface RowCounts {
  readonly read: number;
  /** The earliest row of its person and event: it became the registration. */
  readonly created: number;
  /** The person is registered for the event in DS already. */
  readonly inDs: number;
  /** Another row of the same person and event. */
  readonly repeats: number;
  /** Carried by an earlier run. */
  readonly carried: number;
  /** Rows of Directual that Bubble has too. */
  readonly mirrored: number;
  /** A row without an event and an account is counted by the event. */
  readonly notCarried: Numbers<RegistrationRefused>;
}

/**
 * The run's one JSON line: counts, reasons, and ids of the old and the DS rows.
 * Never a name or an address.
 */
export interface RegistrationsReport {
  readonly dryRun: boolean;
  readonly rows: { readonly bubble: RowCounts; readonly directual: RowCounts };
  /** Over the rows that are not mirrors; each group adds up to `read`. */
  readonly source: {
    readonly read: number;
    /** What the row itself says. */
    readonly verdicts: Numbers<Verdict>;
    /** Of `attended`: «registered» by its status, present by the mark in the hall. */
    readonly attendedInHall: number;
    readonly events: { readonly found: number } & Numbers<EventMissing>;
    /** Of `events.found`: Bubble's cell is empty, Directual has the event. */
    readonly eventsFromDirectual: number;
    readonly accounts: Numbers<"source" | "email" | "contact"> &
      Numbers<AccountMissing>;
    /** Of `person-empty`: Directual's copy of the row names somebody. */
    readonly personsOnlyInDirectual: number;
    /** Rows without an account, by what they say. */
    readonly withoutAccount: Numbers<Verdict>;
    readonly withEventAndAccount: number;
    /** Dated by the instant in the id: `@dateCreated` is later. */
    readonly datesFromId: number;
    /**
     * Of them: earlier than any registration of Bubble, or over a day before a copy that was
     * not the one of 2024-05. The clock of the device may have been wrong.
     */
    readonly datesFarApart: readonly string[];
    /** The device that made the id had another clock; the dates are right. */
    readonly rowsWithOtherOffset: number;
    /** Not a whole number: stored as empty. */
    readonly minutesUnread: readonly string[];
  };
  /** The registrations that the rows lead to, new and stored; each group adds up to `total`. */
  readonly registrations: {
    readonly total: number;
    readonly people: number;
    readonly events: number;
    readonly byEventState: Readonly<Record<string, number>>;
    readonly verdicts: Numbers<Verdict>;
    readonly minutes: Numbers<"empty" | "zero" | "some">;
    /** Where the outcome comes from after the run; `none`: the registration is retired. */
    readonly basis: Numbers<
      "computed" | "migrated" | "corrected-manually" | "none"
    >;
  };
  /** Registrations with several rows, and what a later row adds to the earliest one. */
  readonly repeats: {
    readonly registrations: number;
    readonly rows: number;
    readonly attendedLater: number;
    readonly completedLater: number;
    readonly moreMinutesLater: number;
  };
  /** Rows of a registration whose minutes are carried as they are. */
  readonly minutes: {
    readonly overEventLength: number;
    readonly overDay: readonly string[];
  };
  /** The presence log against the outcomes; it changes nothing. */
  readonly beats: {
    readonly read: number;
    readonly pairs: Numbers<
      | "with-registration"
      | "account-unknown"
      | "event-unknown"
      | "no-registration"
    >;
    /** By the verdict: the minutes with a beat against the minutes of the outcome. */
    readonly withBeats: Readonly<
      Record<Verdict, Numbers<(typeof MINUTES_AGAINST_BEATS)[number]>>
    >;
    /** Of the events that started between the first and the last beat. */
    readonly withoutBeats: Numbers<Verdict>;
  };
  /** Rows the source no longer agrees with, which somebody changed in DS. */
  readonly kept: readonly KeptRow[];
  /** Carried rows that name another person or event now. */
  readonly moved: readonly string[];
  /**
   * Rows an earlier run carried and the source no longer has. The outcome is that of the rows
   * that are left; a registration with none left stays as it is.
   */
  readonly goneFromSource: readonly string[];
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly registrations: number;
    readonly registrationsChanged: number;
    readonly outcomes: number;
    readonly outcomesChanged: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
  };
}

/** Refuses when a sum does not close, so a writing run is rolled back. */
export function registrationsReport(
  plan: RegistrationsPlan,
  dryRun: boolean,
): RegistrationsReport {
  const { old, targets } = plan;
  const all = old.registrations;
  const count = <T>(rows: readonly T[], test: (row: T) => boolean) =>
    rows.filter(test).length;
  const idsOf = (rows: readonly OldRegistration[]) =>
    rows.map((r) => r.id).sort();

  const rowCounts = (system: OldRegistration["system"]): RowCounts => {
    const found = all
      .filter((r) => r.system === system)
      .map((r) => plan.outcomes.get(r)!);
    const n = countBy(["created", "in-ds", "repeat", "carried"], found);
    return {
      read: old.rows[system],
      created: n.created,
      inDs: n["in-ds"],
      repeats: n.repeat,
      carried: n.carried,
      mirrored: system === "directual" ? old.mirrored : 0,
      notCarried: countBy(REGISTRATION_REFUSED, found),
    };
  };

  const accounts = all.map((r) => plan.accountOf.get(r)!);
  const events = all.map((r) => plan.eventOf.get(r)!);
  const withoutAccount = all.filter(
    (r) => plan.accountOf.get(r)!.accountId === null,
  );
  const several = targets.filter((t) => t.rows.length > 1);
  const placed = targets.flatMap((t) =>
    t.rows.map((row) => ({ row, length: t.event.durationMin })),
  );
  const over = (limit: (p: (typeof placed)[number]) => number) =>
    placed.filter((p) => p.row.minutes !== null && p.row.minutes > limit(p));
  const states = targets.map((t) => t.event.state);
  const fresh = new Set(plan.newOutcomes);
  const compared = plan.beats.registrations;

  const report: RegistrationsReport = {
    dryRun,
    rows: { bubble: rowCounts("bubble"), directual: rowCounts("directual") },
    source: {
      read: all.length,
      verdicts: countBy(
        VERDICTS,
        all.map((r) => r.verdict),
      ),
      attendedInHall: count(all, (r) => r.attendedInHall),
      events: {
        found: count(events, (e) => e.event !== null),
        ...countBy(
          EVENT_MISSING,
          events.flatMap((e) => (e.event === null ? e.reason : [])),
        ),
      },
      eventsFromDirectual: count(
        all,
        (r) => r.eventFromMirror && plan.eventOf.get(r)!.event !== null,
      ),
      accounts: countBy(
        ["source", "email", "contact", ...ACCOUNT_MISSING],
        accounts.map((a) => (a.accountId === null ? a.reason : a.via)),
      ),
      personsOnlyInDirectual: count(all, (r) => r.personOnlyInMirror),
      withoutAccount: countBy(
        VERDICTS,
        withoutAccount.map((r) => r.verdict),
      ),
      withEventAndAccount: count(
        all,
        (r) =>
          plan.accountOf.get(r)!.accountId !== null &&
          plan.eventOf.get(r)!.event !== null,
      ),
      datesFromId: count(all, (r) => r.dateFromId),
      datesFarApart: idsOf(all.filter((r) => r.dateFarApart)),
      rowsWithOtherOffset: old.rowsWithOtherOffset,
      minutesUnread: idsOf(all.filter((r) => r.minutesUnread)),
    },
    registrations: {
      total: targets.length,
      people: new Set(targets.map((t) => t.accountId)).size,
      events: new Set(targets.map((t) => t.event.id)).size,
      byEventState: countBy([...new Set(states)].sort(), states),
      verdicts: countBy(
        VERDICTS,
        targets.map((t) => t.verdict),
      ),
      minutes: countBy(
        ["empty", "zero", "some"],
        targets.map(({ outcome: { minutes } }) =>
          minutes === null ? "empty" : minutes === 0 ? "zero" : "some",
        ),
      ),
      basis: countBy(
        ["computed", "migrated", "corrected-manually", "none"],
        targets.map((t) =>
          fresh.has(t) ? "migrated" : (t.heldOutcome?.basis ?? "none"),
        ),
      ),
    },
    repeats: {
      registrations: several.length,
      rows: several.reduce((n, t) => n + t.rows.length - 1, 0),
      attendedLater: count(
        several,
        (t) => t.outcome.attended && t.rows[0]!.verdict === "registered",
      ),
      completedLater: count(
        several,
        (t) => t.outcome.completed && t.rows[0]!.verdict !== "completed",
      ),
      moreMinutesLater: count(
        several,
        (t) => (t.outcome.minutes ?? -1) > (t.rows[0]!.minutes ?? -1),
      ),
    },
    minutes: {
      overEventLength: over((p) => p.length).length,
      overDay: idsOf(over(() => DAY_MINUTES).map((p) => p.row)),
    },
    beats: {
      read: old.beats.reduce((n, b) => n + b.beats, 0),
      pairs: countBy(
        [
          "with-registration",
          "account-unknown",
          "event-unknown",
          "no-registration",
        ],
        plan.beats.pairs,
      ),
      withBeats: Object.fromEntries(
        VERDICTS.map((v) => [
          v,
          countBy(
            MINUTES_AGAINST_BEATS,
            compared.flatMap((r) => (r.verdict === v ? (r.minutes ?? []) : [])),
          ),
        ]),
      ) as RegistrationsReport["beats"]["withBeats"],
      withoutBeats: countBy(
        VERDICTS,
        compared.flatMap((r) => (r.minutes === null ? r.verdict : [])),
      ),
    },
    kept: plan.kept,
    moved: idsOf(plan.moved),
    goneFromSource: plan.goneFromSource,
    writes: {
      registrations: plan.newRegistrations.length,
      registrationsChanged: plan.registrationChanges.length,
      outcomes: plan.newOutcomes.length,
      outcomesChanged: plan.outcomeChanges.length,
      crosswalk: plan.traces.length,
      crosswalkTouched: plan.touched.length,
    },
  };
  assertSums(sumsOf(report, plan));
  return report;
}

/** Counted from the lists of the report and held against the raw rows. */
function sumsOf(
  { rows, source, registrations, writes }: RegistrationsReport,
  plan: RegistrationsPlan,
) {
  const { total } = registrations;
  const { read } = source;
  const counts = ({ read: _, notCarried, ...n }: RowCounts): Counts => ({
    ...n,
    ...notCarried,
  });
  const of = (key: "created" | "inDs" | "repeats" | "carried") =>
    rows.bubble[key] + rows.directual[key];
  return {
    "rows.bubble": [rows.bubble.read, counts(rows.bubble)],
    "rows.directual": [rows.directual.read, counts(rows.directual)],
    "source.verdicts": [read, source.verdicts],
    "source.events": [read, source.events],
    "source.accounts": [read, source.accounts],
    "registrations.byEventState": [total, registrations.byEventState],
    "registrations.verdicts": [total, registrations.verdicts],
    "registrations.minutes": [total, registrations.minutes],
    "registrations.basis": [total, registrations.basis],
    "registrations.rows": [
      plan.targets.reduce((n, t) => n + t.rows.length, 0),
      {
        created: of("created"),
        inDs: of("inDs"),
        repeats: of("repeats"),
        carried: of("carried"),
      },
    ],
    "writes.registrations": [writes.registrations, { created: of("created") }],
    "writes.crosswalk": [
      writes.crosswalk,
      { created: of("created"), inDs: of("inDs"), repeats: of("repeats") },
    ],
  } satisfies Parameters<typeof assertSums>[0];
}
