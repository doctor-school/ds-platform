import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { parse } from "yaml";

/**
 * `.github/workflows/main-candidate.yml` (#5127) — one run per push to `main` holds the
 * commit's images, full CI and stage suite. These tests evaluate the workflows'
 * own expressions in the context GitHub gives a called workflow: the caller's.
 */
const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);
const load = (file) => parse(readFileSync(new URL(file, WORKFLOWS), "utf8"));
const caller = load("main-candidate.yml");
const CALLED = {
  images: "runtime-images.yml",
  ci: "ci.yml",
  stage: "stage.yml",
};
const callee = Object.fromEntries(
  Object.entries(CALLED).map(([job, file]) => [job, load(file)]),
);

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);

/** The `github` context of a push to `main`, in the caller and in what it calls. */
const push = (sha, run_id = 1) => ({
  event_name: "push",
  ref: "refs/heads/main",
  workflow: caller.name,
  sha,
  run_id,
  event: {},
});
const evaluate = (e, github) =>
  new Function("github", "inputs", "format", `return ${e}`)(
    github,
    {},
    (f, ...args) => f.replace(/\{(\d)\}/g, (_m, i) => args[i]),
  );
const expr = (text, github) =>
  String(text ?? "").replace(/\$\{\{(.+?)\}\}/g, (_, e) =>
    String(evaluate(e, github)),
  );
const lockOf = (workflow, github) => ({
  group: expr(workflow.concurrency.group, github),
  queue: expr(workflow.concurrency.queue ?? "single", github),
  cancel: expr(workflow.concurrency["cancel-in-progress"], github),
});

/** Whether a job of the caller starts, given the results of the jobs before it. */
const starts = (job, needs, cancelled = false) => {
  const { if: condition, needs: before } = caller.jobs[job];
  const all = [before ?? []].flat();
  assert.deepEqual(Object.keys(needs).sort(), [...all].sort(), job);
  // GitHub adds `success() &&` to a condition that names no status function.
  if (!/\b(?:success|failure|cancelled|always)\(/.test(condition ?? ""))
    return !cancelled && all.every((n) => needs[n].result === "success");
  return new Function(
    "needs",
    "cancelled",
    `return ${condition.replace(/^\$\{\{|\}\}$/g, "")}`,
  )(needs, () => cancelled);
};

describe("main-candidate.yml — one run per main commit", () => {
  it("starts on a push to main only and names the SHA under test", () => {
    assert.equal(caller.name, "Main candidate");
    assert.deepEqual(caller.on, { push: { branches: ["main"] } });
    assert.equal(expr(caller["run-name"], push(A)), `Main candidate ${A}`);
  });

  it("is the only workflow that runs images, CI or the stage suite for a push to main", () => {
    assert.deepEqual(callee.images.on.push, { branches: ["hotfix/**"] });
    assert.equal(callee.ci.on.push, undefined);
    assert.equal(callee.stage.on.push, undefined);
    for (const [job, workflow] of Object.entries(callee)) {
      assert.ok("workflow_call" in workflow.on, job);
      assert.equal(workflow.on.workflow_run, undefined, job);
      assert.ok("workflow_dispatch" in workflow.on, job);
    }
    const callers = readdirSync(WORKFLOWS).filter((f) =>
      Object.values(load(f).jobs).some((j) =>
        Object.values(CALLED).some((file) => j.uses?.endsWith(`/${file}`)),
      ),
    );
    assert.deepEqual(callers, ["main-candidate.yml"]);
  });

  it("4761: images, CI and stage are jobs of one run on one SHA; stage waits for the images, never for CI", () => {
    assert.deepEqual(Object.keys(caller.jobs).sort(), [
      "ci",
      "images",
      "scope",
      "stage",
    ]);
    for (const [job, file] of Object.entries(CALLED)) {
      assert.equal(caller.jobs[job].uses, `./.github/workflows/${file}`);
      assert.equal(caller.jobs[job].concurrency, undefined, job);
      assert.equal(caller.jobs[job].with, undefined, job);
    }
    assert.equal(caller.jobs.images.needs, "scope");
    assert.equal(caller.jobs.ci.needs, undefined);
    assert.equal(caller.jobs.ci.if, undefined);
    assert.equal(caller.jobs.stage.needs, "images");
    // Each part tests the SHA of the run, never a ref that can move on.
    assert.equal(callee.images.jobs.plan.steps[0].env.SHA, "${{ github.sha }}");
    assert.equal(callee.stage.env.SHA, "${{ github.sha }}");
    for (const job of Object.values(callee.ci.jobs))
      for (const s of job.steps ?? [])
        if (s.uses?.startsWith("actions/checkout@"))
          assert.equal(s.with?.ref, undefined);
  });

  it("several pushes in a row keep one running and one waiting run; the newest waits", () => {
    assert.deepEqual(caller.concurrency, {
      group: "main-candidate",
      "cancel-in-progress": false,
    });
    // GitHub's rule for the default `queue: single`: a new run of a busy group waits
    // and replaces the run that waited before it.
    const slot = { running: null, waiting: null, replaced: [] };
    const arrive = (sha) => {
      const lock = lockOf(caller, push(sha));
      assert.deepEqual(lock, {
        group: "main-candidate",
        queue: "single",
        cancel: "false",
      });
      if (!slot.running) slot.running = sha;
      else {
        if (slot.waiting) slot.replaced.push(slot.waiting);
        slot.waiting = sha;
      }
    };
    [A, B, C, D].forEach(arrive);
    assert.deepEqual(slot, { running: A, waiting: D, replaced: [B, C] });
  });
});

describe("main-candidate.yml — a range that production cannot see (#5178)", () => {
  const scope = (result, needed) => ({
    scope: { result, outputs: needed === undefined ? {} : { needed } },
  });

  it("skips the images and the stage only on the answer `false` of a job that succeeded", () => {
    assert.equal(starts("images", scope("success", "false")), false);
    assert.equal(starts("images", scope("success", "true")), true);
    assert.equal(starts("stage", { images: { result: "skipped" } }), false);
  });

  it("runs the images, and after them the stage, when the decision failed, was cancelled or gave no answer", () => {
    for (const [result, needed] of [
      ["failure"],
      ["failure", "false"],
      ["cancelled"],
      ["cancelled", "false"],
      ["skipped"],
      ["success"],
      ["success", ""],
      ["success", "False"],
    ])
      assert.equal(
        starts("images", scope(result, needed)),
        true,
        `${result} ${needed}`,
      );
    // GitHub's implied `success()` would also look at the job before the images.
    assert.match(caller.jobs.stage.if, /!cancelled\(\)/);
    assert.equal(starts("stage", { images: { result: "success" } }), true);
  });

  it("runs no stage after failed images, and nothing in a run somebody cancelled", () => {
    for (const result of ["failure", "cancelled", "skipped"])
      assert.equal(starts("stage", { images: { result } }), false, result);
    assert.equal(starts("images", scope("success", "true"), true), false);
    assert.equal(
      starts("stage", { images: { result: "success" } }, true),
      false,
    );
  });

  it("a broken step leaves the decision job green without an answer, so CI is not red for it", () => {
    const job = caller.jobs.scope;
    for (const step of job.steps) assert.equal(step["continue-on-error"], true);
    assert.ok(job["timeout-minutes"] <= 10);
    assert.equal(job.outputs.needed, "${{ steps.scope.outputs.needed }}");
    const step = job.steps.find((s) => s.id === "scope");
    assert.equal(step.run, "node tools/ci/candidate-scope.mjs");
    assert.equal(step.env.SHA, "${{ github.sha }}");
    // The `stage-suite` statuses, and the CI verdict of the base (ci-gate.mjs).
    assert.deepEqual(job.permissions, {
      actions: "read",
      checks: "read",
      contents: "read",
      statuses: "read",
    });
    assert.equal(job.environment, undefined);
  });

  it("a run dispatched by hand never asks it", () => {
    for (const [part, workflow] of Object.entries(callee))
      assert.doesNotMatch(JSON.stringify(workflow), /candidate-scope/, part);
  });
});

describe("main-candidate.yml — the locks of the called workflows", () => {
  const locks = Object.fromEntries(
    Object.entries(callee).map(([job, w]) => [job, lockOf(w, push(A))]),
  );

  it("3144: the images part alone holds registry-images, waiting in a full queue", () => {
    assert.deepEqual(locks.images, {
      group: "registry-images",
      queue: "max",
      cancel: "false",
    });
    for (const lock of [lockOf(caller, push(A)), locks.ci, locks.stage])
      assert.notEqual(lock.group, "registry-images");
  });

  it("the stage part holds stage-main and is never cancelled", () => {
    assert.deepEqual(locks.stage, {
      group: "stage-main",
      queue: "single",
      cancel: "false",
    });
  });

  it("the caller and what it calls never compute one group: each would wait for the other", () => {
    // GitHub compares group names without case.
    const groups = [lockOf(caller, push(A)), ...Object.values(locks)].map((l) =>
      l.group.toLowerCase(),
    );
    assert.equal(new Set(groups).size, 4, groups.join(", "));
  });

  it("every job of the run has a time limit: a hung one holds back every later main commit", () => {
    // GitHub's default is 360 min, and nothing announces a hang (#5077, #5101).
    for (const [part, workflow] of Object.entries(callee))
      for (const [name, job] of Object.entries(workflow.jobs)) {
        const limit = job["timeout-minutes"];
        assert.ok(limit > 0 && limit <= 120, `${part} / ${name}: ${limit}`);
      }
  });

  it("CI of a main commit shares no group with another commit's", () => {
    assert.equal(locks.ci.cancel, "false");
    assert.notEqual(locks.ci.group, lockOf(callee.ci, push(B)).group);
  });

  it("the stage's main jobs run for a push to main and for no other event", () => {
    const converge = callee.stage.jobs.converge.if;
    assert.equal(evaluate(converge, push(A)), true);
    for (const over of [
      { event_name: "workflow_dispatch" },
      { event_name: "pull_request" },
      { ref: "refs/heads/hotfix/1-x" },
    ])
      assert.equal(evaluate(converge, { ...push(A), ...over }), false);
    assert.equal(evaluate(callee.stage.jobs["slot-gate"].if, push(A)), false);
  });
});

describe("main-candidate.yml — what a called workflow gets", () => {
  /** The secrets a workflow names; GITHUB_TOKEN always reaches a called workflow. */
  const used = (workflow) =>
    [
      ...new Set(
        [...JSON.stringify(workflow.jobs).matchAll(/secrets\.(\w+)/g)].map(
          (m) => m[1],
        ),
      ),
    ]
      .filter((name) => name !== "GITHUB_TOKEN")
      .sort();

  it("every secret a called workflow uses is declared there and passed by name", () => {
    // Undeclared or not passed, an Environment secret is an empty string in a called run.
    assert.ok(used(callee.images).length > 0);
    assert.ok(used(callee.stage).length > 0);
    for (const [job, workflow] of Object.entries(callee)) {
      const names = used(workflow);
      const declared = workflow.on.workflow_call?.secrets ?? {};
      assert.deepEqual(Object.keys(declared).sort(), names, `${job}: declared`);
      const passed = caller.jobs[job].secrets ?? {};
      assert.notEqual(passed, "inherit", job);
      assert.deepEqual(
        passed,
        Object.fromEntries(names.map((n) => [n, `\${{ secrets.${n} }}`])),
        `${job}: passed`,
      );
    }
  });

  it("no secret is named through toJSON, an index or a variable, which the check above cannot see", () => {
    for (const [job, workflow] of Object.entries(callee))
      assert.doesNotMatch(
        JSON.stringify(workflow.jobs),
        /secrets\[|toJSON\(secrets|secrets\s*\)/i,
        job,
      );
  });

  it("each calling job grants every permission a called job asks for, and no more", () => {
    const rank = { none: 0, read: 1, write: 2 };
    for (const [job, workflow] of Object.entries(callee)) {
      const need = {};
      for (const [name, j] of Object.entries(workflow.jobs)) {
        const asks = j.permissions ?? workflow.permissions ?? {};
        assert.equal(typeof asks, "object", `${job}/${name}`);
        for (const [scope, level] of Object.entries(asks))
          if (rank[level] > rank[need[scope] ?? "none"]) need[scope] = level;
      }
      assert.deepEqual(caller.jobs[job].permissions, need, job);
    }
    assert.deepEqual(caller.permissions, { contents: "read" });
  });

  it("the three parts share one run's artifacts, so no two of them use one name", () => {
    const uploads = Object.entries(callee).flatMap(([job, workflow]) =>
      Object.values(workflow.jobs).flatMap((j) =>
        (j.steps ?? [])
          .filter((s) => s.uses?.startsWith("actions/upload-artifact@"))
          .map((s) => ({ job, name: s.with.name })),
      ),
    );
    const prefix = (name) => name.replace(/\$\{\{.*$/, "");
    const own = uploads.filter((u) => u.job === "images").map((u) => u.name);
    const others = uploads.filter((u) => u.job !== "images").map((u) => u.name);
    assert.ok(own.length > 0 && others.length > 0);
    for (const a of own)
      for (const b of others)
        assert.ok(
          !prefix(a).startsWith(prefix(b)) && !prefix(b).startsWith(prefix(a)),
          `${a} / ${b}`,
        );
  });

  it("the stage converges the manifest its own run recorded", () => {
    const steps = callee.stage.jobs.converge.steps;
    const download = steps.find((s) =>
      s.uses?.startsWith("actions/download-artifact@"),
    );
    assert.deepEqual(download.with, {
      name: "images-${{ github.sha }}",
      path: "manifest",
    });
  });
});
