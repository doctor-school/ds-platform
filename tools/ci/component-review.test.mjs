import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { parse, parseAllDocuments } from "yaml";

import { lockedPackages } from "./component-review.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

it("adds a read-only review to the scheduled audit, even when the registry fails", () => {
  const { jobs } = parse(read(".github/workflows/pnpm-audit.yml"));
  const review = jobs.audit.steps.at(-1);
  assert.match(
    review.run,
    /^node tools\/ci\/component-review\.mjs >> "\$GITHUB_STEP_SUMMARY"/,
  );
  assert.equal(review.if, "!cancelled()");
});

it("matches the YAML parser across all lockfile documents and includes both infrastructure reference forms", () => {
  const run = spawnSync(process.execPath, ["tools/ci/component-review.mjs"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const keys = parseAllDocuments(read("pnpm-lock.yaml")).flatMap((doc) =>
    Object.keys(doc.toJS().packages),
  );
  assert.deepEqual(
    run.stdout
      .split("<details>")[1]
      .split("\n")
      .filter((line) => line.startsWith("- `"))
      .map((line) => line.slice(3, -1)),
    [...new Set(keys)].sort(),
  );
  assert.match(run.stdout, /pgvector\/pgvector:[\w.-]+@sha256:[\da-f]{64}/);
  assert.match(run.stdout, /redis:[\w.-]+@sha256:[\da-f]{64}/);
  assert.match(run.stdout, /caddy:[\w.-]+/);
  assert.match(run.stdout, /timeweb-cloud\/timeweb-cloud@[\d.]+/);
  assert.doesNotMatch(run.stdout, /zitadel\//i);
  assert.ok(Buffer.byteLength(run.stdout) < 1024 * 1024);
});

it("rejects missing or malformed resolutions instead of rendering untrusted text", () => {
  const doc = (key) =>
    "---\nlockfileVersion: '9.0'\npackages:\n  " +
    key +
    ":\n    resolution: {}\nsnapshots:\n";
  assert.deepEqual(
    lockedPackages(doc("'@a/b@1.0.0'") + doc("b@2.0.0-beta.1")),
    ["@a/b@1.0.0", "b@2.0.0-beta.1"],
  );
  for (const broken of [
    "",
    doc("b@^1"),
    doc("x`[foo](bar)@1.0.0"),
    doc("x@1.0.0") + "---\npackages: {}\n",
  ])
    assert.throws(() => lockedPackages(broken));
});
