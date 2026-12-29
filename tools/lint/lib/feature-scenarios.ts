/**
 * tools/lint/lib/feature-scenarios.ts — the tag view of a spec `.feature` file,
 * shared by `scenario-coverage-lint.ts` and `scenario-proof-lint.ts`. It lives
 * here because a guard module runs its `main()` on import.
 */

/**
 * The tags of a line, read as the Gherkin parser reads them (`getTags` of
 * `@cucumber/gherkin`): a ` #` starts a comment, and an `@` starts a tag with or
 * without a space before it. `null` for a line that is no tag line — also one
 * Gherkin would refuse as a tag line, such as doc-string text opening on `@`.
 */
function tagsOfLine(raw: string): string[] | null {
  const line = raw.trim();
  if (!line.startsWith("@")) return null;
  const names = line
    .split(/\s#/)[0]
    .split("@")
    .map((name) => name.trimEnd())
    .filter(Boolean);
  if (names.some((name) => /\s/.test(name))) return null;
  return names.map((name) => `@${name}`);
}
const SCENARIO_RE = /^\s*(Scenario|Scenario Outline|Example)\b/;
const FEATURE_RE = /^\s*Feature\b/;
const RULE_RE = /^\s*Rule\s*:/;
const EXAMPLES_RE = /^\s*(Examples|Scenarios)\s*:/;

export interface ExamplesTags {
  line: number;
  /** The block's own tags only (the outline's are on the scenario). */
  tags: string[];
}

export interface ScenarioTags {
  line: number;
  tags: string[];
  /**
   * The tags of the `Rule:` the scenario sits in, kept apart from `tags` so
   * the coverage guard's reading of `tags` is unchanged; a tag filter sees
   * both (Gherkin inherits them).
   */
  ruleTags: string[];
  /** A Scenario Outline's `Examples:` blocks, in file order (empty otherwise). */
  examples: ExamplesTags[];
}

/**
 * Parse a `.feature` file into one entry per scenario, carrying the scenario's
 * own tags plus the feature-level tags (Gherkin tag inheritance), and each
 * `Examples:` block of an outline with the tags written above that block —
 * Gherkin tags a block's rows with them, so one outline can run its rows in
 * different places.
 */
export function parseScenarios(text: string): ScenarioTags[] {
  const lines = text.split(/\r?\n/);
  const scenarios: ScenarioTags[] = [];
  let pending: string[] = [];
  let featureTags: string[] = [];
  let ruleTags: string[] = [];
  let seenFeature = false;
  lines.forEach((raw, idx) => {
    if (/^\s*#/.test(raw)) return;
    const tags = tagsOfLine(raw);
    if (tags) {
      pending.push(...tags);
      return;
    }
    if (!seenFeature && FEATURE_RE.test(raw)) {
      seenFeature = true;
      featureTags = pending;
      pending = [];
      return;
    }
    if (RULE_RE.test(raw)) {
      ruleTags = pending;
      pending = [];
      return;
    }
    if (SCENARIO_RE.test(raw)) {
      scenarios.push({
        line: idx + 1,
        tags: [...featureTags, ...pending],
        ruleTags,
        examples: [],
      });
      pending = [];
      return;
    }
    const current = scenarios[scenarios.length - 1];
    if (current && EXAMPLES_RE.test(raw)) {
      current.examples.push({ line: idx + 1, tags: pending });
      pending = [];
      return;
    }
    if (raw.trim() === "") return;
    // Any other content line ends a tag block that belongs to no scenario.
    if (pending.length > 0) pending = [];
  });
  return scenarios;
}
