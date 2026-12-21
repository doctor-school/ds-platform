// Issue #4932: zitadel-restore.yml, the restore of the IdP database over the write key.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

import { parse } from "yaml";

const read = (file) =>
  readFileSync(
    new URL(`../../.github/workflows/${file}`, import.meta.url),
    "utf8",
  );
const wf = parse(read("zitadel-restore.yml"));
const job = wf.jobs["zitadel-restore"];
const step = (name) => job.steps.find((s) => s.name === name);
const BASH =
  process.platform === "win32"
    ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe")
    : "bash";

/** The input check as the runner runs it; its exit and the stamp it hands on. */
function check({ OWNER_QUOTE = "go", ...inputs }) {
  const dir = mkdtempSync(join(tmpdir(), "zitadel-wf-"));
  const output = join(dir, "out").replaceAll("\\", "/");
  writeFileSync(output, "");
  const event = join(dir, "event.json").replaceAll("\\", "/");
  writeFileSync(
    event,
    JSON.stringify({ inputs: { owner_quote: OWNER_QUOTE } }),
  );
  const r = spawnSync(BASH, ["--noprofile", "--norc", "-eo", "pipefail"], {
    input: job.steps[0].run,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_OUTPUT: output,
      GITHUB_EVENT_PATH: event,
      ACTION: "restore",
      SHA: "a".repeat(40),
      NUMBER: "1",
      TARGET: "2026-12-21T08:17:59.510Z",
      ...inputs,
    },
  });
  const stamp = readFileSync(output, "utf8").trim();
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, stamp, log: r.stdout + r.stderr };
}

it("4932: the owner's words never reach the public log: no step env holds them, the check prints their length", () => {
  assert.doesNotMatch(
    JSON.stringify(wf.jobs) + wf["run-name"] + JSON.stringify(wf.env),
    /(inputs|github\.event)[^}]*owner_quote *\}\}/,
  );
  const { status, log } = check({ OWNER_QUOTE: "go $(id) `id`" });
  assert.equal(status, 0);
  assert.equal(log.trim(), "owner quote: present (13 chars)");
});

it("4932: shares the box-change group and Environment production, with the ssh key pair as its only secrets", () => {
  assert.deepEqual(wf.concurrency, parse(read("data-secret.yml")).concurrency);
  assert.deepEqual(job.environment, { name: "production", deployment: false });
  assert.deepEqual(wf.permissions, { contents: "read" });
  assert.deepEqual(
    [...new Set(read("zitadel-restore.yml").match(/secrets\.[A-Z_]+/g))].sort(),
    ["secrets.PROD_SSH_KEY", "secrets.PROD_SSH_KNOWN_HOSTS"],
  );
  assert.equal(step("Remove the ssh key").if, "always()");
});

it("4932: the target reaches the box as its stamp, to the microsecond", () => {
  assert.equal(check({}).status, 0);
  assert.equal(check({}).stamp, "stamp=20261221t081759510000z");
  assert.equal(
    check({ TARGET: "2026-12-21T08:17:59Z" }).stamp,
    "stamp=20261221t081759000000z",
  );
  assert.equal(check({ ACTION: "drop", TARGET: "" }).status, 0);
  assert.equal(
    check({ ACTION: "status", TARGET: "", NUMBER: "", OWNER_QUOTE: "" }).status,
    0,
  );
});

it("4932: refuses no owner's word, a short sha, a bad number and any other form of the target", () => {
  for (const bad of [
    { OWNER_QUOTE: "  " },
    { SHA: "abc" },
    { NUMBER: "0" },
    { NUMBER: "zitadel" },
    { TARGET: "" },
    { TARGET: "2026-12-21 08:17:59+00" },
    { TARGET: "2026-12-21T08:17:59.510Z; id" },
  ])
    assert.equal(check(bad).status, 1, JSON.stringify(bad));
});

it("4932: restore starts, polls and closes the attempt through the relay verbs only", () => {
  const { run } = step("Restore, poll and close the attempt");
  assert.deepEqual(
    [...run.matchAll(/box "data-zitadel-([a-z]+) prod/g)].map((m) => m[1]),
    ["restore", "status", "finish"],
  );
  assert.match(
    step("Remove the database").run,
    /"data-zitadel-drop prod \$SHA \$NUMBER"/,
  );
});
