import { normalizeSettlementQuery } from "@ds/schemas";

import { associationForms, associationJunk } from "./association-key.js";
import {
  isGeneralName,
  isStateInstitution,
  isTooGeneric,
  medOrganisationForms,
  medOrganisationJunk,
} from "./med-organisation-key.js";
import {
  cleanseText,
  comparisonKey,
  words,
  type RuleTrace,
} from "./value-rules.js";

/**
 * #4604 ADR-0016 design §2.20 — the reference level of the cleansing step:
 * a source string → value rules → the domain's normalised key (typical forms
 * removed) → grouping by key → a match decision against the domain's
 * reference book → the `value_crosswalk` row. Pure: the runner
 * (`cleansing.service.ts`) reads raw and the books and writes the rows.
 */
export type CrosswalkDomain =
  "settlement" | "med-organisation" | "specialty" | "position" | "association";

export const CROSSWALK_DOMAINS: readonly CrosswalkDomain[] = [
  "settlement",
  "med-organisation",
  "specialty",
  "position",
  "association",
];

export type CrosswalkMethod =
  "exact" | "normalised-key" | "similarity" | "reference-lookup" | "manual";

export type ReviewStatus = "auto-applied" | "queued" | "confirmed" | "rejected";

// ── thresholds ────────────────────────────────────────────────────────────────

/** The source string equals the reference row's title verbatim. */
export const EXACT_CONFIDENCE = 1;
/** The normalised keys are equal (and, for a book, one row holds the key). */
export const NORMALISED_KEY_CONFIDENCE = 0.95;
/** Settlement only: several rows hold the key and exactly one of them is a city. */
export const ONLY_CITY_CONFIDENCE = 0.9;
/**
 * pg_trgm `similarity` floor of a similarity candidate, per domain with a
 * book. A candidate at or above it is queued WITH its target for the
 * reviewer; below it the value is queued with no target. A similarity match
 * is never auto-applied. Settlements: ~150k GAR names, so a high floor keeps
 * random namesakes out; specialties: ~100 nomenclature names whose old titles
 * are the doctor's form («кардиолог» ↔ «кардиология» ≈ 0.69, «хирург» ↔
 * «хирургия» ≈ 0.45), so a low one.
 */
export const SIMILARITY_THRESHOLD = {
  settlement: 0.6,
  specialty: 0.4,
} as const satisfies Partial<Record<CrosswalkDomain, number>>;

// ── list cells ────────────────────────────────────────────────────────────────

const OPEN_QUOTE: Readonly<Record<string, string>> = {
  '"': '"',
  "«": "»",
  "„": "“",
};

/** A cell's raw segments between commas outside quotes, untrimmed, empties kept. */
function segments(cell: string): string[] {
  const parts: string[] = [];
  let current = "";
  let close: string | null = null;
  for (const c of cell) {
    if (close !== null) {
      if (c === close) close = null;
    } else if (c in OPEN_QUOTE) close = OPEN_QUOTE[c]!;
    else if (c === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  parts.push(current);
  return parts;
}

/** A segment's value-rule form: `cleanseText` then the comparison fold. */
const segmentForm = (segment: string) =>
  comparisonKey(cleanseText(segment).value).value;

/**
 * The domain's known titles that a comma split would cut: each title's
 * segments in their value-rule form, joined by «,», grouped by segment count.
 * `sizes` is the segment counts, largest first.
 */
export interface ListDictionary {
  readonly byParts: ReadonlyMap<number, ReadonlySet<string>>;
  readonly sizes: readonly number[];
}

/** Known titles → the dictionary `splitList` matches; titles with no comma outside quotes are left out. */
export function listDictionary(titles: Iterable<string>): ListDictionary {
  const byParts = new Map<number, Set<string>>();
  for (const title of titles) {
    const forms = segments(title).map(segmentForm);
    if (forms.length < 2 || forms.some((f) => f === "")) continue;
    const set = byParts.get(forms.length) ?? new Set<string>();
    byParts.set(forms.length, set);
    set.add(forms.join(","));
  }
  return { byParts, sizes: [...byParts.keys()].sort((a, b) => b - a) };
}

const NO_DICTIONARY = listDictionary([]);

export interface ListItems {
  /** The cell's items in cell order, trimmed; `splitList` drops the empty ones. */
  readonly items: string[];
  /** Items a known comma-bearing title kept whole. */
  readonly dictionaryItems: number;
}

/** Is the text a title of the domain's reference book? */
export type InBook = (text: string) => boolean;

/**
 * A list cell → its items. The domain's known comma-bearing titles are taken
 * first — on the value-rule form, the title with the most segments first,
 * then left to right, and only as whole items (bounded by the cell's start /
 * end or a comma outside quotes); what is left is split on commas outside
 * quotes, and with `inBook` only where {@link keepTitles} lets it.
 */
export function splitList(
  cell: string,
  dictionary: ListDictionary = NO_DICTIONARY,
  inBook?: InBook,
): ListItems {
  const { items, dictionaryItems } = splitListPlaces(cell, dictionary, inBook);
  return { items: items.filter((item) => item !== ""), dictionaryItems };
}

/** {@link splitList} with every empty item kept as '', for a list whose places matter. */
export function splitListPlaces(
  cell: string,
  dictionary: ListDictionary = NO_DICTIONARY,
  inBook?: InBook,
): ListItems {
  const parts = segments(cell);
  /** Start segment → end segment (exclusive) of a run a known title claimed. */
  const claimed = new Map<number, number>();
  if (dictionary.sizes.length > 0) {
    const forms = parts.map(segmentForm);
    const free = forms.map(() => true);
    for (const size of dictionary.sizes) {
      const titles = dictionary.byParts.get(size)!;
      for (let i = 0; i + size <= parts.length; i++) {
        if (!free.slice(i, i + size).every(Boolean)) continue;
        if (!titles.has(forms.slice(i, i + size).join(","))) continue;
        claimed.set(i, i + size);
        free.fill(false, i, i + size);
      }
    }
  }
  const dictionaryItems = claimed.size;
  if (inBook !== undefined) keepTitles(parts, claimed, inBook);
  const items: string[] = [];
  for (let i = 0; i < parts.length;) {
    const end = claimed.get(i) ?? i + 1;
    items.push(parts.slice(i, end).join(",").trim());
    i = end;
  }
  return { items, dictionaryItems };
}

/**
 * #4860: a title of the domain may hold commas itself, so a comma separates two
 * items only where there is a proof. Bubble joins its lists with « , », a space
 * on both sides: that comma always separates. Between two such commas, or a
 * known title, the rest is one group: the longest runs that are a title of the
 * book are items, and if there is one, even of a single segment, the others are
 * items too; with none the whole group is one title.
 */
function keepTitles(
  parts: readonly string[],
  claimed: Map<number, number>,
  inBook: InBook,
): void {
  const separates = (at: number) =>
    /\s$/u.test(parts[at - 1]!) && /^\s/u.test(parts[at]!);
  const filled = (at: number) => parts[at]!.trim() !== "";
  for (let start = 0; start < parts.length;) {
    let end = claimed.get(start);
    if (end !== undefined) {
      start = end;
      continue;
    }
    end = start + 1;
    while (end < parts.length && !claimed.has(end) && !separates(end)) end++;
    if (parts.slice(start, end).filter((p) => p.trim() !== "").length > 1) {
      const free = parts.map((_, at) => at >= start && at < end!);
      let found = false;
      for (let size = end - start; size > 0; size--)
        for (let i = start; i + size <= end; i++) {
          if (!filled(i) || !filled(i + size - 1)) continue;
          if (!free.slice(i, i + size).every(Boolean)) continue;
          if (!inBook(parts.slice(i, i + size).join(","))) continue;
          found = true;
          free.fill(false, i, i + size);
          claimed.set(i, i + size);
        }
      if (!found) claimed.set(start, end);
    }
    start = end;
  }
}

// ── normalised keys ───────────────────────────────────────────────────────────

export interface DomainKey {
  /** The `normalised_key`; empty when the value is service junk. */
  readonly key: string;
  /** Settlement only: what the folded text after the first comma and in a trailing parenthesis says of the region, else empty. */
  readonly regionHint: string;
  /** Settlement only: the source spells a type that is not a city («с.», «пгт», …). */
  readonly notCity: boolean;
  /** Settlement only: the source spells a city («г.», «город»). */
  readonly city: boolean;
  /** Settlement only: the source names a district; the book holds none. */
  readonly district: boolean;
  /** The cleansed display value (value rules, no folding). */
  readonly display: string;
  readonly traces: readonly RuleTrace[];
}

const SETTLEMENT_TYPE =
  /^(?:(?:город|гор|пгт|пос|поселок|рп|р\.п|село|деревня|дер|станица|ст-ца|хутор|аул)(?:\.\s*|\s+)|(?:г|п|с|д|х)(?:\.\s*|\s+))/;
const SETTLEMENT_TYPE_TRAILING = /\s+(?:г|город)\.?$/;
const CITY_TYPE_ALONE = /^(?:г|гор|город)\.?$/;
const CITY_TYPE = /^(?:г|гор|город)[.\s]/;
/** A settlement type other than a city, as a word of the region hint. */
const NOT_CITY_WORDS = new Set([
  ...["пгт", "пос", "поселок", "рп", "село", "деревня", "дер"],
  ...["станица", "ст-ца", "хутор", "аул", "п", "с", "д", "х"],
]);

/** The words of a folded text; a hyphenated word is one. */
const hyphenWords = (text: string) => text.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [];

const SETTLEMENT_ABBREVIATIONS: Readonly<Record<string, string>> = {
  спб: "санкт-петербург",
  "с-пб": "санкт-петербург",
  "с.-петербург": "санкт-петербург",
  "с-петербург": "санкт-петербург",
  "с.петербург": "санкт-петербург",
  "санкт петербург": "санкт-петербург",
  петербург: "санкт-петербург",
  питер: "санкт-петербург",
  мск: "москва",
  "н.новгород": "нижний новгород",
  "н. новгород": "нижний новгород",
  "н новгород": "нижний новгород",
  "в.новгород": "великий новгород",
  "в. новгород": "великий новгород",
  "в новгород": "великий новгород",
  екб: "екатеринбург",
};

/**
 * A settlement title → its name without the type word, and whether that type is
 * a city or not one. Spaces around a hyphen go first. An abbreviation is read before
 * the type word is stripped («с.-петербург» starts with no «село») and after it
 * («г. спб»), but not behind a type that is not a city.
 */
function settlementForms(value: string): {
  readonly trace: RuleTrace;
  readonly notCity: boolean;
  readonly city: boolean;
} {
  const title = value.replace(/(?<=\S)\s*-\s*(?=\S)/g, "-");
  let result = SETTLEMENT_ABBREVIATIONS[title];
  let notCity = false;
  if (result === undefined) {
    notCity = SETTLEMENT_TYPE.test(title) && !CITY_TYPE.test(title);
    const name = title
      .replace(SETTLEMENT_TYPE, "")
      .replace(SETTLEMENT_TYPE_TRAILING, "");
    result = notCity ? name : (SETTLEMENT_ABBREVIATIONS[name] ?? name);
  }
  return {
    trace: { rule: "settlement-forms", source: value, result },
    notCity,
    city:
      !notCity &&
      (CITY_TYPE.test(title) || SETTLEMENT_TYPE_TRAILING.test(title)),
  };
}

/** A trailing parenthesis of a text: what stands before it, and its content. */
function trailingParenthesis(text: string): [before: string, inside: string] {
  const m = /^([^(]*[^(\s])\s*\(([^()]*)\)$/.exec(text.trim());
  return m === null ? [text.trim(), ""] : [m[1]!, m[2]!.trim()];
}

/** A settlement source → its title and the parts of its hint: the text after the first comma and a trailing parenthesis. */
function splitRegionHint(display: string): { title: string; hint: string[] } {
  const [text, last] = trailingParenthesis(display);
  const comma = text.indexOf(",");
  const [title, inner] = trailingParenthesis(
    comma < 0 ? text : text.slice(0, comma),
  );
  const rest = comma < 0 ? "" : text.slice(comma + 1);
  return { title, hint: [inner, ...rest.split(","), ...last.split(",")] };
}

/** What an address says below the region: a street with all after it, a house, a number. */
const ADDRESS_PARTS = [
  /(?<![\p{L}-])(?:ул|улица|пр|пр-т|пр-кт|проспект|пер|переулок|пл|площадь|наб|набережная|шоссе|б-р|бульвар|мкр|микрорайон)(?![\p{L}-])\.?\s*\p{L}.*$/u,
  /(?<![\p{L}-])(?:д|дом|к|корп|корпус|стр|строение|кв|квартира|оф|офис)\.?\s*\d[\p{L}\d/-]*/gu,
  /\d[\p{L}\d/-]*/gu,
  /[\p{L}-]+\s+федеральный\s+округ(?!\p{L})/gu,
];
const DISTRICTS = [
  /[\p{L}-]+\s+(?:район|р-н)(?![\p{L}-])/gu,
  /(?<![\p{L}-])(?:район|р-н)\.?\s+[\p{L}-]+/gu,
];

/**
 * The parts of a hint → what they say of the region and of the settlement's
 * type, and whether they name a district. An address below the region and the
 * settlement's own name, repeated, say nothing of the region.
 */
function readHint(
  parts: readonly string[],
  key: string,
): Pick<DomainKey, "regionHint" | "notCity" | "city" | "district"> {
  const without = (text: string, what: readonly RegExp[]) =>
    what.reduce((t, w) => t.replace(w, " "), text).trim();
  const region: string[] = [];
  let notCity = false;
  let city = false;
  let district = false;
  for (const part of parts) {
    const place = without(comparisonKey(part).value, ADDRESS_PARTS);
    const text = without(place, DISTRICTS);
    district ||= text !== place;
    if (CITY_TYPE_ALONE.test(text)) {
      city = true;
      continue;
    }
    if (hyphenWords(text).length === 0) continue;
    const forms = settlementForms(text);
    const name = forms.trace.result;
    notCity ||=
      forms.notCity || hyphenWords(name).some((w) => NOT_CITY_WORDS.has(w));
    if (normalizeSettlementQuery(name) !== key) region.push(name);
    else city ||= forms.city;
  }
  return { regionHint: region.join(", "), notCity, city, district };
}

/** The shipped settlement-search fold (`@ds/schemas`), the one `settlements.search_title` is built with. */
function settlementSearchFold(value: string): RuleTrace {
  return {
    rule: "settlement-search-fold",
    source: value,
    result: normalizeSettlementQuery(value),
  };
}

function specialtyForms(value: string): RuleTrace {
  return {
    rule: "specialty-forms",
    source: value,
    result: value.replace(/^врач(?:\s*-\s*|\s+)/, "").trim(),
  };
}

function positionForms(value: string): RuleTrace {
  return {
    rule: "position-forms",
    source: value,
    result: words(value).join(" "),
  };
}

const DOMAIN_FORMS: Readonly<
  Record<Exclude<CrosswalkDomain, "settlement">, (v: string) => RuleTrace>
> = {
  specialty: specialtyForms,
  "med-organisation": medOrganisationForms,
  association: associationForms,
  position: positionForms,
};

const NO_HINT = {
  regionHint: "",
  notCity: false,
  city: false,
  district: false,
} as const;

/**
 * The `normalised_key` of a source string in a domain: the value rules
 * (`cleanseText`), the comparison fold (case, ё), then the domain's typical
 * forms — settlement types, «г.», abbreviations, spaces around a hyphen
 * (settlement); the «врач» prefix (specialty); quotes, «№», punctuation, the
 * legal form kept (medical organisation, whose placeholders are then service
 * junk); legal-form words, punctuation (association, whose strings that name
 * none are then service junk); punctuation (position). A
 * settlement key is finally folded by the settlement-search normalisation, so
 * it compares equal to `settlements.search_title`.
 */
export function domainKey(domain: CrosswalkDomain, source: string): DomainKey {
  const cleansed = cleanseText(source);
  const traces: RuleTrace[] = [...cleansed.traces];
  const display = cleansed.value;
  if (display === "") return { key: "", ...NO_HINT, display, traces };

  if (domain === "settlement") {
    const { title, hint } = splitRegionHint(display);
    const folded = comparisonKey(title);
    traces.push(...folded.traces);
    const forms = settlementForms(folded.value);
    const fold = settlementSearchFold(forms.trace.result);
    traces.push(forms.trace, fold);
    const read = readHint(hint, fold.result);
    return {
      key: fold.result,
      ...read,
      notCity: forms.notCity || read.notCity,
      city: forms.city || read.city,
      display,
      traces,
    };
  }

  const folded = comparisonKey(display);
  traces.push(...folded.traces);
  let forms = DOMAIN_FORMS[domain](folded.value);
  traces.push(forms);
  if (domain === "med-organisation") {
    forms = medOrganisationJunk(forms.result);
    traces.push(forms);
  }
  if (domain === "association") {
    forms = associationJunk(forms.result);
    traces.push(forms);
  }
  return {
    key: forms.result.replace(/\s+/g, " ").trim(),
    ...NO_HINT,
    display,
    traces,
  };
}

// ── match decisions ───────────────────────────────────────────────────────────

export interface ReferenceCandidate {
  readonly id: string;
  /** The reference row's title, verbatim. */
  readonly title: string;
  /** Settlement only: its region's title. */
  readonly regionTitle?: string;
  /** Settlement only: GAR's short type, `г` for a city. */
  readonly kind?: string;
}

export interface SimilarCandidate {
  readonly candidate: ReferenceCandidate;
  /** pg_trgm `similarity` of the key and the candidate's key, 0..1. */
  readonly score: number;
}

export type MatchOutcome =
  | "exact"
  | "normalised-key"
  | "only-city"
  | "similarity"
  | "ambiguous"
  | "contradicted"
  | "too-generic"
  | "unmatched"
  | "normalised-value"
  | "no-reference-book";

export interface CrosswalkFields {
  readonly normalisedKey: string;
  readonly targetId: string | null;
  readonly targetValue: string | null;
  readonly method: CrosswalkMethod | null;
  readonly confidence: number | null;
  readonly reviewStatus: ReviewStatus;
}

export type Decision = Omit<CrosswalkFields, "normalisedKey"> & {
  readonly outcome: MatchOutcome;
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;

const queued = (outcome: MatchOutcome): Decision => ({
  targetId: null,
  targetValue: null,
  method: null,
  confidence: null,
  reviewStatus: "queued",
  outcome,
});

/**
 * A domain with a reference book: one row holding the key → auto-applied
 * (`exact` when the source equals its title, else `normalised-key`); several
 * rows → `ambiguous`, queued with no target (never auto-applied); none → the
 * best similarity candidate at or above `threshold` is queued as the target
 * (`similarity`), else queued with no target (`unmatched`).
 */
export function decideReference(
  sourceValue: string,
  keyMatches: readonly ReferenceCandidate[],
  similar: SimilarCandidate | null,
  threshold: number,
): Decision {
  if (keyMatches.length > 1) return queued("ambiguous");
  const only = keyMatches[0];
  if (only !== undefined) {
    const exact = only.title === sourceValue;
    return {
      targetId: only.id,
      targetValue: null,
      method: exact ? "exact" : "normalised-key",
      confidence: exact ? EXACT_CONFIDENCE : NORMALISED_KEY_CONFIDENCE,
      reviewStatus: "auto-applied",
      outcome: exact ? "exact" : "normalised-key",
    };
  }
  if (similar !== null && round3(similar.score) >= threshold)
    return {
      targetId: similar.candidate.id,
      targetValue: null,
      method: "similarity",
      confidence: round3(similar.score),
      reviewStatus: "queued",
      outcome: "similarity",
    };
  return queued("unmatched");
}

/** Position, the domain with no reference book: the normalised value is the target, auto-applied. */
export function decidePosition(value: string): Decision {
  return {
    targetId: null,
    targetValue: value,
    method: "normalised-key",
    confidence: NORMALISED_KEY_CONFIDENCE,
    reviewStatus: "auto-applied",
    outcome: "normalised-value",
  };
}

/**
 * An association: the one organisation of the book with the key, by its title
 * or an alias → auto-applied; several → `ambiguous`, none → `unmatched`, both
 * queued with no target and no similarity candidate. An empty book
 * (`no-reference-book`) means the starting list is not loaded yet.
 */
export function decideAssociation(
  sourceValue: string,
  key: string,
  book: ReadonlyMap<string, readonly ReferenceCandidate[]>,
): Decision {
  if (book.size === 0) return queued("no-reference-book");
  return decideReference(sourceValue, book.get(key) ?? [], null, 1);
}

/** An FRMO organisation, open or closed. */
export interface MedOrganisationCandidate extends ReferenceCandidate {
  readonly shortTitle: string | null;
  readonly inn: string | null;
  readonly retired: boolean;
  /** The region of its settlement; `null`: the book does not know it. */
  readonly regionId: string | null;
  readonly settlementId: string | null;
}

/** The organisation a name means in one region. */
export interface RegionalOrganisation {
  readonly id: string;
  /** The settlement whose doctors alone mean it; `null`: those of the whole region. */
  readonly onlyIn: string | null;
}

/**
 * A medical organisation: one open organisation whose short or full name has
 * the key → auto-applied (`exact` when the source equals either name), unless
 * the string is too generic to mean it (`too-generic`, queued). Several, or a
 * closed namesake with another INN (the doctor may have meant that one) →
 * `ambiguous`, none open → `unmatched`, both queued with no target: no
 * similarity candidate, the register is too large for one to be worth a look.
 */
export function decideMedOrganisation(
  sourceValue: string,
  key: string,
  keyMatches: readonly MedOrganisationCandidate[],
): Decision {
  const open = keyMatches.filter((m) => !m.retired);
  if (open.length === 1) {
    const inn = open[0]!.inn;
    if (keyMatches.some((m) => m.retired && m.inn !== inn))
      return queued("ambiguous");
    if (isTooGeneric(key)) return queued("too-generic");
  }
  // The short name is as good a title as the full one.
  const candidates = open.map((m) =>
    m.shortTitle === sourceValue ? { ...m, title: m.shortTitle } : m,
  );
  return decideReference(sourceValue, candidates, null, 1);
}

/**
 * #4860: the organisation a name means in each region, for a string that means
 * none in the whole country ({@link decideMedOrganisation} left it queued). The
 * region of the person tells the namesakes apart, so a region gets the one open
 * organisation it holds, however generic the name of a state institution is; a
 * region with several gets none. A company's name must also not be a general one
 * ({@link isGeneralName}), and its closed namesake with another INN in the region
 * may be the one meant; a state institution is closed when it is registered anew.
 * A company is meant only by a doctor of its own town, and not at all when an
 * open namesake of unknown region may be of this one ({@link maybeNeighbour}). A
 * state institution serves its region and is named after it, so neither rule
 * touches it.
 */
export function medOrganisationByRegion(
  key: string,
  keyMatches: readonly MedOrganisationCandidate[],
): ReadonlyMap<string, RegionalOrganisation> {
  const out = new Map<string, RegionalOrganisation>();
  if (isGeneralName(key)) return out;
  const state = isStateInstitution(key);
  for (const regionId of new Set(keyMatches.map((m) => m.regionId))) {
    if (regionId === null) continue;
    const inRegion = keyMatches.filter((m) => m.regionId === regionId);
    const [only, ...others] = inRegion.filter((m) => !m.retired);
    if (only === undefined || others.length > 0) continue;
    if (
      !state &&
      (inRegion.some((m) => m.retired && m.inn !== only.inn) ||
        keyMatches.some((m) => maybeNeighbour(m, only)))
    )
      continue;
    out.set(regionId, {
      id: only.id,
      onlyIn: state ? null : only.settlementId,
    });
  }
  return out;
}

/**
 * Is an open namesake whose region the book does not know possibly of the region
 * of `known`? The first two digits of an INN are the region that issued it: the
 * same two, or an INN that is not known, say it may be; the same INN is the same
 * company.
 */
const maybeNeighbour = (
  namesake: MedOrganisationCandidate,
  known: MedOrganisationCandidate,
): boolean =>
  !namesake.retired &&
  namesake.regionId === null &&
  (namesake.inn === null ||
    known.inn === null ||
    (namesake.inn !== known.inn &&
      namesake.inn.slice(0, 2) === known.inn.slice(0, 2)));

/** Words of a hint that tell no region from another; the country is one. */
const GENERIC_REGION_WORDS = new Set([
  ...["область", "обл", "край", "республика", "респ"],
  ...["автономный", "автономная", "округ", "ао", "город", "г"],
  ...["россия", "рф", "российская", "федерация"],
]);
const REGION_ALIASES: Readonly<Record<string, string>> = { мо: "московская" };

/**
 * Is the region's word meant by the hint's? From the start of the word, less an
 * ending («Мурманской» — «Мурманская»), by six letters at least; a shorter word
 * must be the whole one («Саха» is not «Сахалинская», «Алтай» not «Алтайский»).
 */
const meansRegionWord = (hint: string, region: string) =>
  hint.length < 6
    ? region === hint
    : region.startsWith(hint.slice(0, Math.max(6, hint.length - 2)));

/**
 * Keys never applied without a region that confirms the match. The book holds
 * the places of Russia as they are now, so it cannot know that the city usually
 * meant is abroad («Минск»), is now called otherwise («Свердловск»), has become
 * part of another city («Климовск») or is one of two («Новгород»).
 */
const KNOWN_CITY_OUTSIDE_BOOK: ReadonlySet<string> = new Set([
  ...["минск", "ташкент", "самарканд", "алма-ата", "алматы", "караганда"],
  ...["актау", "темиртау", "степногорск"],
  ...["новгород", "климовск", "свердловск"],
]);

/**
 * Settlement namesakes narrowed by the region hint: every significant word of
 * the hint must mean a word of the candidate's region title. A hint that
 * narrows to none — the book has no such settlement in that region, or a word
 * is not understood — leaves them all and is `contradicted`; one that narrows
 * to some has `confirmed` them.
 */
export function pickByRegion<T extends ReferenceCandidate>(
  candidates: readonly T[],
  regionHint: string,
): {
  readonly candidates: readonly T[];
  readonly contradicted: boolean;
  readonly confirmed: boolean;
} {
  const hint = hyphenWords(regionHint)
    .filter((w) => !GENERIC_REGION_WORDS.has(w))
    .map((w) => REGION_ALIASES[w] ?? w);
  if (hint.length === 0)
    return { candidates, contradicted: false, confirmed: false };
  const picked = candidates.filter((c) => {
    const region = hyphenWords(normalizeSettlementQuery(c.regionTitle ?? ""));
    return hint.every((h) => region.some((r) => meansRegionWord(h, r)));
  });
  return picked.length === 0
    ? { candidates, contradicted: true, confirmed: false }
    : { candidates: picked, contradicted: false, confirmed: true };
}

/**
 * A settlement: the rows of the key narrowed by the region hint, then queued
 * with no target, one row or several, when the source contradicts them
 * (`contradicted`: the region, another type while the only row is a city, a
 * city while no row is one) or its name is of {@link KNOWN_CITY_OUTSIDE_BOOK}
 * and no region confirms it (`ambiguous`). If several are left and exactly one
 * of them is a city, that city is meant — auto-applied below a single match
 * (`only-city`), but not when the source spells another type or names a
 * district, which the book cannot confirm. Everything else is
 * {@link decideReference}.
 */
export function decideSettlement(
  sourceValue: string,
  source: Pick<
    DomainKey,
    "key" | "regionHint" | "notCity" | "city" | "district"
  >,
  keyMatches: readonly ReferenceCandidate[],
  similar: SimilarCandidate | null,
  threshold: number,
): Decision {
  if (keyMatches.length === 0)
    return decideReference(sourceValue, keyMatches, similar, threshold);
  const { candidates, contradicted, confirmed } = pickByRegion(
    keyMatches,
    source.regionHint,
  );
  const cities = candidates.filter((c) => c.kind === "г");
  if (
    contradicted ||
    (source.notCity && candidates.length === 1 && cities.length === 1) ||
    (source.city && cities.length === 0)
  )
    return queued("contradicted");
  if (KNOWN_CITY_OUTSIDE_BOOK.has(source.key) && !confirmed)
    return queued("ambiguous");
  if (
    candidates.length > 1 &&
    cities.length === 1 &&
    !source.notCity &&
    !source.district
  )
    return {
      targetId: cities[0]!.id,
      targetValue: null,
      method: "normalised-key",
      confidence: ONLY_CITY_CONFIDENCE,
      reviewStatus: "auto-applied",
      outcome: "only-city",
    };
  return decideReference(sourceValue, candidates, similar, threshold);
}

/**
 * A position group's value: its most frequent cleansed spelling (ties by
 * code-unit order), first letter upper-cased.
 */
export function positionValue(spellings: ReadonlyMap<string, number>): string {
  const [best] = [...spellings].sort(([a, na], [b, nb]) =>
    nb !== na ? nb - na : a < b ? -1 : a > b ? 1 : 0,
  );
  const v = best?.[0] ?? "";
  return v.charAt(0).toUpperCase() + v.slice(1);
}

// ── write plan ────────────────────────────────────────────────────────────────

export type RowPlan = "insert" | "update" | "unchanged" | "kept-reviewed";

/**
 * What a run does to the `(domain, source_value)` row: insert it, update it,
 * leave it — and never touch a row a reviewer `confirmed` or `rejected`.
 */
export function planRow(
  existing: CrosswalkFields | undefined,
  desired: CrosswalkFields,
): RowPlan {
  if (existing === undefined) return "insert";
  if (
    existing.reviewStatus === "confirmed" ||
    existing.reviewStatus === "rejected"
  )
    return "kept-reviewed";
  const same =
    existing.normalisedKey === desired.normalisedKey &&
    existing.targetId === desired.targetId &&
    existing.targetValue === desired.targetValue &&
    existing.method === desired.method &&
    existing.confidence === desired.confidence &&
    existing.reviewStatus === desired.reviewStatus;
  return same ? "unchanged" : "update";
}
