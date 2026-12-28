import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  TIERS,
  freshReport,
  partitionProblems,
  planParts,
  playwrightFileTests,
  reportProblems,
  vitestFileTests,
} from "./test-parts.mjs";

/**
 * #5085 — the long test tiers of ci.yml run as parts. These tests hold the two
 * ways a split loses tests silently: a file no part (or two parts) runs, and a
 * part or a workflow leg that runs nothing.
 */
const workflow = parse(
  readFileSync(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  ),
);

const TIER = {
  parts: ["serial", "x", "y"],
  defaultSeconds: 1,
  seconds: { "big.spec.ts": 10, "mid.spec.ts": 4 },
  pin: (file) => (file.startsWith("auth/") ? "serial" : undefined),
  pinnedOnly: ["serial"],
};
const FILES = [
  "auth/a.spec.ts",
  "auth/b.spec.ts",
  "big.spec.ts",
  "mid.spec.ts",
  "one.spec.ts",
  "two.spec.ts",
];

test("#5085: every file lands in exactly one part, a file nobody listed included", () => {
  const plan = planParts([...FILES, "brand-new.spec.ts"], TIER);
  assert.deepEqual(
    Object.values(plan).flat().sort(),
    [...FILES, "brand-new.spec.ts"].sort(),
  );
  assert.deepEqual(plan.serial, ["auth/a.spec.ts", "auth/b.spec.ts"]);
  assert.deepEqual(
    partitionProblems([...FILES, "brand-new.spec.ts"], plan),
    [],
  );
});

test("#5085: parts are balanced by measured seconds and do not depend on the listing order", () => {
  const plan = planParts(FILES, TIER);
  assert.deepEqual(plan.x, ["big.spec.ts"]);
  assert.deepEqual(plan.y, ["mid.spec.ts", "one.spec.ts", "two.spec.ts"]);
  assert.deepEqual(planParts([...FILES].reverse(), TIER), plan);
});

test("#5085: a file in no part, a file in two parts and an empty part are each refused", () => {
  const files = ["a", "b"];
  assert.match(
    partitionProblems(files, { x: ["a"], y: ["a"] }).join("\n"),
    /b: belongs to no part\n[^]*a: belongs to 2 parts \(x, y\)|a: belongs to 2 parts \(x, y\)\n[^]*b: belongs to no part/,
  );
  assert.match(
    partitionProblems(files, { x: ["a", "b"], y: [] }).join("\n"),
    /part y has no test file/,
  );
  assert.match(
    partitionProblems(files, { x: ["a", "b"], y: ["ghost"] }).join("\n"),
    /ghost: planned but not in the tier/,
  );
});

test("#5085: a part whose report misses a planned file, adds one, or executed nothing is refused", () => {
  const ran = (executed, skipped = 0) => ({ executed, skipped });
  assert.deepEqual(
    reportProblems(
      ["a", "b"],
      new Map([
        ["a", ran(2)],
        ["b", ran(0, 3)],
      ]),
    ),
    [],
  );
  assert.match(
    reportProblems(["a", "b"], new Map([["a", ran(2)]])).join("\n"),
    /b: planned for this part but absent from its report/,
  );
  assert.match(
    reportProblems(
      ["a"],
      new Map([
        ["a", ran(1)],
        ["c", ran(1)],
      ]),
    ).join("\n"),
    /c: ran in this part but was not planned for it/,
  );
  assert.match(
    reportProblems(["a"], new Map([["a", ran(0, 4)]])).join("\n"),
    /executed no test/,
  );
  assert.match(
    reportProblems(
      ["a", "b"],
      new Map([
        ["a", ran(1)],
        ["b", ran(0)],
      ]),
    ).join("\n"),
    /b: holds no test/,
  );
});

test("#5085: vitest and playwright reports give executed and skipped tests per file", () => {
  assert.deepEqual(
    vitestFileTests(
      {
        testResults: [
          {
            name: "/repo/apps/api/test/a.spec.ts",
            assertionResults: [
              { status: "passed" },
              { status: "failed" },
              { status: "pending" },
            ],
          },
        ],
      },
      "/repo/apps/api",
    ),
    new Map([["test/a.spec.ts", { executed: 2, skipped: 1 }]]),
  );
  assert.deepEqual(
    playwrightFileTests({
      suites: [
        {
          file: "a.spec.ts",
          specs: [{ tests: [{ status: "expected" }] }],
          suites: [
            {
              file: "a.spec.ts",
              specs: [
                { tests: [{ status: "skipped" }] },
                { tests: [{ status: "flaky" }] },
              ],
            },
          ],
        },
      ],
    }),
    new Map([["a.spec.ts", { executed: 2, skipped: 1 }]]),
  );
});

test("#5085: the timing and cluster-wide api tests stay in the serial auth part", () => {
  const { pin } = TIERS.api;
  for (const file of [
    "test/auth/email-timing.e2e-spec.ts",
    "test/auth/brand-new.e2e-spec.ts",
    "src/auth/timing/timing-equalization.interceptor.spec.ts",
    "test/db/agent-ro.e2e-spec.ts",
  ])
    assert.equal(pin(file, ""), "auth", file);
  // Any other file that measures the EARS-16 spread is recognised by its source.
  assert.equal(
    pin("test/mailer/new.e2e-spec.ts", "expect(medianSpread(t)).toBe(1)"),
    "auth",
  );
  assert.equal(pin("test/taxonomy/projects.e2e-spec.ts", ""), undefined);
  // The suites that read real codes from the one SMS sink and mailbox share a part.
  assert.equal(
    pin("test/me/phone.e2e-spec.ts", 'from "../support/live-phone.js"'),
    "a",
  );
});

test("#5085: an earlier report of the part is gone before the part runs, other parts' stay", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "test-parts-"));
  try {
    const stale = path.join(dir, "test-part-api-a.json");
    const other = path.join(dir, "test-part-api-b.json");
    writeFileSync(stale, "{}");
    writeFileSync(other, "{}");
    assert.equal(freshReport("api", "a", dir), stale);
    assert.equal(existsSync(stale), false);
    assert.equal(existsSync(other), true);
    assert.equal(freshReport("api", "a", dir), stale);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#5085: at most two api parts share a runner, and nothing shares the serial part's", () => {
  // Beside two neighbours golden-seed EARS-1 passed its 120 s limit (run 51791692894).
  const { legs } = TIERS.api;
  assert.deepEqual(legs.auth, ["auth"]);
  assert.ok(legs.rest.length <= 2);
});

/** Every leg of a job that runs `test-parts.mjs run <tier> <its own leg>`. */
function partRuns(jobName) {
  const job = workflow.jobs[jobName];
  return job.steps.flatMap((step) => {
    const tier = /test-parts\.mjs run (\S+) \$\{\{ matrix\.leg \}\}$/m.exec(
      step.run ?? "",
    )?.[1];
    if (!tier) return [];
    const only = /startsWith\(matrix\.leg, '([^']+)'\)/.exec(
      step.if ?? "",
    )?.[1];
    return job.strategy.matrix.leg
      .filter((leg) => !only || leg.startsWith(only))
      .map((leg) => ({ tier, leg }));
  });
}

test("#5085: the workflow runs every part of every tier in exactly one leg", () => {
  const runs = [...partRuns("api-e2e"), ...partRuns("admin-e2e")];
  for (const [name, { parts, legs }] of Object.entries(TIERS)) {
    const ran = runs.filter((r) => r.tier === name).map((r) => r.leg);
    assert.deepEqual(ran.sort(), Object.keys(legs).sort(), name);
    assert.deepEqual(Object.values(legs).flat().sort(), [...parts].sort());
  }
});

test("#5085: every step tied to a matrix leg names a leg that exists, and every leg owns a step", () => {
  for (const name of ["api-e2e", "admin-e2e"]) {
    const job = workflow.jobs[name];
    const legs = job.strategy.matrix.leg;
    const named = new Set();
    for (const step of job.steps)
      for (const [, leg] of String(step.if ?? "").matchAll(
        /matrix\.leg == '([^']+)'/g,
      )) {
        assert.ok(legs.includes(leg), `${name}: ${step.name} → ${leg}`);
        named.add(leg);
      }
    for (const { leg } of partRuns(name)) named.add(leg);
    assert.deepEqual([...named].sort(), [...legs].sort(), name);
  }
});

test("#5085: an artifact two legs can upload carries the leg in its name", () => {
  for (const name of ["api-e2e", "admin-e2e"]) {
    const seen = new Set();
    for (const step of workflow.jobs[name].steps) {
      if (!String(step.uses).startsWith("actions/upload-artifact@")) continue;
      const artifact = step.with.name;
      assert.ok(!seen.has(artifact), `${name}: ${artifact} uploaded twice`);
      seen.add(artifact);
      assert.ok(
        /matrix\.leg == '/.test(step.if ?? "") ||
          /steps\.(count|authoring)-/.test(step.if ?? "") ||
          artifact.includes("${{ matrix.leg }}"),
        `${name}: ${artifact} is uploaded by every leg under one name`,
      );
    }
  }
});

test("#5085: `ci` needs every other job except the WARN batch and reads its result in one class", () => {
  const { ci, ...jobs } = workflow.jobs;
  const needed = Object.keys(jobs)
    .filter((name) => name !== "guards-warn")
    .sort();
  assert.deepEqual([...ci.needs].sort(), needed);
  const { UNCONDITIONAL, PATH_GATED } = ci.steps.find(
    (s) => s.name === "Aggregate",
  ).env;
  const listed = (text) =>
    [...text.matchAll(/^([\w-]+)=/gm)].map((m) => m[1]).sort();
  const gated = needed.filter((name) => jobs[name].if);
  assert.deepEqual(listed(PATH_GATED), gated);
  assert.deepEqual(
    listed(UNCONDITIONAL),
    needed.filter((name) => !gated.includes(name)),
  );
});
