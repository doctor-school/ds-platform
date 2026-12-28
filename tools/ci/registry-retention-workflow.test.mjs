import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const workflows = new URL("../../.github/workflows/", import.meta.url);
const read = (name) => readFileSync(new URL(name, workflows), "utf8");
const writers = ["registry-retention.yml", "runtime-images.yml"];
const lock = {
  group: "registry-images",
  queue: "max",
  "cancel-in-progress": false,
};

// runtime-images.yml: main / hotfix / dispatch runs hold the lock; a pull_request run
// takes a per-PR cancelling group (#3561) and is safe outside the lock only because
// its digests are unique to one head (the revision label below). A `labeled` event for
// any label but `stage-slot` builds nothing and takes a group of its own (#3701).
const publisherConcurrency = {
  group:
    "${{ github.event_name == 'pull_request' && (github.event.action != 'labeled' || github.event.label.name == 'stage-slot') && format('runtime-images-pr-{0}', github.event.pull_request.number) || github.event_name == 'pull_request' && format('runtime-images-pr-label-{0}', github.run_id) || 'registry-images' }}",
  queue: "${{ github.event_name == 'pull_request' && 'single' || 'max' }}",
  "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
};
const expected = {
  "registry-retention.yml": lock,
  "runtime-images.yml": publisherConcurrency,
};

it("retention and every non-PR publisher run hold the same workflow-wide queued lock", () => {
  // A job-level lock would leave the snapshot, verification or manifest outside
  // the critical section; a ref-dependent group would not exclude other runs.
  for (const name of writers) {
    assert.deepEqual(parse(read(name)).concurrency, expected[name], name);
  }
});

it("a PR image run outside the lock builds digests unique to its head (#3144)", () => {
  // Without the head SHA in the image config an image-neutral push re-tags the old
  // head's digest, which a concurrent retention run may be deleting.
  const build = parse(read("runtime-images.yml")).jobs.build.steps.find(
    (step) => step.id === "build",
  );
  assert.equal(
    build.with.labels,
    "${{ github.event_name == 'pull_request' && format('org.opencontainers.image.revision={0}', needs.plan.outputs.sha) || '' }}",
  );
});

it("every workflow holding the registry write/delete token participates in the lock", () => {
  const named = readdirSync(fileURLToPath(workflows))
    .filter((name) => /\.ya?ml$/.test(name))
    .filter((name) => read(name).includes("secrets.REGISTRY_PUSH_TOKEN"));
  // main-candidate.yml only hands the token to the job that calls runtime-images.yml,
  // whose own lock takes effect in a called run (#5127): it runs no step of its own.
  const caller = parse(read("main-candidate.yml"));
  const passes = Object.values(caller.jobs).filter((job) =>
    JSON.stringify(job).includes("REGISTRY_PUSH_TOKEN"),
  );
  assert.deepEqual(
    passes.map((job) => [job.uses, job.steps]),
    [["./.github/workflows/runtime-images.yml", undefined]],
  );
  const tokenHolders = named
    .filter((name) => name !== "main-candidate.yml")
    .sort();
  // Adding a writer requires explicitly extending the shared critical section.
  assert.deepEqual(tokenHolders, writers);
  for (const name of tokenHolders) {
    assert.deepEqual(parse(read(name)).concurrency, expected[name], name);
  }
});

it("the read-only Timeweb token reaches only the retention prune step (#3724)", () => {
  const holders = readdirSync(fileURLToPath(workflows))
    .filter((name) => /\.ya?ml$/.test(name))
    .filter((name) => read(name).includes("secrets.TWC_READ_TOKEN"))
    .sort();
  assert.deepEqual(holders, ["registry-retention.yml"]);
  const workflow = parse(read("registry-retention.yml"));
  assert.equal(workflow.env?.TWC_READ_TOKEN, undefined, "workflow env");
  const job = workflow.jobs.retention;
  assert.equal(job.env?.TWC_READ_TOKEN, undefined, "job env");
  const steps = job.steps.filter((step) =>
    JSON.stringify(step).includes("TWC_READ_TOKEN"),
  );
  assert.equal(steps.length, 1);
  assert.equal(steps[0].name, "Plan and prune");
  assert.equal(steps[0].run, "node tools/deploy/registry-retention.mjs");
  assert.equal(steps[0].env.TWC_READ_TOKEN, "${{ secrets.TWC_READ_TOKEN }}");
});

it("5127: prunes after every Main candidate run that started, green or red, and not after one replaced while it waited", () => {
  const wf = parse(read("registry-retention.yml"));
  assert.deepEqual(wf.on.workflow_run, {
    workflows: ["Main candidate", "Runtime images"],
    types: ["completed"],
    branches: ["main"],
  });
  assert.equal(parse(read("main-candidate.yml")).name, "Main candidate");
  assert.equal(parse(read("runtime-images.yml")).name, "Runtime images");
  const runs = (conclusion, ref = "refs/heads/main") =>
    new Function("github", `return ${wf.jobs.retention.if}`)({
      ref,
      event: { workflow_run: { conclusion } },
    });
  // `undefined`: the schedule and a dispatch carry no workflow_run.
  for (const conclusion of ["success", "failure", undefined])
    assert.equal(runs(conclusion), true, conclusion);
  assert.equal(runs("cancelled"), false);
  assert.equal(runs("success", "refs/heads/fix/1-x"), false);
});

it("3752/3654: reads the waiting or running Main candidate and Deploy prod runs (actions: read), writes nothing", () => {
  const wf = parse(read("registry-retention.yml"));
  assert.deepEqual(wf.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
    deployments: "read",
    statuses: "read",
  });
});
