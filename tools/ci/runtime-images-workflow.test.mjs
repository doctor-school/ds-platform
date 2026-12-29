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
import { GOLDEN_SUBJECT_ENV_VARS } from "../staging/idp.mjs";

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
  assert.deepEqual(plan(pr()), { push: "false", sha: HEAD, ref: "pr/7", prefix: "pr/", "boot-in-build": "false" });
  assert.deepEqual(plan(pr({ PR_IMAGES_LABELED: "true" })), {
    push: "true",
    sha: HEAD,
    ref: "pr/7",
    prefix: "pr/",
    "boot-in-build": "false",
  });
  // A fork PR never logs in, labelled or not.
  assert.equal(plan(pr({ PR_HEAD_REPO: "fork/r", PR_IMAGES_LABELED: "true" })).push, "false");
  // A push to main (called by main-candidate.yml, #5127) always pushes.
  assert.equal(plan({ EVENT: "push", GIT_REF: "refs/heads/main", SHA }).push, "true");
});

it("an unpushed run records no images manifest, so a pr-slot finds nothing to pull", () => {
  // The refusal that names the label (registry.mjs resolveRecordedImages) relies on it.
  assert.equal(
    workflow.jobs.images.if,
    "needs.plan.outputs.push == 'true' && needs.plan.outputs.boot-in-build != 'true'",
  );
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
    "${{ needs.plan.outputs.push == 'true' && 'type=image,push=true,rewrite-timestamp=true' || format('type=docker,dest={0}/image-{1}.tar,rewrite-timestamp=true', runner.temp, matrix.image) }}",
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
  // The build job makes the same pulls after its build (5178); one takes 3-6 min.
  assert.ok(worst <= (workflow.jobs.build["timeout-minutes"] - 30) * 60, `${worst} s`);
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

// --- #5178: no second wait for a machine between the build and the converge ---------

const main = { EVENT: "push", GIT_REF: "refs/heads/main", SHA };
const IMAGES = ["api", "api-migrate", "portal", "admin", "doctor", "login"];

it("5178: a PR head is never booted in the job that holds the push token; main and a hotfix are", () => {
  assert.equal(plan(main)["boot-in-build"], "true");
  assert.equal(plan({ ...main, GIT_REF: "refs/heads/hotfix/7-x" })["boot-in-build"], "true");
  assert.equal(plan({ ...main, EVENT: "workflow_dispatch", GIT_REF: "refs/heads/feat/7-x" })["boot-in-build"], "false");
  for (const over of [{}, { PR_IMAGES_LABELED: "true" }, { PR_HEAD_REPO: "fork/r" }])
    assert.equal(plan(pr(over))["boot-in-build"], "false");

  const { build, verify, images } = workflow.jobs;
  assert.equal(
    build.env.APP,
    "${{ needs.plan.outputs.boot-in-build == 'true' && matrix.image || '' }}",
  );
  // Every step of the build job that starts an image or code of the tree asks for APP.
  const runs = build.steps.filter((s) => /docker (run|build|load|pull|exec)|\bnode /.test(s.run ?? ""));
  assert.equal(runs.length, 4, runs.map((s) => s.name).join());
  for (const s of runs) assert.match(String(s.if), /env\.APP/, s.name);
  // And nothing after the build waits on `main`.
  assert.equal(verify.if, "needs.plan.outputs.boot-in-build != 'true'");
  assert.match(images.if, /boot-in-build != 'true'/);
});

it("5178: both jobs boot an image by the very same steps", () => {
  const names = (job) => workflow.jobs[job].steps.map((s) => s.name);
  const first = "Load the built images";
  const last = "Stop isolated containers";
  const checks = (job) => {
    const all = names(job);
    return workflow.jobs[job].steps.slice(all.indexOf(first), all.indexOf(last) + 1);
  };
  assert.ok(checks("verify").length >= 9);
  assert.deepEqual(checks("build"), checks("verify"));
  assert.equal(workflow.jobs.verify.env.APP, "${{ matrix.app }}");
  assert.deepEqual(
    workflow.jobs.build.strategy.matrix.include.map((m) => m.image).sort(),
    [...workflow.jobs.verify.strategy.matrix.app].sort(),
  );
});

it("5178: the digest that is recorded is the one that was booted", () => {
  const names = workflow.jobs.build.steps.map((s) => s.name);
  const at = (name) => {
    assert.ok(names.includes(name), name);
    return names.indexOf(name);
  };
  // Pushed, noted, pulled back by that note, booted, and only then uploaded.
  assert.ok(at("Record the pushed digest") < at("Load the built images"));
  assert.ok(at("Verify runtime-fs routes answer 200 from the image") < at("Upload digest"));
  assert.ok(at("Upload the migrate digest") < at("Is every image booted?"));
  for (const name of ["Upload digest", "Upload the migrate digest"])
    assert.doesNotMatch(String(stepOf("build", name).if), /always|failure/, "a failed check uploads no digest");

  const dir = mkdtempSync(join(tmpdir(), "runtime-images-digest-"));
  try {
    const res = spawnSync("bash", ["-e", "-c", stepOf("build", "Record the pushed digest").run], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env, REGISTRY: "reg", PREFIX: "", IMAGE: "api", DIGEST: "sha256:a", MIGRATE_DIGEST: "sha256:b",
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(readFileSync(join(dir, "digests/api"), "utf8"), "reg/api@sha256:a\n");
    assert.equal(readFileSync(join(dir, "digests/api-migrate"), "utf8"), "reg/api-migrate@sha256:b\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The step of the job that ends last, against the digests uploaded so far. */
function everyImage(uploaded, { broken = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "runtime-images-last-"));
  try {
    writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\n${broken ? "exit 1" : ""}\ncase " ${uploaded.join(" ")} " in *" \${2##*name=digest-} "*) echo 1;; *) echo 0;; esac\n`, { mode: 0o755 });
    writeFileSync(join(dir, "sleep"), "#!/usr/bin/env bash\n", { mode: 0o755 });
    const output = join(dir, "out");
    writeFileSync(output, "");
    const res = spawnSync("bash", ["-e", "-c", stepOf("build", "Is every image booted?").run], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GITHUB_ENV: output, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1" },
    });
    if (!broken) assert.equal(res.status, 0, res.stderr);
    return { status: res.status, complete: readFileSync(output, "utf8").includes("ALL_BOOTED=true"), out: res.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("5178: the manifest is written by the job that sees every digest, and by no job before it", () => {
  assert.equal(everyImage(IMAGES).complete, true);
  for (const missing of IMAGES) {
    const { complete, out } = everyImage(IMAGES.filter((i) => i !== missing));
    assert.equal(complete, false, missing);
    assert.match(out, new RegExp(` ${missing}$`, "m"));
  }
  const write = stepOf("build", "Write images-<sha>.json");
  assert.deepEqual(write, stepOf("images", "Write images-<sha>.json"), "one shape for main and a PR");
  assert.match(write.if, /env\.ALL_BOOTED == 'true'/);
  assert.match(stepOf("build", "The manifest is recorded").if, /steps\.manifest\.outcome == 'failure'/);
});

it("5178: a build job of a pull request writes no manifest; its `images` job does", () => {
  const { build, images } = workflow.jobs;
  const holds = (step, env) =>
    new Function("env", `return ${step.if}`)({ APP: "", ALL_BOOTED: "", ...env });
  const at = build.steps.findIndex((s) => s.name === "Is every image booted?");
  const shared = build.steps.slice(at + 1, at + 4);
  assert.deepEqual(shared, images.steps);
  for (const step of shared) {
    assert.equal(holds(step, {}), false, "a PR's build job, or one that is not the last");
    assert.equal(holds(step, { APP: "api", ALL_BOOTED: "true" }), true);
    assert.equal(holds(step, images.env), true);
  }
});

it("5178: an image that travels as a tar has one file name where it is written, uploaded and loaded", () => {
  const fill = (text, image) => {
    const [, format, args] = /format\('type=docker,dest=([^,]+),[^']*', ([^)]+)\)/.exec(text);
    const values = args.split(",").map((a) => (a.trim() === "runner.temp" ? "/tmp" : image));
    return format.replace(/\{(\d)\}/g, (_, i) => values[i]);
  };
  const path = (step, image) =>
    step.with.path.replace("${{ runner.temp }}", "/tmp").replace("${{ matrix.image }}", image);
  const written = (ids, image) =>
    ids.map((id) => fill(workflow.jobs.build.steps.find((s) => s.id === id).with.outputs, image));
  const own = stepOf("build", "Upload image tar (no push)");
  const migrate = stepOf("build", "Upload the migrate image tar (no push)");
  const load = stepOf("verify", "Load the built images").run;
  const reads = (image) =>
    `/tmp/${/docker load -i "tars\/image-\$image\/([^"]+)"/.exec(load)[1].replace("$image", image)}`;
  for (const image of ["api", "portal", "admin", "doctor", "login"]) {
    assert.deepEqual(written(["build", "build-again"], image), [path(own, image), path(own, image)]);
    assert.equal(path(own, image), reads(image));
  }
  for (const file of written(["build-migrate", "build-migrate-again"], "api"))
    assert.equal(file, path(migrate, "api"));
  assert.equal(path(migrate, "api"), reads("api-migrate"));
  assert.equal(migrate.with.name, stepOf("verify", "Download migrate image tar").with.name);
});

it("5178: an artifact list that cannot be read fails the job, so a re-run of the failed jobs repairs it", () => {
  const { status, out } = everyImage(IMAGES, { broken: true });
  assert.equal(status, 1);
  assert.match(out, /::error::the list of digests cannot be read/);
});

it("5178: a failed push of the migrate image is tried once more with the same inputs", () => {
  const [first, again] = ["build-migrate", "build-migrate-again"].map((id) =>
    workflow.jobs.build.steps.find((s) => s.id === id),
  );
  assert.deepEqual(again.with, first.with);
  assert.equal(first.with.target, "migrate");
  assert.equal(first.with.labels, buildStep.with.labels);
  assert.equal(first.if, "matrix.image == 'api'");
});

it("the seed check names every golden account of the catalogue", () => {
  const { run } = stepOf("build", "Seed the golden dataset from the migrate image");
  const keys = run.match(/for key in ([\s\S]*?); do/)[1].split(/[\s\\]+/).filter(Boolean);
  assert.deepEqual(keys.map((key) => `DS_GOLDEN_SUB_${key}`).sort(), [...GOLDEN_SUBJECT_ENV_VARS].sort());
  assert.match(run, new RegExp(`"\\$seeded" != ${keys.length} `));
});
