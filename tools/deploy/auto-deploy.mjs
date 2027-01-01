#!/usr/bin/env node
/**
 * tools/deploy/auto-deploy.mjs — the continuous-deployment trigger (#4651, #4761;
 * release-cycle spec §10.12 item 3, skill `run-prod-deploy`). `auto-deploy.yml` runs
 * it, only while the repository variable `AUTO_DEPLOY` is `on` (the kill switch),
 * each time something a release waits for has ended: a commit's `Main candidate` run
 * (its images, full CI, originals and stage suite, #5127, #5178), another CI-gating workflow run on
 * `main`, or a `deploy-prod.yml` release, whatever its outcome.
 *
 *   node tools/deploy/auto-deploy.mjs decide [--event <GITHUB_EVENT_PATH file>]
 *     Judges the CURRENT release-lane candidate, not the SHA of the waking event: its
 *     CI verdict (the pre-flight's own, ci-gate.mjs), then the `deploy-prod.yml` runs
 *     as they are after it, read from GitHub. Writes `action=dispatch|hold|none`,
 *     `sha=<candidate>`, `notify=true|false`, `last-run=<newest deploy-prod run id>`,
 *     `quote=<POLICY_QUOTE>` and `text=<one line>` to $GITHUB_OUTPUT.
 *
 *   node tools/deploy/auto-deploy.mjs await-run --sha <sha> --after <run id>
 *     After a dispatch: waits until the new run is in the list the next decision
 *     reads, so two close events never dispatch twice. Exits 1 when it stays unseen.
 *
 *   node tools/deploy/auto-deploy.mjs notice --sha <sha> --action <a> --text <x>
 *       --dispatch <step outcome> --visible <step outcome>
 *     The Mattermost notice of a hold or a failed dispatch (no webhook = skipped, green).
 *
 *   node tools/deploy/auto-deploy.mjs refusal-notice --sha <sha>
 *     In `deploy-prod.yml`, after the pre-flight of the trigger's own release refused:
 *     the Mattermost notice naming the failed step and its refusal line ($REFUSAL).
 *
 * The release itself is the unchanged `deploy-prod.yml mode=release` run with every
 * pre-flight hold. Nothing loops, though a failed or refused release wakes the trigger
 * too: a SHA that already had a release run is released again only when a CI or stage
 * run of that very SHA ended after it, and a release that may have touched production
 * holds (`deployHold`).
 */
import { appendFileSync, readFileSync } from "node:fs";

import { oneLine } from "./auto-rollback.mjs";
import {
  NON_CI_WORKFLOW_PATHS,
  classifyDeployCheckRuns,
  fetchDeployCiBoard,
} from "./ci-gate.mjs";
import {
  execSpawn,
  ghVia,
  latestProductionSha,
  mainHistoryFromApi,
  stageSuiteState,
} from "./lib/github-release-facts.mjs";
import { isMain } from "./lib/is-main.mjs";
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
export const NOT_STARTED_STEP = "The box never started the driver";
export const DECIDE_STEP = "Decide the automatic rollback";
export const ROLLBACK_DISPATCH_STEP = "Dispatch the rollback";
export const NOTICE_STEP = "The automatic-rollback notice to Mattermost";

/** The jobs of the health watch: `bake-again` runs only when `bake` lost its path (#5267). */
export const WATCH_JOBS = Object.freeze(["bake", "bake-again"]);

/** The last job of every `deploy-prod.yml` release run: it starts `auto-deploy.yml`. */
export const WAKE_JOB = "wake-auto-deploy";
/** The job whose refusal `refusal-notice` reports. */
export const PREFLIGHT_JOB = "preflight";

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

const attemptOf = (job) => job.run_attempt ?? 1;

/** The jobs of a run's last attempt: GitHub lists every job anew in each attempt. */
function lastAttempt(jobs) {
  const last = Math.max(...jobs.map(attemptOf));
  return jobs.filter((j) => attemptOf(j) === last);
}

/**
 * What woke the trigger, from the event payload. `sha` is the commit the run tested: its
 * head_sha, except for a run a `workflow_run` started, which attaches to the `main` head
 * of its moment and says nothing about it (ci-gate.mjs); null for a deploy run or a hand
 * dispatch. `deployRunId` is the deploy-prod run that started the workflow.
 *
 * @returns {{sha: string|null, at: string, deployRunId: number|null}}
 */
export function wakeOf(payload) {
  const none = { sha: null, at: "", deployRunId: null };
  const run = payload?.workflow_run;
  if (run) {
    const sha = run.event === "workflow_run" ? null : run.head_sha;
    return { ...none, sha: sha ?? null, at: run.updated_at ?? "" };
  }
  const id = String(payload?.inputs?.["deploy-run"] ?? "");
  return /^[1-9][0-9]*$/.test(id) ? { ...none, deployRunId: Number(id) } : none;
}

/**
 * The waking deploy-prod run as the decision must read it. Its last job started this
 * workflow, so GitHub still lists the run in progress: once every other job has ended
 * it is over, and blocks no dispatch. Any other shape stays as GitHub lists it.
 */
export function settleWakingRun(run, jobs) {
  const current = lastAttempt(jobs);
  const others = current.filter((j) => j.name !== WAKE_JOB);
  if (
    run.status === "completed" ||
    others.length === 0 ||
    others.length === current.length ||
    others.some((j) => j.status !== "completed")
  )
    return run;
  return {
    ...run,
    status: "completed",
    conclusion: others.every((j) => SETTLED.has(j.conclusion))
      ? "success"
      : "failure",
  };
}

/**
 * Whether an attempt's `deploy` job proves that it never started the driver, so it left
 * production untouched: the job was skipped, its driver step was skipped or failed (it
 * fails only when the box refused or was never reached; a call with an unknown fate
 * passes it), the poll found that a lost start call started nothing (NOT_STARTED_STEP
 * failed), or the job ended before it got a runner (a run cancelled in the queue or in
 * the pre-flight, as skill run-prod-deploy §4a orders on «стоп релизы»). Anything
 * unread is no proof.
 */
function driverNeverStarted(deploy) {
  if (deploy.conclusion === "skipped") return true;
  const steps = deploy.steps ?? [];
  if (steps.length === 0)
    return deploy.runner_id === null || deploy.runner_id === 0;
  const ended = (name) => steps.find((s) => s.name === name)?.conclusion;
  return (
    ["skipped", "failure"].includes(ended(DRIVER_STEP)) ||
    ended(NOT_STARTED_STEP) === "failure"
  );
}

/**
 * Why one attempt of a release run holds the trigger, from its jobs; null when it left
 * production either on its release or untouched. A driver that never started
 * (`driverNeverStarted`) = untouched, whatever the later jobs say: a run cancelled that
 * early lists `auto-rollback` as cancelled. Otherwise: the `auto-rollback` job ran = the
 * release failed after its swap, its outcome is unknown or its bake was not green —
 * whatever the job decided or however it ended — except the decision `none` (decide
 * green, no dispatch, no notice), which it reaches only for a pre-swap failure. A
 * release driver that started, or may have, with no auto-rollback record (the run was
 * cancelled or a step broke before its terminal verdict) holds too: nothing proves
 * production untouched. So does a health watch that did not end, on the first machine
 * (`bake`) or on the second one it was handed to (`bake-again`, #5267).
 *
 * @returns {string|null}
 */
function attemptEvent(jobs) {
  const job = (name) => jobs.find((j) => j.name === name);
  const step = (j, name) =>
    j?.steps?.find((s) => s.name === name)?.conclusion ?? null;
  const deploy = job("deploy");
  if (deploy && driverNeverStarted(deploy)) return null;
  const watch = WATCH_JOBS.map(job).find(
    (j) => j && !SETTLED.has(j.conclusion),
  );
  const unwatched =
    deploy && watch
      ? `проверка /v1/health не завершена (${watch.name}: ${watch.conclusion ?? "нет"})`
      : null;
  const ar = job("auto-rollback");
  if (ar && ar.conclusion !== "skipped") {
    const decide = step(ar, DECIDE_STEP);
    const dispatch = step(ar, ROLLBACK_DISPATCH_STEP);
    const notice = step(ar, NOTICE_STEP);
    if (decide === "success" && dispatch === "skipped" && notice === "skipped")
      return unwatched;
    if (decide !== "success")
      return `автооткат не принял решения (decide: ${decide ?? "нет"})`;
    if (dispatch !== "skipped")
      return `автооткат запущен (dispatch: ${dispatch ?? "нет"})`;
    return "автооткат не запущен, владелец уведомлён";
  }
  if (deploy && !SETTLED.has(deploy.conclusion))
    return `драйвер релиза запущен или мог быть запущен, исход не записан (deploy: ${deploy.conclusion ?? "нет"})`;
  return unwatched;
}

/**
 * Why a completed release run holds the trigger, from the jobs of ALL its attempts; null
 * when it left production either on its release or untouched. Newest attempt first: one
 * that left production untouched proves nothing about the attempts before it, so the walk
 * ends only at an event (`attemptEvent`) or at an attempt that deployed and baked green.
 *
 * @param {Array<{name: string, conclusion: string|null, runner_id?: number|null,
 *   run_attempt?: number,
 *   steps?: Array<{name: string, conclusion: string|null}>}>} jobs
 * @returns {string|null}
 */
export function releaseRunEvent(jobs) {
  let rest = jobs;
  while (rest.length > 0) {
    const attempt = lastAttempt(rest);
    const why = attemptEvent(attempt);
    if (why) return why;
    const passed = (name) =>
      attempt.some((j) => j.name === name && j.conclusion === "success");
    if (passed("deploy") && passed("bake")) return null;
    rest = rest.filter((j) => !attempt.includes(j));
  }
  return null;
}

/**
 * (b) The deploy-prod run that still holds the trigger, with why, or null. Any rollback
 * run (automatic or manual, any outcome) and any release run `releaseRunEvent` names
 * hold until a release NOT dispatched by the trigger (no ` auto` mark), created after
 * them, succeeded with no event of its own — the operator's release of the fix or revert.
 * A re-run keeps its `created_at`: a holding run counts from its last attempt's start, a
 * clearing release from its creation, so no re-run clears a hold, and one can bring a
 * cleared hold back (accepted, fail-closed). An unread timestamp clears nothing.
 * The state is GitHub's own run record; nothing is stored here. A release run's jobs are
 * read only when the answer needs them.
 *
 * @param {{deployRuns: Array<{id: number, status: string, conclusion: string|null,
 *   display_title?: string, html_url?: string, created_at?: string,
 *   run_started_at?: string}>,
 *   readJobs: (id: number) => Promise<Array<object>>}} args
 * @returns {Promise<{run: object, why: string}|null>}
 */
export async function deployHold({ deployRuns, readJobs }) {
  const runs = deployRuns
    .filter((r) => r.status === "completed")
    .map((r) => ({ ...r, title: parseDeployRunTitle(r.display_title) }))
    .filter((r) => r.title && r.title.mode !== "redeploy");
  const newest = (key) => (a, b) =>
    String(b[key] ?? "").localeCompare(String(a[key] ?? "")) ||
    Number(b.id) - Number(a.id);
  const events = new Map();
  const eventOf = async (r) => {
    if (!events.has(r.id))
      events.set(r.id, releaseRunEvent(await readJobs(r.id)));
    return events.get(r.id);
  };

  let clearedBefore = null;
  const releases = runs.filter(
    (r) =>
      r.title.mode === "release" &&
      !r.title.auto &&
      r.conclusion === "success" &&
      r.created_at &&
      r.run_started_at,
  );
  for (const r of releases.sort(newest("created_at"))) {
    if (await eventOf(r)) continue;
    clearedBefore = r.created_at;
    break;
  }

  for (const r of runs.sort(newest("run_started_at"))) {
    const cleared =
      clearedBefore !== null &&
      r.created_at &&
      r.run_started_at &&
      r.run_started_at < clearedBefore;
    if (cleared) continue;
    const short = r.title.sha.slice(0, 12);
    if (r.title.mode === "rollback")
      return { run: r, why: `откат на ${short} (${r.conclusion ?? "?"})` };
    const why = await eventOf(r);
    if (why) return { run: r, why: `релиз ${short}: ${why}` };
  }
  return null;
}

/**
 * The trigger's decision on the current release-lane candidate.
 *
 * The deploy-prod runs are read once, after the CI verdict, which may take minutes to
 * settle: every rule on them judges the lane as it is at the dispatch.
 *
 * `notify` keeps the notices to one per cause without stored state: a hold is
 * announced when the waking event concerns the candidate (a CI or stage run of that
 * SHA ended), a hold on the lane also when a release run just ended; any other
 * wake-up repeats a hold already announced. An unread fact is always announced.
 *
 * @param {{candidate: {sha: string|null, relation: string|null,
 *   unreadable?: {sha: string, message: string}|null},
 *   wake?: {sha: string|null, at: string, deployRunId: number|null},
 *   readCi: () => Promise<{state: string, red: string[], pending: string[]}>,
 *   readRuns: () => Promise<Array<object>>,
 *   readJobs: (id: number) => Promise<Array<object>>}} args
 * @returns {Promise<{action: "dispatch"|"hold"|"none", sha: string, text: string,
 *   notify: boolean, lastRun?: number}>} `lastRun` is the newest run a dispatch judged.
 */
export async function decideAutoDeploy({
  candidate,
  wake = wakeOf(null),
  readCi,
  readRuns,
  readJobs,
}) {
  const sha = candidate?.sha ?? "";
  const short = sha.slice(0, 12);
  const concerns = Boolean(sha) && wake.sha === sha;
  const none = (text) => ({
    action: "none",
    sha,
    text: oneLine(text, 400),
    notify: false,
  });
  const hold = (text, notify = concerns) => ({
    action: "hold",
    sha,
    text: oneLine(text, 400),
    notify,
  });
  const holdLane = (text) => hold(text, concerns || wake.deployRunId !== null);

  if (candidate?.unreadable) {
    return hold(
      `stage-suite коммита ${String(candidate.unreadable.sha).slice(0, 12)} не прочитан (${oneLine(candidate.unreadable.message, 120)}) — кандидат релиза не определён`,
      true,
    );
  }
  if (!sha) return none("кандидат релиза не найден — нет зелёного stage-suite");
  if (candidate.relation === "live") return none(`${short} уже в проде`);
  if (candidate.relation !== "ahead") {
    return hold(
      `кандидат ${short} не стоит впереди прода (${candidate.relation ?? "не определено"}) — релиз ждёт оператора`,
    );
  }

  let ci;
  try {
    ci = await readCi();
  } catch (e) {
    ci = { state: "unread", error: oneLine(e?.message ?? e, 200) };
  }
  const deployRuns = await readRuns();
  const ownReleases = deployRuns.filter((r) => {
    const t = parseDeployRunTitle(r.display_title);
    return t?.mode === "release" && t.sha === sha;
  });
  const open = openRuns(deployRuns);
  // Anything but a release: a rollback, a redeploy, or a run whose title names no mode.
  const other = open.find(
    (r) => parseDeployRunTitle(r.display_title)?.mode !== "release",
  );
  if (!other && open.some((r) => ownReleases.includes(r)))
    return none(`релиз ${short} уже идёт`);

  if (ci.state === "unread")
    return hold(`CI коммита ${short} не прочитан — ${ci.error}`, true);
  if (ci.state === "pending" || ci.state === "empty") {
    return none(
      `CI коммита ${short} ещё идёт${ci.pending?.length ? ` (${ci.pending.join(", ")})` : ""} — решит его завершение`,
    );
  }
  if (ci.state !== "green") {
    const red = ci.red ?? [];
    if (red.length > 0 && red.every((c) => c.endsWith("=cancelled")))
      return hold(
        `CI коммита ${short} отменён, это не ошибка кода: ${red.join(", ")} — если прогон «Main candidate» более нового коммита идёт или ждёт, ничего не перезапускайте: он выпустит и это изменение; если такого нет, перезапустите прогон, и зелёный перезапуск выпустит релиз сам`,
      );
    return hold(
      `CI коммита ${short} красный: ${red.join(", ") || ci.state} — почините или, если это флейк, перезапустите, но только если не ждёт более новый коммит в «Main candidate» (он выпустит и это изменение); зелёный перезапуск выпустит релиз сам`,
    );
  }

  // (a) GitHub keeps ONE pending run per concurrency group: a release dispatched now
  // would replace a pending rollback. Only a release wakes the trigger when it ends.
  if (other) {
    return holdLane(
      `deploy-prod не закончен (${other.status}: ${oneLine(other.display_title, 80)} ${other.html_url ?? ""}) — релиз ${short} не запускается. Его конец автодеплой не разбудит: решит следующий CI или стейдж на main либо запуск auto-deploy.yml вручную`,
    );
  }
  if (open.length > 0) {
    return none(
      `deploy-prod занят (${open[0].status}: ${oneLine(open[0].display_title, 80)}) — решит его завершение`,
    );
  }
  const held = await deployHold({ deployRuns, readJobs });
  if (held) {
    return holdLane(
      `автодеплой стоит: ${held.why} ${held.run.html_url ?? ""} — в main может быть сломанный коммит. Смержите фикс или ревёрт и выпустите релиз вручную (owner_quote называет PR фикса) — после него автодеплой продолжится сам`,
    );
  }
  // Nobody watches the trigger's own release: when it got past its pre-flight and failed
  // before its swap, no other notice tells. `deployHold` has just found production
  // untouched; a refusal has its own notice (`refusal-notice`).
  const ended = ownReleases.find((r) => r.id === wake.deployRunId);
  if (ended && parseDeployRunTitle(ended.display_title).auto) {
    const deploy = lastAttempt(await readJobs(ended.id)).find(
      (j) => j.name === "deploy",
    );
    if (deploy && !SETTLED.has(deploy.conclusion))
      return hold(
        `релиз ${short} не дошёл до замены контейнеров, прод не тронут: ${ended.html_url ?? ""} — сам он не повторится: выпустите вручную, иначе уйдёт со следующим кандидатом релиза`,
        true,
      );
  }
  // A SHA with a release run behind it is released again only on new evidence about
  // that SHA: without this every later wake-up would re-dispatch a refused release.
  // A re-run keeps its created_at, so the end of the waking run (its updated_at) is
  // compared with the start of the release's last attempt.
  const tried = ownReleases
    .map((r) => String(r.run_started_at ?? r.created_at))
    .sort()
    .at(-1);
  if (tried !== undefined && !(concerns && wake.at > tried)) {
    return none(
      `релиз ${short} уже запускался (${tried}) — повтор только после нового прогона CI или стейджа этого коммита, либо вручную`,
    );
  }
  return {
    action: "dispatch",
    sha,
    text: `релиз ${short} — ${POLICY_QUOTE}`,
    notify: false,
    lastRun: Math.max(0, ...deployRuns.map((r) => r.id)),
  };
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** The `deploy-prod.yml` runs, newest first, through `gh`. */
async function readDeployRuns(repo, gh) {
  return (
    await gh([
      "api",
      `repos/${repo}/actions/workflows/deploy-prod.yml/runs?per_page=100`,
      "--jq",
      ".workflow_runs[] | {id, status, conclusion, display_title, html_url, created_at, run_started_at}",
    ])
  ).map((l) => JSON.parse(l));
}

/**
 * The candidate's CI verdict — the pre-flight's own functions and ignore list. A
 * pending verdict is read again a few times: GitHub may list the run that woke us as
 * unfinished for a moment, and short runs no wake-up follows (a `deployment_status`
 * or a read workflow) attach to the `main` head too.
 */
export async function readCiVerdict({
  sha,
  repo,
  fetchBoard = fetchDeployCiBoard,
  sleep = sleepMs,
  reads = 4,
  intervalMs = 30_000,
}) {
  for (let i = 1; ; i++) {
    const { checkRuns, workflowRuns } = fetchBoard({ sha, repo });
    const verdict = classifyDeployCheckRuns(checkRuns, workflowRuns, {
      ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
    });
    if (!["pending", "empty"].includes(verdict.state) || i >= reads)
      return verdict;
    await sleep(intervalMs);
  }
}

/**
 * The facts the decision reads, every one from the GitHub API through `gh`. The CI
 * verdict and the deploy-prod runs are readers: the decision orders them.
 */
export async function readAutoDeployFacts(
  repo,
  {
    spawn = execSpawn,
    wake = wakeOf(null),
    readVerdict = readCiVerdict,
    sleep = sleepMs,
  } = {},
) {
  const gh = ghVia(spawn);
  const readJobs = async (id) =>
    (
      await gh([
        "api",
        "--paginate",
        `repos/${repo}/actions/runs/${id}/jobs?filter=all&per_page=100`,
        "--jq",
        ".jobs[] | {name, status, conclusion, runner_id, run_attempt, steps: [(.steps // [])[] | {name, conclusion}]}",
      ])
    ).map((l) => JSON.parse(l));
  const productionSha = await latestProductionSha(repo, gh);
  const history = await mainHistoryFromApi(repo, {
    minimum: STAGE_SUITE_WALK_DEPTH,
    through: productionSha,
    gh,
  });
  const candidate = await laneCandidate({
    history,
    readState: (s) => stageSuiteState(repo, s, gh),
    productionSha,
  });
  // GitHub may list a job that has just ended as running for a moment: without the
  // re-read that run would hold the lane with nothing left to wake the trigger. The
  // whole list is read again each time, so the decision never sees an older one.
  const readRuns = async () => {
    for (let i = 1; ; i++) {
      const runs = await readDeployRuns(repo, gh);
      const at = runs.findIndex((r) => r.id === wake.deployRunId);
      if (at < 0 || runs[at].status === "completed") return runs;
      runs[at] = settleWakingRun(runs[at], await readJobs(runs[at].id));
      if (runs[at].status === "completed" || i >= 4) return runs;
      await sleep(10_000);
    }
  };
  return {
    candidate,
    wake,
    readRuns,
    readJobs,
    readCi: () => readVerdict({ sha: candidate.sha, repo }),
  };
}

/** Whether the run dispatched after run `after` for `sha` is listed, within the bound. */
export async function awaitDispatchedRun({
  sha,
  after,
  readRuns,
  sleep = sleepMs,
  polls = 36,
  intervalMs = 5_000,
}) {
  for (let i = 1; i <= polls; i++) {
    const runs = await readRuns().catch(() => []);
    const seen = runs.find((r) => {
      const t = parseDeployRunTitle(r.display_title);
      return r.id > after && t?.mode === "release" && t.sha === sha;
    });
    if (seen) return seen;
    if (i < polls) await sleep(intervalMs);
  }
  return null;
}

/** The owner's Mattermost notice of a hold or a failed dispatch. */
export function buildAutoDeployNotice({
  sha,
  action,
  text,
  dispatch,
  visible,
}) {
  const release = sha ? `релиз ${String(sha).slice(0, 12)}` : "релиз";
  if (action === "dispatch") {
    const tail = text ? `\n${text}` : "";
    if (dispatch === "success" && visible === "failure")
      return `автодеплой: ${release} отправлен, но прогон deploy-prod не появился — проверьте Actions, прежде чем запускать вручную${tail}`;
    return `автодеплой: ${release} не запустился (dispatch ${dispatch}) — нужен ручной релиз${tail}`;
  }
  return `автодеплой: ${release} не запущен\n${text}`;
}

/**
 * The notice of a refused pre-flight nobody watches: the trigger's own release, or
 * (`mode: "rollback"`, #5088) a rollback the automatic rollback dispatched, after the
 * owner has read «запущен откат».
 */
export function buildRefusalNotice({ mode, sha, step, refusal, url }) {
  const gate = [step, oneLine(refusal, 300)].filter(Boolean).join(": ");
  if (mode === "rollback")
    return `автооткат прода не начался: pre-flight отклонил откат на ${String(sha).slice(0, 12)} — ${gate || "шаг не определён"}\nпрод остался как был после упавшего релиза; решение за владельцем\n${url}`;
  return `автодеплой: pre-flight отклонил релиз ${String(sha).slice(0, 12)} — ${gate || "шаг не определён"}\nпрод не тронут; этот коммит повторится только после нового прогона его CI или стейджа, иначе — следующий кандидат релиза или ручной релиз\n${url}`;
}

/** The first failed step of the pre-flight job, else its conclusion; null = unread. */
export function refusedStep(jobs) {
  const job = jobs.find((j) => j.name === PREFLIGHT_JOB);
  if (!job) return null;
  const step = job.steps?.find(
    (s) => s.conclusion && !SETTLED.has(s.conclusion),
  );
  return step?.name ?? `pre-flight ${job.conclusion ?? "без итога"}`;
}

export async function runAutoDeployNotice({
  webhook,
  post = (args) => postToMattermost(args),
  log = (l) => console.log(l),
  build = buildAutoDeployNotice,
  ...notice
}) {
  if (!webhook) {
    log(
      "MATTERMOST_WEBHOOK_URL is not configured — no auto-deploy notice (green).",
    );
    return;
  }
  await post({ webhook, text: build(notice) });
  log("✓ auto-deploy notice posted to Mattermost");
}

const COMMAND_FLAGS = Object.freeze({
  decide: ["--event"],
  "await-run": ["--sha", "--after"],
  notice: ["--sha", "--action", "--text", "--dispatch", "--visible"],
  "refusal-notice": ["--sha"],
});

/** `<command> --flag value …`; an unknown command or flag, or a bad value, is an error. */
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
  // A hold on an unread candidate has no SHA to name.
  const noSha =
    command === "decide" || (command === "notice" && flags.sha === "");
  if (!noSha && !FULL_SHA.test(flags.sha ?? ""))
    return { error: "--sha must be a full 40-hex SHA" };
  if (command === "await-run" && !/^[0-9]+$/.test(flags.after ?? ""))
    return { error: "--after must be a run id" };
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
  const repo = process.env.GITHUB_REPOSITORY;
  if (args.command === "decide") {
    let d;
    try {
      if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
      const wake = wakeOf(
        f.event ? JSON.parse(readFileSync(f.event, "utf8")) : null,
      );
      d = await decideAutoDeploy(await readAutoDeployFacts(repo, { wake }));
    } catch (e) {
      // Unread facts hold: the trigger never releases on a guess.
      d = {
        action: "hold",
        sha: "",
        text: oneLine(`факты GitHub не прочитаны — ${e?.message ?? e}`, 400),
        notify: true,
      };
    }
    console.log(
      `auto-deploy: ${d.action}${d.sha ? ` → ${d.sha.slice(0, 12)}` : ""}${d.text ? ` — ${d.text}` : ""}${d.action === "hold" && !d.notify ? " (already announced)" : ""}`,
    );
    const { lastRun = 0, ...output } = d;
    writeOutput({ ...output, "last-run": lastRun, quote: POLICY_QUOTE });
    return;
  }
  if (args.command === "await-run") {
    if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
    const gh = ghVia(execSpawn);
    const seen = await awaitDispatchedRun({
      sha: f.sha,
      after: Number(f.after),
      readRuns: () => readDeployRuns(repo, gh),
    });
    if (!seen)
      throw new Error(
        `the dispatched release of ${f.sha.slice(0, 12)} is not in the deploy-prod run list`,
      );
    console.log(`release run: ${seen.html_url}`);
    return;
  }
  if (args.command === "refusal-notice") {
    const { GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt } = process.env;
    let step = null;
    try {
      const jobs = await ghVia(execSpawn)([
        "api",
        `repos/${repo}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`,
        "--jq",
        ".jobs[] | {name, conclusion, steps: [(.steps // [])[] | {name, conclusion}]}",
      ]);
      step = refusedStep(jobs.map((l) => JSON.parse(l)));
    } catch (e) {
      console.log(
        `::warning::the refused step is unread — ${oneLine(e?.message ?? e)}`,
      );
    }
    await runAutoDeployNotice({
      webhook: process.env.MATTERMOST_WEBHOOK_URL,
      build: buildRefusalNotice,
      mode: process.env.MODE,
      sha: f.sha,
      step,
      refusal: process.env.REFUSAL ?? "",
      url: `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${id}`,
    });
    return;
  }
  await runAutoDeployNotice({
    webhook: process.env.MATTERMOST_WEBHOOK_URL,
    sha: f.sha,
    action: f.action ?? "",
    text: f.text ?? "",
    dispatch: f.dispatch ?? "",
    visible: f.visible ?? "",
  });
}

if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(`::error::auto-deploy: ${e?.message ?? e}`);
    process.exit(1);
  });
}
