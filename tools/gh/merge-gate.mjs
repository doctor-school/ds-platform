#!/usr/bin/env node
/**
 * tools/gh/merge-gate.mjs — deterministic Phase-0 pre-merge gate (#836).
 *
 * Why: session 29f490ed hit two `prose-not-enforced` gaps at the merge decision
 * point. (1) A `gh pr checks --watch` launched ~90s after a push saw ZERO
 * registered check-runs for the new head SHA and read as green — "no failures
 * found" with zero runs is a FAIL, not a green; the grep pattern used was also
 * name-collision-prone (a job named `submit-pending` matches "pending"). (2)
 * Merges were attempted from a worktree cwd — `gh pr merge --delete-branch`
 * failed twice (`'main' is already used by worktree`), a caveat documented in
 * skill `merge-when-green` that nothing enforced at run time.
 *
 * This gate is the single sanctioned mechanical pre-merge form (skill
 * `merge-when-green` Step 1; invoked by `pnpm pr:preflight <N> --pre-merge`):
 *
 *   1. Worktree-cwd guard — refuses to run from a cwd inside
 *      `.claude/worktrees/*`, and refuses while the PR branch is checked out in
 *      a registered worktree (teardown BEFORE `--delete-branch`).
 *   2. Checks-registered gate — resolves the PR head SHA and polls the
 *      check-runs API for THAT exact SHA. Zero registered runs after the
 *      registration window (fresh-push race) = RED. Green requires run count
 *      > 0 with every non-skipped run terminal-successful.
 *   3. Structured status parsing — verdicts come from the `status`/`conclusion`
 *      fields of `GET /repos/{owner}/{repo}/commits/{sha}/check-runs`, never
 *      from substring-matching check NAMES.
 *   4. Head pinning — after a green board the head SHA is re-resolved; a head
 *      that moved mid-poll (force-push, new commit) is RED, not green.
 *   5. Mode-a verdict gate (#992) — requires a head-SHA-pinned Mode (a)
 *      APPROVE: the latest PR review whose body opens `## Mode (a) Review` and
 *      carries a `VERDICT:` line must be APPROVE, and its native `commit_id`
 *      (the head the reviewer submitted against) must equal the CURRENT head
 *      SHA — a rework invalidates the verdict. A head that moved by a PURE
 *      REBASE does not (#1865): when `git range-diff origin/main <approved>
 *      <head>` proves every commit patch-identical (`=`), the pinned APPROVE
 *      is accepted for the new head with an audit line. Anything else — a
 *      `!`/`<`/`>` row, no comparable rows, a merge commit above `origin/main`
 *      («Update branch», which range-diff ignores), a missing object, a git
 *      failure — stays RED. The escape covers THIS gate only: a PR on the
 *      `ui-parity: N/A (no render delta|copy-only)` route keeps a head-pinned
 *      certification in the `ui-parity` CI guard and still needs a fresh
 *      delta-only verdict after a rebase. Sanctioned no-Mode-a classes
 *      (AGENTS.md §3.8: pure docs / test-only / generated-regen; the Version
 *      Packages bot PR) skip the check ONLY via an explicit, loudly-printed
 *      `--mode-a-exempt "<reason>"` — no silent auto-detection.
 *   6. No name-based severity (#1253) — every non-success terminal check-run
 *      blocks, whatever it is called. WARN guards are made non-blocking where
 *      severity belongs, in exit codes (ADR-0007 §2.6): a WARN run concludes
 *      SUCCESS, so a red WARN batch means the batch never ran, and that blocks.
 *   7. Latest-attempt binding (#3264) — a green board is re-classified
 *      against the head's latest workflow-run attempts (`startup_failure` or a
 *      zero-check suite = RED) and requires the ruleset-required `ci` success
 *      from the latest attempt (`classifyHeadBoard`).
 *   8. Public-note rule (#4679, design 2026-12-10 §5.2) — after EVERY path of
 *      rule 5 (verdict, verified ship/show, `--mode-a-exempt`), a PR body whose
 *      `## Public note (RU)` is not `none`/absent needs the latest Mode (a)
 *      review to be an APPROVE pinned to the head (or carried to it by a pure
 *      rebase, the rule-5 range-diff probe) whose last `public-note: PASS
 *      sha256:<hex>` line equals the digest recomputed from the body now and
 *      the named shots at the head. A malformed note, a missing or unreadable
 *      shot, no such review/line or a digest mismatch is RED.
 *
 * Bounded FOREGROUND poll with a mandatory terminal GREEN/RED/TIMEOUT line
 * (CLAUDE.md → checkpoint rule for CI waits; retro 85170286).
 *
 * Usage:
 *   node tools/gh/merge-gate.mjs <pr#> [--timeout <sec>] [--interval <sec>] [--reg-timeout <sec>] [--mode-a-exempt "<reason>"]
 *   pnpm merge:gate <pr#>                                # alias
 *
 * Exit codes: 0 = GREEN (ok to merge); 1 = RED (failed/cancelled run, zero
 * registered runs, head moved, missing/stale/negative Mode-a verdict, or a
 * real public note without a matching `public-note: PASS` line — rule 8);
 * 2 = TIMEOUT (still pending at deadline); 3 = usage / gh-spawn error;
 * 4 = worktree guard refusal.
 *
 * Canon: AGENTS.md §4, skill `merge-when-green` Step 1. Issue #836.
 */
import { normalizeReviewBody } from "./review-body.mjs";
import {
  computePublicNoteDigest,
  publicNotePassDigests,
  readFileAtRef,
} from "../ci/public-note.mjs";
import {
  classifyReleaseFiles,
  isVersionPackagesPr,
} from "./release-review-exemption.mjs";
// #2584: the change-tier rule, loaded via Node type stripping (one definition
// for every gate).
import {
  normalizeTierFiles,
  parseDeclaredTier,
  resolveTier,
} from "../lint/lib/change-tier.ts";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const DEFAULT_TIMEOUT_SEC = 900; // 15 min — comfortably above a full CI run.
const DEFAULT_INTERVAL_SEC = 15;
const DEFAULT_REG_TIMEOUT_SEC = 180; // window for check-runs to REGISTER on a fresh push.
const GH_MAX_BUFFER = 64 * 1024 * 1024; // large boards overflow the 1 MiB default (#315).
const TAG = "[merge:gate]";

// ── pure seams (unit-tested in guard-tests/merge-gate.spec.ts) ──────────────

/**
 * Parse an ISO timestamp to epoch-ms; a missing/blank/invalid value sorts
 * OLDEST (`-Infinity`) so a run with no timestamp never wins its name group.
 * @param {string|null|undefined} v
 * @returns {number}
 */
function runTimeMs(v) {
  if (!v) return -Infinity;
  const t = Date.parse(v);
  return Number.isNaN(t) ? -Infinity : t;
}

/**
 * True when run `a` (at array index `ai`) is NEWER than run `b` (at index
 * `bi`) for its name group. Ordering:
 *   1. running-ness — a non-`completed` (in_progress/queued) run outranks a
 *      completed same-name predecessor. A PR-body edit re-triggers a body
 *      guard on the SAME head SHA; the fresh in-flight run must WIN so the
 *      board still reads `pending`, never a premature green off the stale
 *      completed run (#960 review).
 *   2. `started_at` desc — of two runs in the same running-state, the one that
 *      started later is newer (the re-run).
 *   3. `completed_at` desc — tie-break for two completed runs that share a
 *      start time (the #955 superseded-cancelled→success case).
 *   4. numeric `id` desc, else later array position wins.
 * Missing timestamps sort oldest (`-Infinity`).
 */
function runIsNewer(a, ai, b, bi) {
  const aRunning = a?.status !== "completed";
  const bRunning = b?.status !== "completed";
  if (aRunning !== bRunning) return aRunning;
  const as = runTimeMs(a?.started_at);
  const bs = runTimeMs(b?.started_at);
  if (as !== bs) return as > bs;
  const ac = runTimeMs(a?.completed_at);
  const bc = runTimeMs(b?.completed_at);
  if (ac !== bc) return ac > bc;
  const aid = typeof a?.id === "number" ? a.id : null;
  const bid = typeof b?.id === "number" ? b.id : null;
  if (aid !== null && bid !== null && aid !== bid) return aid > bid;
  return ai > bi;
}

/**
 * Dedupe a check-runs array to the NEWEST run per distinct `name`. GitHub keeps
 * BOTH a superseded `cancelled` run and its `success` re-run on the same head
 * SHA forever (a PR-body edit re-triggers the body guards via a concurrency
 * group that cancels the in-flight run; a `success` run replaces it ~40s
 * later). Counting the stale `cancelled` run as blocking made `merge:gate`
 * report a permanent RED on a genuinely-green PR (#955). Grouping to the latest
 * run per name before classification drops the superseded runs; a `cancelled`
 * run that IS the newest for its name still surfaces (genuinely aborted).
 *
 * @param {{name?: string, status?: string, conclusion?: string|null, started_at?: string|null, completed_at?: string|null, id?: number}[]|null|undefined} runs
 * @returns {{name?: string, status?: string, conclusion?: string|null}[]}
 */
export function latestRunsByName(runs) {
  if (!Array.isArray(runs)) return [];
  const latest = new Map(); // name -> {run, idx}
  runs.forEach((run, idx) => {
    const name = run?.name ?? "<unnamed>";
    const prev = latest.get(name);
    if (!prev || runIsNewer(run, idx, prev.run, prev.idx)) {
      latest.set(name, { run, idx });
    }
  });
  return [...latest.values()].map((e) => e.run);
}

/**
 * Classify the check-runs board for one commit SHA. Reads ONLY the structured
 * `status` / `conclusion` fields (GitHub check-runs API) — run NAMES never
 * influence the verdict (a job named `submit-pending` must not read as
 * pending; retro 29f490ed F1). Superseded runs are dropped first via
 * `latestRunsByName` (#955), so only the newest run per name is classified.
 *
 * States:
 *   - `empty`   — zero registered runs. NEVER green: a fresh-push race where
 *                 the watcher starts before CI registers reads exactly like
 *                 this, and "no failures found" with zero runs is a FAIL.
 *   - `red`     — any run completed with a conclusion other than
 *                 `success`/`skipped` (failure, cancelled, timed_out,
 *                 action_required, neutral, stale — the gate is strict).
 *                 Red is fail-fast: it wins even while other runs are pending.
 *   - `pending` — no red, but at least one run not yet `completed`.
 *   - `green`   — run count > 0 and every non-skipped run is
 *                 terminal-successful (`completed` + `success`); `skipped`
 *                 runs are non-blocking (drift jobs skip on unrelated diffs).
 *
 * The rule is TOTAL — no check-run name is special (#1253). WARN severity is
 * expressed upstream, in exit codes: a WARN guard is a `continue-on-error: true`
 * step and its batch's closing step reports to the job summary and exits 0, so a
 * run carrying WARN findings CONCLUDES SUCCESS and there is no red here to
 * forgive. A name-based exemption would therefore buy nothing in the benign case
 * and fail OPEN in the dangerous one: after that workflow change, a FAILED
 * `guards-warn` can only mean the batch never executed (checkout/install died,
 * the runner vanished, a step is malformed, a new WARN guard landed without
 * `continue-on-error`) — and "the guards never ran" reads exactly like
 * "everything is clean" on the board, so it must block.
 *
 * @param {{name?: string, status?: string, conclusion?: string|null}[]|null|undefined} runs
 * @returns {{state: "empty"|"red"|"pending"|"green", red: string[], pending: string[]}}
 */
export function classifyCheckRuns(runs) {
  if (!Array.isArray(runs) || runs.length === 0) {
    return { state: "empty", red: [], pending: [] };
  }
  // Drop superseded runs so only the newest run per name is classified (#955).
  const latest = latestRunsByName(runs);
  const red = latest
    .filter(
      (r) =>
        r.status === "completed" &&
        r.conclusion !== "success" &&
        r.conclusion !== "skipped",
    )
    .map((r) => r.name ?? "<unnamed>");
  const pending = latest
    .filter((r) => r.status !== "completed")
    .map((r) => r.name ?? "<unnamed>");
  if (red.length > 0) return { state: "red", red, pending };
  if (pending.length > 0) return { state: "pending", red, pending };
  return { state: "green", red, pending };
}

/**
 * The aggregate check-run the `main` ruleset requires (ruleset 21084011
 * `main protection`; job `ci` in `.github/workflows/ci.yml`, whose name branch
 * protection pins). GitHub refuses the merge without a successful one, so the
 * gate must not print GREEN without it (#3264).
 */
export const REQUIRED_CHECK = "ci";

/**
 * Newest workflow run per (workflow, event) on the head SHA. A PR-body edit
 * starts a NEW run of the body-guards workflow and cancels the old one — the
 * superseded run must not decide the verdict (the workflow-level twin of #955).
 * A re-run keeps its run id and only bumps `run_attempt`, so the listing
 * already carries the latest attempt's status/conclusion.
 *
 * @param {{id?: number, workflow_id?: number, event?: string, name?: string, run_started_at?: string|null, created_at?: string|null}[]|null|undefined} workflowRuns
 */
function latestWorkflowRuns(workflowRuns) {
  if (!Array.isArray(workflowRuns)) return [];
  const latest = new Map();
  for (const wr of workflowRuns) {
    const key = `${wr?.workflow_id ?? wr?.name ?? "<unnamed>"}:${wr?.event ?? ""}`;
    const prev = latest.get(key);
    const t = runTimeMs(wr?.run_started_at ?? wr?.created_at);
    const pt = prev ? runTimeMs(prev.run_started_at ?? prev.created_at) : 0;
    if (!prev || t > pt || (t === pt && (wr?.id ?? 0) > (prev.id ?? 0)))
      latest.set(key, wr);
  }
  return [...latest.values()];
}

const attemptLabel = (wr) =>
  `${wr?.name ?? "<workflow>"} run ${wr?.id ?? "?"} attempt ${wr?.run_attempt ?? 1}`;

/**
 * Classify the head as a whole: the check-runs board (`classifyCheckRuns`)
 * PLUS the head's latest workflow-run attempts and the required aggregate
 * check (#3264). The check-runs listing is not current-attempt evidence on its
 * own: after a partial re-run whose latest attempt ended `startup_failure`
 * with zero check-runs, the listing held only earlier-attempt successes (the
 * failed `ci` dropped out of `filter=latest`) and read green — PR #3260.
 *
 * RED (fail-fast, after the board's own red):
 *   - a latest attempt concluded `startup_failure`;
 *   - a completed latest attempt whose check-suite registered zero check-runs;
 *   - once every latest attempt is terminal: `ci` missing, bound to no
 *     workflow run on this head, or started before its run's latest attempt
 *     (a stale result carried over from an earlier attempt).
 * PENDING: the board is pending, or a latest attempt is not yet completed.
 * GREEN: board green, every latest attempt terminal, and a `ci` success that
 * started within the latest attempt of the run owning its check-suite.
 *
 * @param {{checkRuns: any[], workflowRuns: any[], checkSuites?: any[]}} input
 * @returns {{state: "empty"|"red"|"pending"|"green", red: string[], pending: string[], evidence: string|null}}
 */
export function classifyHeadBoard({ checkRuns, workflowRuns, checkSuites }) {
  const board = classifyCheckRuns(checkRuns);
  if (board.state === "red" || board.state === "empty")
    return { ...board, evidence: null };

  const runs = latestWorkflowRuns(workflowRuns);
  const suiteById = new Map(
    (Array.isArray(checkSuites) ? checkSuites : []).map((s) => [s?.id, s]),
  );
  const red = [];
  const pending = [...board.pending];
  for (const wr of runs) {
    if (wr?.status !== "completed") {
      pending.push(attemptLabel(wr));
      continue;
    }
    if (wr.conclusion === "startup_failure") {
      red.push(`${attemptLabel(wr)}: startup_failure`);
      continue;
    }
    const suite = suiteById.get(wr.check_suite_id);
    if (suite && suite.latest_check_runs_count === 0)
      red.push(`${attemptLabel(wr)}: zero check-runs registered`);
  }
  const ci = latestRunsByName(checkRuns).find(
    (r) => r?.name === REQUIRED_CHECK,
  );
  const owner = ci
    ? runs.find((wr) => wr?.check_suite_id === ci.check_suite?.id)
    : undefined;
  let ciProblem = null;
  if (!ci) {
    ciProblem = `required check \`${REQUIRED_CHECK}\` not registered on the head's latest workflow attempt`;
  } else if (ci.status === "completed" && ci.conclusion !== "success") {
    // A `skipped` aggregate passes the board's non-blocking rule but not the ruleset.
    ciProblem = `required \`${REQUIRED_CHECK}\` check-run ${ci.id ?? "?"} concluded ${ci.conclusion}`;
  } else if (!owner) {
    ciProblem = `required \`${REQUIRED_CHECK}\` check-run ${ci.id ?? "?"} not bound to a workflow run on this head`;
  } else if (runTimeMs(ci.started_at) < runTimeMs(owner.run_started_at)) {
    ciProblem = `required \`${REQUIRED_CHECK}\` check-run ${ci.id ?? "?"} predates ${attemptLabel(owner)} (stale result from an earlier attempt)`;
  }
  // Attempt-level red is terminal: report the `ci` problem beside it.
  if (red.length > 0)
    return {
      state: "red",
      red: ciProblem ? [...red, ciProblem] : red,
      pending,
      evidence: null,
    };
  if (ciProblem) {
    if (pending.length > 0)
      return {
        state: "pending",
        red,
        pending: [...pending, ciProblem],
        evidence: null,
      };
    return { state: "red", red: [ciProblem], pending, evidence: null };
  }
  if (pending.length > 0)
    return { state: "pending", red, pending, evidence: null };
  return {
    state: "green",
    red,
    pending,
    evidence: `required \`${REQUIRED_CHECK}\` check-run ${ci.id ?? "?"} ${ci.conclusion} on ${attemptLabel(owner)}`,
  };
}

/**
 * True when `cwd` lies inside a `.claude/worktrees/<slug>` checkout (either
 * separator style). The container dir itself (`.claude/worktrees`) is not a
 * worktree checkout.
 * @param {string} cwd
 */
export function isWorktreeCwd(cwd) {
  return /[\\/]\.claude[\\/]worktrees[\\/][^\\/]/.test(cwd);
}

/**
 * Extract the worktree slug (usually the Issue number) from a path inside
 * `.claude/worktrees/<slug>`, or null when the path is not inside one.
 * @param {string} p
 * @returns {string|null}
 */
export function worktreeNumber(p) {
  const m = /[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)/.exec(p);
  return m ? m[1] : null;
}

/**
 * Actionable refusal message for a merge attempted from inside a worktree cwd.
 * Names the teardown command (`pnpm worktree:teardown <N>`) that must run
 * before `--delete-branch`'s local cleanup can succeed (retro 29f490ed F2).
 * @param {string} cwd
 */
export function cwdGuardMessage(cwd) {
  const n = worktreeNumber(cwd) ?? "<N>";
  return (
    `refusing to gate a merge from inside a worktree cwd (${cwd}). ` +
    `Merges run from the MAIN tree: exit the worktree (ExitWorktree / cd to the primary checkout), ` +
    `re-run the gate there, and tear the worktree down with \`pnpm worktree:teardown ${n}\` ` +
    `before relying on \`gh pr merge --delete-branch\` local cleanup ` +
    `(skill merge-when-green Step 2/2a).`
  );
}

/**
 * Find the registered worktree (from `git worktree list --porcelain` output)
 * that has `branch` checked out. Exact `branch refs/heads/<branch>` record
 * match only — never a substring match. Returns the worktree path or null.
 * @param {string} porcelain
 * @param {string} branch
 * @returns {string|null}
 */
export function findBranchWorktree(porcelain, branch) {
  let current = null;
  for (const line of (porcelain ?? "").split(/\r?\n/)) {
    if (line.startsWith("worktree ")) current = line.slice("worktree ".length);
    else if (line === `branch refs/heads/${branch}`) return current;
  }
  return null;
}

/**
 * Assert a resolved `gh pr view` payload describes an OPEN pull request.
 *
 * `gh pr view <arg>` resolves a head SHA for a CLOSED or MERGED PR too, so
 * without this check the gate would poll that PR's stale check-runs and read
 * them as a fresh board — a silent semi-no-op at the merge decision point. An
 * ISSUE number instead makes `gh pr view` exit non-zero (caught upstream by the
 * `res.status !== 0` `die`), but the generic error does not say "this is not an
 * open PR". A DRAFT PR is still `OPEN` and therefore allowed. Only `state ===
 * "OPEN"` passes; anything else (`CLOSED`, `MERGED`, missing) is rejected with
 * an actionable message that names the arg (#963).
 *
 * @param {{state?: string, headRefOid?: string}} view
 * @param {string|number} arg  the CLI arg, echoed into the actionable message
 * @returns {{ok: boolean, message: string}}
 */
export function assertOpenPr(view, arg) {
  const state = view?.state;
  if (state === "OPEN") return { ok: true, message: "" };
  return {
    ok: false,
    message:
      `argument '${arg}' does not resolve to an OPEN pull request ` +
      `(state: ${state ?? "<unknown>"}). Pass the PR number of an OPEN PR, not an ` +
      `issue number — a closed/merged PR is also rejected because its check-runs ` +
      `are stale and gating them would be a silent no-op.`,
  };
}

/**
 * Actionable refusal message when the PR branch is checked out in a registered
 * worktree: `--delete-branch` cannot delete a branch a worktree holds — tear
 * the worktree down first.
 * @param {string} branch
 * @param {string} wtPath
 */
export function branchWorktreeMessage(branch, wtPath) {
  const n = worktreeNumber(wtPath);
  const teardown = n
    ? `pnpm worktree:teardown ${n}`
    : `node tools/dev/worktree-teardown.mjs ${wtPath}`;
  return (
    `branch '${branch}' is checked out in registered worktree ${wtPath} — ` +
    `\`gh pr merge --delete-branch\` cannot delete a branch a worktree holds. ` +
    `Tear it down first: \`${teardown}\` (long-path-safe), then re-run the gate.`
  );
}

/** A PR review counts as a Mode-a artifact only when its body opens with the
 * canonical header (skill `request-mode-a-review` → Output format)… */
const MODE_A_HEADER_RE = /^## Mode \(a\) Review/m;
/** …AND carries the mandatory structured verdict line. */
const MODE_A_VERDICT_RE = /^VERDICT:\s*(APPROVE|REQUEST_CHANGES)\b/m;

/** The Mode-a artifact shape (header + verdict line); its verdict word, or null. */
export function modeAVerdictWord(rawBody) {
  const body = normalizeReviewBody(rawBody);
  if (!MODE_A_HEADER_RE.test(body)) return null;
  return MODE_A_VERDICT_RE.exec(body)?.[1] ?? null;
}

/**
 * Classify the Mode-a verdict state for one PR head SHA (#992).
 *
 * Input is the raw `GET /repos/{owner}/{repo}/pulls/{n}/reviews` array. Only
 * reviews whose body matches BOTH the `## Mode (a) Review` header and the
 * `VERDICT: <APPROVE|REQUEST_CHANGES>` line count — plain comments, human
 * drive-bys, and bot reviews are ignored. Of those, the LATEST by
 * `submitted_at` wins (a re-review supersedes its predecessor; missing
 * timestamps sort oldest, later array position breaks ties — GitHub returns
 * reviews in submission order).
 *
 * The deterministic head pin is the review's native `commit_id` — the head SHA
 * GitHub recorded when the reviewer ran `gh pr review` — so no verdict-format
 * change is needed: an APPROVE submitted against a superseded head is
 * `stale-approve`, never a pass (a rework invalidates the verdict).
 *
 * States (only `fresh-approve` passes the gate):
 *   - `no-verdict`      — no review matches the Mode-a artifact shape.
 *   - `request-changes` — the latest Mode-a verdict is REQUEST_CHANGES.
 *   - `stale-approve`   — latest is APPROVE but `commit_id !== headSha`.
 *   - `fresh-approve`   — APPROVE with `commit_id === headSha`.
 *
 * This classifier stays purely SHA-based: the rebase-equivalence escape (#1865)
 * wraps `stale-approve` at the call site (`checkRebaseEquivalence`), it does not
 * change any state produced here.
 *
 * @param {{body?: string, commit_id?: string, submitted_at?: string|null}[]|null|undefined} reviews
 * @param {string} headSha
 * @returns {{state: "no-verdict"|"request-changes"|"stale-approve"|"fresh-approve", verdict: string|null, commitId: string|null, submittedAt: string|null}}
 */
export function classifyModeAVerdict(reviews, headSha) {
  const latest = latestModeAReview(reviews);
  if (!latest) {
    return {
      state: "no-verdict",
      verdict: null,
      commitId: null,
      submittedAt: null,
    };
  }
  const entry = {
    verdict: latest.verdict,
    commitId: latest.commitId,
    submittedAt: latest.submittedAt,
  };
  if (entry.verdict === "REQUEST_CHANGES")
    return { state: "request-changes", ...entry };
  if (entry.commitId !== headSha) return { state: "stale-approve", ...entry };
  return { state: "fresh-approve", ...entry };
}

/**
 * The latest Mode-a review (selection rule of `classifyModeAVerdict`), with its
 * normalised body, or null when no review has the Mode-a artifact shape.
 */
export function latestModeAReview(reviews) {
  const modeA = (Array.isArray(reviews) ? reviews : []).flatMap((r) => {
    const body = normalizeReviewBody(r?.body);
    const m = modeAVerdictWord(r?.body);
    if (!m) return [];
    return [
      {
        verdict:
          r?.state === "DISMISSED" ||
          r?.state === "PENDING" ||
          r?.state === "CHANGES_REQUESTED" ||
          /^VERDICT:\s*REQUEST_CHANGES/m.test(body)
            ? "REQUEST_CHANGES"
            : m,
        commitId: r?.commit_id ?? null,
        submittedAt: r?.submitted_at ?? null,
        body,
      },
    ];
  });
  if (modeA.length === 0) return null;
  // Latest Mode-a review wins; `>=` lets a later array position break ties.
  let latest = modeA[0];
  for (const cur of modeA.slice(1)) {
    if (runTimeMs(cur.submittedAt) >= runTimeMs(latest.submittedAt))
      latest = cur;
  }
  return latest;
}

/**
 * The public-note rule (#4679, design 2026-12-10 §5.2). `note` is
 * `computePublicNoteDigest` over the PR body as it stands now and the shots at
 * the head. A `none` / absent note adds nothing. A real note needs the latest
 * Mode-a review to be an APPROVE pinned to the head — or to an older head that
 * the verdict path already accepted as a pure rebase (`acceptedCommitIds`) or
 * that `rebaseProbe(approvedSha)` (the #1865 range-diff probe,
 * `checkRebaseEquivalence`) proves a pure rebase of — whose last
 * `public-note: PASS sha256:<hex>` line equals the recomputed digest. On every
 * path, a verified ship/show tier and `--mode-a-exempt` included, because the
 * note goes public on release whatever the tier; the carry over a pure rebase
 * is the same on every path.
 *
 * @returns {{ok: boolean, required: boolean, reason?: string}}
 */
export function classifyPublicNoteGate(
  note,
  reviews,
  headSha,
  acceptedCommitIds = [],
  rebaseProbe = () => ({ accepted: false, reason: "no rebase probe" }),
) {
  if (note.kind === "absent" || note.kind === "none")
    return { ok: true, required: false };
  if (note.kind === "unreadable-shot")
    return { ok: false, required: true, reason: note.reason };
  if (note.kind !== "note")
    return {
      ok: false,
      required: true,
      reason: `the \`## Public note (RU)\` section is not publishable: ${note.reason}`,
    };
  const need = `a pre-merge, head-pinned Mode (a) APPROVE carrying \`public-note: PASS sha256:${note.digest}\` (\`pnpm public-note:digest <N>\`) is required for a real public note, whatever its tier`;
  const latest = latestModeAReview(reviews);
  if (!latest)
    return {
      ok: false,
      required: true,
      reason: `no Mode (a) review — ${need}`,
    };
  if (latest.verdict !== "APPROVE")
    return {
      ok: false,
      required: true,
      reason: `the latest Mode (a) verdict is ${latest.verdict} — ${need}`,
    };
  if (
    latest.commitId !== headSha &&
    !acceptedCommitIds.includes(latest.commitId)
  ) {
    const equiv = rebaseProbe(latest.commitId ?? "");
    if (!equiv.accepted)
      return {
        ok: false,
        required: true,
        reason: `the latest Mode (a) review is pinned to ${(latest.commitId ?? "<unknown>").slice(0, 12)}, not the head ${headSha.slice(0, 12)}, and is not carried by a pure rebase (${equiv.reason}) — ${need}`,
      };
  }
  const lines = publicNotePassDigests(latest.body);
  if (lines.length === 0)
    return {
      ok: false,
      required: true,
      reason: `the latest Mode (a) review carries no \`public-note: PASS sha256:<hex>\` line — ${need}`,
    };
  const reviewed = lines[lines.length - 1];
  if (reviewed !== note.digest)
    return {
      ok: false,
      required: true,
      reason: `public-note digest mismatch — reviewed ${reviewed.slice(0, 12)}, now ${note.digest.slice(0, 12)}: the note text or a shot changed after the review; ${need}`,
    };
  return { ok: true, required: true };
}

/** One `git range-diff` row: `<n>:  <sha> <=|!|<|>> <n>:  <sha> <subject>`.
 * The left/right index may be `-` (unmatched commit) and the sha `-------`. */
const RANGE_DIFF_ROW_RE = /^\s*(?:\d+|-):\s+\S+\s+([=!<>])\s+(?:\d+|-):\s+\S+/;

/**
 * Classify a `git range-diff <base> <approvedSha> <headSha>` stdout as a pure
 * rebase or not (#1865).
 *
 * A rebase that changed no patch content prints one row per commit, every row
 * marked `=` (identical patch, different parent). Any other marker means the
 * two ranges are NOT patch-identical: `!` = same commit, changed patch; `<` =
 * a commit present only in the approved range (dropped); `>` = a commit present
 * only in the new head (added — i.e. a rework push, not a bare rebase).
 *
 * Fails closed: zero parsed rows (empty output, an unrecognised format, a git
 * failure whose stdout we still passed in) is NOT pure — the caller must fall
 * through to the STALE refusal rather than accept an unexplained silence.
 *
 * @param {string|null|undefined} stdout  raw `git range-diff` stdout
 * @returns {{pure: boolean, equal: number, total: number}}
 */
export function classifyRangeDiff(stdout) {
  const rows = String(stdout ?? "")
    .split(/\r?\n/)
    .map((line) => RANGE_DIFF_ROW_RE.exec(line))
    .filter((m) => m !== null);
  const total = rows.length;
  const equal = rows.filter((m) => m[1] === "=").length;
  return { pure: total > 0 && equal === total, equal, total };
}

/**
 * Does a `git rev-list --merges <base>..<head>` stdout list any merge commit?
 *
 * `git range-diff` compares patches and silently IGNORES merge commits, so a
 * branch updated with GitHub's «Update branch» button (a merge of `main` into
 * the PR head, not a rebase) can print an all-`=` range-diff while carrying
 * content the reviewer never read. Any merge commit in the range therefore
 * disqualifies the rebase-equivalence escape before the range-diff runs.
 *
 * Fails closed on unusable input: a non-string (a git failure the caller could
 * not read) counts as "merge commits present".
 *
 * @param {string|null|undefined} stdout  raw `git rev-list --merges` stdout
 * @returns {boolean}
 */
export function hasMergeCommits(stdout) {
  if (typeof stdout !== "string") return true;
  return stdout
    .split(/\r?\n/)
    .some((line) => /^[0-9a-f]{7,40}$/i.test(line.trim()));
}

/**
 * Parse the explicit `--mode-a-exempt "<reason>"` escape flag (#992). The
 * sanctioned no-Mode-a merge classes (AGENTS.md §3.8: pure docs / test-only /
 * generated-regen; the Version Packages bot PR) skip the verdict gate ONLY via
 * this flag — a non-empty reason is mandatory (auditable, mirrors how
 * `--no-verify` demands a logged reason) and there is NO silent auto-detection.
 *
 * @param {string[]} args  raw CLI args
 * @returns {{exempt: boolean, reason: string|null, error?: string}}
 */
export function parseModeAExempt(args) {
  const i = (Array.isArray(args) ? args : []).indexOf("--mode-a-exempt");
  if (i === -1) return { exempt: false, reason: null };
  const raw = args[i + 1];
  if (typeof raw !== "string" || raw.trim() === "" || raw.startsWith("--")) {
    return {
      exempt: false,
      reason: null,
      error:
        '--mode-a-exempt requires a non-empty reason, e.g. --mode-a-exempt "pure docs — AGENTS.md §3.8 fast path"',
    };
  }
  return { exempt: true, reason: raw.trim() };
}

// ── impure CLI (skipped on import) ──────────────────────────────────────────

/** Fail closed on malformed/truncated pagination payloads. */
export function flattenApiPages(pages, field) {
  if (!Array.isArray(pages)) throw new Error("Expected paginated GitHub array");
  return pages.flatMap((page) => {
    const items = field ? page?.[field] : page;
    if (!Array.isArray(items)) throw new Error("Malformed GitHub page");
    return items;
  });
}

/** Scope is determined by changed paths, never by the exemption reason. */
export function classifyModeAExemption(files, body, headSha, metadata = {}) {
  if (!Array.isArray(files) || !files.length)
    return { ok: false, reason: "No complete changed-file set" };
  if (isVersionPackagesPr(metadata)) return classifyReleaseFiles(files);
  for (const file of files.flatMap((file) =>
    file.previous_filename
      ? [file, { filename: file.previous_filename }]
      : [file],
  )) {
    const path = file.filename;
    if (typeof path !== "string")
      return { ok: false, reason: "Missing changed filename" };
    if (
      /^(?:infra|tools\/deploy)\/|^apps\/docs\/content\/(?:specs|adr)\//.test(
        path,
      )
    )
      return {
        ok: false,
        reason: `Spec/security artifact requires review: ${path}`,
      };
    if (
      /(?:^|\/)(?:AGENTS|CLAUDE)\.md$|^(?:\.claude|\.codex|\.github|tools)\/.*\.md$|^apps\/docs\/content\/skills\//.test(
        path,
      )
    ) {
      const pin = body.match(
        /^mode-a-exempt-head:\s*([a-f0-9]{40})\s*$/im,
      )?.[1];
      const proof = body.match(
        /^mode-a-exempt-live-verification:\s*(https:\/\/\S+)\s*$/im,
      )?.[1];
      const command = body.match(/^mode-a-exempt-command:\s*(.+)$/im)?.[1];
      if (
        pin !== headSha ||
        !proof ||
        !command ||
        /^(?:n\/a|none|tbd|pending)$/i.test(command.trim())
      )
        return {
          ok: false,
          reason: `Procedure requires head-pinned live command + verification URL: ${path}`,
        };
      continue;
    }
    if (
      /\.(?:test|spec|e2e-spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\//.test(path)
    )
      continue;
    if (/\.mdx?$/.test(path)) continue;
    if (
      /^packages\/api-client\/(?:src\/types\.generated\.ts|openapi\.snapshot\.json)$|^packages\/glossary\/src\/ids\.ts$/.test(
        path,
      )
    )
      continue;
    if (
      /^tools\//.test(path) &&
      !/^tools\/(?:lint|gh|ci|hooks|deploy)\//.test(path)
    )
      continue;
    return {
      ok: false,
      reason: `Runtime/CI gate or unproven regeneration requires review: ${path}`,
    };
  }
  return {
    ok: true,
    reason: "Changed files qualify under the documented exemption scope",
  };
}

export function verifyModeAExemption(files, metadata, headSha, runGit = git) {
  const hydrated = files.map((file) => ({ ...file }));
  if (isVersionPackagesPr(metadata))
    hydrateReleaseFiles(hydrated, headSha, metadata.baseRefOid, runGit);
  return classifyModeAExemption(
    hydrated,
    metadata.body ?? "",
    headSha,
    metadata,
  );
}

/**
 * #2584: a Change-tier ship PR needs no Mode (a) verdict — re-proven on the
 * CURRENT REST file listing at merge time, with the same completeness rule as
 * the exemption path. #2808: a verified show PR also merges on green CI; its
 * Mode (a) review runs after the merge (`unreviewedShowPrs` keeps it from
 * being forgotten). Anything short of `effective` ship/show keeps the
 * head-pinned verdict requirement. #2807: a test-only PR is the test-only
 * sub-case of ship (declared `ship`); the REST listing's `patch` proves a
 * spec `.feature` edit left its scenario text unchanged.
 */
export function verifyChangeTierMergeOnGreen(
  files,
  metadata,
  headSha,
  headAfter,
) {
  // The file listing is unpinned (REST `pulls/<n>/files` has no sha), so the
  // head is read before AND after it: both reads must equal the head being
  // merged, or the listing may describe a different commit.
  if (!headSha || metadata?.headRefOid !== headSha || headAfter !== headSha)
    return {
      ok: false,
      reason: "changed-file set not bound to the merge head",
    };
  if (!Array.isArray(files) || files.length !== metadata?.changedFiles)
    return { ok: false, reason: "incomplete changed-file set" };
  const tierFiles = normalizeTierFiles(files);
  const tier = resolveTier(
    metadata.body ?? "",
    tierFiles,
    metadata.changedFiles,
  );
  if (tier.effective !== "ship" && tier.effective !== "show")
    return {
      ok: false,
      reason: `declared ${tier.declared}, minimum ${tier.minimum}: ${tier.reasons.join("; ")}`,
    };
  const lines = tierFiles.reduce(
    (sum, file) => sum + file.additions + file.deletions,
    0,
  );
  return {
    ok: true,
    tier: tier.effective,
    files: tierFiles.length,
    lines,
    ...(tier.testOnly ? { testOnly: true } : {}),
  };
}

const runMs = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t : null;
};

/**
 * #2808: merged `Change-tier: show` PRs still owing their post-merge Mode (a)
 * review. Input is the `gh pr list --json number,title,body,mergedAt,
 * headRefOid,reviews,comments` shape. A PR is cleared by a Mode-a artifact
 * (`modeAVerdictWord`, either verdict) posted after the merge — as a PR review
 * or a PR comment — or by a review pinned to the merged head (an unverified
 * show declaration was reviewed before merge).
 */
export function unreviewedShowPrs(prs) {
  return (Array.isArray(prs) ? prs : []).filter((pr) => {
    const mergedMs = runMs(pr?.mergedAt);
    if (mergedMs === null) return false;
    if (parseDeclaredTier(pr.body ?? "") !== "show") return false;
    const reviewed = (pr.reviews ?? []).some((r) => {
      if (!modeAVerdictWord(r?.body)) return false;
      if (pr.headRefOid && r?.commit?.oid === pr.headRefOid) return true;
      const at = runMs(r?.submittedAt);
      return at !== null && at >= mergedMs;
    });
    if (reviewed) return false;
    return !(pr.comments ?? []).some((c) => {
      const at = runMs(c?.createdAt);
      return (
        Boolean(modeAVerdictWord(c?.body)) && at !== null && at >= mergedMs
      );
    });
  });
}

/** Read the exact PR comparison blobs; filename-only bot claims are insufficient. */
function hydrateReleaseFiles(files, headSha, baseSha, runGit) {
  const failRelease = (reason) => {
    throw new Error(reason);
  };
  if (![headSha, baseSha].every((sha) => /^[a-f0-9]{40}$/.test(sha ?? "")))
    failRelease("Invalid release comparison SHA");
  const fetched = runGit(["fetch", "--no-tags", "origin", headSha, baseSha]);
  if (fetched.status !== 0)
    failRelease("Cannot fetch release comparison commits");
  const base = runGit(["merge-base", baseSha, headSha]);
  if (base.status !== 0) failRelease("Cannot resolve release comparison base");
  const mergeBase = base.stdout.trim();
  const diff = runGit([
    "diff",
    "--name-only",
    "-z",
    `${mergeBase}..${headSha}`,
  ]);
  const localPaths = diff.stdout?.split("\0").filter(Boolean).sort();
  if (
    diff.status !== 0 ||
    JSON.stringify(localPaths) !==
      JSON.stringify(files.map((file) => file.filename).sort())
  )
    failRelease(
      "GitHub release file list differs from the complete git comparison",
    );
  for (const file of files) {
    if (
      !/^(?:(?:apps|packages)\/[^/]+\/package\.json|pnpm-lock\.yaml)$/.test(
        file.filename,
      )
    )
      continue;
    const before = runGit(["show", `${mergeBase}:${file.filename}`]);
    const after = runGit(["show", `${headSha}:${file.filename}`]);
    if (before.status !== 0 || after.status !== 0)
      failRelease(`Cannot read complete release blobs: ${file.filename}`);
    file.baseContent = before.stdout;
    file.headContent = after.stdout;
  }
}

function die(msg, code = 3) {
  process.stderr.write(`${TAG} ${msg}\n`);
  process.exit(code);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Spawn gh, dying on spawn errors; returns {status, stdout, stderr}. */
function gh(args) {
  const res = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
  });
  if (res.error)
    die(
      `failed to spawn gh: ${res.error.message} (is the gh CLI installed + on PATH?)`,
    );
  return res;
}

/** Spawn git in the current cwd (the cwd guard already pins that to the main
 * tree); returns {status, stdout, stderr, error} — callers decide on failure. */
function git(args, cwd = process.cwd()) {
  return spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
    cwd,
  });
}

/**
 * Rebase-equivalence probe for a `stale-approve` verdict (#1865).
 *
 * A `ds-lander` rebase moves the head SHA without changing a single patch, so
 * the head-pinned APPROVE goes STALE for a diff that is byte-identical to the
 * one the reviewer read. Re-reviewing that is pure waste. This probe accepts
 * the old verdict ONLY when `git range-diff <base> <approved> <head>` proves
 * every commit is patch-identical (`=`); anything else — a `!`/`<`/`>` row, an
 * unparsable/empty output, a missing object, or a git failure — falls through
 * to the STALE refusal.
 *
 * Two hardening steps precede the range-diff:
 *   - the base is refreshed best-effort (`git fetch origin main`) so the
 *     equivalence is not computed against a stale local `origin/main`;
 *   - `git rev-list --merges origin/main..<head>` must be EMPTY. range-diff
 *     ignores merge commits, so a branch updated via GitHub's «Update branch»
 *     button (a merge, not a rebase) would otherwise read as a pure rebase.
 *
 * NOTE (scope): this escape covers the merge gate's own Mode-a verdict and,
 * since #2373, the pre-merge Stage-B record head (`tools/lint/stage-b-lint.ts`
 * reuses this probe). A PR on the `ui-parity: N/A (no render delta|copy-only)` route keeps a head-pinned
 * certification in the `ui-parity` CI guard (BLOCK), which cannot see the
 * pre-rebase head — such a PR still needs a fresh delta-only verdict.
 *
 * @param {string} approvedSha  head the APPROVE was pinned to
 * @param {string} headSha      current head
 * @returns {{accepted: boolean, reason: string, equal?: number, total?: number}}
 */
/** Both commits present locally (one fetch each if not), or why not. */
function missingCommit(shas, cwd = process.cwd()) {
  for (const sha of shas) {
    let present = git(["cat-file", "-e", `${sha}^{commit}`], cwd);
    if (present.error || present.status !== 0) {
      // The pre-rebase head is normally still in the object store; fetch once
      // in case it was pruned or the rebase happened in another clone.
      git(["fetch", "--quiet", "origin", sha], cwd);
      present = git(["cat-file", "-e", `${sha}^{commit}`], cwd);
    }
    if (present.error || present.status !== 0)
      return `commit ${sha.slice(0, 12)} is not present locally (git fetch origin ${sha.slice(0, 12)} did not recover it)`;
  }
  return null;
}

export function checkRebaseEquivalence(approvedSha, headSha) {
  if (!approvedSha || !headSha)
    return { accepted: false, reason: "the approved head SHA is unknown" };
  const missing = missingCommit([approvedSha, headSha]);
  if (missing) return { accepted: false, reason: missing };
  // Refresh the base best-effort: a stale local origin/main would make the
  // comparison meaningless. A failure here is not fatal — the range-diff below
  // still runs against whatever origin/main the clone has.
  git(["fetch", "--quiet", "origin", "main"]);
  const merges = git(["rev-list", "--merges", `origin/main..${headSha}`]);
  if (merges.error || merges.status !== 0)
    return {
      accepted: false,
      reason: `git rev-list --merges origin/main..${headSha.slice(0, 12)} failed: ${(merges.stderr ?? merges.error?.message ?? "").trim() || "non-zero exit"}`,
    };
  if (hasMergeCommits(merges.stdout))
    return {
      accepted: false,
      reason:
        "the head carries merge commit(s) above origin/main — a merge («Update branch»), not a rebase; git range-diff ignores merges, so it cannot prove equivalence",
    };
  const rd = git([
    "range-diff",
    "--no-color",
    "origin/main",
    approvedSha,
    headSha,
  ]);
  if (rd.error || rd.status !== 0)
    return {
      accepted: false,
      reason: `git range-diff origin/main ${approvedSha.slice(0, 12)} ${headSha.slice(0, 12)} failed: ${(rd.stderr ?? rd.error?.message ?? "").trim() || "non-zero exit"}`,
    };
  const { pure, equal, total } = classifyRangeDiff(rd.stdout);
  if (!pure)
    return {
      accepted: false,
      reason:
        total === 0
          ? "git range-diff produced no comparable commit rows (not a rebase of the reviewed range)"
          : `git range-diff shows ${total - equal}/${total} commit(s) differing (a rework push, not a pure rebase)`,
      equal,
      total,
    };
  return { accepted: true, reason: "pure rebase", equal, total };
}

/** Resolve the PR's head SHA + branch name; refuses a non-open-PR arg (#963). */
function resolveHead(prNumber) {
  const res = gh([
    "pr",
    "view",
    String(prNumber),
    "--json",
    "headRefOid,headRefName,state",
  ]);
  if (res.status !== 0)
    die(
      `gh pr view ${prNumber} failed — is '${prNumber}' the number of an OPEN PR? ` +
        `(an issue number or unknown PR makes gh exit non-zero): ${(res.stderr ?? "").trim()}`,
    );
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    die(`could not parse gh JSON output for: gh pr view ${prNumber}`);
    return; // unreachable — die() calls process.exit; satisfies control-flow analysis.
  }
  const { headRefOid, headRefName, state } = parsed;
  const open = assertOpenPr({ state, headRefOid }, prNumber);
  if (!open.ok) die(open.message);
  if (!headRefOid) die(`PR #${prNumber}: could not resolve head SHA`);
  return { sha: headRefOid, branch: headRefName };
}

/**
 * Fetch the check-runs registered for one exact commit SHA (structured
 * status/conclusion fields — the seam `classifyCheckRuns` consumes).
 */
function fetchCheckRuns(sha) {
  const res = gh([
    "api",
    `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`,
    "--paginate",
    "--slurp",
  ]);
  if (res.status !== 0)
    die(`gh api check-runs for ${sha} failed: ${(res.stderr ?? "").trim()}`);
  try {
    const parsed = JSON.parse(res.stdout);
    return flattenApiPages(parsed, "check_runs");
  } catch {
    die(`could not parse gh api check-runs JSON for ${sha}`);
  }
}

/**
 * Fetch one paginated list endpoint and flatten its `field` arrays (#3264
 * workflow runs / check-suites for the head SHA).
 */
function fetchList(path, field, what) {
  const res = gh(["api", path, "--paginate", "--slurp"]);
  if (res.status !== 0)
    die(`gh api ${what} failed: ${(res.stderr ?? "").trim()}`);
  try {
    return flattenApiPages(JSON.parse(res.stdout), field);
  } catch {
    die(`could not parse gh api ${what} JSON`);
  }
}

/** Workflow runs on the head SHA — each carries its latest `run_attempt`. */
function fetchWorkflowRuns(sha) {
  return fetchList(
    `repos/{owner}/{repo}/actions/runs?head_sha=${sha}&per_page=100`,
    "workflow_runs",
    `workflow runs for ${sha}`,
  );
}

/** Check-suites on the head SHA — `latest_check_runs_count` per suite. */
function fetchCheckSuites(sha) {
  return fetchList(
    `repos/{owner}/{repo}/commits/${sha}/check-suites?per_page=100`,
    "check_suites",
    `check-suites for ${sha}`,
  );
}

/**
 * Fetch the PR's reviews (native `commit_id` = the head SHA each review was
 * submitted against — the pin `classifyModeAVerdict` consumes).
 */
function fetchReviews(prNumber) {
  const res = gh([
    "api",
    `repos/{owner}/{repo}/pulls/${prNumber}/reviews?per_page=100`,
    "--paginate",
    "--slurp",
  ]);
  if (res.status !== 0)
    die(
      `gh api reviews for PR #${prNumber} failed: ${(res.stderr ?? "").trim()}`,
    );
  try {
    const parsed = JSON.parse(res.stdout);
    return flattenApiPages(parsed);
  } catch {
    die(`could not parse gh api reviews JSON for PR #${prNumber}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const rawPr = args[0];
  const prNumber = Number(rawPr);
  if (!rawPr || !Number.isInteger(prNumber) || prNumber <= 0) {
    process.stderr.write(
      'Usage: node tools/gh/merge-gate.mjs <pr#> [--timeout <sec>] [--interval <sec>] [--reg-timeout <sec>] [--mode-a-exempt "<reason>"]\n',
    );
    process.exit(3);
  }
  const getOpt = (flag, dflt) => {
    const i = args.indexOf(flag);
    if (i === -1) return dflt;
    const v = Number(args[i + 1]);
    if (!Number.isFinite(v) || v <= 0) die(`invalid value for ${flag}`);
    return v;
  };
  const timeoutSec = getOpt("--timeout", DEFAULT_TIMEOUT_SEC);
  const intervalSec = getOpt("--interval", DEFAULT_INTERVAL_SEC);
  const regTimeoutSec = getOpt("--reg-timeout", DEFAULT_REG_TIMEOUT_SEC);
  const modeAExempt = parseModeAExempt(args);
  if (modeAExempt.error) die(modeAExempt.error);

  // 1. Worktree-cwd guard (retro 29f490ed F2).
  const cwd = process.cwd();
  if (isWorktreeCwd(cwd)) die(cwdGuardMessage(cwd), 4);

  // 2. Resolve the head SHA — every poll below is pinned to THIS commit.
  const { sha, branch } = resolveHead(prNumber);

  // 2a. Branch-in-worktree guard: --delete-branch cannot delete a branch a
  // registered worktree holds — instruct teardown BEFORE the merge.
  const wt = spawnSync("git", ["worktree", "list", "--porcelain"], {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
  });
  if (!wt.error && wt.status === 0) {
    const held = findBranchWorktree(wt.stdout, branch);
    if (held) die(branchWorktreeMessage(branch, held), 4);
  }

  // 2b. Mode-a verdict gate (#992) — fail fast BEFORE the CI poll: a merge
  // needs a Mode-a APPROVE pinned (via the review's native commit_id) to THIS
  // head SHA. If the head moves mid-poll, step 4's head pin goes RED anyway,
  // so a verdict fresh here stays fresh for any green this run can emit.
  // #2584/#2808: only a body that DECLARES ship or show pays for the file
  // listing; every other PR (ask, or a declaration that does not verify) falls
  // through to the head-pinned verdict path unchanged.
  function changeTierMergeOnGreen() {
    const bodyRes = gh([
      "pr",
      "view",
      String(prNumber),
      "--json",
      "body,changedFiles,headRefOid",
    ]);
    if (bodyRes.status !== 0) return false;
    const metadata = JSON.parse(bodyRes.stdout);
    const declared = parseDeclaredTier(metadata.body ?? "");
    if (declared !== "ship" && declared !== "show") return false;
    const filesRes = gh([
      "api",
      `repos/{owner}/{repo}/pulls/${prNumber}/files?per_page=100`,
      "--paginate",
      "--slurp",
    ]);
    if (filesRes.status !== 0) return false;
    const afterRes = gh([
      "pr",
      "view",
      String(prNumber),
      "--json",
      "headRefOid",
      "--jq",
      ".headRefOid",
    ]);
    const headAfter = afterRes.status === 0 ? afterRes.stdout.trim() : "";
    const tier = verifyChangeTierMergeOnGreen(
      flattenApiPages(JSON.parse(filesRes.stdout)),
      metadata,
      sha,
      headAfter,
    );
    if (!tier.ok) {
      process.stdout.write(
        `${TAG} Change-tier ${declared} NOT verified for PR #${prNumber} (${tier.reason}) — Mode (a) verdict required.\n`,
      );
      return false;
    }
    process.stdout.write(
      tier.tier === "show"
        ? `${TAG} Pre-merge Mode (a) not required — Change-tier show verified (${tier.files} files, ${tier.lines} lines); dispatch the post-merge Mode (a) review on PR #${prNumber} after the merge.\n`
        : `${TAG} Mode (a) not required — Change-tier ship verified (${tier.testOnly ? "test-only, " : ""}${tier.files} files, ${tier.lines} lines).\n`,
    );
    return true;
  }

  function assertCurrentReview() {
    let reviews = null;
    const rebaseAccepted = [];
    const redispatch = `Dispatch (or re-dispatch) request-mode-a-review against the CURRENT head, or — ONLY for a sanctioned no-Mode-a class (AGENTS.md §3.8: pure docs / test-only / generated-regen; the Version Packages bot PR) — re-run with --mode-a-exempt "<reason>". Do NOT merge.`;
    if (modeAExempt.exempt) {
      const filesRes = gh([
        "api",
        `repos/{owner}/{repo}/pulls/${prNumber}/files?per_page=100`,
        "--paginate",
        "--slurp",
      ]);
      const bodyRes = gh([
        "pr",
        "view",
        String(prNumber),
        "--json",
        "body,changedFiles,headRefName,baseRefOid,author",
      ]);
      if (filesRes.status !== 0 || bodyRes.status !== 0)
        die("Cannot validate Mode-a exemption scope", 1);
      const files = flattenApiPages(JSON.parse(filesRes.stdout));
      const metadata = JSON.parse(bodyRes.stdout);
      if (files.length !== metadata.changedFiles)
        die(
          "Incomplete changed-file set; Mode-a exemption cannot be proven",
          1,
        );
      const scope = verifyModeAExemption(files, metadata, sha);
      if (!scope.ok) die(`MODE-A EXEMPT refused: ${scope.reason}`, 1);
      process.stdout.write(
        `${TAG} MODE-A EXEMPT — verdict gate SKIPPED for PR #${prNumber}: ${modeAExempt.reason} ` +
          `(sanctioned classes only — AGENTS.md §3.8; this line is the audit record).\n`,
      );
    } else if (!changeTierMergeOnGreen()) {
      reviews = fetchReviews(prNumber);
      const verdict = classifyModeAVerdict(reviews, sha);
      if (verdict.state === "no-verdict") {
        die(
          `RED — PR #${prNumber} head ${sha.slice(0, 12)}: no Mode (a) review verdict found ` +
            `(no PR review opens '## Mode (a) Review' with a VERDICT: line). Common pitfall: a verdict posted via ` +
            `'gh pr comment' is an ISSUE comment, invisible to the reviews API — the reviewer must post via ` +
            `'gh pr review ${prNumber} --comment --body-file <file>'. ${redispatch}`,
          1,
        );
      }
      if (verdict.state === "request-changes") {
        die(
          `RED — PR #${prNumber} head ${sha.slice(0, 12)}: latest Mode (a) verdict is REQUEST_CHANGES ` +
            `(submitted ${verdict.submittedAt ?? "<unknown>"}). Address the findings, then re-dispatch. Do NOT merge.`,
          1,
        );
      }
      if (verdict.state === "stale-approve") {
        // #1865: a pure rebase moves the head without changing a single patch —
        // accept the pinned APPROVE when `git range-diff` proves that.
        const equiv = checkRebaseEquivalence(verdict.commitId ?? "", sha);
        if (equiv.accepted) {
          rebaseAccepted.push(verdict.commitId);
          process.stdout.write(
            `${TAG} APPROVE at ${(verdict.commitId ?? "").slice(0, 12)} accepted for ${sha.slice(0, 12)}: ` +
              `pure rebase, ${equiv.equal}/${equiv.total} commits = (git range-diff origin/main; #1865).\n`,
          );
        } else {
          die(
            `RED — PR #${prNumber} head ${sha.slice(0, 12)}: latest Mode (a) APPROVE is STALE — reviewed at ` +
              `${(verdict.commitId ?? "<unknown>").slice(0, 12)}, but the head has since moved (a rework invalidates the verdict). ` +
              `Rebase-equivalence (#1865) did not apply: ${equiv.reason}. ${redispatch}`,
            1,
          );
        }
      }
      if (verdict.state === "fresh-approve")
        process.stdout.write(
          `${TAG} Mode-a verdict OK — PR #${prNumber}: APPROVE pinned at head ${sha.slice(0, 12)} (submitted ${verdict.submittedAt ?? "<unknown>"}).\n`,
        );
    }
    assertPublicNote(reviews, rebaseAccepted);
  }

  // #4679 (design 2026-12-10 §5.2): runs after EVERY path above — exempt,
  // verified ship/show and the verdict path — on the body as it stands now and
  // the shots at the pinned head; `none` / absent adds no requirement.
  function assertPublicNote(knownReviews, rebaseAccepted) {
    const bodyRes = gh(["pr", "view", String(prNumber), "--json", "body"]);
    if (bodyRes.status !== 0)
      die(
        `RED — PR #${prNumber}: cannot read the PR body for the public-note check: ${(bodyRes.stderr ?? "").trim()}. Do NOT merge.`,
        1,
      );
    const note = computePublicNoteDigest({
      body: JSON.parse(bodyRes.stdout).body ?? "",
      prNumber,
      readShot: (path) => readFileAtRef(path, sha),
    });
    if (note.kind === "absent" || note.kind === "none") return;
    const res = classifyPublicNoteGate(
      note,
      knownReviews ?? fetchReviews(prNumber),
      sha,
      rebaseAccepted,
      (approvedSha) => checkRebaseEquivalence(approvedSha, sha),
    );
    if (!res.ok)
      die(
        `RED — PR #${prNumber} head ${sha.slice(0, 12)}: ${res.reason}. Do NOT merge.`,
        1,
      );
    process.stdout.write(
      `${TAG} Public note OK — PR #${prNumber}: public-note: PASS sha256:${note.digest.slice(0, 12)}… matches the note and shots at head ${sha.slice(0, 12)}.\n`,
    );
  }
  assertCurrentReview();

  // 3. Bounded foreground poll against the pinned SHA.
  const start = Date.now();
  const regDeadline = start + regTimeoutSec * 1000;
  const deadline = start + timeoutSec * 1000;
  let attempt = 0;
  for (;;) {
    attempt += 1;
    const runs = fetchCheckRuns(sha);
    let { state, red, pending } = classifyCheckRuns(runs);
    let evidence = null;
    // #3264: a green board is only a candidate — bind it to the head's latest
    // workflow attempts and the ruleset-required `ci` before trusting it. The
    // two extra reads run only on a green board to spare the shared gh budget.
    if (state === "green") {
      ({ state, red, pending, evidence } = classifyHeadBoard({
        checkRuns: runs,
        workflowRuns: fetchWorkflowRuns(sha),
        checkSuites: fetchCheckSuites(sha),
      }));
    }

    if (state === "green") {
      // 4. Head pinning: a green observed for a SHA that is no longer the PR
      // head (force-push / new commit mid-poll) is not a green for the merge.
      const now = resolveHead(prNumber);
      if (now.sha !== sha) {
        die(
          `RED — PR #${prNumber}: head moved during the poll (${sha.slice(0, 12)} → ${now.sha.slice(0, 12)}). Re-run the gate against the new head. Do NOT merge.`,
          1,
        );
      }
      // A review can be dismissed or revoked while CI runs without moving the head.
      assertCurrentReview();
      process.stdout.write(`${TAG} ${evidence}.\n`);
      process.stdout.write(
        `${TAG} GREEN — PR #${prNumber} head ${sha.slice(0, 12)}: ${runs.length} check-run(s) registered, all non-skipped terminal-successful (${attempt} poll(s)). OK to merge.\n`,
      );
      process.exit(0);
    }
    if (state === "red") {
      die(
        `RED — PR #${prNumber} head ${sha.slice(0, 12)}: ${red.length} check-run(s)/workflow attempt(s) not successful — ${red.join(", ")}. Do NOT merge.`,
        1,
      );
    }
    if (state === "empty" && Date.now() >= regDeadline) {
      die(
        `RED — PR #${prNumber} head ${sha.slice(0, 12)}: ZERO check-runs registered after ${regTimeoutSec}s (fresh-push race). Zero runs is a FAIL, not a green — verify CI triggered for this SHA. Do NOT merge.`,
        1,
      );
    }
    if (Date.now() >= deadline) {
      const stuck = state === "empty" ? ["<none registered>"] : pending;
      die(
        `TIMEOUT — PR #${prNumber} head ${sha.slice(0, 12)}: still not terminal after ${timeoutSec}s (${stuck.join(", ")}). Do NOT merge.`,
        2,
      );
    }
    process.stdout.write(
      `${TAG} PR #${prNumber} head ${sha.slice(0, 12)}: ${
        state === "empty"
          ? "no check-runs registered yet (waiting for registration)"
          : `${pending.length} pending (${pending.join(", ")})`
      }; re-poll in ${intervalSec}s…\n`,
    );
    await sleep(intervalSec * 1000);
  }
}

// Run main only when invoked directly, so the pure seams are importable in the
// guard-test harness without firing subprocesses (mirrors wait-ci-green.mjs).
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main();
}

/**
 * Split a `git diff` into per-file patches normalised for comparison across a
 * rebase (#2699): `index` lines and hunk line numbers move when main moves
 * under the branch, so they are dropped. The diff must come from
 * `--no-renames`, so a rename is a deletion of the old path plus an addition of
 * the new one and both paths are keyed — a runtime file moved into a test or
 * docs path is then in the delta. A chunk whose header does not name one plain
 * `a/<path> b/<path>` (a git-quoted path, a rename) throws: an unreadable file
 * must refuse the carry-over, never vanish from the delta.
 *
 * @param {string} diff
 * @returns {Map<string, string>}
 */
export function splitDiffByFile(diff) {
  const out = new Map();
  for (const chunk of String(diff ?? "").split(/^(?=diff --git )/m)) {
    if (!chunk.trim()) continue;
    const firstLine = chunk.split("\n", 1)[0];
    // Without renames both halves name the same path: `a/<p> b/<p>`, so the
    // path is the first half of the remainder (spaces in <p> stay unambiguous).
    const rest = firstLine.startsWith("diff --git a/")
      ? firstLine.slice("diff --git a/".length)
      : "";
    const path = rest.slice(0, (rest.length - 3) / 2);
    if (!path || rest !== `${path} b/${path}` || firstLine.includes('"'))
      throw new Error(`cannot parse the diff header: ${firstLine}`);
    const body = chunk
      .split("\n")
      .filter((line) => !/^index [0-9a-f]+\.\.[0-9a-f]+/.test(line))
      .map((line) => line.replace(/^@@ [^@]* @@/, "@@"))
      .join("\n");
    out.set(path, body);
  }
  return out;
}

/**
 * The files this PR's OWN diff changed between a recorded head and the current
 * head, net of main (#2699): each head is diffed against its merge-base with
 * origin/main, and a file is in the delta when its normalised patch differs.
 * A rebase that only brings in other people's files therefore yields nothing.
 *
 * @param {string} recordedSha
 * @param {string} headSha
 * @param {{cwd?: string}} [options] the repository to read (default: cwd)
 * @returns {{ok: true, files: string[]} | {ok: false, reason: string}}
 */
export function prOwnDelta(recordedSha, headSha, { cwd = process.cwd() } = {}) {
  if (!recordedSha || !headSha)
    return { ok: false, reason: "the recorded head SHA is unknown" };
  const missing = missingCommit([recordedSha, headSha], cwd);
  if (missing) return { ok: false, reason: missing };
  git(["fetch", "--quiet", "origin", "main"], cwd);
  const own = [];
  for (const sha of [recordedSha, headSha]) {
    const base = git(["merge-base", "origin/main", sha], cwd);
    if (base.error || base.status !== 0)
      return {
        ok: false,
        reason: `git merge-base origin/main ${sha.slice(0, 12)} failed`,
      };
    const diff = git(
      [
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        "--binary",
        base.stdout.trim(),
        sha,
      ],
      cwd,
    );
    if (diff.error || diff.status !== 0)
      return {
        ok: false,
        reason: `git diff of ${sha.slice(0, 12)} against main failed`,
      };
    try {
      own.push(splitDiffByFile(diff.stdout));
    } catch (error) {
      return { ok: false, reason: error.message };
    }
  }
  const [before, after] = own;
  const files = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .sort();
  return { ok: true, files };
}
