import type {
  LearningSettingKey,
  LearningSettingValues,
  LearningStatusReason,
} from "@ds/schemas";

/** The settings a change touched on its scope, before → after (null = not set there). */
export function changedSettings(
  before: LearningSettingValues,
  after: LearningSettingValues,
): LearningStatusReason["changed"] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: LearningStatusReason["changed"] = [];
  for (const key of [...keys].sort()) {
    const b = (before as Record<string, unknown>)[key] ?? null;
    const a = (after as Record<string, unknown>)[key] ?? null;
    if (canonical(b) === canonical(a)) continue;
    out.push({ key: key as LearningSettingKey, before: b, after: a });
  }
  return out;
}

/** The settings no evaluation reads: what a done module gives (023 EARS-2), who may ask for a mentor (023 EARS-16). */
const DECIDES_NO_COMPLETION: ReadonlySet<LearningSettingKey> = new Set([
  "module.reward",
  "school.mentoringEligibility",
] as const);

/**
 * 023 EARS-16 — whether a change of a scope's values can move a doctor's
 * status. One that cannot takes no answer about earned completions (024
 * EARS-31): a «require again» would drop the kept credits of the whole scope.
 */
export function decidesCompletion(
  before: LearningSettingValues,
  after: LearningSettingValues,
): boolean {
  return changedSettings(before, after).some(
    ({ key }) => !DECIDES_NO_COMPLETION.has(key),
  );
}

/** A JSON text independent of key order (jsonb stores keys reordered). */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([x], [y]) =>
            x < y ? -1 : x > y ? 1 : 0,
          ),
        )
      : v,
  );
}
