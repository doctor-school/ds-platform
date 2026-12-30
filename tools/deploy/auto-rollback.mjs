#!/usr/bin/env node
/**
 * tools/deploy/auto-rollback.mjs — the release workflow's automatic rollback (#4650;
 * release-cycle spec §10.12 «Guardrails required before switch-on» item 2, skill
 * `run-prod-deploy` §4). Under continuous deployment a release may run with no
 * session present, so `deploy-prod.yml` decides the rollback itself:
 *
 *   node tools/deploy/auto-rollback.mjs bake --sha <sha> [--rehearse true|false]
 *     After a successful release: polls /v1/health for BAKE_MINUTES. Red = RED_STREAK
 *     failed probes in a row (one blip is not a broken release). Writes
 *     `verdict=green|red` and `detail=<the last failed probe>` to $GITHUB_OUTPUT.
 *     `--rehearse true` (#4694, input `rehearse_rollback`): no probe, red at once.
 *
 *   node tools/deploy/auto-rollback.mjs decide --sha <sha> [--rehearse true|false] --terminal <t>
 *       --previous-sha <p> --failed-phase <ph> --failed-reason <r>
 *       --bake-result <job result> --bake-verdict <v> --bake-detail <d>
 *     Writes `action=rollback|notify|none`, `target=<previous sha>` and `text=<one
 *     line>` — the rollback's `reason` input, or why no rollback runs.
 *
 *   node tools/deploy/auto-rollback.mjs notice --sha <sha> --action <a>
 *       --target <t> --text <x> --dispatch <step outcome>
 *     The Mattermost notice to the owner (no webhook configured = skipped, green).
 *
 * The rollback itself is the unchanged `deploy-prod.yml mode=rollback` run, dispatched
 * by the workflow: its own pre-flight, box checks, record and «откат прода» notice.
 * A rollback run never dispatches anything, so a failed automatic rollback only
 * notifies (no loop).
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import { isMain } from "./lib/is-main.mjs";
import { PROD_HEALTH_URL } from "./lib/remote.mjs";
import {
  classifyMigration,
  migrationChanges,
  readRegisterAt,
  REGISTER_PATH,
  registerEntryProblem,
} from "./migration-guard.mjs";
import { postToMattermost } from "./release-notes.mjs";

/** The bake window after a successful release, and its probe cadence. */
export const BAKE_MINUTES = 10;
export const BAKE_INTERVAL_S = 30;
/** Failed probes in a row that make the window red (~1.5 min of a down API). */
export const RED_STREAK = 3;
const PROBE_TIMEOUT_MS = 10_000;

/**
 * The release phases (tools/deploy/prod.mjs DEPLOY_PLAN) whose failure leaves the
 * failed release's containers serving or unverified: `migrate` holds the swap
 * (`migrate → up -d`), the later ones run on the swapped containers before the
 * smoke turns green. Earlier phases fail with the previous release's app still serving
 * (nothing to roll back: from `idp-core` on the IdP core may already be the failed
 * release's, and no rollback returns it, #4898); `finish` fails after a green smoke.
 */
export const ROLLBACK_PHASES = Object.freeze([
  "migrate",
  "runtime-configs",
  "verify-running-sha",
  "prune",
  "smoke",
]);
export const PRE_SWAP_PHASES = Object.freeze([
  "preflight",
  "test-token",
  "service-set",
  "runtime-env",
  "postgres-verify",
  "previous-sha",
  "runtime-config-backup",
  "ship",
  "install",
  "data-prod-env",
  "rehearse",
  "data-prod-up",
  "backup",
  "pull",
  "boot-verify",
  "runtime-config-validate",
  "idp-core",
  "idp",
]);
export const POST_SMOKE_PHASES = Object.freeze([
  "finish",
  "release-cut",
  "deployment-record",
]);

/**
 * How every automatic rollback's `reason` starts: the auto-deploy trigger
 * (auto-deploy.mjs) tells an automatic rollback from an operator's by it.
 */
export const AUTO_ROLLBACK_PREFIX = "автооткат:";

/**
 * The rollback rehearsal (#4694, `deploy-prod.yml` input `rehearse_rollback`; spec
 * §10.12 item 2): the bake's forced red verdict and the reason prefix that tells a
 * rehearsal's rollback, its record and both notices from a real one.
 */
export const REHEARSAL_DETAIL = "rehearsal (rehearse_rollback)";
export const REHEARSAL_PREFIX = "репетиция автоотката:";

const FULL_SHA = /^[0-9a-f]{40}$/;
const TEXT_MAX = 200;

/** One line, no control characters, bounded: it rides a workflow input and a notice. */
export function oneLine(text, max = TEXT_MAX) {
  const s = String(text ?? "")
    // eslint-disable-next-line no-control-regex -- the control characters are what is folded
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * One /v1/health probe: green only on 200, `status: "ok"` and the released SHA as
 * `version` (the smoke's own `--expect-sha` rule, smoke-prod.mjs).
 */
export async function probeHealth({
  sha,
  fetchImpl = fetch,
  url = PROD_HEALTH_URL,
}) {
  let res;
  try {
    res = await fetchImpl(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (e) {
    return {
      ok: false,
      detail: `/v1/health unreachable (${oneLine(e?.message, 80)})`,
    };
  }
  if (res.status !== 200)
    return { ok: false, detail: `/v1/health → ${res.status}` };
  let json;
  try {
    json = JSON.parse(await res.text());
  } catch {
    return { ok: false, detail: "/v1/health body is not JSON" };
  }
  if (json?.status !== "ok") {
    return {
      ok: false,
      detail: `/v1/health status=${oneLine(json?.status, 40) || "(absent)"}`,
    };
  }
  if (json.version !== sha) {
    return {
      ok: false,
      detail: `/v1/health version=${oneLine(json.version, 40) || "(absent)"} is not ${sha.slice(0, 12)}`,
    };
  }
  return { ok: true, detail: "200 · status=ok · version matches" };
}

/**
 * The bake window: probes every `intervalS` for `minutes`; red on `streak` failed
 * probes in a row, green when the window ends without one. A rehearsal probes
 * nothing and is red at once: the rollback path after it is the real one.
 *
 * @returns {Promise<{verdict: "green"|"red", detail: string, probes: number}>}
 */
export async function runBake({
  sha,
  rehearse = false,
  probe = (s) => probeHealth({ sha: s }),
  sleep = (ms) => delay(ms),
  now = () => Date.now(),
  minutes = BAKE_MINUTES,
  intervalS = BAKE_INTERVAL_S,
  streak = RED_STREAK,
  log = (l) => console.log(l),
}) {
  if (rehearse) {
    log(
      `bake: red — ${REHEARSAL_DETAIL}: no /v1/health probe for ${String(sha).slice(0, 12)}`,
    );
    return { verdict: "red", detail: REHEARSAL_DETAIL, probes: 0 };
  }
  const end = now() + minutes * 60_000;
  let failed = 0;
  let probes = 0;
  for (;;) {
    const r = await probe(sha);
    probes += 1;
    log(`bake probe ${probes}: ${r.ok ? "green" : "red"} — ${r.detail}`);
    failed = r.ok ? 0 : failed + 1;
    if (failed >= streak) {
      return {
        verdict: "red",
        detail: `${r.detail} (${failed} probes in a row)`,
        probes,
      };
    }
    if (now() >= end) return { verdict: "green", detail: "", probes };
    await sleep(intervalS * 1000);
  }
}

/**
 * The release range's api migrations, each classified by the migration guard's
 * classifier (#4649) on its content at `to`: `hold` is why it is not provably
 * additive (contracting, a modified or deleted shipped file, or unreadable), null
 * when it is additive. A held migration whose register entry at `to` (#4704) is
 * `safe` counts as additive; a `rollback-unsafe` or `destroys-data` entry replaces
 * the hold with its verdict and reason. Null when git cannot tell (the previous SHA is not in the
 * checkout). The classifier loads its SQL parser on the first added migration only,
 * so an app-only range needs no parser, and a failed `deploy-prod.yml` install of it
 * reads each added migration «не прочитана» (#4651). `safe` = the reason of the `safe`
 * entry that released a hold: it is judged against the release live before `to`, which
 * is `from` here and may not be in a rollback started by hand (#5088).
 *
 * @returns {Promise<Array<{file: string, hold: string|null, unread?: string, safe?: string}>|null>}
 */
export async function classifiedMigrationsViaGit({
  from,
  to,
  cwd = process.cwd(),
  classify = classifyMigration,
  pause = () => spawnSync("sleep", ["10"]),
}) {
  const git = (args) => {
    const read = () =>
      spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
    let r = read();
    // The job's clone downloads a larger file of an older commit when it is read (#5161).
    for (let n = 1; n < 3 && r.status !== 0 && args[0] === "show"; n++) {
      pause();
      r = read();
    }
    if (r.status !== 0)
      throw new Error(oneLine(r.stderr, 120) || `git exit ${r.status}`);
    return r.stdout;
  };
  let changes;
  try {
    changes = migrationChanges({ basis: from, target: to, git });
  } catch {
    return null;
  }
  // The decision made at merge (#4704), as committed at the released SHA. An
  // unreadable register is no decision: every held migration keeps its hold, and
  // `unread` says why its decision is not known.
  let register = {};
  let unread;
  try {
    if (changes.length) register = readRegisterAt({ sha: to, git });
  } catch (e) {
    unread = `${REGISTER_PATH}: ${oneLine(e?.message ?? e, 80)}`;
  }
  const out = [];
  for (const c of changes) {
    if (c.status !== "A") {
      out.push({
        file: c.file,
        hold:
          c.status === "D"
            ? "an already-shipped migration file was deleted"
            : "an already-shipped migration file was modified",
      });
      continue;
    }
    try {
      const { holds } = await classify(c.sql);
      const entry = Object.hasOwn(register, c.file)
        ? register[c.file]
        : undefined;
      let hold = holds.length > 0 ? holds[0].reason : null;
      let safe;
      if (hold !== null && registerEntryProblem(entry) === null) {
        if (entry.verdict === "safe") {
          hold = null;
          safe = entry.reason.trim();
        } else hold = `${entry.verdict} — ${entry.reason.trim()}`;
      }
      out.push({
        file: c.file,
        hold,
        ...(hold !== null && unread ? { unread } : {}),
        ...(safe ? { safe } : {}),
      });
    } catch (e) {
      out.push({
        file: c.file,
        hold: `не прочитана — ${oneLine(e?.message ?? e, 80)}`,
      });
    }
  }
  return out;
}

/**
 * The decision after a release run. A release that failed after its swap, or whose
 * /v1/health went red in the bake window, rolls back to the SHA live before it —
 * unless the range carries a migration neither the classifier proves additive nor its
 * register entry (#4704) marks `safe`: an app rollback over it is the owner's call
 * (spec §10.12 «What the owner keeps»), and an unread range holds by the guard's own «uncertain →
 * hold» rule. Additive migrations stay compatible with the previous code.
 *
 * @param {{migrations: Array<{file: string, hold: string|null, unread?: string}>|null}} args
 * @returns {{action: "rollback"|"notify"|"none", target: string, text: string}}
 */
export function decideAutoRollback({
  sha,
  terminal,
  previousSha,
  failedPhase,
  failedReason,
  bakeResult,
  bakeVerdict,
  bakeDetail,
  migrations,
  rehearse = false,
}) {
  const short = String(sha).slice(0, 12);
  const none = { action: "none", target: "", text: "" };
  const notify = (text) => ({
    action: "notify",
    target: "",
    // A hold rides only the notice, never the rollback's `reason` input.
    text: oneLine(text, 400),
  });

  let cause;
  if (terminal === "unknown") {
    return notify(
      `исход релиза ${short} неизвестен (связь с прод-сервером потеряна или 60 минут истекли) — автооткат не запускается`,
    );
  }
  if (terminal === "failed") {
    const phase = String(failedPhase ?? "");
    if (PRE_SWAP_PHASES.includes(phase)) return none;
    if (POST_SMOKE_PHASES.includes(phase)) {
      return notify(
        `релиз ${short} упал на шаге ${phase} после зелёного smoke — прод работает на новом релизе, автооткат не нужен`,
      );
    }
    if (!ROLLBACK_PHASES.includes(phase)) {
      return notify(
        `релиз ${short} упал на шаге ${phase || "(не назван)"} — не ясно, переключён ли прод; автооткат не запускается`,
      );
    }
    cause = `${AUTO_ROLLBACK_PREFIX} релиз ${short} красный на шаге ${phase} — ${oneLine(failedReason, 120) || "причина не названа"}`;
  } else if (terminal === "succeeded") {
    if (
      bakeResult === "failure" ||
      (bakeResult === "success" && !["green", "red"].includes(bakeVerdict))
    ) {
      return notify(
        `проверка /v1/health после релиза ${short} не выполнилась — автооткат не запускается`,
      );
    }
    if (bakeResult !== "success" || bakeVerdict !== "red") return none;
    cause = rehearse
      ? `${REHEARSAL_PREFIX} релиз ${short} — проверка /v1/health не выполнялась, красный вердикт задан входом rehearse_rollback`
      : `${AUTO_ROLLBACK_PREFIX} /v1/health красный в первые ${BAKE_MINUTES} минут после релиза ${short} — ${oneLine(bakeDetail, 120)}`;
  } else {
    return none;
  }

  if (!FULL_SHA.test(String(previousSha ?? "")) || previousSha === sha) {
    return notify(
      `${cause}; предыдущий релиз неизвестен — откатывать не на что`,
    );
  }
  if (migrations === null || migrations === undefined) {
    return notify(
      `${cause}; миграции диапазона ${String(previousSha).slice(0, 12)}..${short} не прочитаны — автооткат ждёт решения владельца`,
    );
  }
  const held = migrations.find((m) => m.hold !== null);
  if (held?.unread) {
    return notify(
      `${cause}; решение по миграции ${held.file} не прочитано (${held.unread}) — автооткат ждёт решения владельца`,
    );
  }
  if (held) {
    return notify(
      `${cause}; миграция ${held.file} не аддитивна (${oneLine(held.hold, 60)}) — откат кода после неё ждёт решения владельца`,
    );
  }
  return { action: "rollback", target: previousSha, text: oneLine(cause) };
}

/** The owner's Mattermost notice of an automatic-rollback decision. */
export function buildAutoRollbackNotice({
  sha,
  action,
  target,
  text,
  dispatch,
}) {
  const short = String(sha).slice(0, 12);
  if (action === "rollback") {
    const rehearsal = String(text ?? "").startsWith(REHEARSAL_PREFIX);
    const what = rehearsal ? "репетиция автоотката прода" : "автооткат прода";
    if (dispatch === "success") {
      return `${what}: запущен откат с ${short} на ${String(target).slice(0, 12)} — итог придёт отдельным сообщением «откат прода»\n${text}`;
    }
    return `${what} ${rehearsal ? "не запустилась" : "не запустился"} (релиз ${short}) — нужен ручной откат на ${String(target).slice(0, 12)}\n${text}`;
  }
  return `автооткат прода не выполняется (релиз ${short})\n${text}`;
}

export async function runAutoRollbackNotice({
  webhook,
  post = (args) => postToMattermost(args),
  log = (l) => console.log(l),
  ...notice
}) {
  if (!webhook) {
    log(
      "MATTERMOST_WEBHOOK_URL is not configured — no automatic-rollback notice (green).",
    );
    return;
  }
  await post({ webhook, text: buildAutoRollbackNotice(notice) });
  log("✓ automatic-rollback notice posted to Mattermost");
}

const COMMAND_FLAGS = Object.freeze({
  bake: ["--sha", "--rehearse"],
  decide: [
    "--sha",
    "--rehearse",
    "--terminal",
    "--previous-sha",
    "--failed-phase",
    "--failed-reason",
    "--bake-result",
    "--bake-verdict",
    "--bake-detail",
  ],
  notice: ["--sha", "--action", "--target", "--text", "--dispatch"],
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
  // The workflow passes the boolean input as is; unset (an older caller) is false.
  if (!["true", "false", "", undefined].includes(flags.rehearse))
    return { error: "--rehearse must be true or false" };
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
    console.error(`::error::auto-rollback: ${args.error}`);
    process.exit(2);
  }
  const f = args.flags;
  if (args.command === "bake") {
    const rehearse = f.rehearse === "true";
    const r = await runBake({ sha: f.sha, rehearse });
    // A rehearsal's one line is runBake's own.
    if (!rehearse)
      console.log(`bake: ${r.verdict}${r.detail ? ` — ${r.detail}` : ""}`);
    writeOutput({ verdict: r.verdict, detail: r.detail });
    return;
  }
  if (args.command === "decide") {
    const previousSha = f["previous-sha"] ?? "";
    const needsRange =
      FULL_SHA.test(previousSha) &&
      (f.terminal === "failed" ||
        (f.terminal === "succeeded" && f["bake-verdict"] === "red"));
    const d = decideAutoRollback({
      sha: f.sha,
      terminal: f.terminal,
      previousSha,
      failedPhase: f["failed-phase"],
      failedReason: f["failed-reason"],
      bakeResult: f["bake-result"],
      bakeVerdict: f["bake-verdict"],
      bakeDetail: f["bake-detail"],
      rehearse: f.rehearse === "true",
      migrations: needsRange
        ? await classifiedMigrationsViaGit({ from: previousSha, to: f.sha })
        : [],
    });
    console.log(
      `auto-rollback: ${d.action}${d.target ? ` → ${d.target.slice(0, 12)}` : ""}${d.text ? ` — ${d.text}` : ""}`,
    );
    writeOutput(d);
    return;
  }
  await runAutoRollbackNotice({
    webhook: process.env.MATTERMOST_WEBHOOK_URL,
    sha: f.sha,
    action: f.action,
    target: f.target ?? "",
    text: f.text ?? "",
    dispatch: f.dispatch ?? "",
  });
}

if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(`::error::auto-rollback: ${e?.message ?? e}`);
    process.exit(1);
  });
}
