import { EmailIdentifierSchema } from "@ds/schemas";

import {
  parseBubbleDate,
  parseDirectualDate,
  type BubbleExport,
} from "./source-dates.js";

/**
 * #4604 ADR-0016 design §2.20 — the value level of the cleansing step. Every
 * rule is a pure, deterministic function of one value and returns its trace:
 * the source value, the rule id and the result (plus a reason where the value
 * became empty). Raw never changes; a transform keeps the trace it needs.
 *
 * Text cleansing (`cleanseText`) runs whitespace → quotes-dashes → look-alike
 * → service-junk; the comparison key (`comparisonKey`) adds case → yo on top.
 * E-mail, phone, full name and the source dates are rules of their own; the
 * people level (#4604 PR C) and the people import (#4490) call them.
 */
export type ValueRuleId =
  | "whitespace"
  | "quotes-dashes"
  | "look-alike"
  | "service-junk"
  | "case"
  | "yo"
  | "email"
  | "phone-e164"
  | "full-name"
  | "name-junk"
  | "name-order"
  | "payload-order"
  | "source-date";

export interface RuleTrace<T = string> {
  readonly rule: string;
  readonly source: string;
  readonly result: T;
  /** Why the result is empty / null; absent when the rule produced a value. */
  readonly reason?: string;
}

export interface Cleansed {
  readonly value: string;
  readonly traces: readonly RuleTrace[];
}

const trace = <T>(
  rule: string,
  source: string,
  result: T,
  reason?: string,
): RuleTrace<T> =>
  reason === undefined
    ? { rule, source, result }
    : { rule, source, result, reason };

// ── whitespace ────────────────────────────────────────────────────────────────

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff\u00ad]/g;

/** Zero-width characters dropped; every whitespace run (NBSP, tab, newline) → one space; trimmed. */
export function whitespace(value: string): RuleTrace {
  return trace(
    "whitespace",
    value,
    value.replace(ZERO_WIDTH, "").replace(/\s+/g, " ").trim(),
  );
}

// ── quotes and dashes ─────────────────────────────────────────────────────────

const DOUBLE_QUOTES = /[«»„“”‟″〝〞＂]/g;
const SINGLE_QUOTES = /[‘’‚‛′`´]/g;
const DASHES = /[‐‑‒–—―−﹘﹣－]/g;

/** Every double-quote kind → `"`, every single-quote kind → `'`, every dash kind → `-`. */
export function quotesDashes(value: string): RuleTrace {
  return trace(
    "quotes-dashes",
    value,
    value
      .replace(DOUBLE_QUOTES, '"')
      .replace(SINGLE_QUOTES, "'")
      .replace(DASHES, "-"),
  );
}

// ── Latin / Cyrillic look-alikes ──────────────────────────────────────────────

const LATIN_TO_CYRILLIC: Readonly<Record<string, string>> = {
  A: "А",
  B: "В",
  C: "С",
  E: "Е",
  H: "Н",
  K: "К",
  M: "М",
  O: "О",
  P: "Р",
  T: "Т",
  X: "Х",
  Y: "У",
  a: "а",
  c: "с",
  e: "е",
  o: "о",
  p: "р",
  x: "х",
  y: "у",
};
const CYRILLIC_TO_LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LATIN_TO_CYRILLIC).map(([lat, cyr]) => [cyr, lat]),
);

const isCyrillic = (c: string) => /[Ѐ-ӿ]/.test(c);
const isLatin = (c: string) => /[A-Za-z]/.test(c);

function fixWord(word: string): string {
  const chars = [...word];
  const cyr = chars.filter(isCyrillic);
  const lat = chars.filter(isLatin);
  if (cyr.length === 0 || lat.length === 0) return word;
  const latMappable = lat.every((c) => c in LATIN_TO_CYRILLIC);
  const cyrMappable = cyr.every((c) => c in CYRILLIC_TO_LATIN);
  let toCyrillic: boolean;
  if (latMappable && !cyrMappable) toCyrillic = true;
  else if (cyrMappable && !latMappable) toCyrillic = false;
  else if (latMappable && cyrMappable) toCyrillic = cyr.length >= lat.length;
  else return word;
  const map = toCyrillic ? LATIN_TO_CYRILLIC : CYRILLIC_TO_LATIN;
  return chars.map((c) => map[c] ?? c).join("");
}

/**
 * A word mixing the two scripts is written in one: Latin look-alikes in a
 * Cyrillic word become Cyrillic and vice versa. When both readings are
 * possible the majority script wins (Cyrillic on a tie); a word with no
 * look-alike reading stays as written.
 */
export function lookAlikes(value: string): RuleTrace {
  return trace("look-alike", value, value.replace(/\p{L}+/gu, fixWord));
}

// ── service junk ──────────────────────────────────────────────────────────────

/**
 * Values that mean «nothing was entered»; compared after trim, lower-case and
 * ё → е. A value with no letter or digit at all is junk as well.
 */
export const SERVICE_JUNK: readonly string[] = [
  "null",
  "undefined",
  "none",
  "nan",
  "n/a",
  "na",
  "-",
  "--",
  "—",
  "–",
  ".",
  "?",
  "0",
  "нет",
  "не указано",
  "не указан",
  "не указана",
  "отсутствует",
  "test",
  "тест",
];
const JUNK = new Set(SERVICE_JUNK);

const fold = (value: string) => value.trim().toLowerCase().replaceAll("ё", "е");

/** A service-junk value becomes empty with the reason `service-junk`. */
export function serviceJunk(value: string): RuleTrace {
  const junk = JUNK.has(fold(value)) || !/[\p{L}\p{N}]/u.test(value);
  return junk && value !== ""
    ? trace("service-junk", value, "", "service-junk")
    : trace("service-junk", value, value);
}

/** whitespace → quotes-dashes → look-alike → service-junk. */
export function cleanseText(value: string): Cleansed {
  return chain(value, [whitespace, quotesDashes, lookAlikes, serviceJunk]);
}

// ── comparison key: case and ё ────────────────────────────────────────────────

export function caseFold(value: string): RuleTrace {
  return trace("case", value, value.toLowerCase());
}

export function yoFold(value: string): RuleTrace {
  return trace("yo", value, value.replaceAll("ё", "е").replaceAll("Ё", "Е"));
}

/** The comparison form of an already cleansed value: lower-cased, ё → е. */
export function comparisonKey(value: string): Cleansed {
  return chain(value, [caseFold, yoFold]);
}

/** The words of a folded name: «№» and punctuation dropped, a hyphenated word whole. */
export function words(value: string): string[] {
  return value
    .replace(/№\s*/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w !== "" && w !== "-");
}

export function chain(
  value: string,
  rules: readonly ((v: string) => RuleTrace)[],
): Cleansed {
  const traces: RuleTrace[] = [];
  let current = value;
  for (const rule of rules) {
    const t = rule(current);
    traces.push(t);
    current = t.result;
  }
  return { value: current, traces };
}

// ── e-mail ────────────────────────────────────────────────────────────────────

/** The e-mail key: trimmed and lower-cased. */
export function emailKey(value: string): string {
  return value.trim().toLowerCase();
}

/** The e-mail key, empty with `empty` / `invalid` when it is no address. */
export function email(value: string): RuleTrace {
  const key = emailKey(value);
  if (key === "") return trace("email", value, "", "empty");
  if (!EmailIdentifierSchema.safeParse(key).success)
    return trace("email", value, "", "invalid");
  return trace("email", value, key);
}

// ── phone ─────────────────────────────────────────────────────────────────────

/**
 * A `+` typed before a Russian number with no country code, told only where no
 * country can have the number: the trunk 8 and ten digits, where the code it
 * would open with is unassigned (83x, 884, 885, 887, 89x; not 84 Vietnam, 86
 * China, 880, 881 …), or the ten digits themselves, where a full subscriber
 * number of the code is longer (90–94, 98, 99x; not 95, 96x, 97x).
 */
const TRUNK_BEHIND_PLUS = /^8(?:[39]|8[457])/;
const NATIONAL_BEHIND_PLUS = /^9[0-489]/;
/** Twelve digits that are a whole number of BY, UA, RS, GE, KG or UZ without its `+`. */
const NEIGHBOUR_WITHOUT_PLUS = /^(?:375|380|381|995|996|998)\d{9}$/;

/**
 * A phone in E.164. Default country RU: a national 10-digit number (first
 * digit 3, 4, 8 or 9) and an 11-digit one starting with 8 or 7 become
 * `+7…`, and so does a Russian number behind a mistaken `+`
 * (`TRUNK_BEHIND_PLUS`, `NATIONAL_BEHIND_PLUS`); any other explicit `+` or
 * `00` keeps its country (8–15 digits, no leading 0; `+7` needs 11), and
 * twelve digits of a neighbouring country get the `+` they lack
 * (`NEIGHBOUR_WITHOUT_PLUS`). Anything else is empty with the reason
 * `unparseable`.
 * A placeholder number (`isPlaceholderPhone`) keeps its value: it may be one
 * person's real number, so only the people matcher leaves it out of its keys.
 */
export function phone(value: string): RuleTrace {
  const s = value.trim();
  if (s === "") return trace("phone-e164", value, "", "empty");
  const bad = trace("phone-e164", value, "", "unparseable");
  if (!/^[+\d\s().-]+$/.test(s) || s.lastIndexOf("+") > 0) return bad;
  let digits = s.replace(/\D/g, "");
  let international = s.startsWith("+");
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  let e164: string;
  if (international) {
    if (digits.length < 8 || digits.length > 15 || digits.startsWith("0"))
      return bad;
    if (digits.startsWith("7") && digits.length !== 11) return bad;
    if (digits.length === 11 && TRUNK_BEHIND_PLUS.test(digits))
      e164 = `7${digits.slice(1)}`;
    else if (digits.length === 10 && NATIONAL_BEHIND_PLUS.test(digits))
      e164 = `7${digits}`;
    else e164 = digits;
  } else if (NEIGHBOUR_WITHOUT_PLUS.test(digits)) e164 = digits;
  else if (digits.length === 11 && (digits[0] === "8" || digits[0] === "7"))
    e164 = `7${digits.slice(1)}`;
  else if (digits.length === 10 && "3489".includes(digits[0]!))
    e164 = `7${digits}`;
  else return bad;
  return trace("phone-e164", value, `+${e164}`);
}

/**
 * A placeholder phone — «nothing real was entered», or a «beautiful» number
 * many people typed — is no matching key: the people matcher neither pairs
 * nor blocks on it and it never makes a phone shared, while the stored value
 * stays (a real «beautiful» number of one person is still their contact).
 * Takes the E.164 digits without the `+`. The significant
 * digits are the last ten of the E.164 number (the RU national number; all
 * of them when there are fewer), and they are a placeholder when they:
 *
 * - use at most two distinct digits (`+7 999 999-99-99`, `8 900 900-90-09`);
 * - repeat one block of at most three digits (`+7 912 912-91-29`);
 * - run consecutively up or down, wrapping 9 → 0 (`+7 901 234-56-78`,
 *   `+7 987 654-32-10`).
 */
export function isPlaceholderPhone(e164Digits: string): boolean {
  const d = e164Digits.slice(-10);
  if (new Set(d).size <= 2) return true;
  for (let period = 1; period <= 3; period++)
    if ([...d].every((c, i) => i < period || c === d[i - period])) return true;
  const step = (i: number) => (Number(d[i]) - Number(d[i - 1]) + 10) % 10;
  for (const dir of [1, 9])
    if ([...d].every((_, i) => i === 0 || step(i) === dir)) return true;
  return false;
}

// ── full name ─────────────────────────────────────────────────────────────────

export interface FullName {
  readonly surname: string;
  readonly given: string;
  readonly patronymic: string;
}

const PATRONYMIC_SUFFIX = /(ович|евич|ьич|овна|евна|ична)$/i;
const PATRONYMIC_PARTICLE = /^(оглы|кызы|улы|уулу)$/i;

interface NameToken {
  readonly text: string;
  readonly patronymic: boolean;
}

function properCase(word: string): string {
  if (PATRONYMIC_PARTICLE.test(word)) return word.toLowerCase();
  return word
    .split("-")
    .map((part) =>
      part === part.toLowerCase() || part === part.toUpperCase()
        ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
        : part,
    )
    .join("-");
}

function nameTokens(cleansed: string): NameToken[] {
  const tokens: NameToken[] = [];
  for (const word of cleansed.split(" ").filter((w) => w !== "")) {
    const prev = tokens.at(-1);
    if (PATRONYMIC_PARTICLE.test(word) && prev !== undefined)
      tokens[tokens.length - 1] = {
        text: `${prev.text} ${properCase(word)}`,
        patronymic: true,
      };
    else
      tokens.push({
        text: properCase(word),
        patronymic: PATRONYMIC_SUFFIX.test(word),
      });
  }
  return tokens;
}

/**
 * Words that stand in a name cell and are no name: the old platform's own
 * placeholder and the labels of the form; compared after trim and lower-case.
 */
export const NAME_JUNK: readonly string[] = [
  "no_name",
  "no_lastname",
  "name",
  "surname",
  "user",
  "имя",
  "фамилия",
  "отчество",
  "пользователь",
];
/** No given name either; as a surname both exist. */
export const GIVEN_NAME_JUNK: readonly string[] = ["врач", "доктор", "doctor"];

/** An e-mail address or a URL anywhere in the value; a bare domain by its common zones. */
const ADDRESS =
  /\S@\S|:\/\/|(^|\s)www\.|[a-z0-9-]\.(ru|su|com|net|org|info)(\/|\s|$)/i;

/**
 * A name part that is no name becomes empty: the whole value is a word of the
 * lists above, it holds an e-mail address or a URL, or it holds no letter. The
 * address is not kept as a contact. An initial is a name part.
 */
export function nameJunk(value: string, part: keyof FullName): RuleTrace {
  const word = fold(value);
  const junk =
    NAME_JUNK.includes(word) ||
    (part === "given" && GIVEN_NAME_JUNK.includes(word)) ||
    ADDRESS.test(value) ||
    !/\p{L}/u.test(value);
  return junk && value !== ""
    ? trace("name-junk", value, "", "name-junk")
    : trace("name-junk", value, value);
}

/** Whose patronymic the ending of a word is. */
export const patronymicGender = (value: string): "male" | "female" | null =>
  /(ович|евич|ьич)$/i.test(value)
    ? "male"
    : /(овна|евна|ична)$/i.test(value)
      ? "female"
      : null;

/** The first word of a name text that reads as a patronymic, its particle included; "" — none. */
export const patronymicIn = (value: string): string =>
  nameTokens(cleanseText(value).value).find((t) => t.patronymic)?.text ?? "";

/**
 * One full-name string → surname / given / patronymic: «Surname Given
 * Patronymic», «Given Patronymic Surname», «Surname Given», «Given
 * Patronymic». A patronymic is told by its suffix or a Turkic particle
 * («оглы», «кызы»). Each word gets its case restored (a mixed-case word such
 * as «МакДональд» stays). An empty or junk value → `empty`; one word, more
 * than three, or three with no patronymic → `unparsed`.
 */
export function fullName(value: string): RuleTrace<FullName | null> {
  const cleansed = cleanseText(value).value;
  if (cleansed === "") return trace("full-name", value, null, "empty");
  const t = nameTokens(cleansed);
  const name = (surname: string, given: string, patronymic: string) =>
    trace<FullName | null>("full-name", value, { surname, given, patronymic });
  if (t.length === 3 && t[2]!.patronymic)
    return name(t[0]!.text, t[1]!.text, t[2]!.text);
  if (t.length === 3 && t[1]!.patronymic)
    return name(t[2]!.text, t[0]!.text, t[1]!.text);
  if (t.length === 2)
    return t[1]!.patronymic
      ? name("", t[0]!.text, t[1]!.text)
      : name(t[0]!.text, t[1]!.text, "");
  return trace("full-name", value, null, "unparsed");
}

/**
 * Split name fields, each cleansed and case-restored; a given-name field that
 * carries the patronymic too («Пётр Ильич») is split when the patronymic field
 * is empty.
 */
export function fullNameFields(fields: FullName): RuleTrace<FullName> {
  const clean = (v: string) =>
    cleanseText(v)
      .value.split(" ")
      .filter((w) => w !== "")
      .map(properCase)
      .join(" ");
  const surname = clean(fields.surname);
  let given = clean(fields.given);
  let patronymic = clean(fields.patronymic);
  if (patronymic === "") {
    const t = nameTokens(given);
    if (t.length === 2 && t[1]!.patronymic) {
      given = t[0]!.text;
      patronymic = t[1]!.text;
    }
  }
  return trace(
    "full-name",
    [fields.surname, fields.given, fields.patronymic].join(" | "),
    { surname, given, patronymic },
  );
}

// ── source dates ──────────────────────────────────────────────────────────────

/** What a date cell comes from: Directual, or a Bubble export of a known zone. */
export type DateSource = "directual" | BubbleExport;

/** A date in its source's own format (`./source-dates.ts`); else `null` with `unparseable`. */
export function sourceDate(
  source: DateSource,
  value: string,
): RuleTrace<Date | null> {
  const d =
    source === "directual"
      ? parseDirectualDate(value)
      : parseBubbleDate(value, source);
  return d === null
    ? trace<Date | null>("source-date", value, null, "unparseable")
    : trace<Date | null>("source-date", value, d);
}
