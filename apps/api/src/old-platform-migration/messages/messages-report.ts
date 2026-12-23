import { countBy } from "../count-by.js";
import type { LetterTable } from "./message-records.js";
import {
  LETTER_NOT_CARRIED,
  type LetterNotCarried,
  type MessagesPlan,
  type RecipientVia,
} from "./messages-plan.js";

/** `written + carried + notCarried = read`. */
export interface LetterCounts {
  readonly read: number;
  /** Rows this run added. */
  readonly written: number;
  /** Carried by an earlier run. */
  readonly carried: number;
  readonly notCarried: Readonly<Record<LetterNotCarried, number>>;
}

/** The run's one JSON line: counts, reasons and kept templates; never an address. */
export interface MessagesReport extends Readonly<
  Record<LetterTable, LetterCounts>
> {
  readonly dryRun: boolean;
  /** How the recipients of the written letters were found. */
  readonly recipients: Readonly<Record<RecipientVia, number>>;
  /** Written letters per template: a subject is here only when it was kept. */
  readonly templates: Readonly<Record<string, number>>;
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly messages: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
  };
}

export function messagesReport(
  plan: MessagesPlan,
  dryRun: boolean,
): MessagesReport {
  const table = (name: LetterTable): LetterCounts => {
    const outcomes = plan.outcomes
      .filter((o) => o.table === name)
      .map((o) => o.outcome);
    return {
      read: outcomes.length,
      ...countBy(["written", "carried"], outcomes),
      notCarried: countBy(LETTER_NOT_CARRIED, outcomes),
    };
  };
  const templates = new Map<string, number>();
  for (const { letter } of plan.rows)
    templates.set(letter.template, (templates.get(letter.template) ?? 0) + 1);
  return {
    dryRun,
    sendmail: table("sendmail"),
    maillog: table("maillog"),
    sendler_log: table("sendler_log"),
    recipients: countBy(
      ["email", "contact", "source"],
      plan.rows.map((r) => r.via),
    ),
    templates: Object.fromEntries(
      [...templates].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    ),
    writes: {
      messages: plan.rows.length,
      crosswalk: plan.rows.length,
      crosswalkTouched: plan.touched.length,
    },
  };
}
