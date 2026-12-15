import { NOT_ASSOCIATIONS } from "@ds/db/seed/associations";

import {
  cleanseText,
  comparisonKey,
  words,
  type RuleTrace,
} from "./value-rules.js";

/**
 * #4608 ADR-0016 design §2.20 — the key of an association's name, and the old
 * strings that name no association.
 */

const LEGAL_FORMS: ReadonlySet<string> = new Set([
  "ано",
  "роо",
  "моо",
  "оо",
  "ооо",
  "нп",
  "нко",
  "ро",
]);

/** A folded name → its words without the legal form. */
export function associationForms(value: string): RuleTrace {
  return {
    rule: "association-forms",
    source: value,
    result: words(value)
      .filter((w) => !LEGAL_FORMS.has(w))
      .join(" "),
  };
}

/** The clinics and offices among the old association titles, reviewed by hand. */
const NOT_ASSOCIATION_KEYS: ReadonlySet<string> = new Set(
  NOT_ASSOCIATIONS.map(
    (v) => associationForms(comparisonKey(cleanseText(v).value).value).result,
  ),
);
/** Nothing but digits, or one letter. */
const NO_NAME = /^(?:[\d\s-]+|\p{L})$/u;

/** A string that names no association becomes empty with the reason `service-junk`. */
export function associationJunk(key: string): RuleTrace {
  return NOT_ASSOCIATION_KEYS.has(key) || NO_NAME.test(key)
    ? { rule: "service-junk", source: key, result: "", reason: "service-junk" }
    : { rule: "service-junk", source: key, result: key };
}
