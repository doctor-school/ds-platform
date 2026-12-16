/**
 * A noun in its three Russian count forms — a copy value, never a rule. `one`
 * follows 1, 21, 101…; `few` follows 2–4, 22–24…; `many` follows 0, 5–20,
 * 25–30….
 */
export interface PluralNoun {
  readonly one: string;
  readonly few: string;
  readonly many: string;
}

const RU_PLURAL = new Intl.PluralRules("ru-RU");

/**
 * «1 эксперт», «2 эксперта», «5 экспертов»: the form comes from the `ru` CLDR
 * plural category, so the teens and the tens are the platform's rule, not a
 * hand-rolled modulo table.
 */
export function formatCount(count: number, noun: PluralNoun): string {
  const category = RU_PLURAL.select(count);
  const form =
    category === "one" ? noun.one : category === "few" ? noun.few : noun.many;
  return `${count} ${form}`;
}

/**
 * The count line (050 EARS-7): «Всего: 62 эксперта · показаны первые 24», or
 * «Найдено: 5 экспертов» once the list is searched or filtered. Empty without a
 * match: the no-match message speaks then.
 */
export function countLine(input: {
  readonly total: number;
  readonly shown: number;
  readonly narrowed: boolean;
  readonly noun: PluralNoun;
}): string {
  const { total, shown, narrowed, noun } = input;
  if (total === 0) return "";
  const line = `${narrowed ? "Найдено" : "Всего"}: ${formatCount(total, noun)}`;
  return shown < total ? `${line} · показаны первые ${shown}` : line;
}
