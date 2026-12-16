import { byCodeUnit } from "../people/source-records.js";
import {
  CHECKS,
  CONFLICTS,
  WITHOUT_ACCOUNT,
  type Check,
  type Conflict,
  type SpeakersPlan,
  type WithoutAccount,
} from "./speakers-plan.js";
import type { NameProblem } from "./speaker-records.js";

/** The run's one JSON line: counts, reasons and DS ids; never a name or an e-mail. */
export interface SpeakersReport {
  readonly dryRun: boolean;
  /** `created + reused + carried + notCarried = read`. */
  readonly speakers: {
    readonly read: number;
    /** Became a new draft. */
    readonly created: number;
    /** Joined an expert that was there, or the draft of another speaker of this run. */
    readonly reused: number;
    /** Carried by an earlier run. */
    readonly carried: number;
    readonly notCarried: Readonly<Record<NameProblem, number>>;
  };
  /** Per speaker, after the run: `confirmed + conflicts + withoutAccount + notCarried = read`. */
  readonly links: {
    readonly confirmed: number;
    readonly conflicts: Readonly<Record<Conflict, number>>;
    readonly withoutAccount: Readonly<Record<WithoutAccount, number>>;
    readonly notCarried: number;
    /** Of `confirmed`: what an editor should look at, by reason. */
    readonly toCheck: Readonly<Record<Check, number>>;
  };
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly experts: number;
    /** Reused drafts whose empty fields were filled. */
    readonly filled: number;
    readonly links: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
    readonly pairs: number;
  };
  /** Pairs found, already in the register included. */
  readonly pairs: number;
  /** Experts whose regalia are over the limit: not written. */
  readonly credentialsTooLong: number;
  /** For the editors: `expertId` is null for a draft a dry run did not make. */
  readonly conflicts: readonly {
    readonly reason: Conflict;
    readonly expertId: string | null;
    readonly accountId: string;
  }[];
  /** The same for the links that stand but are worth a look. */
  readonly linksToCheck: readonly {
    readonly reason: Check;
    readonly expertId: string | null;
    readonly accountId: string;
  }[];
}

const countBy = <K extends string>(
  keys: readonly K[],
  found: readonly (string | null)[],
) =>
  Object.fromEntries(
    keys.map((k) => [k, found.filter((f) => f === k).length]),
  ) as Record<K, number>;

/**
 * @param written what only the database knows: new pairs, and the id of the
 *   expert a speaker became (absent in a dry run)
 */
export function speakersReport(
  read: { readonly speakers: number },
  plan: SpeakersPlan,
  dryRun: boolean,
  written: {
    readonly pairs?: number;
    readonly expertOf?: ReadonlyMap<string, string>;
  } = {},
): SpeakersReport {
  const reasons = plan.outcomes.map((o) => o.reason);
  const carried = countBy(
    ["created", "reused", "carried"],
    plan.outcomes.map((o) => o.carried),
  );
  const states = countBy(
    ["linked", "confirmed", "not-carried"],
    plan.outcomes.map((o) => o.state),
  );
  /** The links of some reasons: one row per reason, expert and account. */
  const listed = <R extends Conflict | Check>(reasons: readonly R[]) => {
    const rows = new Map(
      plan.outcomes.flatMap((o) => {
        const reason = reasons.find((r) => r === o.reason);
        if (reason === undefined) return [];
        const row = {
          reason,
          expertId: o.expertId ?? written.expertOf?.get(o.speaker) ?? null,
          accountId: o.accountId!,
        };
        return [[JSON.stringify(Object.values(row)), row] as const];
      }),
    );
    return [...rows].sort(([a], [b]) => byCodeUnit(a, b)).map(([, row]) => row);
  };
  return {
    dryRun,
    speakers: {
      read: read.speakers,
      ...carried,
      notCarried: countBy(["name-incomplete", "name-too-long"], reasons),
    },
    links: {
      confirmed: states.linked + states.confirmed,
      conflicts: countBy(CONFLICTS, reasons),
      withoutAccount: countBy(WITHOUT_ACCOUNT, reasons),
      notCarried: states["not-carried"],
      toCheck: countBy(CHECKS, reasons),
    },
    writes: {
      experts: plan.targets.filter((t) => t.expert === null).length,
      filled: plan.targets.filter((t) => Object.keys(t.fill).length > 0).length,
      links: plan.targets.filter((t) => t.link !== null).length,
      crosswalk: plan.targets.reduce((n, t) => n + t.traces.length, 0),
      crosswalkTouched: plan.touched.length,
      pairs: written.pairs ?? plan.pairs.length,
    },
    pairs: plan.pairs.length,
    credentialsTooLong: plan.credentialsTooLong,
    conflicts: listed(CONFLICTS),
    linksToCheck: listed(CHECKS),
  };
}
