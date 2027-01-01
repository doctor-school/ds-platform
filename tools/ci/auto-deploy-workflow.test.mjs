import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { NON_CI_WORKFLOW_PATHS } from "../deploy/ci-gate.mjs";

/**
 * `.github/workflows/auto-deploy.yml` (#4761) — the one continuous-deployment trigger:
 * what wakes it, which runs decide, one decision at a time, and what it may do.
 */
const WORKFLOWS = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);
const load = (file) => parse(readFileSync(path.join(WORKFLOWS, file), "utf8"));
const wf = load("auto-deploy.yml");
const job = wf.jobs["auto-deploy"];
const step = (id) => job.steps.find((s) => s.id === id);

/** The job condition evaluated on given facts. */
const decides = ({ on = "on", event, ref = "refs/heads/main", run = {} }) =>
  Boolean(
    new Function("vars", "github", "contains", "fromJSON", `return ${job.if}`)(
      { AUTO_DEPLOY: on },
      { event_name: event, ref, event: { workflow_run: run } },
      (list, item) => list.includes(item),
      JSON.parse,
    ),
  );
const ended = (over) => ({
  event: "workflow_run",
  run: { conclusion: "success", head_branch: "main", event: "push", ...over },
});

describe("auto-deploy.yml", () => {
  /** Every workflow file by name, with its path. */
  const all = readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => ({ ...load(f), path: `.github/workflows/${f}` }));
  const wakes = (w) => wf.on.workflow_run.workflows.includes(w.name);

  it("every workflow whose run can attach to a main commit either wakes the trigger or is not CI", () => {
    // A pull_request run attaches to the PR's own head, a called workflow to its
    // caller's run; any other event, a new one included, can attach to a main commit.
    const onMain = all.filter((w) =>
      Object.keys(w.on).some(
        (event) => !["pull_request", "workflow_call"].includes(event),
      ),
    );
    assert.ok(onMain.length > 10);
    for (const w of onMain)
      assert.notEqual(
        wakes(w),
        NON_CI_WORKFLOW_PATHS.includes(w.path),
        `${w.path}: the trigger must list it, or ci-gate.mjs must ignore it`,
      );
    // Neither list names a workflow that is gone.
    assert.equal(
      onMain.length,
      wf.on.workflow_run.workflows.length + NON_CI_WORKFLOW_PATHS.length,
    );
  });

  it("no gating workflow is started by workflow_run: such a run attaches to the main head, not to the commit it tests", () => {
    // Until #5127 stage.yml was, and only the stage-suite status proved a commit's stage.
    const dropped = all.filter(
      (w) => w.on.workflow_run && !NON_CI_WORKFLOW_PATHS.includes(w.path),
    );
    assert.deepEqual(
      dropped.map((w) => w.path),
      [],
    );
  });

  const expr = (text, github) =>
    String(text ?? "").replace(/\$\{\{(.+?)\}\}/g, (_, e) =>
      new Function("github", "format", `return ${e}`)(github, (f, ...args) =>
        f.replace(/\{(\d)\}/g, (_m, i) => args[i]),
      ),
    );
  const gating = all.filter(
    (w) => wakes(w) && w.on.push?.branches?.includes("main"),
  );
  const file = (w) => w.path.split("/").at(-1);

  it("4761: one gating workflow keeps one waiting run for all main commits, and it holds the CI, the originals and the stage suite together", () => {
    const shared = gating.filter(
      (w) => !/github\.sha/.test(w.concurrency.group),
    );
    assert.deepEqual(shared.map(file), ["main-candidate.yml"]);
    // Its CI and its stage suite cannot keep different commits (main-candidate-workflow.test.mjs).
    assert.deepEqual(
      Object.values(shared[0].jobs).map((j) => j.uses),
      [
        "runtime-images",
        "ci",
        "public-feed-entry",
        "material-pages",
        "stage",
      ].map((f) => `./.github/workflows/${f}.yml`),
    );
  });

  it("a push to main never cancels or displaces another commit's run of any other gating workflow", () => {
    const own = gating.filter((w) => file(w) !== "main-candidate.yml");
    assert.deepEqual(own.map(file).sort(), [
      "pgbackrest-offsite-proof.yml",
      "postgres-artifact.yml",
    ]);
    for (const w of own) {
      const c = w.concurrency;
      const push = (sha) => ({
        event_name: "push",
        ref: "refs/heads/main",
        workflow: w.name,
        sha,
        event: {},
      });
      const a = push("a".repeat(40));
      assert.equal(expr(c["cancel-in-progress"], a), "false", w.path);
      assert.ok(
        expr(c.queue, a) === "max" ||
          expr(c.group, a) !== expr(c.group, push("b".repeat(40))),
        `${w.path}: one pending slot for every main commit`,
      );
    }
  });

  it("a PR push cancels its predecessor's gating run and no other PR's", () => {
    const onPr = all.filter((w) => wakes(w) && w.on.pull_request);
    for (const name of ["ci.yml", "runtime-images.yml", "material-pages.yml"])
      assert.ok(
        onPr.some((w) => file(w) === name),
        name,
      );
    for (const w of onPr) {
      const c = w.concurrency;
      const pr = (sha, number = 7) => ({
        event_name: "pull_request",
        ref: `refs/pull/${number}/merge`,
        workflow: w.name,
        sha,
        run_id: 1,
        event: { action: "synchronize", pull_request: { number } },
      });
      assert.equal(expr(c["cancel-in-progress"], pr("c")), "true", w.path);
      assert.equal(expr(c.group, pr("c")), expr(c.group, pr("d")), w.path);
      assert.notEqual(expr(c.group, pr("c")), expr(c.group, pr("c", 8)));
    }
  });

  it("has two triggers: the end of those runs on main, and a dispatch", () => {
    assert.deepEqual(wf.on.workflow_run.types, ["completed"]);
    assert.deepEqual(wf.on.workflow_run.branches, ["main"]);
    assert.deepEqual(Object.keys(wf.on).sort(), [
      "workflow_dispatch",
      "workflow_run",
    ]);
    assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), [
      "deploy-run",
    ]);
  });

  it("is ignored by the CI gate, so its own run never blocks the release it dispatches", () => {
    assert.ok(
      NON_CI_WORKFLOW_PATHS.includes(".github/workflows/auto-deploy.yml"),
    );
  });

  it("decides on a main run, green or red, a stage run and a deploy-prod wake-up", () => {
    for (const facts of [
      ended(),
      ended({ conclusion: "failure" }),
      ended({ conclusion: "cancelled" }),
      ended({ event: "workflow_run" }),
      ended({ event: "schedule" }),
      ended({ event: "workflow_dispatch" }),
      { event: "workflow_dispatch" },
    ])
      assert.equal(decides(facts), true, JSON.stringify(facts));
  });

  it("skips a skipped run, a PR run, a PR-slot stage run, another branch, and everything while AUTO_DEPLOY is not on", () => {
    for (const facts of [
      ended({ conclusion: "skipped" }),
      ended({ event: "pull_request" }),
      // A PR slot's stage run is dispatched on the PR's branch.
      ended({ event: "workflow_dispatch", head_branch: "fix/1-x" }),
      ended({ head_branch: "fix/1-x" }),
      { event: "workflow_dispatch", ref: "refs/heads/fix/1-x" },
      { ...ended(), on: "off" },
      { ...ended(), on: "" },
      { event: "workflow_dispatch", on: "off" },
    ])
      assert.equal(decides(facts), false, JSON.stringify(facts));
  });

  it("decides one at a time, dropping none; a filtered run never enters the queue", () => {
    assert.deepEqual(wf.concurrency, {
      group: `\${{ (${job.if}) && 'auto-deploy' || format('auto-deploy-other-{0}', github.run_id) }}`,
      queue: "max",
    });
  });

  it("holds the minimal permissions and one secret, with pinned actions", () => {
    assert.deepEqual(wf.permissions, { contents: "read" });
    assert.deepEqual(job.permissions, {
      actions: "write",
      checks: "read",
      contents: "read",
      deployments: "read",
      statuses: "read",
      "pull-requests": "read",
    });
    assert.deepEqual(
      [...new Set(JSON.stringify(wf).match(/secrets\.[A-Z_]+/g))],
      ["secrets.MATTERMOST_WEBHOOK_URL"],
    );
    assert.equal(job.environment, undefined);
    for (const s of job.steps.filter((x) => x.uses && !x.uses.startsWith("./")))
      assert.match(s.uses, /@[0-9a-f]{40}$/);
  });

  it("runs main's code, never the waking run's commit", () => {
    const checkout = job.steps.find((s) =>
      s.uses?.startsWith("actions/checkout@"),
    );
    assert.equal(checkout.with["persist-credentials"], false);
    assert.equal(checkout.with.ref, undefined);
    const tree = job.steps.find(
      (s) => s.uses === "./.github/actions/checkout-tree",
    );
    assert.equal(tree.with, undefined, "it takes no other commit");
  });

  it("decides, dispatches the candidate once with the policy quote, then waits until the run is listed", () => {
    assert.equal(
      step("decide").run,
      'node tools/deploy/auto-deploy.mjs decide --event "$GITHUB_EVENT_PATH"',
    );
    const dispatch = step("dispatch");
    assert.equal(dispatch.if, "steps.decide.outputs.action == 'dispatch'");
    assert.equal(dispatch.env.TARGET, "${{ steps.decide.outputs.sha }}");
    assert.equal(
      dispatch.env.POLICY_QUOTE,
      "${{ steps.decide.outputs.quote }}",
    );
    assert.match(
      dispatch.run,
      /gh workflow run deploy-prod\.yml --ref main \\\n\s+-f mode=release -f sha="\$TARGET" -f owner_quote="\$POLICY_QUOTE"/,
    );
    const runs = job.steps.map((s) => s.run ?? "").join("\n");
    assert.equal(runs.match(/gh workflow run/g).length, 1);
    const visible = step("visible");
    assert.equal(visible.if, "steps.dispatch.outcome == 'success'");
    assert.match(
      visible.run,
      /await-run --sha "\$TARGET" --after "\$LAST_RUN"$/,
    );
    assert.equal(visible.env.LAST_RUN, "${{ steps.decide.outputs.last-run }}");
    assert.deepEqual(
      job.steps.filter((s) => s.id).map((s) => s.id),
      ["decide", "dispatch", "visible", "notice"],
    );
  });

  it("posts one notice, about the candidate, only when the decision asks or the dispatch failed", () => {
    const notice = step("notice");
    assert.equal(
      notice.if,
      "always() && (steps.decide.outputs.notify == 'true' || steps.dispatch.outcome == 'failure' || steps.visible.outcome == 'failure')",
    );
    assert.equal(notice.env.CANDIDATE, "${{ steps.decide.outputs.sha }}");
    assert.match(notice.run, /auto-deploy\.mjs notice --sha "\$CANDIDATE"/);
  });

  it("every value reaches the steps through env:, never ${{ }} inside run:", () => {
    for (const s of job.steps)
      assert.equal((s.run ?? "").includes("${{"), false, s.name);
  });
});
