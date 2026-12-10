#!/usr/bin/env node
/**
 * tools/deploy/auto-deploy.mjs — the continuous-deployment trigger (#4651; release-cycle
 * spec §10.12 item 3, skill `run-prod-deploy`). `stage.yml` runs it after it wrote
 * `stage-suite` success on a `main` SHA, only while the repository variable
 * `AUTO_DEPLOY` is `on` (the kill switch):
 *
 *   node tools/deploy/auto-deploy.mjs decide --sha <sha>
 *     Reads the release lane and the `deploy-prod.yml` runs (with the jobs of the
 *     release runs it walks) from GitHub; writes `action=dispatch|hold|none`, `sha=<candidate>`,
 *     `quote=<POLICY_QUOTE>` and `text=<one line>` to $GITHUB_OUTPUT.
 *
 *   node tools/deploy/auto-deploy.mjs notice --sha <sha> --action <a> --text <x>
 *       --dispatch <step outcome>
 *     The Mattermost notice of a hold or a failed dispatch (no webhook = skipped, green).
 *
 * The release itself is the unchanged `deploy-prod.yml mode=release` run with every
 * pre-flight hold; a hold here does not retry — the next `stage-suite` success
 * decides again.
 */
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { oneLine } from "./auto-rollback.mjs";
import {
  execSpawn,
  ghVia,
  latestProductionSha,
  mainHistoryFromApi,
  stageSuiteState,
} from "./lib/github-release-facts.mjs";
import { STAGE_SUITE_WALK_DEPTH } from "./lib/registry-retention.mjs";
import { laneCandidate, openRuns } from "./lib/release-lane.mjs";
import { postToMattermost } from "./release-notes.mjs";

/**
 * The `owner_quote` of every release the trigger dispatches: the Deployment record
 * cites the policy, and (b) below tells the trigger's releases from the operator's.
 */
export const POLICY_QUOTE =
  "continuous deployment — release-cycle spec §10.12 (AUTO_DEPLOY=on)";

const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * The step names (b) reads from a release run's jobs — `deploy-prod.yml`'s own; the
 * workflow-shape test pins that each exists there.
 */
export const DRIVER_STEP = "Start the release driver";
export const DECIDE_STEP = "Decide the automatic rollback";
export const ROLLBACK_DISPATCH_STEP = "Dispatch the rollback";
export const NOTICE_STEP = "The automatic-rollback notice to Mattermost";

/**
 * A deploy-prod run's title (`run-name`): mode, the trigger's ` auto` mark (set when
 * `owner_quote` is POLICY_QUOTE) and the target SHA; null for any other title.
 */
export function parseDeployRunTitle(title) {
  const m = String(title ?? "").match(
    /^Deploy prod (release|rollback|redeploy)( auto)? ([0-9a-f]{40})$/,
  );
  return m ? { mode: m[1], auto: Boolean(m[2]), sha: m[3] } : null;
}

const SETTLED = new Set(["success", "skipped"]);

/**
 * Why a completed release run holds the trigger, from its jobs; null when it left
 * production either on its release or untouched. The `auto-rollback` job ran = the
 * release failed after its swap, its outcome is unknown or its bake was not green —
 * whatever the job decided or however it ended — except the decision `none` (decide
 * green, no dispatch, no notice), which it reaches only for a pre-swap failure. A
 * release driver that started with no auto-rollback record (the run was cancelled
 * or a step broke before its terminal verdict) holds too: nothing proves production
 * untouched.
 *
 * @param {Array<{name: string, conclusion: string|null,
 *   steps?: Array<{name: string, conclusion: string|null}>}>} jobs
 * @returns {string|null}
 */
export function releaseRunEvent(jobs) {
  const job = (name) => jobs.find((j) => j.name === name);
  const step = (j, name) =>
    j?.steps?.find((s) => s.name === name)?.conclusion ?? null;
  const ar = job("auto-rollback");
  if (ar && ar.conclusion !== "skipped") {
    const decide = step(ar, DECIDE_STEP);
    const dispatch = step(ar, ROLLBACK_DISPATCH_STEP);
    const notice = step(ar, NOTICE_STEP);
    if (decide === "success" && dispatch === "skipped" && notice === "skipped")
      return null;
    if (decide !== "success")
      return `автооткат не принял решения (decide: ${decide ?? "нет"})`;
    if (dispatch !== "skipped")
      return `автооткат запущен (dispatch: ${dispatch ?? "нет"})`;
    return "автооткат не запущен, владелец уведомлён";
  }
  const deploy = job("deploy");
  if (deploy && !SETTLED.has(deploy.conclusion)) {
    const driver = step(deploy, DRIVER_STEP);
    if (driver !== null && driver !== "skipped")
      return `драйвер релиза запущен, исход не записан (deploy: ${deploy.conclusion ?? "нет"})`;
    return null;
  }
  const bake = job("bake");
  if (deploy && bake && !SETTLED.has(bake.conclusion))
    return `проверка /v1/health не завершена (bake: ${bake.conclusion ?? "нет"})`;
  return null;
}

/**
 * (b) The deploy-prod run that still holds the trigger, with why, or null. Walks the
 * completed runs newest first: any rollback run (automatic or manual, any outcome)
 * and any release run `releaseRunEvent` names hold until a release NOT dispatched by
 * the trigger (no ` auto` mark) succeeded after it with no event of its own — the
 * operator's release of the fix or revert. The state is GitHub's own run record;
 * nothing is stored here. A release run's jobs are read only as the walk reaches it.
 *
 * @param {{deployRuns: Array<{id: number, status: string, conclusion: string|null,
 *   display_title?: string, html_url?: string, created_at?: string}>,
 *   readJobs: (id: number) => Promise<Array<object>>}} args
 * @returns {Promise<{run: object, why: string}|null>}
 */
export async function deployHold({ deployRuns, readJobs }) {
  const runs = deployRuns
    .filter((r) => r.status === "completed")
    .sort(
      (a, b) =>
        String(b.created_at).localeCompare(String(a.created_at)) ||
        Number(b.id) - Number(a.id),
    );
  for (const r of runs) {
    const t = parseDeployRunTitle(r.display_title);
    if (!t || t.mode === "redeploy") continue;
    const short = t.sha.slice(0, 12);
    if (t.mode === "rollback")
      return { run: r, why: `откат на ${short} (${r.conclusion ?? "?"})` };
    const why = releaseRunEvent(await readJobs(r.id));
    if (why) return { run: r, why: `релиз ${short}: ${why}` };
    if (r.conclusion === "success" && !t.auto) return null;
  }
  return null;
}

/**
 * The trigger's decision for the `main` SHA whose `stage-suite` just went green.
 *
 * @param {{sha: string, candidate: {sha: string|null, relation: string|null,
 *   unreadable?: {sha: string, message: string}|null},
 *   deployRuns: Array<object>, readJobs: (id: number) => Promise<Array<object>>}} args
 * @returns {Promise<{action: "dispatch"|"hold"|"none", sha: string, text: string}>}
 */
export async function decideAutoDeploy({
  sha,
  candidate,
  deployRuns,
  readJobs,
}) {
  const short = String(sha).slice(0, 12);
  const none = (text) => ({
    action: "none",
    sha: "",
    text: oneLine(text, 400),
  });
  const hold = (text) => ({
    action: "hold",
    sha: "",
    text: oneLine(text, 400),
  });

  if (candidate?.unreadable) {
    return hold(
      `stage-suite коммита ${String(candidate.unreadable.sha).slice(0, 12)} не прочитан (${oneLine(candidate.unreadable.message, 120)}) — кандидат релиза не определён`,
    );
  }
  if (candidate?.sha !== sha) {
    return none(
      `кандидат релиза ${candidate?.sha ? String(candidate.sha).slice(0, 12) : "не найден"}, не ${short} — решит прогон стейджа кандидата`,
    );
  }
  if (candidate.relation === "live") return none(`${short} уже в проде`);
  if (candidate.relation !== "ahead") {
    return hold(
      `кандидат ${short} не стоит впереди прода (${candidate.relation ?? "не определено"}) — релиз ждёт оператора`,
    );
  }
  // (a) GitHub keeps ONE pending run per concurrency group: a release dispatched now
  // would replace a pending rollback.
  const open = openRuns(deployRuns);
  if (open.length > 0) {
    const r = open[0];
    return hold(
      `deploy-prod не закончен (${r.status}: ${oneLine(r.display_title, 80)} ${r.html_url ?? ""}) — релиз ${short} не запускается; решит следующий зелёный stage-suite`,
    );
  }
  const held = await deployHold({ deployRuns, readJobs });
  if (held) {
    return hold(
      `автодеплой стоит: ${held.why} ${held.run.html_url ?? ""} — в main может быть сломанный коммит. Смержите фикс или ревёрт и выпустите релиз вручную (owner_quote называет PR фикса) — после него автодеплой продолжится сам`,
    );
  }
  return { action: "dispatch", sha, text: `релиз ${short} — ${POLICY_QUOTE}` };
}

/** The facts the decision reads, every one from the GitHub API through `gh`. */
export async function readAutoDeployFacts(repo, { spawn = execSpawn } = {}) {
  const gh = ghVia(spawn);
  const productionSha = await latestProductionSha(repo, gh);
  const [history, runs] = await Promise.all([
    mainHistoryFromApi(repo, {
      minimum: STAGE_SUITE_WALK_DEPTH,
      through: productionSha,
      gh,
    }),
    gh([
      "api",
      `repos/${repo}/actions/workflows/deploy-prod.yml/runs?per_page=100`,
      "--jq",
      ".workflow_runs[] | {id, status, conclusion, display_title, html_url, created_at}",
    ]),
  ]);
  const candidate = await laneCandidate({
    history,
    readState: (s) => stageSuiteState(repo, s, gh),
    productionSha,
  });
  return {
    candidate,
    deployRuns: runs.map((l) => JSON.parse(l)),
    readJobs: async (id) =>
      (
        await gh([
          "api",
          `repos/${repo}/actions/runs/${id}/jobs?per_page=100`,
          "--jq",
          ".jobs[] | {name, conclusion, steps: [(.steps // [])[] | {name, conclusion}]}",
        ])
      ).map((l) => JSON.parse(l)),
  };
}

/** The owner's Mattermost notice of a hold or a failed dispatch. */
export function buildAutoDeployNotice({ sha, action, text, dispatch }) {
  const short = String(sha).slice(0, 12);
  if (action === "dispatch") {
    return `автодеплой: релиз ${short} не запустился (dispatch ${dispatch}) — нужен ручной релиз${text ? `\n${text}` : ""}`;
  }
  return `автодеплой: релиз ${short} не запущен\n${text}`;
}

export async function runAutoDeployNotice({
  webhook,
  post = (args) => postToMattermost(args),
  log = (l) => console.log(l),
  ...notice
}) {
  if (!webhook) {
    log(
      "MATTERMOST_WEBHOOK_URL is not configured — no auto-deploy notice (green).",
    );
    return;
  }
  await post({ webhook, text: buildAutoDeployNotice(notice) });
  log("✓ auto-deploy notice posted to Mattermost");
}

const COMMAND_FLAGS = Object.freeze({
  decide: ["--sha"],
  notice: ["--sha", "--action", "--text", "--dispatch"],
});

/** `<command> --flag value …`; an unknown command or flag, or a bad SHA, is an error. */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const allowed = COMMAND_FLAGS[command];
  if (!allowed) return { error: `unknown command ${command ?? "(none)"}` };
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    if (!allowed.includes(flag))
      return { error: `${command} does not take ${flag}` };
    if (i + 1 >= rest.length) return { error: `${flag} needs a value` };
    flags[flag.slice(2)] = rest[i + 1];
  }
  if (!FULL_SHA.test(flags.sha ?? ""))
    return { error: "--sha must be a full 40-hex SHA" };
  return { command, flags };
}

function writeOutput(pairs) {
  const text = Object.entries(pairs)
    .map(([k, v]) => `${k}=${oneLine(v, 400)}\n`)
    .join("");
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, text);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`::error::auto-deploy: ${args.error}`);
    process.exit(2);
  }
  const f = args.flags;
  if (args.command === "decide") {
    let d;
    try {
      const repo = process.env.GITHUB_REPOSITORY;
      if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
      d = await decideAutoDeploy({
        sha: f.sha,
        ...(await readAutoDeployFacts(repo)),
      });
    } catch (e) {
      // Unread facts hold: the trigger never releases on a guess.
      d = {
        action: "hold",
        sha: "",
        text: oneLine(`факты GitHub не прочитаны — ${e?.message ?? e}`, 400),
      };
    }
    console.log(
      `auto-deploy: ${d.action}${d.sha ? ` → ${d.sha.slice(0, 12)}` : ""}${d.text ? ` — ${d.text}` : ""}`,
    );
    writeOutput({ ...d, quote: POLICY_QUOTE });
    return;
  }
  await runAutoDeployNotice({
    webhook: process.env.MATTERMOST_WEBHOOK_URL,
    sha: f.sha,
    action: f.action ?? "",
    text: f.text ?? "",
    dispatch: f.dispatch ?? "",
  });
}

const invoked = (() => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
})();
if (invoked) {
  main().catch((e) => {
    console.error(`::error::auto-deploy: ${e?.message ?? e}`);
    process.exit(1);
  });
}
