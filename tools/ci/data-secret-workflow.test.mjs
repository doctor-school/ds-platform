// Issue #4068: data-secret.yml, the data-box secret rotation on the release path
// (spec §5 «Data-prod verbs.» → secret-apply).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

import { parse } from "yaml";

const read = (name) =>
  readFileSync(
    new URL(`../../.github/workflows/${name}`, import.meta.url),
    "utf8",
  );
const wf = parse(read("data-secret.yml"));
const job = wf.jobs["data-secret"];
const step = (name) => job.steps.find((s) => s.name === name);

it("4068: one rotation at a time in a group of its own — never the release's, whose one pending run it could cancel — in Environment production", () => {
  assert.deepEqual(wf.concurrency, {
    group: "data-secret",
    "cancel-in-progress": false,
  });
  assert.notEqual(
    wf.concurrency.group,
    parse(read("deploy-prod.yml")).concurrency.group,
  );
  assert.deepEqual(job.environment, { name: "production", deployment: false });
  assert.deepEqual(wf.permissions, { contents: "read" });
});

it("4068: apply needs the owner's word, a full SHA and one base64 ciphertext line — and echoes none of them back", () => {
  const check = step("Check the inputs");
  assert.match(check.run, /owner_quote is empty/);
  assert.match(check.run, /\^\[0-9a-f\]\{40\}\$/);
  assert.match(check.run, /\^\[A-Za-z0-9\+\/\]\+=\{0,2\}\$/);
  assert.doesNotMatch(
    check.run,
    /echo[^\n]*\$(CIPHERTEXT|OWNER_QUOTE)\b(?!\})/,
  );
  assert.equal(job.steps.indexOf(check), 0, "the first step");
});

it("4068: no workflow secret or input carries a data-box value: the ssh keys and the host key only", () => {
  const text = read("data-secret.yml");
  assert.deepEqual([...new Set(text.match(/secrets\.[A-Z_]+/g))].sort(), [
    "secrets.PROD_READ_SSH_KEY",
    "secrets.PROD_SSH_KEY",
    "secrets.PROD_SSH_KNOWN_HOSTS",
  ]);
  assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), [
    "box",
    "action",
    "sha",
    "owner_quote",
    "ciphertext",
  ]);
});

it("4068: apply calls only the relay verbs, closes the attempt with finish and always removes the key", () => {
  const apply = step("Apply, poll and close the rotation");
  assert.equal(apply.if, "inputs.action == 'apply'");
  const verbs = [...apply.run.matchAll(/box "\$BOX-([a-z-]+) prod/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(verbs, ["secret-apply", "secret-status", "secret-finish"]);
  assert.match(
    apply.run,
    /node tools\/deploy\/data-secret\.mjs verdict --box "\$BOX" "\$SHA"/,
  );
  assert.match(
    step("Print the intake certificate").run,
    /"\$BOX-secret-recipient prod"/,
  );
  assert.equal(step("Remove the ssh key").if, "always()");
});

it("4554: a successful apply re-bundles the recovery keys and then checks them in the same run; no other action reaches them", () => {
  const custody = parse(read("recovery-custody.yml"));
  const bundle = wf.jobs["recovery-bundle"];
  const check = wf.jobs["recovery-check"];
  for (const [called, needs, verb] of [
    [bundle, "data-secret", "recovery-bundle"],
    [check, "recovery-bundle", "recovery-check"],
  ]) {
    assert.ok(called, verb);
    assert.equal(called.uses, "./.github/workflows/recovery-custody.yml", verb);
    // `needs` alone gates on success: a failed or skipped apply skips both.
    assert.equal(called.needs, needs, verb);
    assert.equal(called.if, "inputs.action == 'apply'", verb);
    assert.deepEqual(called.with, { verb }, verb);
    // #4933: a called workflow gets only the secrets its caller passes, an Environment
    // secret included. By name, never `inherit`, which hands over every repo secret.
    assert.deepEqual(
      called.secrets,
      { PROD_READ_SSH_KEY: "${{ secrets.PROD_READ_SSH_KEY }}" },
      verb,
    );
  }
  assert.deepEqual(Object.keys(wf.jobs), [
    "data-secret",
    "recovery-bundle",
    "recovery-check",
  ]);
  // The called workflow's group must differ from the caller's, or the call waits
  // on the run that holds it.
  assert.notEqual(custody.concurrency.group, wf.concurrency.group);
});

it("4153: one `box` input picks the box — data (the default) or api — and reaches the verbs only as the BOX env of the two ssh steps", () => {
  const box = wf.on.workflow_dispatch.inputs.box;
  assert.deepEqual(
    {
      type: box.type,
      default: box.default,
      options: box.options,
      required: box.required,
    },
    {
      type: "choice",
      default: "data",
      options: ["data", "api"],
      required: true,
    },
  );
  for (const name of [
    "Print the intake certificate",
    "Apply, poll and close the rotation",
  ]) {
    assert.equal(step(name).env.BOX, "${{ inputs.box }}", name);
    assert.doesNotMatch(
      step(name).run,
      /\$\{\{/,
      `${name}: no expression in the script`,
    );
  }
});
