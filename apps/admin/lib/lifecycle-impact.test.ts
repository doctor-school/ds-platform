import ru from "../messages/ru.json";
import { describe, expect, it } from "vitest";
import { LIFECYCLE_IMPACT_ROW_KINDS } from "@ds/schemas";
import { lifecycleImpactKindKey } from "./lifecycle-impact";

/** Resolve a dotted next-intl key against the RU catalogue the admin ships. */
function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      ru,
    );
}

describe("lifecycle-impact preview row kinds", () => {
  it("012 EARS-13: every affected-row kind renders as a Russian label, never the raw API kind", () => {
    for (const kind of LIFECYCLE_IMPACT_ROW_KINDS) {
      const label = lookup(lifecycleImpactKindKey(kind));
      expect(typeof label, `kind ${kind} has no RU label`).toBe("string");
      expect(label as string, `kind ${kind}`).not.toBe("");
      // No wire token leaks through: no Latin letters, no `↔`/`-` notation.
      expect(label as string, `kind ${kind}`).not.toMatch(/[A-Za-z↔]/u);
    }
  });
});
