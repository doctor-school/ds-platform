import type { NewApplication } from "@ds/db";

import { APPLICATION_KIND_TABLE } from "../../applications/applications.kinds.js";
import type {
  AccountMatch,
  AccountMatcher,
  NoAccount,
} from "../account-match.js";
import { touchedRecords, traceKey, type Carried } from "../source-traces.js";
import type {
  OldRequest,
  OldRequests,
  RequestTable,
} from "./request-records.js";

/** Why a request stays raw. */
export const REQUEST_NOT_CARRIED = [
  "account-erased",
  "date-unreadable",
  "message-empty",
  "contact-empty",
  /** A value over its limit, or one Postgres cannot store. */
  "payload-invalid",
  "contact-invalid",
] as const;
export type RequestNotCarried = (typeof REQUEST_NOT_CARRIED)[number];

/** The account of a request: known, or why the row has none. */
export type ApplicantState = "known" | Exclude<NoAccount, "account-erased">;

export interface CarriedRequest extends Carried {
  readonly applicantUserId: string | null;
  readonly erased: boolean;
}

export interface PlannedRequest {
  readonly request: OldRequest;
  readonly values: NewApplication;
  readonly applicant: ApplicantState;
}

export interface RequestsPlan extends Pick<
  OldRequests,
  "questionsWithOtherOffset"
> {
  readonly rows: readonly PlannedRequest[];
  /** Carried requests without an applicant whose account is known now. */
  readonly applicants: readonly {
    readonly applicationId: string;
    readonly userId: string;
  }[];
  /** One per request read. */
  readonly outcomes: readonly {
    readonly table: RequestTable;
    readonly outcome: "written" | "carried" | RequestNotCarried;
  }[];
  /** Carried requests whose source date moved: their crosswalk row only. */
  readonly touched: readonly OldRequest[];
}

const KIND = APPLICATION_KIND_TABLE.support;

/** The row of a request, or why there is none. */
function requestRow(
  r: OldRequest,
  match: AccountMatch,
): Omit<PlannedRequest, "request"> | RequestNotCarried {
  const applicant = match.accountId === null ? match.reason : "known";
  if (applicant === "account-erased") return applicant;
  const { submittedAt, closedAt } = r;
  if (submittedAt === null || (r.closed && closedAt === null))
    return "date-unreadable";
  if (r.payload["message"] === undefined) return "message-empty";
  if (Object.keys(r.contact).length === 0) return "contact-empty";
  const payload = KIND.payloadSchema.safeParse(r.payload);
  if (!payload.success) return "payload-invalid";
  const contact = KIND.contactSchema.safeParse(r.contact);
  if (!contact.success) return "contact-invalid";
  return {
    applicant,
    values: {
      kind: "support",
      status: r.closed ? "closed" : "new",
      outcome: r.closed ? "accepted" : null,
      applicantUserId: match.accountId,
      payload: payload.data,
      contact: contact.data,
      subjectLine: KIND.subjectLine(payload.data),
      submittedAt,
      statusChangedAt: closedAt,
      closedAt,
      teamNotice: "imported",
      receiptNotice: "not_applicable",
    },
  };
}

/**
 * Requests + accounts + what earlier runs carried → the rows to add. Pure. An
 * administrator may have worked on a carried request, so nothing of it changes
 * but an empty applicant.
 */
export function planRequests(
  input: OldRequests & {
    readonly accounts: AccountMatcher;
    readonly carried: ReadonlyMap<string, CarriedRequest>;
  },
): RequestsPlan {
  const { requests, accounts, carried } = input;
  const rows: PlannedRequest[] = [];
  const applicants: { applicationId: string; userId: string }[] = [];
  const outcomeOf = (
    r: OldRequest,
  ): RequestsPlan["outcomes"][number]["outcome"] => {
    const match: AccountMatch =
      "address" in r.sender
        ? accounts.byAddress(r.sender.address)
        : r.sender.oldUser === undefined
          ? { accountId: null, reason: "account-unknown" }
          : accounts.byOldUser(r.sender.oldUser);
    const held = carried.get(traceKey(r));
    if (held !== undefined) {
      if (
        match.accountId !== null &&
        held.applicantUserId === null &&
        !held.erased
      )
        applicants.push({
          applicationId: held.targetId,
          userId: match.accountId,
        });
      return "carried";
    }
    const row = requestRow(r, match);
    if (typeof row === "string") return row;
    rows.push({ request: r, ...row });
    return "written";
  };
  const outcomes = requests.map((r) => ({
    table: r.entity,
    outcome: outcomeOf(r),
  }));
  return {
    rows,
    applicants,
    outcomes,
    touched: touchedRecords(requests, carried),
    questionsWithOtherOffset: input.questionsWithOtherOffset,
  };
}
