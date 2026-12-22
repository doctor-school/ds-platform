import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const levels = ["critical", "high", "moderate", "low", "info"];
const count = (n) => Number.isSafeInteger(n) && n >= 0;

function summarize(report, status) {
  const { advisories, metadata } = report;
  assert(!("error" in report));
  assert(
    advisories && typeof advisories === "object" && !Array.isArray(advisories),
  );
  const { totalDependencies, vulnerabilities } = metadata;
  assert(count(totalDependencies) && totalDependencies > 0);
  assert(levels.every((level) => count(vulnerabilities[level])));

  const rows = Object.values(advisories);
  // pnpm counts affected versions in metadata. A single advisory can cover several.
  assert.equal(status, rows.length ? "1" : "0");
  for (const level of levels) {
    assert.equal(
      rows.some((row) => row.severity === level),
      vulnerabilities[level] > 0,
    );
  }
  const counts = levels
    .map((level) => level + " " + vulnerabilities[level])
    .join(", ");
  const summary = [
    "## pnpm audit",
    "",
    `${totalDependencies} dependencies · ${rows.length} advisory records · ${counts}`,
  ];
  if (rows.length) {
    summary.push(
      "",
      "Run `pnpm audit` at this commit for dependency paths. Check Renovate for updates.",
      "",
      "Severity | Package | Patched versions | Advisory",
      "--- | --- | --- | ---",
    );
    rows.sort(
      (a, b) => levels.indexOf(a.severity) - levels.indexOf(b.severity),
    );
    for (const {
      severity,
      module_name: name,
      patched_versions: fix,
      github_advisory_id: id,
    } of rows) {
      // Only render validated fields. Registry text and URLs are untrusted.
      assert(levels.includes(severity));
      assert(typeof name === "string" && /^[@a-zA-Z0-9._/-]+$/.test(name));
      assert(typeof fix === "string" && /^[a-zA-Z0-9 .+*<>=|^~-]+$/.test(fix));
      assert(
        typeof id === "string" &&
          /^GHSA-[a-z0-9]{4}(-[a-z0-9]{4}){2}$/.test(id),
      );
      summary.push(
        `${severity} | \`${name}\` | \`${fix.replaceAll("|", "\\|")}\` | [${id}](https://github.com/advisories/${id})`,
      );
    }
    console.error(
      `::warning::pnpm audit found vulnerabilities (${counts}). See the run summary.`,
    );
  }
  console.log(summary.join("\n"));
}

try {
  summarize(JSON.parse(readFileSync(0, "utf8")), process.argv[2]);
} catch {
  console.error(
    "::error::pnpm audit did not return a valid report. Check registry availability and rerun pnpm audit --json locally.",
  );
  process.exitCode = 1;
}
