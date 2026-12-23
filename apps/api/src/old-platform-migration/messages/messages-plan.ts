import type { AccountMatch, AccountMatcher } from "../account-match.js";
import { touchedRecords, traceKey, type Carried } from "../source-traces.js";
import type { Letter, LetterTable } from "./message-records.js";

/** Why a letter stays raw. */
export const LETTER_NOT_CARRIED = [
  "no-address",
  "address-shared",
  "recipient-unknown",
  "account-erased",
  "date-unreadable",
] as const;
export type LetterNotCarried = (typeof LETTER_NOT_CARRIED)[number];

export type RecipientVia = Extract<AccountMatch, { accountId: string }>["via"];

export interface PlannedMessage {
  readonly letter: Letter & {
    readonly sentAt: Date;
    readonly statusAt: Date;
  };
  readonly personId: string;
  readonly via: RecipientVia;
}

export interface MessagesPlan {
  readonly rows: readonly PlannedMessage[];
  /** One per letter read. */
  readonly outcomes: readonly {
    readonly table: LetterTable;
    readonly outcome: "written" | "carried" | LetterNotCarried;
  }[];
  /** Carried letters whose source date moved: their crosswalk row only. */
  readonly touched: readonly Letter[];
}

/**
 * Letters + accounts + what earlier runs carried → the rows to add. Pure. The
 * log is append-only, so a carried letter is never looked at again; one that
 * stayed raw is tried again on every run.
 */
export function planMessages(input: {
  readonly letters: readonly Letter[];
  readonly accounts: AccountMatcher;
  readonly carried: ReadonlyMap<string, Carried>;
}): MessagesPlan {
  const { letters, accounts, carried } = input;
  const rows: PlannedMessage[] = [];
  const outcomeOf = (
    letter: Letter,
  ): MessagesPlan["outcomes"][number]["outcome"] => {
    if (carried.has(traceKey(letter))) return "carried";
    const match =
      "address" in letter.recipient
        ? accounts.byAddress(letter.recipient.address)
        : accounts.byOldUser(letter.recipient.oldUser);
    if (match.accountId === null)
      return match.reason === "account-unknown"
        ? "recipient-unknown"
        : match.reason;
    const { sentAt, statusAt } = letter;
    if (sentAt === null || statusAt === null) return "date-unreadable";
    rows.push({
      letter: { ...letter, sentAt, statusAt },
      personId: match.accountId,
      via: match.via,
    });
    return "written";
  };
  const outcomes = letters.map((letter) => ({
    table: letter.entity,
    outcome: outcomeOf(letter),
  }));
  return { rows, outcomes, touched: touchedRecords(letters, carried) };
}
