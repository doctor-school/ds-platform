import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 030 EARS-19 (#3506) — the projects catalog and the project page live only on
 * the Academy host (ADR-0016 §8): the doctor storefront has no `/projects`
 * route (a `doctor.school/projects` or `doctor.school/projects/{slug}`
 * request is its not-found page — pinned live by the 030 BDD original «The doctor storefront has no projects»,
 * `packages/e2e/steps/public-project-refusals.steps.ts`), and no doctor source imports a
 * name of the public project contract
 * `packages/schemas/src/taxonomy/public-project.ts` nor the project card of
 * `@ds/design-system`.
 */

const DOCTOR = fileURLToPath(new URL("..", import.meta.url));
const PROJECT_CONTRACT = fileURLToPath(
  new URL(
    "../../../packages/schemas/src/taxonomy/public-project.ts",
    import.meta.url,
  ),
);
const PROJECT_CARD_NAMES = [
  "projectFeedCard",
  "projectEmblem",
  "FeedProjectCardData",
];
const SKIP = new Set(["node_modules", ".next", ".turbo", "test-results"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

/** Every name the public project contract exports (the `@ds/schemas` barrel re-exports them). */
function contractNames(): Set<string> {
  const names = new Set<string>();
  const source = readFileSync(PROJECT_CONTRACT, "utf8");
  for (const match of source.matchAll(
    /export\s+(?:const|type|interface|function|enum)\s+(\w+)/g,
  ))
    names.add(match[1]!);
  return names;
}

const sources = walk(DOCTOR).filter(
  (path) => /\.(ts|tsx|mts|js|mjs)$/.test(path) && !path.endsWith(".test.ts"),
);

describe("030 EARS-19: the doctor storefront carries nothing of the projects catalog", () => {
  it("EARS-19: has no /projects route segment", () => {
    const appFiles = walk(join(DOCTOR, "app")).map((path) =>
      relative(join(DOCTOR, "app"), path).split(sep),
    );
    const segments = appFiles.flatMap((parts) => parts.slice(0, -1));
    expect(segments.filter((segment) => /^projects$/i.test(segment))).toEqual(
      [],
    );
  });

  it("EARS-19: imports no name of the public project contract and no project card", () => {
    const names = contractNames();
    expect(names.has("PublicProjectCatalogSchema")).toBe(true);
    const offenders: string[] = [];
    for (const path of sources) {
      const source = readFileSync(path, "utf8");
      if (/taxonomy\/public-project/.test(source))
        offenders.push(`${relative(DOCTOR, path)}: project contract path`);
      for (const match of source.matchAll(
        /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']@ds\/(?:schemas|design-system(?:\/blocks)?)["']/g,
      )) {
        for (const raw of match[1]!.split(",")) {
          const name = raw
            .trim()
            .replace(/^type\s+/, "")
            .split(/\s+as\s+/)[0]!;
          if (names.has(name) || PROJECT_CARD_NAMES.includes(name))
            offenders.push(`${relative(DOCTOR, path)}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
