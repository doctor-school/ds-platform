import { comparisonKey, whitespace } from "../cleansing/value-rules.js";

/** An active row of `partnership_levels`. */
export interface PartnershipLevelRow {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
}

/** What the partnership type of an old partner link says. */
export type OldPartnership =
  | { readonly kind: "level"; readonly level: PartnershipLevelRow }
  /** A label outside the level list; it is kept in the note of the link. */
  | { readonly kind: "label"; readonly label: string }
  | { readonly kind: "empty" }
  /** The partnership was never confirmed: there is no link. */
  | { readonly kind: "not-confirmed" };

const key = (label: string) => comparisonKey(whitespace(label).result).value;

/** The old labels whose level has another title in DS, by the permanent slug of the level. */
const OTHER_TITLE: ReadonlyMap<string, string> = new Map([
  [key("Партнер отдельной передачи"), "single-broadcast"],
]);
/** As the old platform spells it, and as it should be. */
const NOT_CONFIRMED: ReadonlySet<string> = new Set([
  key("не подтвержен"),
  key("не подтвержден"),
]);

/**
 * #4612 — the label of an old partner link → its level, by the register row
 * `type` of `raw_bubble.partners_projects`. Case and ё/е do not part two titles.
 */
export function partnershipOf(
  levels: readonly PartnershipLevelRow[],
): (label: string) => OldPartnership {
  const bySlug = new Map(levels.map((l) => [l.slug, l]));
  const byTitle = new Map(levels.map((l) => [key(l.title), l]));
  return (text) => {
    const label = whitespace(text).result;
    if (label === "") return { kind: "empty" };
    const k = key(label);
    if (NOT_CONFIRMED.has(k)) return { kind: "not-confirmed" };
    const level = byTitle.get(k) ?? bySlug.get(OTHER_TITLE.get(k) ?? "");
    return level === undefined
      ? { kind: "label", label }
      : { kind: "level", level };
  };
}
