import { countBy } from "../count-by.js";
import { assertSums } from "../report-sums.js";
import {
  EXPERT_LEFT,
  ORGANISATION_LEFT,
  SETTLED,
  type PublishPlan,
} from "./publish-plan.js";

/** `published + alreadyPublished + retired + inDsBefore + leftDraft = read`. */
interface PublishCounts<Left extends string> {
  /** The records the import carried or made. */
  readonly read: number;
  /** Published by this run; in a dry run, what a run would publish. */
  readonly published: number;
  readonly alreadyPublished: number;
  readonly retired: number;
  /** In DS before the import, whatever their status: an editor's. */
  readonly inDsBefore: number;
  readonly leftDraft: Readonly<Record<Left, number>>;
}

/** The run's one JSON line: counts only, no name and no id. */
export interface PublishReport {
  readonly dryRun: boolean;
  readonly experts: PublishCounts<(typeof EXPERT_LEFT)[number]>;
  readonly organisations: PublishCounts<(typeof ORGANISATION_LEFT)[number]>;
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly experts: number;
    readonly organisations: number;
  };
}

function countsOf<Left extends string>(
  outcomes: ReadonlyMap<unknown, string>,
  left: readonly Left[],
): PublishCounts<Left> {
  const found = [...outcomes.values()];
  const settled = countBy(SETTLED, found);
  return {
    read: found.length,
    published: settled.publish,
    alreadyPublished: settled["already-published"],
    retired: settled.retired,
    inDsBefore: settled["in-ds-before"],
    leftDraft: countBy(left, found),
  };
}

/** Refuses when a sum does not close, so a writing run is rolled back. */
export function publishReport(
  plan: PublishPlan,
  dryRun: boolean,
): PublishReport {
  const experts = countsOf(plan.experts, EXPERT_LEFT);
  const organisations = countsOf(plan.organisations, ORGANISATION_LEFT);
  const sum = <L extends string>({
    read,
    leftDraft,
    ...rest
  }: PublishCounts<L>) => [read, { ...rest, ...leftDraft }] as const;
  assertSums({ experts: sum(experts), organisations: sum(organisations) });
  return {
    dryRun,
    experts,
    organisations,
    writes: {
      experts: experts.published,
      organisations: organisations.published,
    },
  };
}
