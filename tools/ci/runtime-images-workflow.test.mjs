// runtime-images.yml contract (#3701): the registry has a fixed quota and reclaims a
// deleted manifest's bytes only at the provider's nightly GC, so what one day of runs
// uploads is the binding constraint (infra/deploy/README.md → Container registry).
// Two mechanisms keep it bounded: reproducible layers (an image-neutral commit
// re-uploads nothing; the API Dockerfile's `pnpm deploy` trees are part of that) and
// PR images pushed only on demand (the `stage-slot` label).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";

import { parse } from "yaml";

import { PR_IMAGES_LABEL } from "../deploy/lib/registry.mjs";

const workflow = parse(
  readFileSync(new URL("../../.github/workflows/runtime-images.yml", import.meta.url), "utf8"),
);
const buildStep = workflow.jobs.build.steps.find((step) => step.id === "build");

/** Runs the `plan` step's shell with `env` and returns its step outputs. */
function plan(env) {
  const step = workflow.jobs.plan.steps.find((s) => s.id === "plan");
  const dir = mkdtempSync(join(tmpdir(), "runtime-images-plan-"));
  const output = join(dir, "out");
  try {
    const res = spawnSync("bash", ["-c", step.run], {
      env: { ...process.env, GITHUB_OUTPUT: output, ...env },
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SHA = "a".repeat(40);
const HEAD = "b".repeat(40);
const pr = (overrides) => ({
  EVENT: "pull_request",
  GIT_REF: "refs/pull/7/merge",
  SHA,
  PR_NUMBER: "7",
  PR_HEAD_SHA: HEAD,
  PR_HEAD_REPO: "o/r",
  REPO: "o/r",
  PR_IMAGES_LABELED: "false",
  ...overrides,
});

it("the label the slot tooling names is the label the workflow reads", () => {
  assert.equal(PR_IMAGES_LABEL, "stage-slot");
  assert.equal(
    workflow.jobs.plan.steps[0].env.PR_IMAGES_LABELED,
    `\${{ contains(github.event.pull_request.labels.*.name, '${PR_IMAGES_LABEL}') }}`,
  );
});

it("an internal PR pushes pr/* images only while it carries the stage-slot label", () => {
  assert.deepEqual(plan(pr()), { push: "false", sha: HEAD, ref: "pr/7", prefix: "pr/" });
  assert.deepEqual(plan(pr({ PR_IMAGES_LABELED: "true" })), {
    push: "true",
    sha: HEAD,
    ref: "pr/7",
    prefix: "pr/",
  });
  // A fork PR never logs in, labelled or not.
  assert.equal(plan(pr({ PR_HEAD_REPO: "fork/r", PR_IMAGES_LABELED: "true" })).push, "false");
  // A push to main (called by main-candidate.yml, #5127) always pushes.
  assert.equal(plan({ EVENT: "push", GIT_REF: "refs/heads/main", SHA }).push, "true");
});

it("an unpushed run records no images manifest, so a pr-slot finds nothing to pull", () => {
  // The refusal that names the label (registry.mjs resolveRecordedImages) relies on it.
  assert.equal(workflow.jobs.images.if, "needs.plan.outputs.push == 'true'");
});

it("adding the label starts a pushing run for the current head; any other label starts nothing", () => {
  const types = workflow.on.pull_request.types;
  for (const type of ["opened", "synchronize", "reopened", "labeled"]) assert.ok(types.includes(type), type);
  // An unrelated label (e.g. the track:* pr-track-sync adds right after open) must
  // neither run the build again nor cancel the head's in-progress run: it takes a
  // group of its own and its plan is skipped.
  assert.equal(
    workflow.jobs.plan.if,
    `github.event.action != 'labeled' || github.event.label.name == '${PR_IMAGES_LABEL}'`,
  );
  assert.equal(
    workflow.concurrency.group,
    "${{ github.event_name == 'pull_request' && (github.event.action != 'labeled' || github.event.label.name == 'stage-slot') && format('runtime-images-pr-{0}', github.event.pull_request.number) || github.event_name == 'pull_request' && format('runtime-images-pr-label-{0}', github.run_id) || 'registry-images' }}",
  );
});

it("layers are reproducible: a constant SOURCE_DATE_EPOCH and rewritten file timestamps", () => {
  // Constant, never the commit time — otherwise every rebuilt layer still differs.
  assert.equal(String(workflow.jobs.build.env.SOURCE_DATE_EPOCH), "0");
  // Both exporters (registry push and the verify tar) rewrite the timestamps; the
  // push goes through `outputs`, so `push:` stays off rather than adding a second exporter.
  assert.equal(
    buildStep.with.outputs,
    "${{ needs.plan.outputs.push == 'true' && 'type=image,push=true,rewrite-timestamp=true' || format('type=docker,dest={0}/image.tar,rewrite-timestamp=true', runner.temp) }}",
  );
  assert.equal(buildStep.with.push, undefined);
});

it("every `pnpm deploy` tree drops .modules.yaml, the one file pnpm writes in a per-run order", () => {
  // Measured on PR #3704: two builds of identical content differed in exactly this
  // file (its hoisted-dependency map is written in resolution order), which re-stored
  // the whole node_modules layer of api and api-migrate. Nothing in either image
  // reads it: node resolves through node_modules, `pnpm run` does not verify it.
  const dockerfile = readFileSync(new URL("../../apps/api/Dockerfile", import.meta.url), "utf8");
  const deploys = dockerfile.split("\n").filter((line) => /^RUN pnpm .*\bdeploy\b/.test(line));
  assert.equal(deploys.length, 2);
  for (const line of deploys) {
    const target = line.match(/--legacy (\S+)/)[1];
    assert.ok(line.endsWith(`&& rm ${target}/node_modules/.modules.yaml`), line);
  }
});

it("5143: the migration image proves pnpm starts offline from its deploy directory", () => {
  const dockerfile = readFileSync(new URL("../../apps/api/Dockerfile", import.meta.url), "utf8");
  const migrate = dockerfile.split("FROM base AS migrate\n")[1].split("\nFROM ")[0];
  assert.match(migrate, /WORKDIR \/migrate\/apps\/api\nRUN --network=none COREPACK_ENABLE_NETWORK=0 pnpm --version\nCMD \["pnpm", "run", "drizzle:migrate:ci"\]/);
});

// #4099: a lost connection to the registry does not turn the build red.
const stepOf = (job, name) => workflow.jobs[job].steps.find((s) => s.name === name);

/**
 * Runs a step as GitHub does (`bash -e`) with `docker` failing its first `failures`
 * login / pull calls; `sleep` records its argument.
 */
function runWithRegistry(step, { failures, env = {}, stubs: extra = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "runtime-images-registry-"));
  try {
    const stubs = join(dir, "stubs");
    mkdirSync(stubs);
    mkdirSync(join(dir, "digests"));
    writeFileSync(join(dir, "digests/portal"), "registry/portal@sha256:0\n");
    writeFileSync(join(dir, "failures"), String(failures));
    writeFileSync(join(dir, "calls"), "");
    const stub = (name, body) => {
      writeFileSync(join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(stubs, name), 0o755);
    };
    stub("sleep", "true");
    for (const [name, body] of Object.entries(extra)) stub(name, body);
    stub(
      "docker",
      [
        'case $1 in login) echo "$* < $(cat)" >> calls ;; pull) echo "$*" >> calls ;; image) echo ds-runtime:x; exit 0 ;; *) exit 0 ;; esac',
        "n=$(cat failures)",
        'if [ "$n" -gt 0 ]; then echo $((n - 1)) > failures; echo "net/http: TLS handshake timeout" >&2; exit 1; fi',
        "echo ok",
      ].join("\n"),
    );
    const res = spawnSync("bash", ["-e", "-c", step.run], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        ...workflow.env,
        ...env,
        PATH: `${stubs}${delimiter}${process.env.PATH}`,
      },
    });
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
    return { status: res.status, out: res.stdout + res.stderr, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LOAD = { APP: "portal", PUSH: "true" };
const REGISTRY_STEPS = [
  ["push login", stepOf("build", "Log in to the registry (push)"), { REGISTRY_TOKEN: "t0ken" }],
  ["pull login", stepOf("verify", "Log in to the registry (pull only)"), { REGISTRY_TOKEN: "t0ken" }],
  ["docker pull", stepOf("verify", "Load the built images"), LOAD],
];

for (const [name, step, env] of REGISTRY_STEPS) {
  it(`4099: the ${name} survives three lost connections, each logged`, () => {
    const r = runWithRegistry(step, { failures: 3, env });
    assert.equal(r.status, 0, r.out);
    assert.equal(r.calls.length, 4);
    assert.equal(new Set(r.calls).size, 1, "every attempt is the same call");
    assert.equal(r.out.match(/attempt \d of 4 failed/g).length, 3);
    if (env.REGISTRY_TOKEN) {
      assert.match(r.calls[0], /^login \S+ -u ds-platform --password-stdin < t0ken$/);
      assert.doesNotMatch(r.out, /t0ken/);
    }
  });

  it(`4099: the ${name} fails with one readable reason when the registry stays down`, () => {
    const r = runWithRegistry(step, { failures: 99, env });
    assert.notEqual(r.status, 0);
    assert.equal(r.calls.length, 4);
    const errors = r.out.match(/^::error::.*$/gm);
    assert.equal(errors.length, 1, r.out);
    assert.match(errors[0], /failed 4 times: net\/http: TLS handshake timeout/);
  });
}

it("4099: a registry that never answers fails the pull with that reason", () => {
  const r = runWithRegistry(stepOf("verify", "Load the built images"), {
    failures: 0,
    env: LOAD,
    stubs: { timeout: 'echo "x: Pulling fs layer"; exit 124' },
  });
  assert.notEqual(r.status, 0);
  const errors = r.out.match(/^::error::.*$/gm);
  assert.deepEqual(errors, [
    "::error::docker pull of portal failed 4 times: no answer within the time limit",
  ]);
});

it("4099: the longest login and pulls leave the verify job time for its checks", () => {
  const login = Number(workflow.env.REGISTRY_RETRY.match(/timeout (\d+) docker login/)[1]);
  const [, kill, pull] = stepOf("verify", "Load the built images")
    .run.match(/timeout -k (\d+) (\d+) docker pull/)
    .map(Number);
  const pauses = 5 + 20 + 45;
  // `api` pulls two images.
  const worst = 4 * login + pauses + 2 * (4 * (pull + kill) + pauses);
  // The other steps of verify (api) take about 2 min.
  assert.ok(worst <= (workflow.jobs.verify["timeout-minutes"] - 5) * 60, `${worst} s`);
});

it("4099: each job holds only its own token and logs out whatever happened", () => {
  for (const [job, name, secret] of [
    ["build", "Log in to the registry (push)", "REGISTRY_PUSH_TOKEN"],
    ["verify", "Log in to the registry (pull only)", "REGISTRY_PULL_TOKEN"],
  ]) {
    assert.deepEqual(stepOf(job, name).env, { REGISTRY_TOKEN: `\${{ secrets.${secret} }}` });
    const text = JSON.stringify(workflow.jobs[job]);
    assert.deepEqual([...new Set(text.match(/secrets\.\w+/g))], [`secrets.${secret}`]);
    const last = workflow.jobs[job].steps.at(-1);
    assert.match(last.run, /^docker logout/);
    assert.equal(last.if, "always() && needs.plan.outputs.push == 'true'");
  }
});

it("4099: a failed push is tried once more with the same inputs; a build without a push is not", () => {
  const steps = workflow.jobs.build.steps;
  const again = steps.find((s) => s.id === "build-again");
  assert.equal(buildStep["continue-on-error"], "${{ needs.plan.outputs.push == 'true' }}");
  assert.equal(again.if, "steps.build.outcome == 'failure' && needs.plan.outputs.push == 'true'");
  assert.equal(again["continue-on-error"], undefined, "the second failure is the job's");
  assert.equal(again.uses, buildStep.uses);
  assert.deepEqual(again.with, buildStep.with);
  assert.equal(
    stepOf("build", "Record the pushed digest").env.DIGEST,
    "${{ steps.build-again.outputs.digest || steps.build.outputs.digest }}",
  );
});

it("4099: the digests outlive a weekend, so a failed-jobs rerun still finds them", () => {
  assert.equal(stepOf("build", "Upload digest").with["retention-days"], 7);
  assert.equal(stepOf("build", "Upload image tar (no push)").with["retention-days"], 1);
});
