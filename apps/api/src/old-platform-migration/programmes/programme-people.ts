import { EXPERT_PERSON_NAME_MAX } from "@ds/db";

import type { AccountMatch, NoAccount } from "../account-match.js";
import { byCodeUnit } from "../people/source-records.js";
import type {
  OldPerson,
  OldProgrammes,
  PersonRef,
} from "./programme-records.js";

export interface ExpertRow {
  readonly id: string;
  /** The account it is linked to, merges followed. */
  readonly accountId: string | null;
  readonly familyName: string | null;
  readonly givenName: string | null;
  readonly patronymic: string | null;
  readonly retired: boolean;
  /** The person asked to be taken off the site: no link is made to them. */
  readonly removed: boolean;
}
export interface AccountName {
  readonly surname: string | null;
  readonly firstName: string | null;
  readonly patronymic: string | null;
}
export interface PeopleState {
  readonly experts: readonly ExpertRow[];
  /** Old speaker → its expert, merges followed. */
  readonly expertOfSpeaker: ReadonlyMap<string, string>;
  /** The account an earlier run made a draft for → that draft, linked or not. */
  readonly draftOf: ReadonlyMap<string, string>;
  readonly accountOf: {
    readonly bubbleUser: (id: string) => AccountMatch;
    readonly webUser: (id: string) => AccountMatch;
    readonly address: (email: string) => AccountMatch;
  };
  readonly names: ReadonlyMap<string, AccountName>;
}

export const NO_EXPERT = [
  /** The cell names nobody. */
  "no-person",
  /** The list names a row of `event_people` that raw does not hold. */
  "row-missing",
  "speaker-not-carried",
  /** The account has several experts and is linked to none of them. */
  "several-experts",
  "no-speaker-card",
  "expert-removed",
  ...([
    "no-address",
    "address-shared",
    "account-unknown",
    "account-erased",
  ] as const satisfies readonly NoAccount[]),
  /** A draft needs a surname and a given name. */
  "account-without-name",
] as const;
export type NoExpert = (typeof NO_EXPERT)[number];

/** A draft made for an account that has no speaker card (owner decision, 2026-12-28). */
export interface NewExpert {
  readonly id: string;
  readonly accountId: string;
  readonly familyName: string;
  readonly givenName: string;
  readonly patronymic: string | null;
  /** Experts of DS with the same surname and given name: possible doubles. */
  readonly namesakes: readonly string[];
}

type Found =
  | { readonly expertId: string }
  | { readonly refused: NoExpert; readonly accountId?: string };

const nameKey = (family: string | null, given: string | null) =>
  `${family ?? ""} ${given ?? ""}`.toLowerCase().replace(/ё/g, "е");
const part = (text: string | null) => {
  const value = (text ?? "").trim();
  return value === "" || [...value].length > EXPERT_PERSON_NAME_MAX
    ? null
    : value;
};

/** Leads from a source cell to an expert. Drafts are made for programmes only. */
export function expertFinder(
  old: OldProgrammes,
  state: PeopleState,
  newId: () => string,
) {
  const experts = new Map(state.experts.map((e) => [e.id, e]));
  const linked = new Map(
    state.experts.flatMap((e) =>
      e.accountId === null ? [] : [[e.accountId, e.id] as const],
    ),
  );
  /** The experts of the speakers of one Bubble user. */
  const ofUser = new Map<string, Set<string>>();
  const ofAccount = new Map<string, Set<string>>();
  for (const [speaker, user] of old.speakerUser) {
    const expert = state.expertOfSpeaker.get(speaker);
    if (user === null || expert === undefined) continue;
    ofUser.set(user, (ofUser.get(user) ?? new Set()).add(expert));
    const account = state.accountOf.bubbleUser(user).accountId;
    if (account !== null)
      ofAccount.set(account, (ofAccount.get(account) ?? new Set()).add(expert));
  }
  const rows = new Map<string, OldPerson>();
  // Bubble's row wins, so it is set last.
  for (const system of ["directual", "bubble"] as const)
    for (const p of old.people) if (p.system === system) rows.set(p.id, p);

  const drafts = new Map<string, NewExpert>();
  const usable = (expertId: string): Found =>
    experts.get(expertId)?.removed
      ? { refused: "expert-removed" }
      : { expertId };

  const accountOf = (ref: PersonRef & { kind: "user" }): AccountMatch => {
    let last: AccountMatch = { accountId: null, reason: "no-address" };
    for (const [key, find] of [
      [ref.bubbleUser, state.accountOf.bubbleUser],
      [ref.webUser, state.accountOf.webUser],
      [ref.email, state.accountOf.address],
    ] as const) {
      if (key === "") continue;
      last = find(key);
      // The account of a person who left is not looked for under another key.
      if (last.accountId !== null || last.reason === "account-erased")
        return last;
    }
    return last;
  };

  const find = (ref: PersonRef): Found => {
    if (ref.kind === "none") return { refused: "no-person" };
    if (ref.kind === "speaker") {
      const expert = state.expertOfSpeaker.get(ref.speakerId);
      return expert === undefined
        ? { refused: "speaker-not-carried" }
        : usable(expert);
    }
    const match = accountOf(ref);
    const account = match.accountId;
    const own = account === null ? undefined : linked.get(account);
    if (own !== undefined) return usable(own);
    const cards = new Set([
      ...(ofUser.get(ref.bubbleUser) ?? []),
      ...(account === null ? [] : (ofAccount.get(account) ?? [])),
    ]);
    if (cards.size > 1) return { refused: "several-experts" };
    const [card] = cards;
    if (card !== undefined) return usable(card);
    if (match.accountId === null) return { refused: match.reason };
    const draft = drafts.get(match.accountId);
    if (draft !== undefined) return { expertId: draft.id };
    // An editor took the account from the draft: no second draft is made.
    const before = state.draftOf.get(match.accountId);
    if (before !== undefined) return usable(before);
    return { refused: "no-speaker-card", accountId: match.accountId };
  };

  const makeDraft = (accountId: string): Found => {
    const name = state.names.get(accountId);
    const familyName = part(name?.surname ?? null);
    const givenName = part(name?.firstName ?? null);
    if (familyName === null || givenName === null)
      return { refused: "account-without-name", accountId };
    const key = nameKey(familyName, givenName);
    const draft: NewExpert = {
      id: newId(),
      accountId,
      familyName,
      givenName,
      patronymic: part(name?.patronymic ?? null),
      namesakes: state.experts
        .filter((e) => !e.retired && nameKey(e.familyName, e.givenName) === key)
        .map((e) => e.id)
        .sort(byCodeUnit),
    };
    drafts.set(accountId, draft);
    return { expertId: draft.id };
  };

  return {
    /** A person of an event or a project. */
    find,
    /** A moderator or a speaker of a programme: without a card, a new draft. */
    findOrDraft: (
      ref: PersonRef | { readonly kind: "row"; readonly rowId: string },
    ): Found => {
      if (ref.kind === "row") {
        const row = rows.get(ref.rowId);
        if (row === undefined) return { refused: "row-missing" };
        ref = row.person;
      }
      const found = find(ref);
      return "refused" in found &&
        found.refused === "no-speaker-card" &&
        found.accountId !== undefined
        ? makeDraft(found.accountId)
        : found;
    },
    drafts: () => [...drafts.values()],
    retired: (expertId: string) => experts.get(expertId)?.retired === true,
  };
}
export type ExpertFinder = ReturnType<typeof expertFinder>;
