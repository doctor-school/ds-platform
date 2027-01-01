import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { parse } from "yaml";

/**
 * `.github/workflows/main-candidate.yml` (#5127) — one run per push to `main` holds the
 * commit's images, full CI, originals and stage suite. These tests evaluate the workflows'
 * own expressions in the context GitHub gives a called workflow: the caller's.
 */
const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);
const load = (file) => parse(readFileSync(new URL(file, WORKFLOWS), "utf8"));
const caller = load("main-candidate.yml");
const CALLED = {
  images: "runtime-images.yml",
  ci: "ci.yml",
  "public-feed-entry": "public-feed-entry.yml",
  "material-pages": "material-pages.yml",
  stage: "stage.yml",
};
/** What tests the commit beside its stage: it starts when the images part is green. */
const AFTER_IMAGES = ["ci", "public-feed-entry", "material-pages"];
const ORIGINALS = AFTER_IMAGES.slice(1);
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

/**
 * Whether a job starts, given the jobs before it. GitHub adds `success() &&` to a
 * condition that names no status function; none of these does.
 */
const starts = ({ if: condition, needs: before }, needs, github = push(A)) => {
  const all = [before ?? []].flat();
  assert.deepEqual(Object.keys(needs).sort(), [...all].sort());
  assert.doesNotMatch(
    condition ?? "",
    /\b(?:success|failure|cancelled|always)\(/,
  );
  return (
    all.every((n) => needs[n].result === "success") &&
    (!condition ||
      new Function("needs", "github", `return ${condition}`)(needs, github))
  );
};

describe("main-candidate.yml — one run per main commit", () => {
  it("starts on a push to main only and names the SHA under test", () => {
    assert.equal(caller.name, "Main candidate");
    assert.deepEqual(caller.on, { push: { branches: ["main"] } });
    assert.equal(expr(caller["run-name"], push(A)), `Main candidate ${A}`);
  });

  it("is the only workflow that runs images, CI, the originals or the stage suite for a push to main", () => {
    assert.deepEqual(callee.images.on.push, { branches: ["hotfix/**"] });
    for (const job of [...AFTER_IMAGES, "stage"])
      assert.equal(callee[job].on.push, undefined, job);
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

  it("5178: a pull request starts the originals by its paths, a person by hand", () => {
    for (const job of ORIGINALS) {
      const { on } = callee[job];
      assert.deepEqual(
        Object.keys(on).sort(),
        ["pull_request", "workflow_call", "workflow_dispatch"],
        job,
      );
      assert.deepEqual(on.pull_request.branches, ["main"], job);
      assert.ok(
        on.pull_request.paths.includes(`.github/workflows/${CALLED[job]}`),
        job,
      );
    }
  });

  it("4761: images, CI, originals and stage are jobs of one run on one SHA; all wait for the images, the stage never for CI", () => {
    assert.deepEqual(
      Object.keys(caller.jobs).sort(),
      Object.keys(CALLED).sort(),
    );
    for (const [job, file] of Object.entries(CALLED)) {
      assert.equal(caller.jobs[job].uses, `./.github/workflows/${file}`);
      assert.equal(caller.jobs[job].concurrency, undefined, job);
      assert.equal(caller.jobs[job].with, undefined, job);
    }
    assert.equal(caller.jobs.images.needs, undefined);
    assert.equal(caller.jobs.images.if, undefined);
    for (const job of AFTER_IMAGES) {
      assert.equal(caller.jobs[job].needs, "images", job);
      assert.equal(caller.jobs[job].if, undefined, job);
    }
    assert.equal(caller.jobs.stage.needs, "images");
    // Each part tests the SHA of the run, never a ref that can move on.
    assert.equal(callee.images.jobs.plan.steps[0].env.SHA, "${{ github.sha }}");
    assert.equal(callee.stage.env.SHA, "${{ github.sha }}");
    for (const job of Object.values(callee.ci.jobs))
      for (const s of job.steps ?? [])
        if (s.uses?.startsWith("actions/checkout@"))
          assert.equal(s.with?.ref, undefined);
    // GitHub reads a missing property as empty; a push has no pull request.
    const noPr = { ...push(A), event: { pull_request: { head: {} } } };
    for (const job of ORIGINALS)
      for (const { steps } of Object.values(callee[job].jobs))
        for (const s of steps) {
          if (!/checkout(?:@|-tree$)/.test(s.uses ?? "")) continue;
          const ref = s.with?.ref;
          if (ref) assert.equal(expr(ref, noPr), A, `${job}: ${s.uses}`);
        }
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
  const { plan, build, verify, images } = callee.images.jobs;
  const ofMain = { push: "true", "boot-in-build": "true" };
  const planned = (needed, result = "success") => ({
    result,
    outputs: needed === undefined ? ofMain : { ...ofMain, needed },
  });
  const NO_ANSWER = [undefined, "", "true", "False"];

  it("a proven «no» builds nothing, leaves the images part green and starts no stage", () => {
    const skipped = { result: "skipped", outputs: {} };
    assert.equal(starts(build, { plan: planned("false") }), false);
    assert.equal(
      starts(verify, { plan: planned("false"), build: skipped }),
      false,
    );
    assert.equal(
      starts(images, {
        plan: planned("false"),
        build: skipped,
        verify: skipped,
      }),
      false,
    );
    // A called workflow whose jobs passed or were skipped is a success.
    assert.equal(
      starts(caller.jobs.stage, {
        images: { result: "success", outputs: { needed: "false" } },
      }),
      false,
    );
  });

  it("no answer builds the images, and the stage follows them", () => {
    for (const needed of NO_ANSWER) {
      assert.equal(starts(build, { plan: planned(needed) }), true, needed);
      assert.equal(
        starts(caller.jobs.stage, {
          images: { result: "success", outputs: { needed } },
        }),
        true,
        needed,
      );
    }
  });

  it("5178: CI and the originals start when the images are ready, and in full when none were needed", () => {
    for (const needed of [...NO_ANSWER, "false"])
      for (const job of AFTER_IMAGES)
        assert.equal(
          starts(caller.jobs[job], {
            images: { result: "success", outputs: { needed } },
          }),
          true,
          `${job}: ${needed}`,
        );
  });

  it("5178: a failed or cancelled `plan` or image starts no CI and no originals: the run ends red at once", () => {
    // Cancelled also covers a run that a person stops while its images are built.
    for (const result of ["failure", "cancelled"])
      for (const needed of [...NO_ANSWER, "false"])
        for (const job of AFTER_IMAGES)
          assert.equal(
            starts(caller.jobs[job], {
              images: { result, outputs: { needed } },
            }),
            false,
            `${job}: ${result}, ${needed}`,
          );
    for (const [name, job] of Object.entries(caller.jobs))
      assert.equal(job["continue-on-error"], undefined, name);
  });

  it("a failed `plan` or image is red and starts no stage; it is never a skip", () => {
    for (const result of ["failure", "cancelled"]) {
      assert.equal(starts(build, { plan: planned(undefined, result) }), false);
      assert.equal(
        starts(caller.jobs.stage, { images: { result, outputs: {} } }),
        false,
      );
    }
    assert.equal(plan["continue-on-error"], undefined);
    assert.equal(
      plan.steps.find((s) => s.id === "plan")["continue-on-error"],
      undefined,
    );
  });

  const asking = plan.steps.filter((s) => s.id !== "plan");

  it("a broken or slow step of the decision leaves `plan` green without an answer", () => {
    assert.equal(asking.at(-1).id, "scope");
    assert.equal(asking.at(-1).run, "node tools/ci/candidate-scope.mjs");
    assert.equal(asking.at(-1).env.SHA, "${{ github.sha }}");
    let minutes = 0;
    for (const step of asking) {
      assert.equal(step["continue-on-error"], true, step.uses ?? step.id);
      minutes += step["timeout-minutes"];
    }
    assert.ok(minutes < plan["timeout-minutes"], `${minutes}`);
    assert.equal(plan.outputs.needed, "${{ steps.scope.outputs.needed }}");
    assert.equal(
      callee.images.on.workflow_call.outputs.needed.value,
      "${{ jobs.plan.outputs.needed }}",
    );
    // The `stage-suite` statuses, and the CI verdict of the base (ci-gate.mjs).
    assert.deepEqual(plan.permissions, {
      actions: "read",
      checks: "read",
      contents: "read",
      statuses: "read",
    });
    assert.equal(plan.environment, undefined);
  });

  it("only a run called for a push to main asks", () => {
    for (const step of asking) {
      assert.equal(evaluate(step.if, push(A)), true);
      for (const over of [
        { event_name: "workflow_dispatch" },
        { event_name: "pull_request", ref: "refs/pull/7/merge" },
        { ref: "refs/heads/hotfix/1-x" },
      ])
        assert.equal(evaluate(step.if, { ...push(A), ...over }), false);
    }
    // Its own `push` trigger names hotfix branches only, so main comes from the caller.
    assert.deepEqual(callee.images.on.push, { branches: ["hotfix/**"] });
    for (const part of [...AFTER_IMAGES, "stage"])
      assert.doesNotMatch(JSON.stringify(callee[part]), /candidate-scope/);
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
    for (const lock of [
      lockOf(caller, push(A)),
      locks.stage,
      ...AFTER_IMAGES.map((job) => locks[job]),
    ])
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
    assert.equal(groups.length, Object.keys(CALLED).length + 1);
    assert.equal(new Set(groups).size, groups.length, groups.join(", "));
  });

  it("every job of the run has a time limit: a hung one holds back every later main commit", () => {
    // GitHub's default is 360 min, and nothing announces a hang (#5077, #5101).
    for (const [part, workflow] of Object.entries(callee))
      for (const [name, job] of Object.entries(workflow.jobs)) {
        const limit = job["timeout-minutes"];
        assert.ok(limit > 0 && limit <= 120, `${part} / ${name}: ${limit}`);
      }
  });

  it("CI and the originals of a main commit share no group with another commit's", () => {
    for (const job of AFTER_IMAGES) {
      assert.equal(locks[job].cancel, "false", job);
      assert.notEqual(
        locks[job].group,
        lockOf(callee[job], push(B)).group,
        job,
      );
    }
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

  it("the parts share one run's artifacts, so no two uploads of two parts use one name", () => {
    const uploads = Object.entries(callee).flatMap(([job, workflow]) =>
      Object.values(workflow.jobs).flatMap((j) =>
        (j.steps ?? [])
          .filter((s) => s.uses?.startsWith("actions/upload-artifact@"))
          .map((s) => ({ job, name: s.with.name })),
      ),
    );
    for (const job of ["images", ...AFTER_IMAGES])
      assert.ok(
        uploads.some((u) => u.job === job),
        job,
      );
    // Two names can meet when what stands before the first expression of one begins the other.
    const prefix = (name) => name.replace(/\$\{\{.*$/, "");
    const meet = (a, b) => {
      const [x, y] = [prefix(a), prefix(b)];
      if (x === a && y === b) return a === b;
      if (x === a) return a.startsWith(y);
      if (y === b) return b.startsWith(x);
      return x.startsWith(y) || y.startsWith(x);
    };
    for (const a of uploads)
      for (const b of uploads)
        if (a.job !== b.job)
          assert.ok(
            !meet(a.name, b.name),
            `${a.job}: ${a.name} / ${b.job}: ${b.name}`,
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
