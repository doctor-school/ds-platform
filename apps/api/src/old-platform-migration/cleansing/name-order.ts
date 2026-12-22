import {
  cleanseText,
  comparisonKey,
  patronymicGender,
  patronymicIn,
  type FullName,
  type RuleTrace,
} from "./value-rules.js";

/**
 * #4490, #4858, #4895 — the rules that put name parts into the right fields.
 *
 * `name-order`: a record whose surname and given name were typed into each
 * other's field is turned round. The evidence is the input itself — how often
 * each name token stands as a given name and as a surname, in people and not in
 * records: a person copied into several bases is one — so there is no name list
 * in the code and the result is a function of the input. Weak or contrary
 * evidence leaves the record as written. A word with a patronymic's ending is a
 * surname where the same input says so (`isSurname`).
 *
 * `name-shift`: given name and patronymic typed one field too early.
 *
 * `payload-order`: surname and patronymic exchanged by a load, by what the
 * person sent.
 */

/** A token is a common given name when at least this many people carry it as the given name … */
export const COMMON_GIVEN_MIN_PEOPLE = 20;
/** … and it is a given name at least this many times more often than a surname. */
export const COMMON_GIVEN_MIN_RATIO = 5;
/** The other token is no given name when at most this many people carry it as one. */
export const RARE_GIVEN_MAX_PEOPLE = 2;
/** … or when it stands as a surname at least this many times more often than as a given name. */
export const SURNAME_MIN_RATIO = 5;
/** A word with a man's patronymic ending is a surname only when at least this many people carry it as one. */
export const PATRONYMIC_SURNAME_MIN_PEOPLE = 3;

/** A given name is a woman's when at least this many people carry it with a woman's patronymic, and this many times more than with a man's. */
export const WOMAN_GIVEN_MIN = 5;

interface TokenCount {
  given: number;
  surname: number;
  patronymic: number;
  /** As the given name beside a man's / a woman's patronymic. */
  male: number;
  female: number;
}

const NONE: Readonly<TokenCount> = {
  given: 0,
  surname: 0,
  patronymic: 0,
  male: 0,
  female: 0,
};

export type NameEvidence = ReadonlyMap<string, Readonly<TokenCount>>;

const key = (token: string) => comparisonKey(token).value;
const isPatronymic = (token: string) =>
  token !== "" && key(patronymicIn(token)) === key(token);

interface NamedPerson {
  readonly person: string;
  readonly name: FullName | null;
}

function countTokens(names: readonly NamedPerson[]): Map<string, TokenCount> {
  const counts = new Map<string, TokenCount>();
  const seen = new Set<string>();
  const add = (person: string, token: string, as: keyof TokenCount) => {
    const k = key(token);
    if (k === "") return;
    const once = JSON.stringify([person, as, k]);
    if (seen.has(once)) return;
    seen.add(once);
    const c = counts.get(k) ?? { ...NONE };
    counts.set(k, c);
    c[as]++;
  };
  for (const { person, name } of names) {
    if (name === null) continue;
    add(person, name.surname, "surname");
    add(person, name.given, "given");
    if (isPatronymic(name.patronymic)) {
      add(person, name.patronymic, "patronymic");
      const gender = patronymicGender(name.patronymic);
      if (gender !== null) add(person, name.given, gender);
    } else if (name.patronymic !== "" && isPatronymic(name.surname))
      // Exchanged with the surname: the word is no surname there.
      add(person, name.surname, "patronymic");
  }
  return counts;
}

/**
 * Every name of the input with the person it belongs to → the token counts. One
 * person counts once for a token in a position, however many records say it.
 *
 * A record that looks exchanged by the plain majority — its surname is mostly a
 * given name, its given name mostly a surname or rare — is what the rule has to
 * judge, so it is no evidence: thousands of exchanged records would otherwise
 * make «Алексей» a possible surname and «Иванов» a possible given name.
 */
export function nameEvidence(names: Iterable<NamedPerson>): NameEvidence {
  const all = [...names];
  const counts = countTokens(all);
  const of = (token: string) => counts.get(key(token)) ?? NONE;
  return countTokens(
    all.filter(({ name }) => {
      if (name === null || name.surname === "" || name.given === "")
        return true;
      const s = of(name.surname);
      const g = of(name.given);
      return !(
        s.given >= COMMON_GIVEN_MIN_PEOPLE &&
        s.given > s.surname &&
        (g.given <= RARE_GIVEN_MAX_PEOPLE || g.surname >= g.given)
      );
    }),
  );
}

function isCommonGiven(evidence: NameEvidence, token: string): boolean {
  const c = evidence.get(key(token));
  return (
    c !== undefined &&
    c.given >= COMMON_GIVEN_MIN_PEOPLE &&
    c.given >= COMMON_GIVEN_MIN_RATIO * c.surname
  );
}

/** A token that can be a surname and is no given name: hardly anybody carries it as one, or it stands as a surname far more often. */
function isNoGiven(evidence: NameEvidence, token: string): boolean {
  if (patronymicIn(token) !== "") return false;
  const c = evidence.get(key(token)) ?? NONE;
  return (
    c.given <= RARE_GIVEN_MAX_PEOPLE || c.surname >= SURNAME_MIN_RATIO * c.given
  );
}

/** A man's patronymic beside a woman's given name: it cannot be hers. */
function isNotHers(
  evidence: NameEvidence,
  given: string,
  patronymic: string,
): boolean {
  const c = evidence.get(key(given)) ?? NONE;
  return (
    patronymicGender(patronymic) === "male" &&
    c.female >= WOMAN_GIVEN_MIN * Math.max(c.male, 1)
  );
}

/**
 * A word with a man's patronymic ending beside a given name is a surname when
 * it cannot be the patronymic, or when enough people carry it as a surname and
 * hardly anybody as a patronymic. A woman's ending is no surname.
 */
function isSurname(
  evidence: NameEvidence,
  given: string,
  word: string,
): boolean {
  if (!isPatronymic(word) || patronymicGender(word) !== "male") return false;
  const c = evidence.get(key(word)) ?? NONE;
  return (
    isNotHers(evidence, given, word) ||
    (c.surname >= PATRONYMIC_SURNAME_MIN_PEOPLE &&
      c.surname >= SURNAME_MIN_RATIO * c.patronymic)
  );
}

/**
 * Surname ↔ given name when the surname field holds a common given name and the
 * given-name field a token that is none: with a patronymic's ending only where
 * the word is a surname and no third part is there.
 */
export function nameOrder(
  name: FullName,
  evidence: NameEvidence,
): RuleTrace<FullName> {
  const source = [name.surname, name.given, name.patronymic].join(" | ");
  const turn =
    name.surname !== "" &&
    name.given !== "" &&
    isCommonGiven(evidence, name.surname) &&
    (isNoGiven(evidence, name.given) ||
      (name.patronymic === "" &&
        isSurname(evidence, name.surname, name.given)));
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

/**
 * A common given name in the surname field and a patronymic in the given-name
 * field stand one field too early: both go back, and what the patronymic field
 * holds is the surname. With a patronymic there too, which of the two is the
 * surname is not known: the name stays as written, as it does with a
 * patronymic that cannot be hers. Runs after `nameOrder`.
 */
export function nameShift(
  name: FullName,
  evidence: NameEvidence,
): RuleTrace<FullName> {
  const shifted =
    isPatronymic(name.given) &&
    patronymicIn(name.patronymic) === "" &&
    isCommonGiven(evidence, name.surname) &&
    !isNotHers(evidence, name.surname, name.given);
  return {
    rule: "name-shift",
    source: [name.surname, name.given, name.patronymic].join(" | "),
    result: shifted
      ? {
          surname: name.patronymic,
          given: name.surname,
          patronymic: name.given,
        }
      : name,
  };
}

/**
 * One load of `all_users` (25–26 January 2024, the rows with no Bubble id) holds
 * surname and patronymic in each other's column; a few other rows do too. The
 * rows were made from the intake payloads, so the payload of the row says which
 * is which: where it states the same three parts with the two exchanged, its
 * order is taken. `taken: false` — the payload names another surname or
 * patronymic than the result: it is another name, or its surname has the form
 * of a patronymic with no patronymic beside it, so it proves no order. The fields come and go as written.
 */
export function payloadOrder(
  row: FullName,
  stated: readonly FullName[],
): { readonly name: FullName; readonly taken: boolean } {
  const k = (v: string) => key(cleanseText(v).value);
  const states = (n: FullName) =>
    stated.some(
      (p) =>
        k(p.surname) === k(n.surname) &&
        k(p.given) === k(n.given) &&
        k(p.patronymic) === k(n.patronymic),
    );
  if (stated.length === 0 || states(row)) return { name: row, taken: true };
  const turned: FullName = {
    surname: row.patronymic,
    given: row.given,
    patronymic: row.surname,
  };
  const unproved =
    patronymicIn(turned.surname) !== "" &&
    patronymicIn(turned.patronymic) === "";
  return states(turned) && !unproved
    ? { name: turned, taken: true }
    : { name: row, taken: false };
}
