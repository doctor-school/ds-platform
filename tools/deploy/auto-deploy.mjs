#!/usr/bin/env node
/**
 * tools/deploy/auto-deploy.mjs — the continuous-deployment trigger (#4651; release-cycle
 * spec §10.12 item 3, skill `run-prod-deploy`). `stage.yml` runs it after it wrote
 * `stage-suite` success on a `main` SHA, only while the repository variable
 * `AUTO_DEPLOY` is `on` (the kill switch):
 *
 *   node tools/deploy/auto-deploy.mjs decide --sha <sha>
 *     Reads the release lane, the unfinished `deploy-prod.yml` runs and the production
 *     Deployments from GitHub; writes `action=dispatch|hold|none`, `sha=<candidate>`,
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

import { AUTO_ROLLBACK_PREFIX, oneLine } from "./auto-rollback.mjs";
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

function payloadOf(deployment) {
  const p = deployment.payload;
  if (typeof p !== "string") return p ?? {};
  try {
    return JSON.parse(p) ?? {};
  } catch {
    return {};
  }
}

/**
 * (b) The automatic rollback that still holds the trigger, or null. Walks the
 * production Deployments newest first: an automatic rollback (its reason starts with
 * AUTO_ROLLBACK_PREFIX, any outcome) holds until a release NOT dispatched by the
 * trigger (`ownerQuote` ≠ POLICY_QUOTE) succeeded after it — the operator's release
 * of the fix or revert. The state is GitHub's own record; nothing is stored here.
 *
 * @param {{deployments: Array<{id: number, sha: string, payload: object|string}>,
 *   readState: (id: number) => Promise<string|null>}} args
 */
export async function postRollbackHold({ deployments, readState }) {
  for (const d of deployments) {
    const p = payloadOf(d);
    if (p.kind === "rollback") {
      if (String(p.reason ?? "").startsWith(AUTO_ROLLBACK_PREFIX)) return d;
      continue;
    }
    if (p.kind === "redeploy" || p.ownerQuote === POLICY_QUOTE) continue;
    if ((await readState(d.id)) === "success") return null;
  }
  return null;
}

/**
 * The trigger's decision for the `main` SHA whose `stage-suite` just went green.
 *
 * @param {{sha: string, candidate: {sha: string|null, relation: string|null},
 *   deployRuns: Array<{status: string, display_title?: string, html_url?: string}>,
 *   deployments: Array<object>, readState: (id: number) => Promise<string|null>}} args
 * @returns {Promise<{action: "dispatch"|"hold"|"none", sha: string, text: string}>}
 */
export async function decideAutoDeploy({
  sha,
  candidate,
  deployRuns,
  deployments,
  readState,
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
  const rolledBack = await postRollbackHold({ deployments, readState });
  if (rolledBack) {
    return hold(
      `автодеплой стоит после автоотката на ${String(rolledBack.sha).slice(0, 12)}: в main всё ещё сломанный коммит. Смержите фикс или ревёрт и выпустите релиз вручную (owner_quote называет PR фикса) — после него автодеплой продолжится сам`,
    );
  }
  return { action: "dispatch", sha, text: `релиз ${short} — ${POLICY_QUOTE}` };
}

/** The facts the decision reads, every one from the GitHub API through `gh`. */
export async function readAutoDeployFacts(repo, { spawn = execSpawn } = {}) {
  const gh = ghVia(spawn);
  const productionSha = await latestProductionSha(repo, gh);
  const [history, runs, deployments] = await Promise.all([
    mainHistoryFromApi(repo, {
      minimum: STAGE_SUITE_WALK_DEPTH,
      through: productionSha,
      gh,
    }),
    gh([
      "api",
      `repos/${repo}/actions/workflows/deploy-prod.yml/runs?per_page=100`,
      "--jq",
      ".workflow_runs[] | {status, display_title, html_url, created_at}",
    ]),
    gh([
      "api",
      `repos/${repo}/deployments?environment=production&per_page=100`,
      "--jq",
      ".[] | {id, sha, payload}",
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
    deployments: deployments.map((l) => JSON.parse(l)),
    readState: async (id) =>
      (
        await gh([
          "api",
          `repos/${repo}/deployments/${id}/statuses?per_page=1`,
          "--jq",
          ".[].state",
        ])
      )[0] ?? null,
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
