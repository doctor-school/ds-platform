/**
 * The search of «Что умеет платформа» (051 EARS-5, EARS-6, EARS-8), ported from the
 * trial of #4906. It runs in the browser, so this module imports nothing: neither
 * the content nor its sources can follow it there (051 EARS-3).
 */

/** What the search reads of a record; a public record fits as it is. */
export interface SearchableCapability {
  question: string;
  topicTitle: string;
  answer: string;
  words: readonly string[];
  steps?: readonly string[];
  warning?: string;
}

/**
 * The records that answer the query, the best first; `[]` when none answers it well
 * enough; `null` when the text is too short to be a search, so the list stays whole.
 */
export type CapabilitySearch<T> = (query: string) => T[] | null;

const FIELD_WEIGHT = { question: 5, words: 4, topic: 1.5, text: 1 };
const FORM_MATCH = 0.95;
const PREFIX_MATCH = 0.8;
const TYPO_MATCH = 0.6;
const PHRASE_BONUS = 1.6;
/** For a question with no other words than the asked ones: it is the one meant. */
const WHOLE_QUESTION_BONUS = 0.3;
/** A record far behind the first one is noise under a good answer. */
const TAIL_CUT = 0.3;
/**
 * Below it a record answers only if it holds every asked word, one of them at least
 * outside its answer text, where any word can stand by chance (EARS-8).
 */
const RELEVANCE_FLOOR = 7;

const STOP_WORDS = new Set(
  (
    "и в во на с со к ко у о об от до по за из для ли а но же бы не что как это то " +
    "где когда можно могу мне мы я он она они если есть так уже еще сколько какой " +
    "какая какие при чтобы нужно надо сделать"
  ).split(" "),
);

const ENDING_RE =
  /(?:иями|ями|ами|иях|ях|ах|ией|ого|его|ому|ему|ыми|ими|ться|тся|ешь|ишь|ает|яет|ует|ить|ать|ять|еть|ыть|ция|ции|цию|ие|ия|ию|ии|ый|ий|ой|ая|яя|ое|ее|ые|ых|их|ую|юю|ом|ем|ов|ев|ей|ам|ям|ут|ют|ат|ят|ит|ет|ла|ло|ли|а|я|о|е|ы|и|у|ю|ь|й)$/;

interface Word {
  raw: string;
  stem: string;
}

interface Score {
  sum: number;
  hits: number;
  inQuestion: number;
  /** A word was found in the question, the synonyms or the topic. */
  named: boolean;
}

function toWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^a-zа-я0-9]+/)
    .filter(Boolean);
}

function stemOf(word: string): string {
  if (word.length < 4) return word;
  const stem = word.replace(ENDING_RE, "").slice(0, 9);
  return stem.length < 2 ? word : stem;
}

/** The words that carry the question; all of them when it has no other. */
function tellingWords(text: string): string[] {
  const words = toWords(text);
  const telling = words.filter((word) => !STOP_WORDS.has(word));
  return telling.length ? telling : words;
}

/** One letter replaced, missing, extra, or two neighbours swapped. */
function isOneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i);
  const y = b.slice(i);
  return (
    x.slice(1) === y ||
    x === y.slice(1) ||
    x.slice(1) === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}

/** How well a word of a record answers a word of the query, from 0 to 1. */
function closeness(asked: Word, known: Word, unfinished: boolean): number {
  if (asked.raw === known.raw) return 1;
  if (asked.stem === known.stem) return FORM_MATCH;
  // Only the last word is still being typed; two letters inside a phrase are a word.
  if (
    asked.raw.length >= (unfinished ? 2 : 3) &&
    known.raw.startsWith(asked.raw)
  )
    return PREFIX_MATCH;
  // Three letters do not tell words apart («стоит» and «стойка»): one more agrees.
  if (
    known.stem.startsWith(asked.stem) &&
    (asked.stem.length >= 4 ||
      (asked.stem.length === 3 &&
        asked.raw.slice(0, 4) === known.raw.slice(0, 4)))
  )
    return PREFIX_MATCH;
  if (
    known.stem.length >= 4 &&
    asked.stem.length <= known.stem.length + 2 &&
    asked.stem.startsWith(known.stem)
  )
    return PREFIX_MATCH;
  // The five letters are those of the right word: the typed one may lack a letter.
  if (known.raw.length < 5) return 0;
  // A slip in the ending changes the stem, so both forms are compared.
  return isOneSlip(asked.raw, known.raw) ||
    (known.stem.length >= 4 && isOneSlip(asked.stem, known.stem))
    ? TYPO_MATCH
    : 0;
}

export function createCapabilitySearch<T extends SearchableCapability>(
  records: readonly T[],
): CapabilitySearch<T> {
  /** Every word of the records with the weight of its best field in each. */
  const index = new Map<string, { word: Word; weights: Map<number, number> }>();
  const stemRecords = new Map<string, Set<number>>();
  const phrases = records.map((record) =>
    [record.question, ...record.words].map((text) => toWords(text).join(" ")),
  );
  const questionLengths = records.map(
    ({ question }) => new Set(tellingWords(question)).size,
  );
  records.forEach((record, at) => {
    const add = (text: string, weight: number) => {
      for (const raw of toWords(text)) {
        const word = { raw, stem: stemOf(raw) };
        const entry = index.get(raw) ?? { word, weights: new Map() };
        entry.weights.set(at, Math.max(entry.weights.get(at) ?? 0, weight));
        index.set(raw, entry);
        const holders = stemRecords.get(word.stem) ?? new Set();
        stemRecords.set(word.stem, holders.add(at));
      }
    };
    add(record.question, FIELD_WEIGHT.question);
    add(record.words.join(" "), FIELD_WEIGHT.words);
    add(record.topicTitle, FIELD_WEIGHT.topic);
    add(
      [record.answer, ...(record.steps ?? []), record.warning ?? ""].join(" "),
      FIELD_WEIGHT.text,
    );
  });
  const rarity = (stem: string) =>
    Math.log(1 + records.length / (stemRecords.get(stem)?.size ?? 1));

  return (query) => {
    const typed = toWords(query);
    const phrase = typed.join(" ");
    if (phrase.length < 2) return null;
    const asked = tellingWords(query).map((raw) => ({
      raw,
      stem: stemOf(raw),
    }));
    const last = typed.at(-1);

    const scores = new Map<number, Score>();
    for (const word of asked) {
      const best = new Map<
        number,
        { value: number; inQuestion: boolean; named: boolean }
      >();
      for (const { word: known, weights } of index.values()) {
        const close = closeness(word, known, word.raw === last);
        if (!close) continue;
        const rare = rarity(known.stem);
        for (const [at, weight] of weights) {
          const before = best.get(at);
          best.set(at, {
            value: Math.max(before?.value ?? 0, close * weight * rare),
            inQuestion:
              (before?.inQuestion ?? false) || weight === FIELD_WEIGHT.question,
            named: (before?.named ?? false) || weight > FIELD_WEIGHT.text,
          });
        }
      }
      for (const [at, { value, inQuestion, named }] of best) {
        const score = scores.get(at) ?? {
          sum: 0,
          hits: 0,
          inQuestion: 0,
          named: false,
        };
        scores.set(at, {
          sum: score.sum + value,
          hits: score.hits + 1,
          inQuestion: score.inQuestion + Number(inQuestion),
          named: score.named || named,
        });
      }
    }

    const ranked = [...scores]
      .map(([at, { sum, hits, inQuestion, named }]) => {
        const said =
          phrase.length > 4 &&
          phrases[at]?.some((text) => text.includes(phrase));
        const share = Math.min(1, inQuestion / (questionLengths[at] ?? 1));
        return {
          at,
          complete: named && hits === asked.length,
          score:
            sum *
            (hits / asked.length) ** 2 *
            (1 + WHOLE_QUESTION_BONUS * share) *
            (said ? PHRASE_BONUS : 1),
        };
      })
      .filter(({ complete, score }) => complete || score >= RELEVANCE_FLOOR)
      .sort((a, b) => b.score - a.score || a.at - b.at);
    const top = ranked[0]?.score ?? 0;
    return ranked
      .filter(({ score }) => score >= top * TAIL_CUT)
      .flatMap(({ at }) => records[at] ?? []);
  };
}
