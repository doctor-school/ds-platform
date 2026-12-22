import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { NON_CI_WORKFLOW_PATHS } from "../deploy/ci-gate.mjs";

const workflow = ".github/workflows/pnpm-audit.yml";

it("audits the entire workspace daily and on demand, independently of releases", () => {
  const { on, permissions, jobs } = parse(
    readFileSync(new URL("../../" + workflow, import.meta.url), "utf8"),
  );
  assert.deepEqual(on, {
    schedule: [{ cron: "23 4 * * *" }],
    workflow_dispatch: null,
  });
  assert.deepEqual(permissions, { contents: "read" });
  const step = jobs.audit.steps.at(-1);
  assert.match(step.run, /^pnpm audit --json > /m);
  assert.match(
    step.run,
    /node tools\/ci\/pnpm-audit.mjs .*GITHUB_STEP_SUMMARY/,
  );
  assert.ok(NON_CI_WORKFLOW_PATHS.includes(workflow));
});

const script = fileURLToPath(new URL("./pnpm-audit.mjs", import.meta.url));
const run = (code, report) =>
  spawnSync(process.execPath, [script, String(code)], {
    encoding: "utf8",
    input: JSON.stringify(report),
  });

const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const clean = {
  advisories: {},
  metadata: { totalDependencies: 1500, vulnerabilities: counts },
};
const finding = {
  severity: "high",
  module_name: "@example/tool",
  github_advisory_id: "GHSA-aaaa-bbbb-cccc",
  patched_versions: ">=2.0.0",
  title: "private detail",
};
const affected = {
  advisories: { 1: finding },
  metadata: {
    totalDependencies: 1500,
    vulnerabilities: { ...counts, high: 2 },
  },
};

it("reports a complete clean audit without a warning", () => {
  const result = run(0, clean);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /1500/);
  assert.equal(result.stderr, "");
});

it("warns with actionable findings even when metadata counts multiple hits per advisory", () => {
  const result = run(1, affected);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /::warning::.*high 2/);
  assert.match(
    result.stdout,
    /@example\/tool.*>=2.0.0.*github.com\/advisories\/GHSA-aaaa-bbbb-cccc/,
  );
  assert.doesNotMatch(result.stdout + result.stderr, /private detail/);
});

it("fails closed on operational errors, incomplete reports or mismatched status", () => {
  for (const [code, report] of [
    [1, { error: { message: "private detail" } }],
    [1, { ...affected, error: "private detail" }],
    [0, {}],
    [0, { ...clean, advisories: [] }],
    [
      0,
      { ...clean, metadata: { vulnerabilities: counts, totalDependencies: 0 } },
    ],
    [1, clean],
    [0, affected],
    [2, affected],
    [1, { ...affected, advisories: {} }],
    [
      1,
      {
        ...affected,
        advisories: {
          1: { ...finding, module_name: "\n::notice::private detail" },
        },
      },
    ],
  ]) {
    const result = run(code, report);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /::error::/);
    assert.doesNotMatch(result.stderr + result.stdout, /private detail/);
  }
});
