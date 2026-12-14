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
  it("wakes on the end of every workflow that gates a main commit by itself, and of Stage main", () => {
    const gating = readdirSync(WORKFLOWS)
      .filter((f) => /\.ya?ml$/.test(f))
      .filter((f) => !NON_CI_WORKFLOW_PATHS.includes(`.github/workflows/${f}`))
      .map(load)
      .filter(({ on }) => on.push?.branches?.includes("main") || on.schedule)
      .map((w) => w.name);
    assert.deepEqual(
      [...wf.on.workflow_run.workflows].sort(),
      [...gating, load("stage.yml").name].sort(),
    );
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
      { event: "workflow_dispatch" },
    ])
      assert.equal(decides(facts), true, JSON.stringify(facts));
  });

  it("skips a skipped run, a PR run, a PR-slot stage run, another branch, and everything while AUTO_DEPLOY is not on", () => {
    for (const facts of [
      ended({ conclusion: "skipped" }),
      ended({ event: "pull_request" }),
      ended({ event: "workflow_dispatch" }),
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
    for (const s of job.steps.filter((x) => x.uses))
      assert.match(s.uses, /@[0-9a-f]{40}$/);
  });

  it("runs main's code, never the waking run's commit", () => {
    const checkout = job.steps.find((s) =>
      s.uses?.startsWith("actions/checkout@"),
    );
    assert.deepEqual(checkout.with, { "persist-credentials": false });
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
