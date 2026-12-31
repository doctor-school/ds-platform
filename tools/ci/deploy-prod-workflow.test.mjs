import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import {
  DECIDE_STEP,
  DRIVER_STEP,
  NOT_STARTED_STEP,
  NOTICE_STEP,
  POLICY_QUOTE,
  ROLLBACK_DISPATCH_STEP,
  WAKE_JOB,
  parseDeployRunTitle,
  releaseRunEvent,
} from "../deploy/auto-deploy.mjs";
import {
  AUTO_ROLLBACK_PREFIX,
  REHEARSAL_PREFIX,
} from "../deploy/auto-rollback.mjs";
import { NON_CI_WORKFLOW_PATHS } from "../deploy/ci-gate.mjs";

/**
 * `.github/workflows/deploy-prod.yml` (#3158) — the release workflow's static
 * promises (spec 2026-10-16-release-pipeline-off-workstation §3 item 3, §4): the
 * owner quote is refused first and reaches steps only through `env:`, one release
 * at a time with none cancelled, the spec's permissions, no GitHub-made
 * Deployment, no escape hatch, and the digest called with its secret passed.
 */
const WORKFLOWS = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);
const read = (name) => readFileSync(path.join(WORKFLOWS, name), "utf8");
const raw = read("deploy-prod.yml");
const wf = parse(raw);
const digest = parse(read("release-digest.yml"));
const publicPost = parse(read("release-public-post.yml"));

const environmentOf = (job) =>
  typeof job.environment === "string" ? job.environment : job.environment?.name;
const stepRuns = (job) => (job.steps ?? []).map((s) => s.run ?? "").join("\n");

describe("deploy-prod.yml", () => {
  it("is a workflow_dispatch with sha, mode (release | rollback | redeploy), owner_quote, reason and rehearse_rollback, and nothing else", () => {
    assert.deepEqual(Object.keys(wf.on), ["workflow_dispatch"]);
    const inputs = wf.on.workflow_dispatch.inputs;
    assert.deepEqual(Object.keys(inputs).sort(), [
      "mode",
      "owner_quote",
      "reason",
      "rehearse_rollback",
      "sha",
    ]);
    // #4694: off unless the operator sets it — an ordinary release never rehearses.
    assert.equal(inputs.rehearse_rollback.type, "boolean");
    assert.equal(inputs.rehearse_rollback.default, false);
    assert.equal(inputs.rehearse_rollback.required, false);
    assert.equal(inputs.sha.required, true);
    assert.equal(inputs.sha.type, "string");
    assert.equal(inputs.mode.type, "choice");
    assert.deepEqual(inputs.mode.options, ["release", "rollback", "redeploy"]);
    assert.equal(inputs.mode.default, "release");
    // Each mode's own text input is enforced by the first step, per mode.
    for (const name of ["owner_quote", "reason"]) {
      assert.equal(inputs[name].type, "string", name);
    }
  });

  it("2987: the first step refuses a blank owner_quote in release mode and a blank reason in rollback mode", () => {
    const step = wf.jobs.preflight.steps[0];
    assert.deepEqual(step.env, {
      MODE: "${{ inputs.mode }}",
      OWNER_QUOTE: "${{ inputs.owner_quote }}",
      REASON: "${{ inputs.reason }}",
      REHEARSE_ROLLBACK: "${{ inputs.rehearse_rollback }}",
      AUTO_DEPLOY: "${{ vars.AUTO_DEPLOY }}",
      POLICY_QUOTE,
    });
    const release = step.run.indexOf("release | redeploy)");
    const rollback = step.run.indexOf("rollback)");
    assert.ok(release > 0 && rollback > release);
    assert.match(
      step.run.slice(release, rollback),
      /\$\{OWNER_QUOTE\/\/\[\[:space:\]\]\/\}[\s\S]*exit 1/,
    );
    assert.match(
      step.run.slice(rollback),
      /\$\{REASON\/\/\[\[:space:\]\]\/\}[\s\S]*exit 1/,
    );
    // An unknown mode is refused, never read as a release.
    assert.match(step.run, /\*\)[\s\S]*exit 1/);
  });

  it("2987: the reason reaches steps only through env:", () => {
    const reasonUses = raw.match(/inputs\.reason/g) ?? [];
    const envUses = [...Object.values(wf.jobs)].flatMap((job) =>
      (job.steps ?? []).filter((s) => s.env?.REASON === "${{ inputs.reason }}"),
    );
    assert.ok(envUses.length >= 3);
    // #5088: a job condition is no shell — `refusal-notice` reads the prefix there.
    const inCondition =
      wf.jobs["refusal-notice"].if.match(/inputs\.reason/g) ?? [];
    assert.equal(reasonUses.length, envUses.length + inCondition.length);
  });

  it("2987: rollback mode runs its own pre-flight, rollback prod / rollback-status prod, its record and notice — never the release path", () => {
    const pre = wf.jobs.preflight.steps;
    const byId = (steps, id) => steps.find((s) => s.id === id);
    assert.equal(byId(pre, "preflight").if, "inputs.mode == 'release'");
    const rbPre = byId(pre, "rollback-preflight");
    assert.equal(rbPre.if, "inputs.mode == 'rollback'");
    assert.match(
      rbPre.run,
      /release-runner\.mjs rollback-preflight --sha "\$SHA"/,
    );
    assert.equal(
      wf.jobs.preflight.outputs["images-run-id"],
      "${{ steps.preflight.outputs.images-run-id || steps.rollback-preflight.outputs.images-run-id || steps.redeploy-preflight.outputs.images-run-id }}",
    );
    const steps = wf.jobs.deploy.steps;
    for (const id of ["release", "poll"]) {
      assert.equal(byId(steps, id).if, "inputs.mode != 'rollback'", id);
    }
    const start = byId(steps, "rollback");
    assert.equal(start.if, "inputs.mode == 'rollback'");
    assert.match(
      start.run,
      /"rollback prod \$SHA" \\\n\s+< "manifest\/images-\$SHA\.json"/,
    );
    const poll = byId(steps, "rollback-poll");
    assert.equal(poll.if, "inputs.mode == 'rollback'");
    assert.match(poll.run, /"rollback-status prod \$SHA"/);
    assert.match(
      poll.run,
      /release-runner\.mjs rollback-verdict --sha "\$SHA"/,
    );
    // Lost contact and the time-out set `unknown` before leaving the loop.
    for (const marker of [
      /failed \$ssh_failures times in a row/,
      /did not finish within 30 min/,
    ]) {
      const at = poll.run.search(marker);
      assert.ok(at > 0, String(marker));
      const exit = poll.run.indexOf("exit 1", at);
      const unknown = poll.run.indexOf("terminal unknown", at);
      assert.ok(unknown > at && unknown < exit, String(marker));
    }
    const record = byId(steps, "rollback-record");
    assert.equal(
      record.if,
      "always() && inputs.mode == 'rollback' && steps.rollback-poll.outputs.terminal != ''",
    );
    assert.match(record.run, /rollback-record --sha "\$SHA"/);
    // #5088: the owner's word that released a held migration is kept in the record.
    assert.equal(record.env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    const notice = steps.find((s) => /rollback-notice/.test(s.run ?? ""));
    assert.equal(notice.if, record.if);
    assert.equal(
      notice.env.MATTERMOST_WEBHOOK_URL,
      "${{ secrets.MATTERMOST_WEBHOOK_URL }}",
    );
    // No release cut and no digest in rollback mode.
    assert.match(wf.jobs.digest.if, /^inputs\.mode == 'release' && /);
  });

  it("3354: redeploy mode re-runs the live SHA through the release driver — own pre-flight and record, no release cut, no digest", () => {
    const byId = (steps, id) => steps.find((s) => s.id === id);
    const first = wf.jobs.preflight.steps[0];
    // owner_quote is required exactly as for a release (the owner's word, or the
    // standing incident-redeploy authorization — spec §10).
    assert.match(
      first.run,
      /release \| redeploy\)[\s\S]*\$\{OWNER_QUOTE\/\/\[\[:space:\]\]\/\}[\s\S]*exit 1[\s\S]*rollback\)/,
    );
    assert.match(first.run, /mode must be release, rollback or redeploy/);
    const pre = byId(wf.jobs.preflight.steps, "redeploy-preflight");
    assert.equal(pre.if, "inputs.mode == 'redeploy'");
    assert.equal(pre.env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    assert.match(
      pre.run,
      /release-runner\.mjs redeploy-preflight --sha "\$SHA"/,
    );
    const steps = wf.jobs.deploy.steps;
    // The same start, poll and status-only log as a release: only the verb differs.
    const start = byId(steps, "release");
    assert.equal(start.if, "inputs.mode != 'rollback'");
    assert.equal(start.env.MODE, "${{ inputs.mode }}");
    assert.equal(byId(steps, "poll").if, "inputs.mode != 'rollback'");
    const record = byId(steps, "redeploy-record");
    assert.equal(
      record.if,
      "always() && inputs.mode == 'redeploy' && steps.poll.outputs.terminal != ''",
    );
    assert.equal(record.env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    assert.equal(record.env.TERMINAL, "${{ steps.poll.outputs.terminal }}");
    assert.match(
      record.run,
      /release-runner\.mjs redeploy-record --sha "\$SHA" --state "\$TERMINAL"/,
    );
    // Only the release's own record step cuts a Release and feeds the digest.
    const cuts = steps.filter((s) =>
      /release-runner\.mjs record /.test(s.run ?? ""),
    );
    assert.deepEqual(
      cuts.map((s) => s.id),
      ["record"],
    );
    assert.match(wf.jobs.digest.if, /^inputs\.mode == 'release' && /);
  });

  it("refuses an empty or whitespace-only owner_quote before any other step", () => {
    const first = Object.keys(wf.jobs)[0];
    assert.equal(first, "preflight");
    const step = wf.jobs.preflight.steps[0];
    assert.equal(step.env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    assert.match(step.run, /\$\{OWNER_QUOTE\/\/\[\[:space:\]\]\/\}/);
    assert.match(step.run, /exit 1/);
    // Every other job runs only after the pre-flight (the quote check included).
    assert.equal(wf.jobs.deploy.needs, "preflight");
    assert.equal(wf.jobs.digest.needs, "deploy");
  });

  it("the quote reaches steps only through env:, never ${{ }} inside run:", () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      for (const step of job.steps ?? []) {
        assert.equal(
          /\$\{\{/.test(step.run ?? ""),
          false,
          `${name}: ${step.name}`,
        );
      }
    }
    // The run title and `refusal-notice`'s condition only compare the quote with
    // POLICY_QUOTE (pinned below); every other use is an env: hand-off.
    const quoteUses =
      raw
        .split("\n")
        .filter((l) => !l.startsWith("run-name:"))
        .filter((l) => l.trim() !== `inputs.owner_quote == '${POLICY_QUOTE}'`)
        .join("\n")
        .match(/inputs\.owner_quote/g) ?? [];
    const envUses = [...Object.values(wf.jobs)].flatMap((job) =>
      (job.steps ?? []).filter(
        (s) => s.env?.OWNER_QUOTE === "${{ inputs.owner_quote }}",
      ),
    );
    assert.equal(quoteUses.length, envUses.length);
  });

  it("one release at a time in its own group deploy-prod, none cancelled", () => {
    assert.deepEqual(wf.concurrency, {
      group: "deploy-prod",
      "cancel-in-progress": false,
    });
    // The changesets workflow keeps `release`; the two groups never meet (#3125).
    assert.equal(parse(read("release.yml")).concurrency.group, "release");
  });

  it("the deploy job runs in Environment production with deployment: false", () => {
    assert.deepEqual(wf.jobs.deploy.environment, {
      name: "production",
      deployment: false,
    });
    const withProduction = Object.entries(wf.jobs)
      .filter(([, job]) => environmentOf(job) === "production")
      .map(([name]) => name);
    assert.deepEqual(withProduction, ["deploy"]);
  });

  it("the prod ssh key is read only by the deploy job, the data-secret job and the zitadel-restore job", () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (name === "deploy") continue;
      assert.equal(JSON.stringify(job).includes("PROD_SSH_KEY"), false, name);
    }
    // #4068: data-secret.yml applies a box-encrypted data.env change over the
    // same deploy hop; it shares Environment production and the deploy-prod
    // concurrency group, and only its one `data-secret` job may hold the key; its
    // #4554 re-bundle jobs call recovery-custody.yml, which holds the read key only.
    const dataSecret = parse(read("data-secret.yml"));
    assert.equal(environmentOf(dataSecret.jobs["data-secret"]), "production");
    for (const [name, job] of Object.entries(dataSecret.jobs)) {
      if (name === "data-secret") continue;
      assert.equal(job.uses, "./.github/workflows/recovery-custody.yml", name);
      assert.equal(JSON.stringify(job).includes("PROD_SSH_KEY"), false, name);
    }
    // #4932: the restore of the IdP database, a write over the same hop.
    const zitadel = parse(read("zitadel-restore.yml"));
    assert.deepEqual(Object.keys(zitadel.jobs), ["zitadel-restore"]);
    assert.equal(environmentOf(zitadel.jobs["zitadel-restore"]), "production");
    for (const file of readdirSync(WORKFLOWS).filter((f) =>
      /\.ya?ml$/.test(f),
    )) {
      if (
        ["deploy-prod.yml", "data-secret.yml", "zitadel-restore.yml"].includes(
          file,
        )
      )
        continue;
      assert.equal(read(file).includes("secrets.PROD_SSH_KEY"), false, file);
    }
  });

  it("carries the spec's permissions: write only where the release needs it", () => {
    assert.deepEqual(wf.permissions, { contents: "read" });
    assert.deepEqual(wf.jobs.deploy.permissions, {
      actions: "read",
      checks: "read",
      contents: "write",
      deployments: "write",
      issues: "read",
      "pull-requests": "read",
      statuses: "read",
    });
    const pre = wf.jobs.preflight.permissions;
    assert.equal(
      Object.values(pre).every((v) => v === "read"),
      true,
      "the pre-flight writes nothing",
    );
    for (const scope of [
      "actions",
      "checks",
      "contents",
      "issues",
      "pull-requests",
      "statuses",
    ]) {
      assert.equal(pre[scope], "read", scope);
    }
  });

  it("runs the runner pre-flight, then release prod / status prod over ssh", () => {
    assert.match(
      stepRuns(wf.jobs.preflight),
      /node tools\/deploy\/release-runner\.mjs preflight --sha "\$SHA"/,
    );
    const deploy = stepRuns(wf.jobs.deploy);
    assert.match(
      deploy,
      /"\$verb prod \$SHA" \\\n\s+< "manifest\/images-\$SHA\.json"/,
    );
    assert.match(
      deploy,
      /verb=release\nif \[ "\$MODE" = redeploy \]; then verb=redeploy; fi/,
    );
    assert.match(deploy, /"status prod \$SHA"/);
    // Every ssh call goes through the helper, which pins the host key.
    assert.doesNotMatch(deploy, /\bssh -/);
    const download = wf.jobs.deploy.steps.find((s) =>
      String(s.uses ?? "").startsWith("actions/download-artifact"),
    );
    assert.equal(
      download.with["run-id"],
      "${{ needs.preflight.outputs.images-run-id }}",
    );
  });

  it("4649: a release installs the migration guard's parser — pinned pnpm, root only, no lifecycle scripts — before the runner pre-flight; no other mode installs", () => {
    const steps = wf.jobs.preflight.steps;
    const at = (pred) => steps.findIndex(pred);
    const pnpm = at((s) =>
      String(s.uses ?? "").startsWith("pnpm/action-setup"),
    );
    const node = at((s) =>
      String(s.uses ?? "").startsWith("actions/setup-node"),
    );
    const install = at((s) => /\bpnpm install\b/.test(s.run ?? ""));
    const preflight = at((s) => s.name === "Runner pre-flight");
    for (const i of [pnpm, node, install, preflight]) assert.ok(i >= 0);
    assert.equal(
      steps[pnpm].uses,
      "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115",
    );
    assert.equal(steps[pnpm].if, "inputs.mode == 'release'");
    assert.equal(
      steps[node].with.cache,
      "${{ inputs.mode == 'release' && 'pnpm' || '' }}",
    );
    assert.equal(steps[install].if, "inputs.mode == 'release'");
    assert.equal(
      steps[install].run.trim(),
      "pnpm install --frozen-lockfile --filter . --ignore-scripts",
    );
    assert.ok(pnpm < node && node < install && install < preflight);
    // Exactly two installs: the pre-flight's and the automatic rollback's (#4651 d).
    const installs = Object.entries(wf.jobs)
      .filter(([, job]) =>
        (job.steps ?? []).some((s) => /\bpnpm install\b/.test(s.run ?? "")),
      )
      .map(([name]) => name);
    assert.deepEqual(installs, ["preflight", "auto-rollback"]);
  });

  it("5088: a rollback installs the SQL parser only for a range with migrations, bounded, and never fails on it", () => {
    const steps = wf.jobs.preflight.steps;
    const at = (id) => {
      const i = steps.findIndex((s) => s.id === id);
      assert.ok(i >= 0, id);
      return i;
    };
    const probe = at("rollback-migrations");
    const pre = at("rollback-preflight");
    assert.equal(steps[probe].if, "inputs.mode == 'rollback'");
    assert.equal(steps[probe]["continue-on-error"], true);
    assert.equal(steps[probe]["timeout-minutes"], 2);
    assert.match(
      steps[probe].run,
      /release-runner\.mjs rollback-migrations --sha "\$SHA"/,
    );
    // Whatever the probe could not tell installs the parser; only its «false» skips it.
    const cond =
      "inputs.mode == 'rollback' && steps.rollback-migrations.outputs.parser != 'false'";
    const guarded = steps.filter((s) => s.if === cond);
    assert.equal(guarded.length, 2);
    assert.match(guarded[0].uses, /^pnpm\/action-setup@/);
    assert.equal(
      guarded[1].run,
      "pnpm install --frozen-lockfile --filter . --ignore-scripts",
    );
    let budget = steps[probe]["timeout-minutes"];
    for (const s of guarded) {
      assert.equal(s["continue-on-error"], true);
      assert.ok(s["timeout-minutes"] > 0);
      budget += s["timeout-minutes"];
      assert.ok(steps.indexOf(s) > probe && steps.indexOf(s) < pre);
    }
    assert.ok(budget < wf.jobs.preflight["timeout-minutes"]);
    // No other step of the job that a rollback runs installs anything.
    for (const s of steps)
      if (/pnpm/.test(`${s.uses ?? ""}${s.run ?? ""}`) && !guarded.includes(s))
        assert.equal(s.if, "inputs.mode == 'release'");
    // The word reaches the pre-flight and the record; a failed pre-flight still stops.
    assert.equal(steps[pre].env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    assert.equal(steps[pre]["continue-on-error"], undefined);
  });

  it("prints status lines only: no journal, compose logs or raw status json", () => {
    const deploy = stepRuns(wf.jobs.deploy);
    for (const banned of [
      "journalctl",
      "docker compose logs",
      'echo "$json"',
      "cat manifest",
    ]) {
      assert.equal(deploy.includes(banned), false, banned);
    }
    assert.equal(raw.includes("upload-artifact"), false);
  });

  it("writes the record for success and failure after a terminal status only", () => {
    const record = wf.jobs.deploy.steps.find((s) =>
      /release-runner\.mjs record/.test(s.run ?? ""),
    );
    assert.equal(
      record.if,
      "always() && inputs.mode == 'release' && steps.poll.outputs.terminal != ''",
    );
    assert.equal(record.env.OWNER_QUOTE, "${{ inputs.owner_quote }}");
    assert.match(
      record.run,
      /--state "\$TERMINAL" --previous-sha "\$PREVIOUS_SHA"/,
    );
    const poll = stepRuns(wf.jobs.deploy);
    assert.match(poll, /terminal succeeded/);
    assert.match(poll, /terminal failed/);
    assert.match(poll, /\.driver\.previousSha/);
  });

  it("lost contact and the 60-min time-out record `unknown` before failing the job", () => {
    const poll = wf.jobs.deploy.steps.find((s) => s.id === "poll").run;
    // Each `exit 1` that leaves the loop without a driver verdict sets one first,
    // so the record step (`terminal != ''`) still writes the Deployment record.
    for (const [why, marker] of [
      ["ssh lost", /failed \$ssh_failures times in a row/],
      ["time-out", /did not finish within 60 min/],
    ]) {
      const at = poll.search(marker);
      assert.ok(at > 0, why);
      const exit = poll.indexOf("exit 1", at);
      const unknown = poll.indexOf("terminal unknown", at);
      assert.ok(unknown > at && unknown < exit, why);
    }
  });

  it("the digest runs only for a newly written success record", () => {
    const record = wf.jobs.deploy.steps.find((s) =>
      /release-runner\.mjs record/.test(s.run ?? ""),
    );
    assert.equal(record.id, "record");
    assert.equal(
      wf.jobs.deploy.outputs.recorded,
      "${{ steps.record.outputs.recorded }}",
    );
  });

  it("exposes no escape hatch", () => {
    for (const hatch of [
      "skip-ci-check",
      "release-gate-exempt",
      "allow-live-broadcast",
      "--ref",
      "retry-failed",
      "hotfix",
    ]) {
      assert.equal(raw.replace(/^\s*#.*$/gm, "").includes(hatch), false, hatch);
    }
  });

  it("5266: a digest dispatched without a sha reads the newest Deployment by GET", () => {
    // `gh api` with fields sends a POST unless the method is named.
    assert.match(
      read("release-digest.yml"),
      /gh api -X GET repos\/\{owner\}\/\{repo\}\/deployments -f environment=production/,
    );
  });

  it("calls release-digest.yml on success with the webhook secret passed", () => {
    const job = wf.jobs.digest;
    assert.equal(job.uses, "./.github/workflows/release-digest.yml");
    assert.equal(
      job.if,
      "inputs.mode == 'release' && needs.deploy.result == 'success' && needs.deploy.outputs.recorded == 'new'",
    );
    assert.deepEqual(job.with, { sha: "${{ inputs.sha }}" });
    assert.deepEqual(job.secrets, {
      MATTERMOST_WEBHOOK_URL: "${{ secrets.MATTERMOST_WEBHOOK_URL }}",
    });
    // A called workflow's token cannot exceed its caller job's grant.
    for (const [scope, level] of Object.entries(digest.permissions)) {
      assert.equal(job.permissions[scope], level, scope);
    }
  });
});

describe("4680: deploy-prod.yml — the public release post", () => {
  it("calls release-public-post.yml only after a newly recorded release whose bake passed, the four secrets passed", () => {
    const job = wf.jobs["public-post"];
    assert.equal(job.uses, "./.github/workflows/release-public-post.yml");
    // Its condition is evaluated in «5267» below.
    assert.deepEqual(job.needs, ["deploy", "bake", "bake-again"]);
    // GitHub refuses continue-on-error on a job that calls a workflow.
    assert.equal("continue-on-error" in job, false);
    assert.deepEqual(job.with, { sha: "${{ inputs.sha }}" });
    assert.deepEqual(job.secrets, {
      TEAM_BOT_TOKEN: "${{ secrets.TEAM_BOT_TOKEN }}",
      PUBLIC_CHANNEL_ID: "${{ secrets.PUBLIC_CHANNEL_ID }}",
      TEAM_CHAT_ID: "${{ secrets.TEAM_CHAT_ID }}",
      MATTERMOST_WEBHOOK_URL: "${{ secrets.MATTERMOST_WEBHOOK_URL }}",
    });
    for (const [scope, level] of Object.entries(publicPost.permissions)) {
      assert.equal(job.permissions[scope], level, scope);
    }
    assert.ok(Object.values(job.permissions).every((l) => l === "read"));
  });
});

describe("4680: release-public-post.yml", () => {
  const job = publicPost.jobs.post;
  const post = job.steps.find((s) => s.name === "Compose and post");

  it("triggers on workflow_call (sha + the bot secrets), deployment_status and workflow_dispatch (sha, prs, dry_run)", () => {
    assert.deepEqual(Object.keys(publicPost.on).sort(), [
      "deployment_status",
      "workflow_call",
      "workflow_dispatch",
    ]);
    const call = publicPost.on.workflow_call;
    assert.equal(call.inputs.sha.required, true);
    assert.deepEqual(Object.keys(call.secrets).sort(), [
      "MATTERMOST_WEBHOOK_URL",
      "PUBLIC_CHANNEL_ID",
      "TEAM_BOT_TOKEN",
      "TEAM_CHAT_ID",
    ]);
    assert.deepEqual(
      Object.keys(publicPost.on.workflow_dispatch.inputs).sort(),
      ["dry_run", "prs", "sha"],
    );
  });

  it("keeps the release-digest guard and reads only", () => {
    assert.match(job.if, /inputs\.sha != ''/);
    assert.match(job.if, /deployment_status\.state == 'success'/);
    assert.match(job.if, /deployment\.environment == 'production'/);
    assert.deepEqual(publicPost.permissions, {
      contents: "read",
      deployments: "read",
      "pull-requests": "read",
    });
  });

  it("waits 30 minutes on the break-glass path only, then hands the Deployment id to the script", () => {
    const wait = job.steps.find((s) => /sleep 1800/.test(s.run ?? ""));
    assert.equal(wait.if, "github.event_name == 'deployment_status'");
    assert.ok(job["timeout-minutes"] > 30);
    assert.match(post.run, /--deployment-id "\$DEPLOYMENT_ID"/);
  });

  it("every step keeps itself green and no expression reaches a run: shell", () => {
    for (const step of job.steps) {
      if (step.run || step.uses)
        assert.equal(step["continue-on-error"], true, step.name ?? step.uses);
      assert.equal(/\$\{\{/.test(step.run ?? ""), false, step.name);
    }
  });

  it("the kill switch is the repository variable and every secret comes in through env:", () => {
    assert.equal(
      post.env.PUBLIC_POSTS_ENABLED,
      "${{ vars.PUBLIC_POSTS_ENABLED }}",
    );
    for (const key of [
      "TEAM_BOT_TOKEN",
      "PUBLIC_CHANNEL_ID",
      "TEAM_CHAT_ID",
      "MATTERMOST_WEBHOOK_URL",
    ])
      assert.equal(post.env[key], `\${{ secrets.${key} }}`, key);
    assert.match(post.run, /node tools\/public-notes\/release-post\.mjs/);
  });
});

describe("release-digest.yml", () => {
  it("is callable with sha + the webhook secret and keeps deployment_status", () => {
    assert.ok("deployment_status" in digest.on);
    assert.ok("workflow_dispatch" in digest.on);
    const call = digest.on.workflow_call;
    assert.equal(call.inputs.sha.required, true);
    assert.equal(call.inputs.sha.type, "string");
    assert.ok("MATTERMOST_WEBHOOK_URL" in call.secrets);
    assert.match(digest.jobs.digest.if, /inputs\.sha != ''/);
    const resolve = digest.jobs.digest.steps.find((s) =>
      s.name?.startsWith("Resolve target SHA"),
    );
    assert.equal(resolve.if, "github.event_name != 'deployment_status'");
  });
});

describe("3219: deploy-prod.yml — the rollback's real outcome after lost contact", () => {
  const steps = wf.jobs.deploy.steps;
  const byId = (id) => steps.find((s) => s.id === id);

  it("the start step names its outcome and continues into the poll after an ssh drop", () => {
    const start = byId("rollback");
    for (const outcome of [
      "started",
      "attached",
      "already-succeeded",
      "refused",
      "ssh-lost",
    ]) {
      assert.match(start.run, new RegExp(`outcome=${outcome}`), outcome);
    }
    assert.match(start.run, /since=\$\(date -u \+%s\)/);
    const lost = start.run.slice(start.run.indexOf("255)"));
    assert.ok(lost.indexOf("outcome=ssh-lost") < lost.indexOf(";;"));
    assert.doesNotMatch(lost.slice(0, lost.indexOf(";;")), /exit 1/);
  });

  it("the poll reads the start outcome, bounds the wait for a lost start and names each unknown", () => {
    const poll = byId("rollback-poll");
    assert.equal(poll.env.START, "${{ steps.rollback.outputs.outcome }}");
    assert.equal(poll.env.SINCE, "${{ steps.rollback.outputs.since }}");
    assert.match(poll.run, /since_args=\(--since "\$SINCE"\)/);
    assert.match(poll.run, /absent_grace=24/);
    for (const why of ["lost-contact", "timeout", "not-started"]) {
      assert.match(poll.run, new RegExp(`terminal unknown ${why}\n`), why);
    }
    assert.match(poll.run, /echo "reason=\$\{2:-\}" >> "\$GITHUB_OUTPUT"/);
  });

  it("the record and the notice take the reason; the record also takes the start outcome", () => {
    const record = byId("rollback-record");
    assert.equal(record.env.WHY, "${{ steps.rollback-poll.outputs.reason }}");
    // The start outcome as the poll resolved it (a recovered success reads as
    // `already-succeeded`).
    assert.equal(record.env.START, "${{ steps.rollback-poll.outputs.start }}");
    assert.match(record.run, /--why "\$WHY" --start "\$START"/);
    const notice = steps.find((s) => /rollback-notice/.test(s.run ?? ""));
    assert.equal(notice.env.WHY, "${{ steps.rollback-poll.outputs.reason }}");
    assert.match(notice.run, /--why "\$WHY"/);
  });
});

describe("3219: the rollback poll, run against a stubbed box", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const poll = wf.jobs.deploy.steps.find((s) => s.id === "rollback-poll");
  const REPO = fileURLToPath(new URL("../../", import.meta.url));

  // `ssh` prints the next canned `rollback-status` reply (the last one repeats);
  // `sleep` is instant. Returns the step's exit status and its outputs.
  const runPoll = ({ start, replies }) => {
    const dir = mkdtempSync(path.join(tmpdir(), "rb-poll-"));
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    replies.forEach((r, i) => writeFileSync(path.join(dir, `reply-${i}`), r));
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    stub(
      "ssh",
      [
        `n=$(cat "${dir}/n" 2>/dev/null || echo 0)`,
        `f="${dir}/reply-$n"; [ -f "$f" ] || f="${dir}/reply-${replies.length - 1}"`,
        `echo $((n + 1)) > "${dir}/n"`,
        'cat "$f"',
      ].join("\n"),
    );
    stub("sleep", "true");
    const out = path.join(dir, "out");
    writeFileSync(out, "");
    const r = spawnSync("bash", ["-e", "-c", poll.run], {
      timeout: 60_000,
      cwd: REPO,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
        SHA,
        START: start,
        SINCE: String(Date.parse("2026-10-28T10:00:00Z") / 1000),
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: out,
      },
    });
    const outputs = Object.fromEntries(
      readFileSync(out, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(/=(.*)/s).slice(0, 2)),
    );
    return {
      status: r.status,
      outputs,
      polls: Number(readFileSync(path.join(dir, "n"), "utf8")),
    };
  };
  const reply = (active, rc, record, live = "d".repeat(40)) =>
    JSON.stringify({
      rollback: record && { kind: "rollback", sha: SHA, from: null, ...record },
      driver: { unit: "u", active, rc, previousSha: null },
      live,
    });
  const none = reply("absent", null, null);

  it("a re-run answered already-succeeded records the box's succeeded verdict", () => {
    const r = runPoll({
      start: "already-succeeded",
      replies: [
        reply("inactive", 0, {
          state: "succeeded",
          endedAt: "2026-10-28T09:00:00Z",
        }),
      ],
    });
    assert.equal(r.status, 0);
    assert.equal(r.outputs.terminal, "succeeded");
  });

  it("a lost start whose rollback the box never started ends not-started after the grace, not the 30-min wait", () => {
    const r = runPoll({ start: "ssh-lost", replies: [none] });
    assert.equal(r.status, 1);
    assert.equal(r.outputs.terminal, "unknown");
    assert.equal(r.outputs.reason, "not-started");
    assert.equal(r.polls, 25);
  });

  it("a lost start whose rollback did start is polled to its verdict", () => {
    const r = runPoll({
      start: "ssh-lost",
      replies: [
        none,
        reply("active", null, {
          state: "running",
          startedAt: "2026-10-28T10:00:30Z",
          endedAt: null,
        }),
        reply("inactive", 0, {
          state: "succeeded",
          startedAt: "2026-10-28T10:00:30Z",
          endedAt: "2026-10-28T10:04:00Z",
        }),
      ],
    });
    assert.equal(r.status, 0);
    assert.equal(r.outputs.terminal, "succeeded");
  });

  it("4099: a rollback that appears after the box's longest checks (over 4.5 min) is polled to its verdict", () => {
    const record = { startedAt: "2026-10-28T10:04:40Z" };
    const r = runPoll({
      start: "ssh-lost",
      replies: [
        // 20 polls x 15 s = 5 min with nothing to see.
        ...Array(20).fill(none),
        reply("active", null, { ...record, state: "running", endedAt: null }),
        reply("inactive", 0, {
          ...record,
          state: "succeeded",
          endedAt: "2026-10-28T10:08:00Z",
        }),
      ],
    });
    assert.equal(r.status, 0);
    assert.equal(r.outputs.terminal, "succeeded");
    assert.equal(r.outputs.reason, "");
    assert.equal(r.polls, 22);
  });

  it("a lost start reads an earlier attempt's failed record as no rollback of this run", () => {
    const r = runPoll({
      start: "ssh-lost",
      replies: [
        reply("inactive", 1, {
          state: "failed",
          startedAt: "2026-10-28T08:00:00Z",
          endedAt: "2026-10-28T08:05:00Z",
        }),
      ],
    });
    assert.equal(r.outputs.reason, "not-started");
  });

  it("two lost calls in a row: an earlier attempt's success with the target live is recorded as recovered", () => {
    const r = runPoll({
      start: "ssh-lost",
      replies: [
        reply(
          "inactive",
          0,
          {
            state: "succeeded",
            startedAt: "2026-10-28T08:00:00Z",
            endedAt: "2026-10-28T08:05:00Z",
          },
          SHA,
        ),
      ],
    });
    assert.equal(r.status, 0);
    assert.equal(r.outputs.terminal, "succeeded");
    assert.equal(r.outputs.start, "already-succeeded");
    assert.equal(r.polls, 1);
  });

  it("after a normal start, no record and no unit stays a failure", () => {
    const r = runPoll({ start: "started", replies: [none] });
    assert.equal(r.status, 1);
    assert.equal(r.outputs.terminal, "failed");
    assert.equal(r.polls, 1);
  });
});

describe("3439: the release poll names the failing phase and reason, run against a stubbed box", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const poll = wf.jobs.deploy.steps.find((s) => s.id === "poll");
  const REPO = fileURLToPath(new URL("../../", import.meta.url));

  const runPoll = (replies, outcome = "started") => {
    const dir = mkdtempSync(path.join(tmpdir(), "rel-poll-"));
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    replies.forEach((r, i) => writeFileSync(path.join(dir, `reply-${i}`), r));
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    stub(
      "ssh",
      [
        `n=$(cat "${dir}/n" 2>/dev/null || echo 0)`,
        `f="${dir}/reply-$n"; [ -f "$f" ] || f="${dir}/reply-${replies.length - 1}"`,
        `echo $((n + 1)) > "${dir}/n"`,
        'cat "$f"',
      ].join("\n"),
    );
    stub("sleep", "true");
    const out = path.join(dir, "out");
    writeFileSync(out, "");
    const r = spawnSync("bash", ["-e", "-c", poll.run], {
      timeout: 60_000,
      cwd: REPO,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
        SHA,
        OUTCOME: outcome,
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: out,
      },
    });
    const outputs = Object.fromEntries(
      readFileSync(out, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(/=(.*)/s).slice(0, 2)),
    );
    const polls = Number(readFileSync(path.join(dir, "n"), "utf8"));
    return { status: r.status, stdout: r.stdout, outputs, polls };
  };
  const reply = (active, rc, release, failure = null) =>
    JSON.stringify({
      release,
      unitAlive: active === "active",
      driver: { unit: "u", active, rc, previousSha: null, failure },
    });

  it("a red smoke after a recorded prune names phase=smoke and its probes, and hands them to the record", () => {
    const reason =
      "prod smoke RED (exit 1): failed probes api /v1/health — the new build is unhealthy";
    const r = runPoll([
      reply("active", null, { step: "prune", state: "running" }),
      reply(
        "failed",
        1,
        { step: "prune", state: "failed" },
        { phase: "smoke", reason },
      ),
    ]);
    assert.equal(r.status, 1);
    assert.match(
      r.stdout,
      /status: driver=active rc=- step=prune state=running\n/,
    );
    assert.ok(
      r.stdout.includes(
        `::error::release failed (driver=failed rc=1 step=prune state=failed phase=smoke reason=${reason})`,
      ),
      r.stdout,
    );
    assert.equal(r.outputs.terminal, "failed");
    assert.equal(r.outputs["failed-phase"], "smoke");
    assert.equal(r.outputs["failed-reason"], reason);
  });

  it("4100: prints the data box's storage driver once, and only as one [a-z0-9-]{1,32} word", () => {
    const withDriver = (active, rc, release, storageDriver) =>
      JSON.stringify({
        release,
        unitAlive: active === "active",
        driver: {
          unit: "u",
          active,
          rc,
          previousSha: null,
          failure: null,
          storageDriver,
        },
      });
    const r = runPoll([
      withDriver("active", null, { step: "up", state: "running" }, null),
      withDriver(
        "active",
        null,
        { step: "backup", state: "running" },
        "overlay2",
      ),
      withDriver(
        "inactive",
        0,
        { step: "finish", state: "succeeded" },
        "overlay2",
      ),
    ]);
    assert.equal(r.status, 0);
    assert.equal(
      r.stdout.match(/^data-box storage driver: overlay2$/gm)?.length,
      1,
      r.stdout,
    );
    const bad = runPoll([
      withDriver(
        "inactive",
        0,
        { step: "finish", state: "succeeded" },
        "overlay2; id",
      ),
    ]);
    assert.equal(bad.status, 0);
    assert.doesNotMatch(bad.stdout, /storage driver/);
  });

  it("a success carries no failure outputs", () => {
    const r = runPoll([
      reply("inactive", 0, { step: "finish", state: "succeeded" }),
    ]);
    assert.equal(r.status, 0);
    assert.equal(r.outputs.terminal, "succeeded");
    assert.equal(r.outputs["failed-phase"], "");
    assert.equal(r.outputs["failed-reason"], "");
  });

  // #4099: a start call that got no readable answer.
  const nothing = reply("absent", null, null);

  it("4099: a lost start the box never served ends without a verdict after the grace: no record, no hold", () => {
    const r = runPoll([nothing], "ssh-lost");
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.outputs, { started: "no" });
    assert.equal(r.polls, 25);
    // The next step turns that into a failed job, by the name the trigger reads.
    const steps = wf.jobs.deploy.steps;
    const next = steps[steps.indexOf(poll) + 1];
    assert.equal(next.name, NOT_STARTED_STEP);
    assert.equal(next.if, "steps.poll.outputs.started == 'no'");
    const run = spawnSync("bash", ["-e", "-c", next.run], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /^::error::.*production is untouched/);
  });

  it("4099: a lost start that did start the driver is polled to its verdict", () => {
    for (const outcome of ["ssh-lost", "unsettled"]) {
      const done = runPoll(
        [
          nothing,
          reply("active", null, { step: "pull", state: "running" }),
          reply("inactive", 0, { step: "finish", state: "succeeded" }),
        ],
        outcome,
      );
      assert.equal(done.status, 0, done.stdout);
      assert.equal(done.outputs.terminal, "succeeded");
    }
    const red = runPoll(
      [
        reply("active", null, { step: "up", state: "running" }),
        reply("failed", 1, { step: "up", state: "failed" }),
      ],
      "ssh-lost",
    );
    assert.equal(red.outputs.terminal, "failed");
    assert.equal(red.polls, 2, "seen running: its failure is this run's");
  });

  it("4099: what the box shows from an earlier run is no verdict of a lost start: unknown, which holds", () => {
    for (const earlier of [
      reply("failed", 1, { step: "pull", state: "failed" }),
      reply("absent", null, { step: "pull", state: "running" }),
    ]) {
      const r = runPoll([earlier], "ssh-lost");
      assert.equal(r.status, 1);
      assert.equal(r.outputs.terminal, "unknown");
      assert.equal(r.outputs.started, undefined);
    }
  });

  it("4099: after an answered start, no unit stays a failure at once", () => {
    const r = runPoll([nothing]);
    assert.equal(r.outputs.terminal, "failed");
    assert.equal(r.polls, 1);
  });

  it("the record steps pass the phase and reason on", () => {
    for (const id of ["record", "redeploy-record"]) {
      const step = wf.jobs.deploy.steps.find((s) => s.id === id);
      assert.equal(
        step.env.FAILED_PHASE,
        "${{ steps.poll.outputs.failed-phase }}",
        id,
      );
      assert.equal(
        step.env.FAILED_REASON,
        "${{ steps.poll.outputs.failed-reason }}",
        id,
      );
      assert.match(
        step.run,
        /--failed-phase "\$FAILED_PHASE" --failed-reason "\$FAILED_REASON"/,
        id,
      );
    }
  });
});

describe("4099: the start of the release driver, run against a stubbed box", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const start = wf.jobs.deploy.steps.find((s) => s.name === DRIVER_STEP);
  const REPO = fileURLToPath(new URL("../../", import.meta.url));
  const NO_CONNECTION = [
    255,
    "ssh: connect to host 192.0.2.1 port 22: Connection timed out\r",
  ];
  const BROKEN = [255, "client_loop: send disconnect: Broken pipe\r"];
  const STARTED = [0, "ds-release-driver: started ds-prod-x-driver"];
  const REFUSED = [3, "ds-release-driver: refused: not on main"];
  const BUSY = [
    3,
    "ds-release-driver: refused: another release-driver call for prod is in progress",
  ];

  // `ssh` answers with the next [rc, output] (the last one repeats) and reads the
  // manifest; `sleep` records its argument. Runs as GitHub does: `bash -e`.
  const runStart = (replies, mode = "release") => {
    const dir = mkdtempSync(path.join(tmpdir(), "start-"));
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    mkdirSync(path.join(dir, "manifest"));
    cpSync(
      path.join(REPO, "tools/deploy/lib/prod-ssh.sh"),
      path.join(dir, "tools/deploy/lib/prod-ssh.sh"),
    );
    writeFileSync(path.join(dir, `manifest/images-${SHA}.json`), "MANIFEST");
    replies.forEach(([rc, out], i) => {
      writeFileSync(path.join(dir, `out-${i}`), `${out}\n`);
      writeFileSync(path.join(dir, `rc-${i}`), String(rc));
    });
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    stub(
      "ssh",
      [
        "n=$(cat n 2>/dev/null || echo 0); echo $((n + 1)) > n",
        `[ -f "out-$n" ] || n=${replies.length - 1}`,
        'printf "%s < %s\\n" "${@: -1}" "$(cat)" >> ssh.log',
        'printf "%s\\n" "$*" > ssh.argv',
        'if [ "$(cat "rc-$n")" = 0 ]; then cat "out-$n"; else cat "out-$n" >&2; fi',
        'exit "$(cat "rc-$n")"',
      ].join("\n"),
    );
    stub("sleep", 'echo "$1" >> sleep.log');
    writeFileSync(path.join(dir, "out"), "");
    const r = spawnSync("bash", ["-e", "-c", start.run], {
      timeout: 60_000,
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
        SHA,
        MODE: mode,
        PROD_SSH_USER: "deploy",
        PROD_SSH_HOST: "box",
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: path.join(dir, "out"),
      },
    });
    const calls = readFileSync(path.join(dir, "ssh.log"), "utf8")
      .trim()
      .split("\n");
    assert.deepEqual(
      [...new Set(calls)],
      [`${mode} prod ${SHA} < MANIFEST`],
      "every attempt sends the same call with the whole manifest",
    );
    return {
      status: r.status,
      stdout: r.stdout,
      outcome: readFileSync(path.join(dir, "out"), "utf8").trim(),
      calls: calls.length,
      argv: readFileSync(path.join(dir, "ssh.argv"), "utf8"),
    };
  };

  it("an answer settles it with one call that notices a dead connection", () => {
    const r = runStart([STARTED]);
    assert.deepEqual([r.status, r.outcome, r.calls], [0, "outcome=started", 1]);
    assert.match(r.argv, /ServerAliveInterval=15 -o ServerAliveCountMax=8/);
    assert.equal(
      runStart([[0, "ds-release-driver: already-succeeded"]]).outcome,
      "outcome=already-succeeded",
    );
    // A message of the ssh client before the answer hides nothing.
    assert.equal(
      runStart([[0, `** WARNING: a notice\r\n${STARTED[1]}`]]).outcome,
      "outcome=started",
    );
    // The connection broke after the driver had answered.
    const late = runStart([[255, `${STARTED[1]}\n${BROKEN[1]}`]]);
    assert.deepEqual([late.outcome, late.calls], ["outcome=started", 1]);
  });

  it("one failed connection is made again, for a release and a redeploy, each attempt logged", () => {
    for (const mode of ["release", "redeploy"]) {
      const r = runStart([NO_CONNECTION, STARTED], mode);
      assert.deepEqual(
        [r.status, r.outcome, r.calls],
        [0, "outcome=started", 2],
        r.stdout,
      );
      assert.match(
        r.stdout,
        /rc=255 ssh: connect .*timed out \(attempt 1 of 5\)/,
      );
      assert.match(r.stdout, /rc=0 .* \(attempt 2 of 5\)/);
    }
  });

  it("a box never reached fails the step with one readable reason and no outcome", () => {
    const r = runStart([NO_CONNECTION]);
    assert.deepEqual([r.status, r.outcome, r.calls], [1, "", 5]);
    const errors = r.stdout.match(/^::error::.*$/gm);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /was not started: ssh: connect to host/);
  });

  it("a refusal fails the step at once", () => {
    for (const reply of [REFUSED, BUSY, [2, "ds-release-driver: bad sha"]]) {
      const r = runStart([reply]);
      assert.deepEqual([r.status, r.outcome, r.calls], [1, "", 1], reply[1]);
      assert.ok(r.stdout.includes(`refused: ${reply[1]}`), r.stdout);
    }
  });

  it("a connection broken in mid-call is called again and re-attaches, the driver lock waited out", () => {
    const r = runStart([
      BROKEN,
      BUSY,
      [0, "ds-release-driver: attached ds-prod-x-driver"],
    ]);
    assert.deepEqual(
      [r.status, r.outcome, r.calls],
      [0, "outcome=attached", 3],
    );
  });

  it("a mid-call break nothing settled is left to the poll, never read as «not started»", () => {
    for (const [replies, calls] of [
      [[BROKEN], 5],
      [[[255, ""]], 5],
      [[BROKEN, NO_CONNECTION], 5],
      [[BROKEN, BUSY], 5],
      // The refusal is the second call's; the first may still be running.
      [[BROKEN, REFUSED], 2],
    ]) {
      const r = runStart(replies);
      assert.deepEqual(
        [r.status, r.outcome, r.calls],
        [0, "outcome=ssh-lost", calls],
        r.stdout,
      );
    }
  });

  it("any other exit code does not prove that nothing started: the poll decides", () => {
    const r = runStart([
      [1, "ds-release-driver: systemd-run could not start ds-prod-x-driver"],
    ]);
    assert.deepEqual(
      [r.status, r.outcome, r.calls],
      [0, "outcome=unsettled", 1],
    );
  });

  it("a redeploy that may have reached the box fails: the poll could read the earlier run's result", () => {
    for (const reply of [BROKEN, [1, "ds-release-driver: x"]]) {
      const r = runStart([reply], "redeploy");
      assert.deepEqual([r.status, r.outcome, r.calls], [1, "", 1]);
    }
  });
});

describe("4099: a silently dead connection hangs no ssh call of the deploy job", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const REPO = fileURLToPath(new URL("../../", import.meta.url));
  const LOST = "client_loop: send disconnect: Broken pipe";

  // `ssh` records its options and its stdin, then loses the connection (rc 255).
  const runLost = (id, env = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), "dead-ssh-"));
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    mkdirSync(path.join(dir, "manifest"));
    mkdirSync(path.join(dir, "runner-temp"));
    cpSync(
      path.join(REPO, "tools/deploy/lib/prod-ssh.sh"),
      path.join(dir, "tools/deploy/lib/prod-ssh.sh"),
    );
    writeFileSync(path.join(dir, `manifest/images-${SHA}.json`), "MANIFEST");
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    stub("ssh", `echo "$* < $(cat)" >> calls; echo "${LOST}" >&2; exit 255`);
    stub("sleep", "true");
    writeFileSync(path.join(dir, "out"), "");
    const step = wf.jobs.deploy.steps.find((s) => s.id === id);
    const r = spawnSync("bash", ["-e", "-c", step.run], {
      timeout: 60_000,
      cwd: dir,
      encoding: "utf8",
      input: "",
      env: {
        ...process.env,
        PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
        SHA,
        PROD_SSH_USER: "deploy",
        PROD_SSH_HOST: "192.0.2.1",
        RUNNER_TEMP: "runner-temp",
        GITHUB_OUTPUT: "out",
        ...env,
      },
    });
    const read = (f) => readFileSync(path.join(dir, f), "utf8").trim();
    return { ...r, out: read("out"), calls: read("calls").split("\n") };
  };
  const call = (command, stdin = "") =>
    `-i runner-temp/prod-ssh/key -o UserKnownHostsFile=runner-temp/prod-ssh/known_hosts -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=8 deploy@192.0.2.1 ${command} < ${stdin}`.trim();

  it("the rollback start notices it, is not repeated and leaves the answer to the poll", () => {
    const r = runLost("rollback");
    assert.deepEqual(r.calls, [call(`rollback prod ${SHA}`, "MANIFEST")]);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.out, /^since=\d+\noutcome=ssh-lost$/);
    assert.ok(r.stdout.includes(`rollback: rc=255 ${LOST}\n`), r.stdout);
  });

  for (const [id, command, env] of [
    ["poll", "status", { OUTCOME: "started" }],
    ["rollback-poll", "rollback-status", { START: "started", SINCE: "0" }],
  ]) {
    it(`${command} polls notice it and give up after four in a row`, () => {
      const r = runLost(id, env);
      assert.deepEqual(
        r.calls.map((c) => c.trim()),
        Array(4).fill(call(`${command} prod ${SHA}`)),
      );
      assert.equal(r.status, 1);
      assert.match(r.out, /^terminal=unknown$/m);
      assert.ok(r.stdout.includes(`status: ssh failed (${LOST})\n`), r.stdout);
    });
  }
});

describe("3654: the registry check of the pre-flight", () => {
  it("the run title ends with the target SHA — retention keeps a queued or running run's images", () => {
    assert.equal(
      wf["run-name"],
      `Deploy prod \${{ inputs.mode }}\${{ inputs.owner_quote == '${POLICY_QUOTE}' && ' auto' || '' }} \${{ inputs.sha }}`,
    );
  });

  it("#4651: the title marks the trigger's release (owner_quote = POLICY_QUOTE) with ` auto`, read back by the trigger's hold", () => {
    const sha = "a".repeat(40);
    // The expression GitHub evaluates, rendered for both quotes.
    const render = (quote) =>
      wf["run-name"]
        .replace("${{ inputs.mode }}", "release")
        .replace("${{ inputs.sha }}", sha)
        .replace(
          /\$\{\{ inputs\.owner_quote == '([^']*)' && ' auto' \|\| '' \}\}/,
          (_, q) => (q === quote ? " auto" : ""),
        );
    assert.deepEqual(parseDeployRunTitle(render(POLICY_QUOTE)), {
      mode: "release",
      auto: true,
      sha,
    });
    assert.deepEqual(parseDeployRunTitle(render("го в прод")), {
      mode: "release",
      auto: false,
      sha,
    });
    assert.ok(
      !POLICY_QUOTE.includes("'"),
      "the quote fits a single-quoted literal",
    );
  });

  it("#4651: the step names the trigger's hold reads from a release run exist", () => {
    const names = (j) => j.steps.map((s) => s.name);
    for (const n of [DRIVER_STEP, NOT_STARTED_STEP])
      assert.ok(names(wf.jobs.deploy).includes(n), n);
    const ar = names(wf.jobs["auto-rollback"]);
    for (const n of [DECIDE_STEP, ROLLBACK_DISPATCH_STEP, NOTICE_STEP])
      assert.ok(ar.includes(n), n);
    assert.equal(
      wf.jobs["auto-rollback"].steps.find((s) => s.name === DECIDE_STEP).id,
      "decide",
    );
  });

  it("the pre-flight joins Environment build without a Deployment and reads only the pull-only token", () => {
    assert.deepEqual(wf.jobs.preflight.environment, {
      name: "build",
      deployment: false,
    });
    const text = JSON.stringify(wf.jobs.preflight);
    assert.deepEqual(
      [...new Set(text.match(/secrets\.[A-Z_]+/g))],
      ["secrets.REGISTRY_PULL_TOKEN"],
    );
    for (const id of [
      "preflight",
      "rollback-preflight",
      "redeploy-preflight",
    ]) {
      const step = wf.jobs.preflight.steps.find((s) => s.id === id);
      assert.equal(
        step.env.REGISTRY_PULL_TOKEN,
        "${{ secrets.REGISTRY_PULL_TOKEN }}",
        id,
      );
    }
  });
});

// #4089: the certified PostgreSQL artifact of a changed data input — the exact artifact
// the pre-flight selected, and no second delivery beside this SHA's running driver.
describe("deploy-prod.yml postgres artifact delivery", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const steps = wf.jobs.deploy.steps;
  const download = steps.find(
    (s) => s.name === "Download the certified PostgreSQL artifact",
  );
  const deliver = steps.find(
    (s) =>
      s.name === "Deliver the certified PostgreSQL artifact to ds-api-prod",
  );

  it("4089: the pre-flight hands on the selected artifact's id and API digest", () => {
    const out = wf.jobs.preflight.outputs;
    assert.equal(
      out["postgres-artifact-id"],
      "${{ steps.postgres-artifact.outputs.artifact-id }}",
    );
    assert.equal(
      out["postgres-artifact-digest"],
      "${{ steps.postgres-artifact.outputs.digest }}",
    );
  });

  it("4089: the download takes the artifact the pre-flight checked, by its id, never by name", () => {
    assert.equal(
      download.with["artifact-ids"],
      "${{ needs.preflight.outputs.postgres-artifact-id }}",
    );
    assert.equal(download.with.name, undefined);
    assert.equal(
      download.with["run-id"],
      "${{ needs.preflight.outputs.postgres-artifact-run-id }}",
    );
    assert.equal(
      download.if,
      "needs.preflight.outputs.postgres-artifact-id != ''",
    );
    assert.equal(
      deliver.if,
      "inputs.mode == 'release' && needs.preflight.outputs.postgres-artifact-id != ''",
    );
    assert.equal(
      deliver.env.ARTIFACT_DIGEST,
      "${{ needs.preflight.outputs.postgres-artifact-digest }}",
    );
  });

  // `ssh` answers `status prod <sha>` with the canned reply and logs every command.
  // #4099: the first `failures` deliveries end rc 255 with `error`.
  const runDeliver = (statusReply, { failures = 0, error = "" } = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), "pg-deliver-"));
    const lib = "tools/deploy/lib/prod-ssh.sh";
    cpSync(
      fileURLToPath(new URL(`../../${lib}`, import.meta.url)),
      path.join(dir, lib),
    );
    writeFileSync(path.join(dir, "failures"), String(failures));
    writeFileSync(path.join(dir, "error"), `${error}\n`);
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    mkdirSync(path.join(dir, "postgres-artifact"));
    writeFileSync(
      path.join(dir, "postgres-artifact", "certificate.json"),
      "{}",
    );
    writeFileSync(path.join(dir, "postgres-artifact", "images.tar"), "tar");
    writeFileSync(path.join(dir, "reply"), statusReply);
    writeFileSync(
      path.join(stubs, "ssh"),
      [
        "#!/usr/bin/env bash",
        `printf '%s\n' "\${@: -1}" >> "${dir}/ssh.log"`,
        `case "\${@: -1}" in "status "*) cat "${dir}/reply"; exit 0 ;; esac`,
        "cat >/dev/null",
        `n=$(cat "${dir}/failures"); [ "$n" -gt 0 ] || exit 0`,
        `echo $((n - 1)) > "${dir}/failures"; cat "${dir}/error" >&2; exit 255`,
        "",
      ].join("\n"),
    );
    writeFileSync(path.join(stubs, "sleep"), "#!/usr/bin/env bash\n");
    for (const name of ["ssh", "sleep"])
      chmodSync(path.join(stubs, name), 0o755);
    const r = spawnSync("bash", ["-e", "-o", "pipefail", "-c", deliver.run], {
      timeout: 60_000,
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
        SHA,
        ARTIFACT_DIGEST: "sha256:" + "b".repeat(64),
        PROD_SSH_USER: "deploy",
        PROD_SSH_HOST: "box",
        RUNNER_TEMP: dir,
      },
    });
    return {
      status: r.status,
      stdout: r.stdout + r.stderr,
      calls: readFileSync(path.join(dir, "ssh.log"), "utf8").trim().split("\n"),
    };
  };
  const status = (active) =>
    JSON.stringify({
      release: { state: "running" },
      driver: { unit: "u", active, rc: null, previousSha: null },
    });

  for (const active of ["active", "activating"]) {
    it(`4089: a re-run beside this SHA's ${active} driver delivers nothing — the start re-attaches`, () => {
      const r = runDeliver(status(active));
      assert.equal(r.status, 0, r.stdout);
      assert.deepEqual(r.calls, [`status prod ${SHA}`]);
      assert.match(r.stdout, /still runs/);
    });
  }

  for (const [label, reply] of [
    ["no driver of this SHA", status("absent")],
    ["a failed driver", status("failed")],
    ["an unreadable status reply", "not json"],
  ]) {
    it(`4089: with ${label} the certificate, then the images are delivered, digest and sums printed`, () => {
      const r = runDeliver(reply);
      assert.equal(r.status, 0, r.stdout);
      assert.deepEqual(r.calls, [
        `status prod ${SHA}`,
        `postgres-artifact prod ${SHA} certificate`,
        `postgres-artifact prod ${SHA} images`,
      ]);
      assert.match(
        r.stdout,
        new RegExp(`artifact digest: sha256:${"b".repeat(64)}`),
      );
      assert.match(r.stdout, /postgres-artifact\/images\.tar/);
    });
  }

  it("4099: a delivery is sent again only while no connection to the box was made", () => {
    const part = (name) => `postgres-artifact prod ${SHA} ${name}`;
    const again = runDeliver(status("absent"), {
      failures: 1,
      error: "ssh: connect to host box port 22: Connection timed out",
    });
    assert.equal(again.status, 0, again.stdout);
    assert.deepEqual(again.calls.slice(1), [
      part("certificate"),
      part("certificate"),
      part("images"),
    ]);
    const broken = runDeliver(status("absent"), {
      failures: 1,
      error: "Connection to box closed by remote host.",
    });
    assert.equal(broken.status, 255);
    assert.deepEqual(broken.calls.slice(1), [part("certificate")]);
  });
});

describe("4740: the trigger's release is refused unless AUTO_DEPLOY is on", () => {
  const step = wf.jobs.preflight.steps[0];
  const firstStep = (env) =>
    spawnSync("bash", ["-e", "-c", step.run], {
      timeout: 30_000,
      encoding: "utf8",
      env: {
        ...process.env,
        MODE: "release",
        REASON: "why",
        REHEARSE_ROLLBACK: "false",
        // The quote the step compares with, as the workflow gives it.
        POLICY_QUOTE: step.env.POLICY_QUOTE,
        ...env,
      },
    });

  it("refuses the policy quote for off, unset and any other value, naming the switch; `on` passes", () => {
    // An unset repository variable reaches the step as an empty string.
    for (const AUTO_DEPLOY of ["off", "", "true"]) {
      const r = firstStep({ OWNER_QUOTE: POLICY_QUOTE, AUTO_DEPLOY });
      assert.equal(r.status, 1, `AUTO_DEPLOY=${AUTO_DEPLOY}`);
      assert.match(r.stdout, /^::error::.*AUTO_DEPLOY.*nothing was touched/m);
    }
    const on = firstStep({ OWNER_QUOTE: POLICY_QUOTE, AUTO_DEPLOY: "on" });
    assert.equal(on.status, 0, on.stdout + on.stderr);
  });

  it("an operator's release, a redeploy and a rollback pass while the switch is off", () => {
    for (const env of [
      { MODE: "release", OWNER_QUOTE: "го в прод" },
      { MODE: "redeploy", OWNER_QUOTE: "го в прод" },
      // The automatic rollback dispatches a reason and no quote.
      { MODE: "rollback", OWNER_QUOTE: "" },
    ]) {
      const r = firstStep({ ...env, AUTO_DEPLOY: "off" });
      assert.equal(r.status, 0, `${env.MODE}: ${r.stdout}${r.stderr}`);
    }
  });

  it("the refusal skips every later job, the automatic rollback included", () => {
    // The jobs that can outlive a failed pre-flight; the other two are pinned in #4761.
    const outlive = Object.entries(wf.jobs)
      .filter(([, job]) =>
        /always\(\)|failure\(\)|cancelled\(\)/.test(job.if ?? ""),
      )
      .map(([name]) => name);
    assert.deepEqual(outlive.sort(), [
      "auto-rollback",
      // Evaluated on a refused pre-flight in «5267».
      "public-post",
      "refusal-notice",
      "wake-auto-deploy",
    ]);
    // Its condition, evaluated with the facts of a refused pre-flight: the deploy and
    // bake jobs skipped, their outputs empty.
    const runs = new Function(
      "always",
      "inputs",
      "needs",
      `return ${wf.jobs["auto-rollback"].if.replaceAll("needs.bake-again", 'needs["bake-again"]')}`,
    );
    const skipped = { result: "skipped", outputs: {} };
    const evaluate = (deploy) =>
      runs(
        () => true,
        { mode: "release" },
        { deploy, bake: skipped, "bake-again": skipped },
      );
    assert.equal(evaluate(skipped), false);
    assert.equal(
      evaluate({ result: "failure", outputs: { terminal: "failed" } }),
      true,
    );
  });
});

describe("4761: the refusal notice and the trigger's wake-up", () => {
  /** A job's `if:` evaluated on given facts. */
  const runs = (job, { inputs = {}, vars = {}, needs, cancelled = false }) =>
    new Function(
      "inputs",
      "vars",
      "needs",
      "cancelled",
      "always",
      "startsWith",
      `return ${job.if.replace(/needs\.([a-z]+-[a-z-]+)/g, 'needs["$1"]')}`,
    )(
      inputs,
      vars,
      needs,
      () => cancelled,
      () => true,
      (text, prefix) => String(text ?? "").startsWith(prefix),
    );

  describe("refusal-notice", () => {
    const job = wf.jobs["refusal-notice"];
    const AUTO = {
      inputs: { mode: "release", owner_quote: POLICY_QUOTE },
      vars: { AUTO_DEPLOY: "on" },
      needs: { preflight: { result: "failure" } },
    };

    it("runs for the trigger's own release refused by any pre-flight step", () => {
      assert.equal(job.needs, "preflight");
      assert.equal(runs(job, AUTO), true);
      // A pre-flight time-out ends the job as cancelled, not the workflow.
      assert.equal(
        runs(job, { ...AUTO, needs: { preflight: { result: "cancelled" } } }),
        true,
      );
    });

    it("stays silent for a pass, a manual release, another mode, AUTO_DEPLOY off and a cancelled run", () => {
      for (const over of [
        { needs: { preflight: { result: "success" } } },
        { inputs: { mode: "release", owner_quote: "го в прод" } },
        { inputs: { mode: "rollback", owner_quote: "" } },
        { vars: { AUTO_DEPLOY: "off" } },
        { vars: {} },
        { cancelled: true },
      ])
        assert.equal(
          runs(job, { ...AUTO, ...over }),
          false,
          JSON.stringify(over),
        );
    });

    it("5088: runs for a refused rollback the automatic rollback dispatched, rehearsal included, whatever the switch", () => {
      const rollback = (reason, over = {}) =>
        runs(job, {
          ...AUTO,
          inputs: { mode: "rollback", owner_quote: "", reason },
          vars: {},
          ...over,
        });
      for (const prefix of [AUTO_ROLLBACK_PREFIX, REHEARSAL_PREFIX]) {
        const reason = `${prefix} релиз aaaaaaaaaaaa красный`;
        assert.equal(rollback(reason), true, prefix);
        assert.equal(
          rollback(reason, { needs: { preflight: { result: "success" } } }),
          false,
        );
        assert.equal(rollback(reason, { cancelled: true }), false);
        // The prefix speaks for a rollback only.
        assert.equal(
          runs(job, {
            ...AUTO,
            inputs: { mode: "redeploy", owner_quote: "x", reason },
          }),
          false,
        );
      }
      for (const reason of ["", "login down", "не автооткат: login down"])
        assert.equal(rollback(reason), false, reason);
    });

    it("reports the one-line refusal only, with read permissions", () => {
      assert.deepEqual(job.permissions, {
        actions: "read",
        contents: "read",
        "pull-requests": "read",
      });
      const step = job.steps.at(-1);
      assert.equal(step.env.REFUSAL, "${{ needs.preflight.outputs.refusal }}");
      assert.equal(
        wf.jobs.preflight.outputs.refusal,
        "${{ steps.preflight.outputs.refusal || steps.postgres-artifact.outputs.refusal || steps.rollback-preflight.outputs.refusal }}",
      );
      assert.equal(step.env.MODE, "${{ inputs.mode }}");
      assert.equal(
        step.run,
        'node tools/deploy/auto-deploy.mjs refusal-notice --sha "$SHA"',
      );
    });
  });

  describe("wake-auto-deploy", () => {
    const job = wf.jobs[WAKE_JOB];
    it("runs at the end of every release run — refused, failed, rolled back and cancelled ones too", () => {
      assert.deepEqual(
        [...job.needs].sort(),
        Object.keys(wf.jobs)
          .filter((n) => n !== WAKE_JOB)
          .sort(),
      );
      // No outcome is read: `always()` and the mode are the whole condition.
      assert.equal(job.if, "always() && inputs.mode == 'release'");
      for (const cancelled of [false, true])
        assert.equal(
          runs(job, { inputs: { mode: "release" }, cancelled }),
          true,
        );
    });

    it("never runs after a rollback or a redeploy", () => {
      for (const mode of ["rollback", "redeploy"])
        assert.equal(runs(job, { inputs: { mode } }), false, mode);
    });

    it("its job changes nothing in how a release run is read", () => {
      const jobs = (deploy, steps) => [
        { name: "deploy", conclusion: deploy, steps },
        { name: "bake", conclusion: "skipped", steps: [] },
        { name: "auto-rollback", conclusion: "skipped", steps: [] },
      ];
      const driver = [{ name: DRIVER_STEP, conclusion: "success" }];
      for (const [before, held] of [
        [jobs("skipped", []), false],
        [jobs("failure", driver), true],
      ])
        for (const conclusion of [null, "success", "failure"]) {
          const after = [...before, { name: WAKE_JOB, conclusion, steps: [] }];
          assert.equal(releaseRunEvent(after), releaseRunEvent(before));
          assert.equal(releaseRunEvent(after) !== null, held);
        }
      // The CI gate counts no deploy-prod run, so none of its jobs.
      assert.ok(
        NON_CI_WORKFLOW_PATHS.includes(".github/workflows/deploy-prod.yml"),
      );
    });

    it("dispatches auto-deploy.yml on main with this run's id, and never reddens the run", () => {
      assert.deepEqual(job.permissions, {
        actions: "write",
        contents: "read",
        "pull-requests": "read",
      });
      const { run } = job.steps[0];
      assert.match(
        run,
        /gh workflow run auto-deploy\.yml -f deploy-run="\$GITHUB_RUN_ID"/,
      );
      const r = spawnSync(
        "bash",
        ["-e", "-c", `gh() { return 1; }; sleep() { :; }; ${run}`],
        { encoding: "utf8", timeout: 30_000 },
      );
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /^::warning::/m);
    });
  });
});

describe("4650: the automatic rollback after a release", () => {
  // A throwaway history the decide step's `git diff` reads through GIT_DIR: PREV,
  // then SHA (plain) or MIG_SHA (carrying a migration) on top of it.
  const history = (() => {
    const dir = mkdtempSync(path.join(tmpdir(), "auto-rb-git-"));
    const git = (...args) => {
      const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    git("init", "-q");
    git("config", "user.email", "t@example.test");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    writeFileSync(path.join(dir, "a.txt"), "1");
    git("add", ".");
    git("commit", "-qm", "prev");
    const prev = git("rev-parse", "HEAD");
    writeFileSync(path.join(dir, "a.txt"), "2");
    git("commit", "-qam", "release");
    const sha = git("rev-parse", "HEAD");
    mkdirSync(path.join(dir, "apps/api/drizzle"), { recursive: true });
    writeFileSync(
      path.join(dir, "apps/api/drizzle/0090_x.sql"),
      "CREATE TABLE x ();",
    );
    git("add", ".");
    git("commit", "-qm", "additive migration");
    const addSha = git("rev-parse", "HEAD");
    writeFileSync(
      path.join(dir, "apps/api/drizzle/0091_drop.sql"),
      "DROP TABLE x;",
    );
    git("add", ".");
    git("commit", "-qm", "contracting migration");
    return {
      gitDir: path.join(dir, ".git"),
      prev,
      sha,
      addSha,
      dropSha: git("rev-parse", "HEAD"),
    };
  })();
  const SHA = history.sha;
  const PREV = history.prev;
  const REPO = fileURLToPath(new URL("../../", import.meta.url));
  const job = wf.jobs["auto-rollback"];
  const step = (id) => job.steps.find((s) => s.id === id);

  it("the deploy job hands on the release poll's verdict and basis", () => {
    for (const name of [
      "terminal",
      "previous-sha",
      "failed-phase",
      "failed-reason",
    ]) {
      assert.equal(
        wf.jobs.deploy.outputs[name],
        `\${{ steps.poll.outputs.${name} }}`,
        name,
      );
    }
  });

  it("bakes only a newly recorded release success, reading /v1/health and nothing secret", () => {
    const bake = wf.jobs.bake;
    assert.deepEqual(bake.needs, "deploy");
    assert.equal(
      bake.if,
      "inputs.mode == 'release' && needs.deploy.result == 'success' && needs.deploy.outputs.recorded == 'new'",
    );
    assert.deepEqual(bake.permissions, { contents: "read" });
    assert.equal(environmentOf(bake), undefined);
    assert.equal(JSON.stringify(bake).includes("secrets."), false);
    assert.match(
      stepRuns(bake),
      /node tools\/deploy\/auto-rollback\.mjs bake --sha "\$SHA"/,
    );
  });

  it("runs for a release only — a rollback run dispatches nothing, so no loop", () => {
    assert.deepEqual(job.needs, ["deploy", "bake", "bake-again"]);
    assert.match(job.if, /^always\(\) && inputs\.mode == 'release' &&/);
    for (const cond of [
      "needs.deploy.outputs.terminal == 'failed'",
      "needs.deploy.outputs.terminal == 'unknown'",
      "needs.bake.result == 'failure'",
      "needs.bake.outputs.verdict == 'red'",
    ]) {
      assert.ok(job.if.includes(cond), cond);
    }
    // Only this job may dispatch this workflow; `wake-auto-deploy` (#4761) only wakes
    // the trigger.
    assert.deepEqual(job.permissions, {
      actions: "write",
      contents: "read",
      "pull-requests": "read",
    });
    for (const [name, other] of Object.entries(wf.jobs)) {
      if (name === "auto-rollback" || name === WAKE_JOB) continue;
      assert.notEqual(other.permissions?.actions, "write", name);
      assert.equal(stepRuns(other).includes("gh workflow run"), false, name);
    }
    assert.equal(environmentOf(job), undefined);
  });

  it("every value reaches the steps through env:, never ${{ }} inside run:", () => {
    for (const s of [...job.steps, ...wf.jobs.bake.steps]) {
      assert.equal((s.run ?? "").includes("${{"), false, s.name);
    }
    assert.equal(
      step("dispatch").if,
      "steps.decide.outputs.action == 'rollback'",
    );
    assert.match(
      stepRuns(job),
      /gh workflow run deploy-prod\.yml \\\n\s+-f mode=rollback -f sha="\$TARGET" -f reason="\$REASON"/,
    );
  });

  // The dry run of the path (#4650 item 5): the decide → dispatch → notice steps of
  // the workflow, run as written against stubbed `git` and `gh` — the rehearsal
  // before #4651 switches auto-deploy on.
  const dryRun = ({ env, sha = SHA }) => {
    const dir = mkdtempSync(path.join(tmpdir(), "auto-rb-"));
    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs);
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    stub("gh", `printf '%s\\n' "$@" > "${dir}/gh-args"`);
    const out = path.join(dir, "out");
    writeFileSync(out, "");
    const base = {
      ...process.env,
      PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
      SHA: sha,
      GIT_DIR: history.gitDir,
      GITHUB_OUTPUT: out,
      // Git Bash on a Windows workstation would rewrite a leading `/v1/…` value.
      MSYS_NO_PATHCONV: "1",
      MATTERMOST_WEBHOOK_URL: "",
    };
    const run = (s, extra) =>
      spawnSync("bash", ["-e", "-c", s.run], {
        timeout: 60_000,
        cwd: REPO,
        encoding: "utf8",
        env: { ...base, ...extra },
      });
    const decided = run(step("decide"), env);
    assert.equal(decided.status, 0, decided.stderr);
    const outputs = Object.fromEntries(
      readFileSync(out, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(/=(.*)/s).slice(0, 2)),
    );
    let ghArgs = null;
    let dispatch = "skipped";
    if (outputs.action === "rollback") {
      const d = run(step("dispatch"), {
        TARGET: outputs.target,
        REASON: outputs.text,
      });
      assert.equal(d.status, 0, d.stderr);
      dispatch = "success";
      ghArgs = readFileSync(path.join(dir, "gh-args"), "utf8")
        .trim()
        .split("\n");
    }
    const notice = run(step("notice"), {
      ACTION: outputs.action,
      TARGET: outputs.target,
      TEXT: outputs.text,
      DISPATCH: dispatch,
    });
    return { outputs, ghArgs, notice };
  };
  const failed = {
    TERMINAL: "failed",
    PREVIOUS_SHA: PREV,
    FAILED_PHASE: "smoke",
    FAILED_REASON:
      "prod smoke RED (exit 1): failed probes api /v1/health — the new build is unhealthy",
    BAKE_RESULT: "skipped",
    BAKE_VERDICT: "",
    BAKE_DETAIL: "",
    BAKE_REGION: "",
    BAKE_AGAIN_RESULT: "skipped",
    BAKE_AGAIN_VERDICT: "",
    BAKE_AGAIN_DETAIL: "",
    BAKE_AGAIN_REGION: "",
  };

  describe("5267: the watch goes on another machine when the first one lost its path", () => {
    const { bake, "bake-again": again } = wf.jobs;

    /**
     * Which jobs of a release run start, by GitHub's rules: an `if` without a status
     * function also needs every needed job to have succeeded. `ends` = how a job that
     * starts ends; `forced` = how it ends whatever its condition says.
     */
    const simulate = ({
      inputs = {},
      ends = {},
      forced = {},
      cancelled = false,
    }) => {
      const needs = {};
      const started = {};
      for (const [name, j] of Object.entries(wf.jobs)) {
        const needed = [j.needs ?? []].flat();
        const own = Object.fromEntries(needed.map((n) => [n, needs[n]]));
        const success =
          !cancelled && needed.every((n) => needs[n].result === "success");
        const expr = String(j.if ?? "true");
        const value = new Function(
          "inputs",
          "vars",
          "needs",
          "always",
          "cancelled",
          "startsWith",
          `return Boolean(${expr.replace(/needs\.([a-z]+-[a-z-]+)/g, 'needs["$1"]')})`,
        )(
          {
            mode: "release",
            owner_quote: "x",
            rehearse_rollback: false,
            ...inputs,
          },
          {},
          own,
          () => true,
          () => cancelled,
          (t, prefix) => String(t ?? "").startsWith(prefix),
        );
        const status = /\b(always|cancelled|failure|success)\(\)/.test(expr);
        started[name] = value && (status || success) && !(name in forced);
        needs[name] = {
          outputs: {},
          ...(started[name]
            ? { result: "success", ...ends[name] }
            : { result: "skipped", ...forced[name] }),
        };
      }
      return started;
    };
    const deploy = {
      outputs: { recorded: "new", terminal: "succeeded", "previous-sha": PREV },
    };
    const said = (verdict, result = "success") => ({
      result,
      outputs: { verdict },
    });
    const NAMES = [
      "bake",
      "bake-again",
      "auto-rollback",
      "public-post",
      WAKE_JOB,
    ];
    const startedOf = (facts) => {
      const s = simulate(facts);
      return NAMES.filter((n) => s[n]);
    };

    it("a normal green release: no second machine, and its skipped job does not skip the public post", () => {
      assert.deepEqual(startedOf({ ends: { deploy, bake: said("green") } }), [
        "bake",
        "public-post",
        WAKE_JOB,
      ]);
    });

    it("unreachable, then green (the incident): the release stands, the public post runs", () => {
      assert.deepEqual(
        startedOf({
          ends: {
            deploy,
            bake: said("unreachable"),
            "bake-again": said("green"),
          },
        }),
        ["bake", "bake-again", "public-post", WAKE_JOB],
      );
    });

    it("unreachable, then anything but green: the decision runs, no public post", () => {
      const rest = { deploy, bake: said("unreachable") };
      for (const outcome of [
        said("red"),
        said("unconfirmed"),
        said(""),
        said("", "failure"),
        said("green", "failure"),
        said("", "cancelled"),
      ])
        assert.deepEqual(
          startedOf({ ends: { ...rest, "bake-again": outcome } }),
          ["bake", "bake-again", "auto-rollback", WAKE_JOB],
          JSON.stringify(outcome),
        );
      for (const result of ["skipped", "cancelled", "failure"])
        assert.deepEqual(
          startedOf({ ends: rest, forced: { "bake-again": { result } } }),
          ["bake", "auto-rollback", WAKE_JOB],
          `never ran: ${result}`,
        );
    });

    it("a red bake, a broken one and a rehearsal go to the decision at once, with no second machine", () => {
      for (const [outcome, inputs] of [
        [said("red"), {}],
        [said("", "failure"), {}],
        [said("unreachable", "failure"), {}],
        [said("red"), { rehearse_rollback: true }],
      ])
        assert.deepEqual(
          startedOf({ inputs, ends: { deploy, bake: outcome } }),
          ["bake", "auto-rollback", WAKE_JOB],
          JSON.stringify([outcome, inputs]),
        );
    });

    it("a pre-swap failure and a refused pre-flight start no watch and no post", () => {
      const failedDeploy = {
        result: "failure",
        outputs: {
          recorded: "new",
          terminal: "failed",
          "failed-phase": "pull",
        },
      };
      assert.deepEqual(startedOf({ ends: { deploy: failedDeploy } }), [
        "auto-rollback",
        WAKE_JOB,
      ]);
      assert.deepEqual(
        startedOf({ ends: { preflight: { result: "failure" } } }),
        [WAKE_JOB],
      );
    });

    it("a cancelled run and a success recorded before post nothing; a rollback run starts none of it", () => {
      assert.equal(
        simulate({
          cancelled: true,
          forced: {
            deploy: { result: "success", ...deploy },
            bake: said("green"),
          },
        })["public-post"],
        false,
      );
      const existing = { outputs: { ...deploy.outputs, recorded: "existing" } };
      assert.deepEqual(startedOf({ ends: { deploy: existing } }), [WAKE_JOB]);
      for (const mode of ["rollback", "redeploy"])
        assert.deepEqual(startedOf({ inputs: { mode }, ends: { deploy } }), []);
    });

    it("the second job is the first one again: steps, outputs, limits, no secret", () => {
      assert.equal(again.needs, "bake");
      assert.equal(again.steps, bake.steps, "one copy of the steps");
      for (const key of [
        "outputs",
        "permissions",
        "runs-on",
        "timeout-minutes",
      ])
        assert.deepEqual(again[key], bake[key], key);
      assert.equal(JSON.stringify(again).includes("secrets."), false);
      assert.equal(environmentOf(again), undefined);
      assert.deepEqual(bake.env, { SECOND_MACHINE: "false" });
      assert.deepEqual(again.env, {
        SECOND_MACHINE: "true",
        FIRST_REGION: "${{ needs.bake.outputs.region }}",
        FIRST_SEEN: "${{ needs.bake.outputs.seen }}",
      });
    });

    it("the region step hands on the region, or nothing, and never fails the job", () => {
      const region = bake.steps[0];
      assert.equal(region.id, "machine");
      assert.equal(region["continue-on-error"], true);
      const home = mkdtempSync(path.join(tmpdir(), "bake-region-"));
      const readRegion = (dir) => {
        const out = path.join(home, "out");
        writeFileSync(out, "");
        const r = spawnSync(
          "bash",
          ["-e", "-c", region.run.replace(/find \S+/, `find ${dir}`)],
          {
            encoding: "utf8",
            timeout: 30_000,
            env: { ...process.env, GITHUB_OUTPUT: out },
          },
        );
        assert.equal(r.status, 0, r.stderr);
        return readFileSync(out, "utf8");
      };
      assert.equal(readRegion(path.join(home, "absent")), "region=\n");
      mkdirSync(path.join(home, "runners/2.330.0"), { recursive: true });
      const info = path.join(home, "runners/2.330.0/.setup_info");
      writeFileSync(info, "[]");
      assert.equal(readRegion(home), "region=\n");
      writeFileSync(
        info,
        '[{"group":"Azure Region","detail":"Region: us-west-2\\nX: y"}]',
      );
      assert.equal(readRegion(home), "region=us-west-2\n");
    });

    it("every fact of both machines reaches the decision", () => {
      const { env } = step("decide");
      for (const [prefix, id] of [
        ["BAKE", "bake"],
        ["BAKE_AGAIN", "bake-again"],
      ]) {
        assert.equal(env[`${prefix}_RESULT`], `\${{ needs.${id}.result }}`);
        for (const name of ["verdict", "detail", "region"])
          assert.equal(
            env[`${prefix}_${name.toUpperCase()}`],
            `\${{ needs.${id}.outputs.${name} }}`,
          );
      }
      for (const name of ["verdict", "detail", "region", "seen"])
        assert.ok(bake.outputs[name], name);
    });

    const LOST = {
      ...failed,
      TERMINAL: "succeeded",
      FAILED_PHASE: "",
      FAILED_REASON: "",
      BAKE_RESULT: "success",
      BAKE_VERDICT: "unreachable",
      BAKE_DETAIL:
        "/v1/health unreachable (no answer in time) (3 probes in a row)",
      BAKE_REGION: "us-west-2",
      BAKE_AGAIN_RESULT: "success",
      BAKE_AGAIN_REGION: "eastus",
    };

    it("run as written: a red second machine dispatches the rollback, held by a contracting migration", () => {
      const env = {
        ...LOST,
        BAKE_AGAIN_VERDICT: "red",
        BAKE_AGAIN_DETAIL: "/v1/health → 502 (3 probes in a row)",
      };
      const r = dryRun({ env });
      assert.equal(r.outputs.action, "rollback");
      assert.equal(r.outputs.target, PREV);
      assert.equal(r.ghArgs.at(-1), `reason=${r.outputs.text}`);
      assert.match(r.outputs.text, /^автооткат: .*us-west-2.*eastus.*502/);
      // The range is read for a red verdict of the second machine too.
      const held = dryRun({ env, sha: history.dropSha });
      assert.equal(held.outputs.action, "notify");
      assert.equal(held.ghArgs, null);
      assert.match(held.outputs.text, /0091_drop\.sql не аддитивна/);
    });

    it("run as written: an unconfirmed or unfinished second watch notifies and dispatches nothing", () => {
      for (const over of [
        { BAKE_AGAIN_VERDICT: "unconfirmed", BAKE_AGAIN_DETAIL: "x" },
        { BAKE_AGAIN_RESULT: "failure" },
        { BAKE_AGAIN_RESULT: "cancelled" },
        { BAKE_AGAIN_RESULT: "skipped" },
      ]) {
        const r = dryRun({ env: { ...LOST, ...over } });
        assert.equal(r.outputs.action, "notify", JSON.stringify(over));
        assert.equal(r.ghArgs, null);
        assert.equal(r.notice.status, 0, r.notice.stderr);
      }
    });
  });

  it("a red smoke dispatches mode=rollback to the previous SHA with a reason naming the probe", () => {
    const r = dryRun({ env: failed });
    assert.equal(r.outputs.action, "rollback");
    assert.equal(r.outputs.target, PREV);
    assert.deepEqual(r.ghArgs, [
      "workflow",
      "run",
      "deploy-prod.yml",
      "-f",
      "mode=rollback",
      "-f",
      `sha=${PREV}`,
      "-f",
      `reason=${r.outputs.text}`,
    ]);
    assert.match(
      r.outputs.text,
      new RegExp(
        `^автооткат: релиз ${SHA.slice(0, 12)} красный на шаге smoke — prod smoke RED .*api /v1/health`,
      ),
    );
    assert.equal(r.notice.status, 0, r.notice.stderr);
    assert.match(r.notice.stdout, /no automatic-rollback notice/);
  });

  it("a red bake after a success dispatches the same rollback", () => {
    const r = dryRun({
      env: {
        ...failed,
        TERMINAL: "succeeded",
        FAILED_PHASE: "",
        FAILED_REASON: "",
        BAKE_RESULT: "success",
        BAKE_VERDICT: "red",
        BAKE_DETAIL: "/v1/health → 502 (3 probes in a row)",
      },
    });
    assert.equal(r.outputs.action, "rollback");
    assert.match(
      r.outputs.text,
      new RegExp(
        `^автооткат: /v1/health красный в первые 10 минут после релиза ${SHA.slice(0, 12)} — /v1/health → 502`,
      ),
    );
  });

  it("a range carrying only an additive migration rolls back (#4651 item d)", () => {
    const r = dryRun({ env: failed, sha: history.addSha });
    assert.equal(r.outputs.action, "rollback");
    assert.equal(r.outputs.target, PREV);
  });

  it("a range carrying a contracting migration holds and notifies — no dispatch", () => {
    const r = dryRun({ env: failed, sha: history.dropSha });
    assert.equal(r.outputs.action, "notify");
    assert.equal(r.ghArgs, null);
    assert.match(r.outputs.text, /0091_drop\.sql не аддитивна/);
    assert.equal(r.notice.status, 0, r.notice.stderr);
  });

  it("installs the classifier's SQL parser (workspace root only) before the decision", () => {
    const names = job.steps.map((s) => s.name ?? s.uses);
    const install = job.steps.findIndex(
      (s) =>
        s.run === "pnpm install --frozen-lockfile --filter . --ignore-scripts",
    );
    const decideAt = job.steps.findIndex((s) => s.id === "decide");
    assert.ok(install >= 0, names.join(" | "));
    assert.ok(install < decideAt, "install before the decision");
    assert.ok(
      job.steps
        .slice(0, install)
        .some((s) => String(s.uses ?? "").startsWith("pnpm/action-setup@")),
      "pnpm set up before the install",
    );
    assert.equal(job.steps[install].if, undefined);
  });

  it("no parser-install step can skip the decision: each continues on error within a bounded time", () => {
    const decideAt = job.steps.findIndex((s) => s.id === "decide");
    const pnpmSetup = job.steps.findIndex((s) =>
      String(s.uses ?? "").startsWith("pnpm/action-setup@"),
    );
    const install = job.steps.findIndex((s) =>
      String(s.run ?? "").startsWith("pnpm install"),
    );
    for (const at of [pnpmSetup, install]) {
      assert.equal(job.steps[at]["continue-on-error"], true, String(at));
      assert.ok(job.steps[at]["timeout-minutes"] > 0, String(at));
    }
    const budget =
      job.steps[pnpmSetup]["timeout-minutes"] +
      job.steps[install]["timeout-minutes"];
    assert.ok(
      budget < job["timeout-minutes"],
      "the decision keeps time to run",
    );
    // setup-node's pnpm cache would fail the step when pnpm failed to set up.
    const node = job.steps.find((s) =>
      String(s.uses ?? "").startsWith("actions/setup-node@"),
    );
    assert.equal(node.with.cache, undefined);
    assert.equal(job.steps[decideAt].if, undefined);
    assert.equal(job.steps[decideAt]["continue-on-error"], undefined);
  });

  it("a pre-swap failure decides none — no dispatch, no notice", () => {
    const r = dryRun({ env: { ...failed, FAILED_PHASE: "boot-verify" } });
    assert.equal(r.outputs.action, "none");
    assert.equal(r.ghArgs, null);
    assert.match(
      step("notice").if,
      /steps\.decide\.outputs\.action == 'rollback' \|\| steps\.decide\.outputs\.action == 'notify'/,
    );
  });

  describe("4694: the rollback rehearsal (rehearse_rollback)", () => {
    const REHEARSE = "${{ inputs.rehearse_rollback }}";
    const bakeStep = wf.jobs.bake.steps.find((s) => s.id === "bake");
    const runnerPreflight = wf.jobs.preflight.steps.find(
      (s) => s.id === "preflight",
    );

    it("the input reaches steps only through env:", () => {
      const uses = raw.match(/inputs\.rehearse_rollback/g) ?? [];
      const envUses = Object.values(wf.jobs).flatMap((j) =>
        (j.steps ?? []).filter((s) => s.env?.REHEARSE_ROLLBACK === REHEARSE),
      );
      // `bake-again` is an alias of the steps of `bake` (#5267): one use in the text.
      assert.equal(uses.length, new Set(envUses).size);
      for (const s of [
        wf.jobs.preflight.steps[0],
        runnerPreflight,
        bakeStep,
        step("decide"),
      ]) {
        assert.equal(s.env?.REHEARSE_ROLLBACK, REHEARSE, s.name);
      }
    });

    it("the bake and the decision read it as a flag", () => {
      assert.match(
        bakeStep.run,
        /auto-rollback\.mjs bake --sha "\$SHA" --rehearse "\$REHEARSE_ROLLBACK"/,
      );
      assert.match(step("decide").run, /--rehearse "\$REHEARSE_ROLLBACK"/);
    });

    const firstStep = (env) =>
      spawnSync("bash", ["-e", "-c", wf.jobs.preflight.steps[0].run], {
        timeout: 30_000,
        encoding: "utf8",
        env: {
          ...process.env,
          OWNER_QUOTE: "го в прод",
          REASON: "why",
          ...env,
        },
      });

    it("the first step refuses it outside release mode", () => {
      for (const MODE of ["rollback", "redeploy"]) {
        const r = firstStep({ MODE, REHEARSE_ROLLBACK: "true" });
        assert.equal(r.status, 1, MODE);
        assert.match(r.stdout, /rehearse_rollback .*mode=release only/, MODE);
        assert.equal(firstStep({ MODE, REHEARSE_ROLLBACK: "false" }).status, 0);
      }
      assert.equal(
        firstStep({ MODE: "release", REHEARSE_ROLLBACK: "true" }).status,
        0,
      );
    });

    it("the bake step, run as written, returns red with no probe", () => {
      const out = path.join(mkdtempSync(path.join(tmpdir(), "bake-")), "o");
      writeFileSync(out, "");
      const r = spawnSync("bash", ["-e", "-c", bakeStep.run], {
        timeout: 30_000,
        cwd: REPO,
        encoding: "utf8",
        env: {
          ...process.env,
          SHA,
          GITHUB_OUTPUT: out,
          REHEARSE_ROLLBACK: "true",
        },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /bake probe/);
      assert.equal(
        readFileSync(out, "utf8"),
        "verdict=red\ndetail=rehearsal (rehearse_rollback)\n",
      );
    });

    it("the real path then dispatches mode=rollback with a rehearsal reason", () => {
      const r = dryRun({
        env: {
          ...failed,
          TERMINAL: "succeeded",
          FAILED_PHASE: "",
          FAILED_REASON: "",
          BAKE_RESULT: "success",
          BAKE_VERDICT: "red",
          BAKE_DETAIL: "rehearsal (rehearse_rollback)",
          REHEARSE_ROLLBACK: "true",
        },
      });
      assert.equal(r.outputs.action, "rollback");
      assert.equal(r.outputs.target, PREV);
      assert.match(
        r.outputs.text,
        new RegExp(`^репетиция автоотката: релиз ${SHA.slice(0, 12)} `),
      );
      assert.deepEqual(r.ghArgs.slice(0, 5), [
        "workflow",
        "run",
        "deploy-prod.yml",
        "-f",
        "mode=rollback",
      ]);
      assert.equal(r.ghArgs.at(-1), `reason=${r.outputs.text}`);
      assert.equal(r.notice.status, 0, r.notice.stderr);
    });
  });
});
