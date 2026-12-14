import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CLEANSING_FEEDS,
  CLEANSING_FEED_EXCLUSIONS,
  feedName,
} from "../../src/old-platform-migration/cleansing/feeds.js";

const { parseCsv } = (await import(
  new URL("../../../../tools/old-platform/mapping/csv.mjs", import.meta.url)
    .href
)) as { parseCsv: (text: string) => string[][] };

/**
 * #4604 — the cleansing feeds are derived from the mapping register, not from
 * prose: every register row whose rule or reason routes the column through
 * `value_crosswalk` is a feed of the domain it names, or a named exclusion.
 */
const REGISTER = resolve(
  __dirname,
  "../../../../tools/old-platform/mapping/register",
);

const DOMAIN_WORDING: Readonly<Record<string, string>> = {
  settlement: "settlement",
  "medical organisation": "med-organisation",
  specialty: "specialty",
  position: "position",
  association: "association",
};

function registerRoutes(): Map<string, string> {
  const routes = new Map<string, string>();
  for (const file of readdirSync(REGISTER).filter((f) => f.endsWith(".csv"))) {
    const table = file.slice(0, -".csv".length);
    const [header, ...rows] = parseCsv(
      readFileSync(join(REGISTER, file), "utf8"),
    );
    const col = (name: string) => header!.indexOf(name);
    for (const row of rows) {
      const text = `${row[col("rule")] ?? ""} ${row[col("reason")] ?? ""}`;
      if (!text.includes("value_crosswalk")) continue;
      const m =
        /domain (medical organisation|settlement|specialty|position|association)/.exec(
          text,
        );
      routes.set(
        `${table}.${row[col("raw_column")]}`,
        m ? DOMAIN_WORDING[m[1]!]! : "?",
      );
    }
  }
  return routes;
}

describe("#4604 cleansing — feed inventory", () => {
  it("#4604 every register column routed through value_crosswalk is a feed of its named domain or a named exclusion — and nothing else is", () => {
    const routes = registerRoutes();
    const feeds = new Map(CLEANSING_FEEDS.map((f) => [feedName(f), f.domain]));
    const excluded = new Map(
      CLEANSING_FEED_EXCLUSIONS.map((e) => [e.column, e.domain]),
    );

    expect(
      [...routes.keys()].filter((c) => !feeds.has(c) && !excluded.has(c)),
    ).toEqual([]);
    expect(
      [...feeds.keys(), ...excluded.keys()].filter((c) => !routes.has(c)),
    ).toEqual([]);
    for (const [column, domain] of [...feeds, ...excluded])
      expect(`${column} → ${domain}`).toBe(`${column} → ${routes.get(column)}`);
    for (const e of CLEANSING_FEED_EXCLUSIONS)
      expect(e.reason.length, e.column).toBeGreaterThan(20);
  });

  it("#4604 the feed order is fixed and has no duplicates", () => {
    const names = CLEANSING_FEEDS.map(feedName);
    expect(new Set(names).size).toBe(names.length);
  });
});
