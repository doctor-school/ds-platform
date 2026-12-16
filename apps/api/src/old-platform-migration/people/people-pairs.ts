import type { PersonPair } from "../cleansing/people-level.js";
import type { PairToQueue } from "../cleansing/merge-candidates.js";

/**
 * #4490 — the held pairs of the matcher and of the plan speak of source
 * records and live accounts; `merge_candidates` holds pairs of `users` rows. One row per two
 * accounts, however many record pairs say it: the strongest one names the rule.
 */
export interface AccountPairs {
  readonly pairs: readonly PairToQueue[];
  /** Both sides are the same account. */
  readonly sameAccount: number;
  /** A side has no account (its person is skipped or failed) or a retired one. */
  readonly withoutAccount: number;
  /** A further pair of two accounts that already have one. */
  readonly repeated: number;
}

export function accountPairs(
  held: readonly PersonPair[],
  /** Accounts the records of one person are traced to. */
  accountsApart: readonly (readonly [string, string])[],
  accountOf: (candidateId: string) => string | undefined,
  retired: (userId: string) => boolean,
): AccountPairs {
  const found: PairToQueue[] = [];
  let sameAccount = 0;
  let withoutAccount = 0;
  const add = (
    x: string | undefined,
    y: string | undefined,
    pair: Omit<PairToQueue, "a" | "b">,
  ) => {
    if (x === undefined || y === undefined || retired(x) || retired(y))
      withoutAccount++;
    else if (x === y) sameAccount++;
    else found.push({ ...pair, a: x < y ? x : y, b: x < y ? y : x });
  };
  for (const p of held)
    add(accountOf(p.a), accountOf(p.b), {
      rule: p.rule,
      confidence: p.confidence,
      held: p.held!,
    });
  for (const [x, y] of accountsApart)
    add(x, y, { rule: "same-old-id", confidence: 1, held: "two-idp-subjects" });
  const text = (p: PairToQueue) =>
    JSON.stringify([p.a, p.b, 1 - p.confidence, p.rule, p.held]);
  found.sort((p, q) => (text(p) < text(q) ? -1 : text(p) > text(q) ? 1 : 0));
  const pairs = found.filter(
    (p, i) => i === 0 || p.a !== found[i - 1]!.a || p.b !== found[i - 1]!.b,
  );
  return {
    pairs,
    sameAccount,
    withoutAccount,
    repeated: found.length - pairs.length,
  };
}
