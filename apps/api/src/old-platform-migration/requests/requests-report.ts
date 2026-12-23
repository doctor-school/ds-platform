import { countBy } from "../count-by.js";
import type { RequestTable } from "./request-records.js";
import {
  REQUEST_NOT_CARRIED,
  type ApplicantState,
  type RequestNotCarried,
  type RequestsPlan,
} from "./requests-plan.js";

/** `written + carried + notCarried = read`. */
export interface RequestCounts {
  readonly read: number;
  /** Rows this run added. */
  readonly written: number;
  /** Carried by an earlier run. */
  readonly carried: number;
  readonly notCarried: Readonly<Record<RequestNotCarried, number>>;
}

/** The run's one JSON line: counts and reasons; never a value of a request. */
export interface RequestsReport extends Readonly<
  Record<RequestTable, RequestCounts>
> {
  readonly dryRun: boolean;
  /** Dated `support_questions` whose id gives another offset than the zone of the export; their dates are read as all others. */
  readonly questionsWithOtherOffset: number;
  /** Per written request: its account is known, or why the applicant is empty. */
  readonly applicants: Readonly<Record<ApplicantState, number>>;
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly applications: number;
    /** Of `applications`: open ones, the rest is closed. */
    readonly open: number;
    /** Empty applicants of earlier runs, set now. */
    readonly applicants: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
  };
}

export function requestsReport(
  plan: RequestsPlan,
  dryRun: boolean,
): RequestsReport {
  const table = (name: RequestTable): RequestCounts => {
    const outcomes = plan.outcomes
      .filter((o) => o.table === name)
      .map((o) => o.outcome);
    return {
      read: outcomes.length,
      ...countBy(["written", "carried"], outcomes),
      notCarried: countBy(REQUEST_NOT_CARRIED, outcomes),
    };
  };
  return {
    dryRun,
    feedback_form_ds: table("feedback_form_ds"),
    support_questions: table("support_questions"),
    questionsWithOtherOffset: plan.questionsWithOtherOffset,
    applicants: countBy(
      ["known", "no-address", "address-shared", "account-unknown"],
      plan.rows.map((r) => r.applicant),
    ),
    writes: {
      applications: plan.rows.length,
      open: plan.rows.filter((r) => !r.request.closed).length,
      applicants: plan.applicants.length,
      crosswalk: plan.rows.length,
      crosswalkTouched: plan.touched.length,
    },
  };
}
