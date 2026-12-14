import { comparisonKey, type FullName, type RuleTrace } from "./value-rules.js";

/**
 * #4490 — the value rule `name-order`: a record whose surname and given name
 * were typed into each other's field is turned round. The evidence is the
 * input itself — how often each name token stands as a given name and as a
 * surname, in people and not in records: a person copied into several bases is
 * one — so there is no name list in the code and
 * the result is a function of the input. Weak or contrary evidence leaves the
 * record as written.
 */

/** A token is a common given name when at least this many people carry it as the given name … */
export const COMMON_GIVEN_MIN_PEOPLE = 20;
/** … and it is a given name at least this many times more often than a surname. */
export const COMMON_GIVEN_MIN_RATIO = 5;
/** The other token is no given name when at most this many people, this one included, carry it as one. */
export const RARE_GIVEN_MAX_PEOPLE = 2;
/** … or when it stands as a surname at least this many times more often than as a given name. */
export const SURNAME_MIN_RATIO = 5;

interface TokenCount {
  given: number;
  surname: number;
}

export type NameEvidence = ReadonlyMap<string, Readonly<TokenCount>>;

const key = (token: string) => comparisonKey(token).value;

/**
 * Every name of the input with the person it belongs to → the token counts. One
 * person counts once for a token in a position, however many records say it.
 */
export function nameEvidence(
  names: Iterable<{ readonly person: string; readonly name: FullName | null }>,
): Map<string, TokenCount> {
  const counts = new Map<string, TokenCount>();
  const seen = new Set<string>();
  const add = (person: string, token: string, as: keyof TokenCount) => {
    const k = key(token);
    if (k === "") return;
    const once = JSON.stringify([person, as, k]);
    if (seen.has(once)) return;
    seen.add(once);
    const c = counts.get(k) ?? { given: 0, surname: 0 };
    counts.set(k, c);
    c[as]++;
  };
  for (const { person, name } of names) {
    if (name === null) continue;
    add(person, name.surname, "surname");
    add(person, name.given, "given");
  }
  return counts;
}

function isCommonGiven(evidence: NameEvidence, token: string): boolean {
  const c = evidence.get(key(token));
  return (
    c !== undefined &&
    c.given >= COMMON_GIVEN_MIN_PEOPLE &&
    c.given >= COMMON_GIVEN_MIN_RATIO * c.surname
  );
}

/** A token that is no given name: hardly anybody carries it as one, or it stands as a surname far more often. */
function isNoGiven(evidence: NameEvidence, token: string): boolean {
  const c = evidence.get(key(token)) ?? { given: 0, surname: 0 };
  return (
    c.given <= RARE_GIVEN_MAX_PEOPLE || c.surname >= SURNAME_MIN_RATIO * c.given
  );
}

/** Surname ↔ given name when the surname field holds a common given name and the given-name field a token that is none. */
export function nameOrder(
  name: FullName,
  evidence: NameEvidence,
): RuleTrace<FullName> {
  const source = [name.surname, name.given, name.patronymic].join(" | ");
  const turn =
    name.surname !== "" &&
    name.given !== "" &&
    isCommonGiven(evidence, name.surname) &&
    isNoGiven(evidence, name.given);
  return {
    rule: "name-order",
    source,
    result: turn
      ? {
          surname: name.given,
          given: name.surname,
          patronymic: name.patronymic,
        }
      : name,
  };
}
